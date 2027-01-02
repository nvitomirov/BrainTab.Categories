import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { catalog, language } from './design/previewLanguages';
import { setLanguage } from './i18n';
import { logger } from './observability/logger';
import { watchRoom } from './realtime/watchRoom';
import { onlineManager } from '@tanstack/react-query';
import { HubConnectionBuilder, HubConnectionState } from '@microsoft/signalr';

vi.mock('./realtime/watchRoom', () => ({ watchRoom: vi.fn() }));

const profile = { playerId: 'participant', nickname: 'Ana', avatar: 'fox', mock: false };
const host = { playerId: 'm1', nickname: 'Ana', avatar: 'fox', isHost: true, isActive: true };
const guest = { playerId: 'm2', nickname: 'Iva', avatar: null, isHost: false, isActive: true };
const room = {
  roomId: 'r1', roomCode: 'ABC123', invitationPath: '/join/ABC123', stateVersion: 1, phase: 'lobby',
  currentPlayerId: 'm1', hostPlayerId: 'm1', members: [host], mock: false, round: null,
  configuration: { playerCapacity: 4, roundDurationSeconds: 90, reviewDurationSeconds: 15,
    columns: [{ id: 'city', name: 'Grad' }] },
};

const catalogRequest = vi.fn(async () => Response.json(catalog));

function visit(path: string, ...responses: Response[]) {
  vi.mocked(watchRoom).mockImplementation((_code, _id, _refresh, status) => {
    status('online');
    return () => {};
  });
  window.history.replaceState(null, '', path);
  const request = vi.fn().mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({ participant: profile, expiresAt: new Date(Date.now() + 86400000), mock: false }));
  for (const response of responses) request.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', (url: string, ...args: unknown[]) =>
    url === '/api/game-languages' ? catalogRequest() : request(url, ...args));
  render(<App />);
  return request;
}

afterEach(() => {
  sessionStorage.removeItem('roundDraft');
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('loads a new game locale from the catalog and keeps the room alphabet independent of later edits', async () => {
  const german = language('de-DE', 'A Ö Ü', 'Stadt Land Berg Tier Pflanze Gegenstand Name');
  catalogRequest.mockResolvedValueOnce(Response.json([...catalog, german]));
  const snapshot = { ...room, configuration: { ...room.configuration, gameLanguage: 'de-DE',
    alphabet: german.alphabet, columns: german.columns } };
  const request = visit('/create', Response.json({ snapshot, mock: false }), Response.json(snapshot));
  fireEvent.click(await screen.findByRole('radio', { name: /Deutsch/ }));
  expect(screen.getByText('A–Ü · 3 slova')).toBeTruthy();
  expect(screen.getByText('Stadt')).toBeTruthy();
  fireEvent.click(screen.getByText('Napravi sobu'));
  await screen.findByText('Domaćin sobe');
  expect(JSON.parse(request.mock.calls[2][1].body).configuration)
    .toMatchObject({ gameLanguage: 'de-DE', columns: german.columns });
  expect(screen.getByText('A–Ü · 3 slova')).toBeTruthy();
  expect(screen.getByText('Stadt')).toBeTruthy();
  expect(catalogRequest).toHaveBeenCalledTimes(1);
});

it('omits excluded Serbian letters from room creation without splitting digraphs', async () => {
  const request = visit('/create', Response.json({ snapshot: room, mock: false }), Response.json(room));
  await screen.findByRole('radio', { name: 'Srpski' });
  fireEvent.click(screen.getByRole('button', { name: /^Ć$/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Lj$/ }));
  fireEvent.click(screen.getByText('Napravi sobu'));
  await waitFor(() => expect(request.mock.calls.length).toBeGreaterThanOrEqual(3));
  expect(JSON.parse(request.mock.calls[2][1].body)).toMatchObject({
    pronounceableCode: true, configuration: { excludedLetters: ['Ć', 'Lj'], previewLetters: true },
  });
});

it('allows retrying a failed game catalog load before creating the room', async () => {
  catalogRequest.mockResolvedValueOnce(Response.json([], { status: 503 }));
  visit('/create');
  await screen.findByRole('alert');
  expect(screen.queryByText('Napravi sobu')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovo' }));
  await screen.findByRole('radio', { name: 'Srpski' });
  expect(catalogRequest).toHaveBeenCalledTimes(2);
});

it('bounds offline creation and never replays it on reconnect', async () => {
  const request = visit('/create');
  const button = await screen.findByText('Napravi sobu');
  request.mockReturnValueOnce(new Promise(() => {}));
  vi.useFakeTimers();
  try {
    onlineManager.setOnline(false);
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(15050); });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2][1].signal.aborted).toBe(true);
    expect(button.closest('fieldset')?.disabled).toBe(false);
    cleanup();
    onlineManager.setOnline(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    onlineManager.setOnline(true);
    vi.useRealTimers();
  }
});

it('retries a timed-out creation with the same custom columns and loads current membership', async () => {
  const request = visit('/create');
  const button = await screen.findByText('Napravi sobu');
  fireEvent.change(screen.getByPlaceholderText(/npr. Reka/), { target: { value: 'Reka' } });
  fireEvent.click(screen.getByText('Dodaj'));
  request.mockReturnValueOnce(new Promise(() => {}));
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(15050); });
    expect(screen.getByRole('alert').textContent).toMatch(/nije odgovorio/);
  } finally {
    vi.useRealTimers();
  }

  request.mockResolvedValueOnce(Response.json({ snapshot: room, mock: false }))
    .mockResolvedValueOnce(Response.json({ ...room, members: [host, guest], stateVersion: 2 }));
  fireEvent.click(button);
  await waitFor(() => expect(request.mock.calls.length).toBeGreaterThanOrEqual(4));
  const body = request.mock.calls[2][1].body;
  expect(JSON.parse(body).configuration.columns.at(-1)).toEqual({ id: expect.stringMatching(/^custom-/), name: 'Reka' });
  expect(request.mock.calls[3][1].body).toBe(body);
  await screen.findByText('Iva');
  expect(request.mock.calls[4][0]).toBe('/api/rooms/ABC123');
  expect(window.location.pathname).toBe('/room/ABC123');
});

it('keeps create-room settings and blocks retry until Retry-After expires', async () => {
  const request = visit('/create');
  const button = await screen.findByText('Napravi sobu');
  const duration = screen.getByRole<HTMLInputElement>('slider');
  fireEvent.change(duration, { target: { value: '120' } });
  fireEvent.change(screen.getByPlaceholderText(/npr. Reka/), { target: { value: 'Reka' } });
  fireEvent.click(screen.getByText('Dodaj'));
  request.mockResolvedValueOnce(Response.json(
    { code: 'RATE_LIMITED', error: 'Private server wording.' },
    { status: 429, headers: { 'Retry-After': '9' } },
  ));
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => {});
    expect(screen.getByText(/9 sekundi/i)).toBeTruthy();
    expect(button.closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(button);
    expect(request).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(8999); });
    expect(button.closest('fieldset')?.disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(button.closest('fieldset')?.disabled).toBe(false);
    request.mockResolvedValueOnce(new Response(null, { status: 409 }));
    fireEvent.click(button);
    await act(async () => {});
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
  expect(screen.getByRole<HTMLInputElement>('slider').value).toBe('120');
  expect(screen.getByText('Reka')).toBeTruthy();
  expect(JSON.parse(request.mock.calls[2][1].body).configuration).toMatchObject({
    roundDurationSeconds: 120,
    columns: expect.arrayContaining([expect.objectContaining({ name: 'Reka' })]),
  });
  expect(screen.queryByText(/Private server wording/i)).toBeNull();
});

it.each([502, 200])('keeps the join command after a lost response and an invalid HTTP %i reply', async status => {
  const request = visit('/join/abc123');
  const button = await screen.findByText('Uđi u sobu');
  const snapshot = { ...room, currentPlayerId: 'm2', members: [host, guest] };
  request.mockRejectedValueOnce(new TypeError('connection lost'))
    .mockResolvedValueOnce(Response.json({}, { status }))
    .mockResolvedValueOnce(Response.json({ snapshot, mock: false }))
    .mockResolvedValueOnce(Response.json({ ...snapshot, stateVersion: 3, phase: 'finished' }));
  fireEvent.click(button);
  await screen.findByRole('alert');
  fireEvent.change(screen.getByPlaceholderText('npr. BEO742'), { target: { value: 'ABC123' } });
  fireEvent.click(button);
  await screen.findByRole('alert');
  fireEvent.click(button);
  await waitFor(() => expect(request.mock.calls.length).toBeGreaterThanOrEqual(5));
  for (const [url, options] of request.mock.calls.slice(3, 5)) {
    expect(url).toBe('/api/rooms/ABC123/join');
    expect(options.body).toBe(request.mock.calls[2][1].body);
  }
  await screen.findByRole('heading', { name: 'Igra je završena' });
});

it.each(['capacity', 'duration', 'categories', 'language', 'code'])('starts a new command after changing %s', async field => {
  const join = field === 'code';
  const request = visit(join ? '/join/ABC123' : '/create');
  const button = await screen.findByText(join ? 'Uđi u sobu' : 'Napravi sobu');
  request.mockRejectedValueOnce(new TypeError('connection lost'))
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  fireEvent.click(button);
  await screen.findByRole('alert');
  if (field === 'capacity') fireEvent.click(screen.getByLabelText('Povećaj broj mesta'));
  if (field === 'duration') fireEvent.change(screen.getByRole('slider'), { target: { value: '120' } });
  if (field === 'categories') fireEvent.click(screen.getByText('Grad'));
  if (field === 'language') fireEvent.click(screen.getByRole('radio', { name: 'English' }));
  if (join) fireEvent.change(screen.getByPlaceholderText('npr. BEO742'), { target: { value: 'XYZ789' } });
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  const [url, options] = request.mock.calls[3];
  const body = JSON.parse(options.body);
  expect(body.commandId).not.toBe(JSON.parse(request.mock.calls[2][1].body).commandId);
  if (field === 'capacity') expect(body.configuration.playerCapacity).toBe(5);
  if (field === 'duration') expect(body.configuration.roundDurationSeconds).toBe(120);
  if (field === 'categories') expect(body.configuration.columns).not.toContainEqual({ id: 'city', name: 'Grad' });
  if (join) expect(url).toBe('/api/rooms/XYZ789/join');
});

it('dims only the room code example when the input is empty', async () => {
  visit('/join');
  const input = await screen.findByPlaceholderText<HTMLInputElement>('npr. BEO742');
  expect(input.value).toBe('');
  expect(input.classList.contains('placeholder:text-on-surface-variant/45')).toBe(true);
  fireEvent.change(input, { target: { value: 'ABC123' } });
  expect(input.value).toBe('ABC123');
  expect(input.classList.contains('text-on-surface')).toBe(true);
  fireEvent.change(input, { target: { value: '' } });
  expect(input.matches(':placeholder-shown')).toBe(true);
});

it('blocks simultaneous submissions and discards a rejected command', async () => {
  const request = visit('/join/ABC123', new Response(null, { status: 409 }), new Response(null, { status: 409 }));
  const input = await screen.findByPlaceholderText('npr. BEO742');
  act(() => {
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
  });
  await screen.findByRole('alert');
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('Uđi u sobu'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(request.mock.calls[3][1].body).not.toBe(request.mock.calls[2][1].body);
});

it('accepts a new join code edited while a retry is starting', async () => {
  const request = visit('/join/ABC123');
  const input = await screen.findByPlaceholderText('npr. BEO742');
  const next = { ...room, roomCode: 'XYZ789', invitationPath: '/join/XYZ789',
    currentPlayerId: guest.playerId, members: [host, guest] };
  request.mockRejectedValueOnce(new TypeError('connection lost'))
    .mockResolvedValueOnce(Response.json({ code: 'ROOM_FULL' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ snapshot: next, mock: false }));

  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByRole('alert');
  // Both events can reach the form before the pending state disables the input.
  act(() => {
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'XYZ789' } });
  });
  await screen.findByText(/soba je puna/i);
  expect(request.mock.calls[3][1].body).toBe(request.mock.calls[2][1].body);
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Igrač u sobi');
  expect(request.mock.calls[4][0]).toBe('/api/rooms/XYZ789/join');
  expect(request.mock.calls[4][1].body).not.toBe(request.mock.calls[3][1].body);
});

it.each(['network', 408, 503])('retries only the room read after creation recovery and a %s failure', async failure => {
  const request = visit('/create');
  const create = await screen.findByText('Napravi sobu');
  request.mockRejectedValueOnce(new TypeError('lost acknowledgement'))
    .mockResolvedValueOnce(Response.json({ snapshot: room, mock: false }));
  if (typeof failure === 'number') request.mockResolvedValueOnce(new Response(null, { status: failure }));
  else request.mockRejectedValueOnce(new TypeError('connection lost'));
  request.mockResolvedValueOnce(Response.json({ ...room, stateVersion: 2, members: [host, guest] }));

  fireEvent.click(create);
  await screen.findByRole('alert');
  fireEvent.click(create);
  fireEvent.click(await screen.findByRole('button', { name: 'Pokušaj ponovo' }));
  await screen.findByText('Iva');
  expect(window.location.pathname).toBe('/room/ABC123');
  expect(request.mock.calls.slice(2).map(([path, options]) => [options.method ?? 'GET', path])).toEqual([
    ['POST', '/api/rooms'], ['POST', '/api/rooms'],
    ['GET', '/api/rooms/ABC123'], ['GET', '/api/rooms/ABC123'],
  ]);
});

it.each([403, 404])('does not offer a room read retry after HTTP %i', async status => {
  visit('/room/ABC123', new Response(null, { status }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Pokušaj ponovo' })).toBeNull();
});

it('reuses category identities and sends exactly the visible selection in order', async () => {
  const request = visit('/create');
  await screen.findByText('Napravi sobu');
  const input = screen.getByPlaceholderText(/npr. Reka/);
  const add = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };
  fireEvent.click(screen.getByText('Grad'));
  fireEvent.click(screen.getByText('Država'));
  add('  drŽAVA ');
  add(' grad ');
  add('GRAD');
  add(' Čaj ');
  fireEvent.click(screen.getByText('Čaj'));
  add('c\u030Caj');
  const visible = screen.getAllByRole('button', { pressed: true }).filter(button => button.closest('[role=group][aria-label=Kategorije]'));
  expect(visible.map(button => button.textContent?.replace('check', '').trim()))
    .toEqual(['Grad', 'Država', 'Planina', 'Životinja', 'Biljka', 'Predmet', 'Ime', 'Čaj']);
  request.mockRejectedValueOnce(new TypeError('connection lost'));
  fireEvent.click(screen.getByText('Napravi sobu'));
  await screen.findByRole('alert');
  const { configuration } = JSON.parse(request.mock.calls[2][1].body);
  expect(configuration.columns).toEqual([...catalog[0].columns, { id: expect.stringMatching(/^custom-/), name: 'Čaj' }]);
});

it.each([0, 1])('reselects the unchecked City at index %i after switching languages', async index => {
  const request = visit('/create');
  await screen.findByText('Napravi sobu');
  const input = screen.getByPlaceholderText(/npr. Reka/);
  const add = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByText('Dodaj'));
  };
  add('City');
  fireEvent.click(screen.getByRole('radio', { name: 'English' }));
  const cities = ['City (podrazumevana)', 'City (ručna)'].map(name => screen.getByRole('button', { name }));
  fireEvent.click(cities[index]);
  expect(cities[index].getAttribute('aria-pressed')).toBe('false');
  add('  CITY  ');
  expect(['City (podrazumevana)', 'City (ručna)'].map(name => screen.getByRole('button', { name }).getAttribute('aria-pressed')))
    .toEqual(['true', 'true']);
  expect(screen.queryByRole('button', { name: 'CITY' })).toBeNull();

  request.mockRejectedValueOnce(new TypeError('connection lost'));
  fireEvent.click(screen.getByText('Napravi sobu'));
  await screen.findByRole('alert');
  const { configuration } = JSON.parse(request.mock.calls[2][1].body);
  expect(configuration.columns).toEqual([...catalog[1].columns, { id: expect.stringMatching(/^custom-/), name: 'City' }]);
});

it('keeps selections, draft and custom IDs across game language changes', async () => {
  const request = visit('/create');
  await screen.findByText('Napravi sobu');
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Srpski' }).checked).toBe(true);
  fireEvent.click(screen.getByText('Država'));
  const input = screen.getByPlaceholderText<HTMLInputElement>(/npr. Reka/);
  for (const value of ['Reka', 'City']) {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByText('Dodaj'));
  }
  fireEvent.change(input, { target: { value: 'Nacrt' } });
  const english = screen.getByRole('radio', { name: 'English' });
  fireEvent.click(english);
  expect(screen.getByText('A–Z · 26 slova')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'City (podrazumevana)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'City (ručna)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Country' }).getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('radio', { name: 'Srpski' }));
  expect(screen.getByText('A–Ž · 30 slova')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Država' }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('Grad')).toBeTruthy();
  expect(screen.getByText('Reka')).toBeTruthy();
  expect(input.value).toBe('Nacrt');
  fireEvent.click(english);
  request.mockRejectedValueOnce(new TypeError('connection lost'));
  fireEvent.click(screen.getByText('Napravi sobu'));
  await screen.findByRole('alert');
  const { configuration } = JSON.parse(request.mock.calls[2][1].body);
  expect(configuration.gameLanguage).toBe('en');
  expect(configuration.columns.map((c: { name: string }) => c.name))
    .toEqual(['City', 'Mountain', 'Animal', 'Plant', 'Object', 'Name', 'Reka', 'City']);
  expect(configuration.columns[0].id).toBe('city');
  expect(configuration.columns.at(-1).id).toMatch(/^custom-/);
});

it('follows the interface until the host explicitly chooses a game language', async () => {
  try {
    await setLanguage('en');
    visit('/create');
    const en = await screen.findByRole<HTMLInputElement>('radio', { name: 'English' });
    expect(en.checked).toBe(true);
    await act(() => setLanguage('sr-Latn'));
    expect(en.checked).toBe(false);
    fireEvent.click(en);
    await act(() => setLanguage('en'));
    await act(() => setLanguage('sr-Latn'));
    expect(en.checked).toBe(true);
    expect(screen.getByText('City')).toBeTruthy();
  } finally {
    await act(() => setLanguage(null));
  }
});

it('shows English room rules and columns to a guest in the Serbian interface', async () => {
  visit('/room/ABC123', Response.json({ ...room, currentPlayerId: 'm2', members: [host, guest],
    configuration: { ...room.configuration, gameLanguage: 'en', alphabet: catalog[1].alphabet,
      columns: [{ id: 'city', name: 'City' }, { id: 'custom-river', name: 'Reka' }] } }));
  await screen.findByText('Igrač u sobi');
  expect(screen.getByText('A–Z · 26 slova')).toBeTruthy();
  expect(screen.getByText('City')).toBeTruthy();
  expect(screen.getByText('Reka')).toBeTruthy();
  expect(screen.queryByText('Grad')).toBeNull();
});

const collisionColumns = [{ id: 'city', name: 'City' }, { id: 'custom-city', name: 'city' }, { id: 'country', name: 'Country' }];
const collisionLabels = ['City (podrazumevana)', 'city (ručna)'];
const collisionConfiguration = { ...room.configuration, gameLanguage: 'en', alphabet: catalog[1].alphabet, columns: collisionColumns };

it('disambiguates City buttons in the chosen game language without changing the original values', async () => {
  const request = visit('/create');
  await screen.findByText('Napravi sobu');
  const input = screen.getByPlaceholderText(/npr. Reka/);
  fireEvent.change(input, { target: { value: 'city' } });
  fireEvent.click(screen.getByText('Dodaj'));
  fireEvent.click(screen.getByRole('radio', { name: 'English' }));
  expect(collisionLabels.map(name => screen.getByRole('button', { name }).getAttribute('aria-pressed')))
    .toEqual(['true', 'true']);
  expect(screen.getByRole('button', { name: 'Country' })).toBeTruthy();
  await act(() => setLanguage('en'));
  try {
    expect(screen.getByRole('button', { name: 'City (default)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'city (custom)' })).toBeTruthy();
    request.mockRejectedValueOnce(new TypeError('connection lost'));
    fireEvent.click(screen.getByRole('button', { name: /Create a room/ }));
    await screen.findByRole('alert');
    const { configuration } = JSON.parse(request.mock.calls[2][1].body);
    expect(configuration.columns).toEqual([...catalog[1].columns, { id: expect.stringMatching(/^custom-/), name: 'city' }]);
  } finally {
    await act(() => setLanguage(null));
  }
});

it('shows distinct localized City names in the lobby without changing the room language', async () => {
  visit('/room/ABC123', Response.json({ ...room, currentPlayerId: 'm2', members: [host, guest], configuration: collisionConfiguration }));
  await screen.findByText(collisionLabels[0]);
  expect(screen.getByText(collisionLabels[1])).toBeTruthy();
  expect(screen.getByText('Country')).toBeTruthy();
  await act(() => setLanguage('en'));
  try {
    expect(screen.getByText('City (default)')).toBeTruthy();
    expect(screen.getByText('city (custom)')).toBeTruthy();
    expect(screen.getByText('Country')).toBeTruthy();
    expect(screen.queryByText('Grad')).toBeNull();
  } finally {
    await act(() => setLanguage(null));
  }
});

it('keeps disambiguated input labels and saves each answer by its own category ID', async () => {
  const request = visit('/room/ABC123', Response.json({ ...active, configuration: collisionConfiguration,
    round: { ...round, endsAt: new Date(Date.now() + 90000).toISOString(), myAnswers: [
      { columnId: 'city', answer: 'Atina' }, { columnId: 'custom-city', answer: 'Apatin' },
    ] } }));
  const first = await screen.findByRole<HTMLInputElement>('textbox', { name: /^City \(podrazumevana\)/ });
  const second = screen.getByRole<HTMLInputElement>('textbox', { name: /^city \(ručna\)/ });
  expect(first.value).toBe('Atina');
  expect(second.value).toBe('Apatin');
  expect(screen.getByRole('textbox', { name: /^Country/ })).toBeTruthy();
  expect(screen.getByText('Country')).toBeTruthy();
  const respond = (url: string, init: RequestInit) => Promise.resolve(Response.json({
    ...JSON.parse(String(init.body)), mock: false, roomCode: room.roomCode, roundId: round.roundId,
    columnId: url.split('/').at(-1),
  }));
  request.mockImplementationOnce(respond);
  fireEvent.change(first, { target: { value: 'Ada' } });
  await waitFor(() => expect(first.closest('label')?.textContent).toContain('Sačuvano'));
  request.mockImplementationOnce(respond);
  fireEvent.change(second, { target: { value: 'Aleksinac' } });
  await waitFor(() => expect(second.closest('label')?.textContent).toContain('Sačuvano'));
  expect(request.mock.calls.filter(([url]) => url.includes('/answers/')).map(([url, init]) =>
    [url.split('/').at(-1), JSON.parse(init.body).answer])).toEqual([['city', 'Ada'], ['custom-city', 'Aleksinac']]);
});

it.each([0, 1])('shows the right review heading and votes for the selected City category %i', async index => {
  const column = collisionColumns[index];
  const snapshot = { ...active, phase: 'reviewing', configuration: collisionConfiguration,
    round: { ...round, activeColumnId: column.id, review: { column, endsAt: new Date(Date.now() + 20000).toISOString(),
      answers: [
        { answerId: 'own-answer', authorId: 'm1', authorNickname: 'Ana', text: 'Atina', canVote: false, myVote: null },
        { answerId: 'guest-answer', authorId: 'm2', authorNickname: 'Iva', text: 'Apatin', canVote: true, myVote: null },
      ] } } };
  const request = visit('/room/ABC123', Response.json(snapshot));
  await screen.findByRole('heading', { name: collisionLabels[index] });
  expect(screen.getByRole('progressbar', { name: collisionLabels[index] }).getAttribute('aria-valuenow')).toBe(String(index + 1));
  request.mockImplementationOnce(async (_url, init) => Response.json({ ...JSON.parse(init.body),
    roomCode: room.roomCode, roundId: round.roundId, voterId: host.playerId, answerId: 'guest-answer', mock: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Prihvati' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati' }).getAttribute('aria-pressed')).toBe('true'));
  expect(request.mock.calls[3][0]).toContain('/reviews/guest-answer/votes');
  expect(JSON.parse(request.mock.calls[3][1].body)).toMatchObject({ columnId: column.id, accepted: true });
});

it('shows scored answers under the distinct City labels and preserves original result order', async () => {
  const shared = { reason: 'unique', rejectionVotes: 0, eligibleVoters: 1 };
  const cells = [
    { ...shared, columnId: 'city', answer: 'Atina', points: 10 },
    { ...shared, columnId: 'custom-city', answer: 'Apatin', points: 0, reason: 'rejected', rejectionVotes: 1 },
    { ...shared, columnId: 'country', answer: 'Austrija', points: 10 },
  ];
  visit('/room/ABC123', Response.json({ ...active, phase: 'results', configuration: collisionConfiguration,
    round: { ...round, results: { mock: false, players: [
      { playerId: 'm1', nickname: 'Ana', total: 20, rank: 1, cells },
      { playerId: 'm2', nickname: 'Iva', total: 0, rank: 2, cells: [] },
    ] } } }));
  const first = (await screen.findByText(collisionLabels[0])).closest('article')!;
  const second = screen.getByText(collisionLabels[1]).closest('article')!;
  const third = screen.getByText('Country').closest('article')!;
  expect(first.textContent).toContain('Atina');
  expect(first.textContent).toContain('10 bodova');
  expect(second.textContent).toContain('Apatin');
  expect(second.textContent).toContain('0 bodova');
  expect(third.textContent).toContain('Austrija');
  expect(first.nextElementSibling).toBe(second);
  expect(second.nextElementSibling).toBe(third);
});

it('creates a room with ordered categories and uses the membership ID for host controls', async () => {
  const request = visit('/create', Response.json({ snapshot: room, mock: false }));
  // Flush the initial session and mutation subscriptions before the immediate mock response.
  await act(async () => {});
  fireEvent.click(await screen.findByText('Napravi sobu'));
  await screen.findByText('Domaćin sobe');
  expect(window.location.pathname).toBe('/room/ABC123');
  const [path, options] = request.mock.calls[2];
  expect(path).toBe('/api/rooms');
  expect(options.credentials).toBe('include');
  const body = JSON.parse(options.body);
  expect(body.commandId).toBeTruthy();
  expect(body.configuration.columns.slice(0, 2)).toEqual([{ id: 'city', name: 'Grad' }, { id: 'country', name: 'Država' }]);
  expect(body.configuration).toMatchObject({ playerCapacity: 4, roundDurationSeconds: 90, gameLanguage: 'sr-Latn' });
  expect(screen.getByRole('button', { name: 'Pokreni rundu' }).hasAttribute('disabled')).toBe(true);
});

it('joins with a normalized invitation code and shows the personalized lobby', async () => {
  const snapshot = { ...room, currentPlayerId: 'm2', members: [host, guest] };
  const request = visit('/join/abc123', Response.json({ snapshot, mock: false }));
  // Flush the initial session and mutation subscriptions before the immediate mock response.
  await act(async () => {});
  fireEvent.click(await screen.findByText('Uđi u sobu'));
  await screen.findByText('Igrač u sobi');
  expect(screen.getByRole('banner').textContent).toContain('Iva');
  expect(screen.getByRole('banner').querySelector('a')).toBeNull();
  expect(screen.getByText('Ti').parentElement?.textContent).toContain('Iva');
  expect(request.mock.calls[2][0]).toBe('/api/rooms/ABC123/join');
  expect(screen.queryByText('Pokreni rundu')).toBeNull();
});

it('reloads membership using only GET and copies an absolute invitation link', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const request = visit('/room/ABC123', Response.json(room));
  fireEvent.click(await screen.findByText('Kopiraj link'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(window.location.origin + '/join/ABC123'));
  expect(request.mock.calls[2][0]).toBe('/api/rooms/ABC123');
  expect(request.mock.calls[2][1].method ?? 'GET').toBe('GET');
});

it.each([
  ['ABC123', 'XYZ789'],
  ['ZEPAKOTIVA', 'XYZ789'],
  ['ABC123', 'MAKATOVILA'],
  ['ZEPAKOTIVA', 'MAKATOVILA'],
])('recovers %s and explicitly returns to invitation %s without leaving or retrying automatically', async (current, target) => {
  const snapshot = { ...room, roomCode: current, invitationPath: '/join/' + current };
  const request = visit('/join/' + target, Response.json({
    code: 'ACTIVE_ROOM_MEMBERSHIP', error: 'Private server wording.', currentRoomCode: current,
  }, { status: 409 }), Response.json(snapshot));
  await act(async () => {});
  fireEvent.click(await screen.findByText('Uđi u sobu'));
  const recovery = await screen.findByRole('button', { name: 'Vrati se u prethodnu sobu' });
  expect(screen.getByDisplayValue(target)).toBeTruthy();
  expect(screen.queryByText(/Private server wording/i)).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(recovery);
  await screen.findByText('Domaćin sobe');
  expect(window.location.pathname).toBe('/room/' + current);
  expect(request.mock.calls[3][0]).toBe('/api/rooms/' + current);
  expect(request.mock.calls[3][1].method ?? 'GET').toBe('GET');
  fireEvent.click(screen.getByRole('button', { name: 'Nazad na početnu stranicu' }));
  request.mockResolvedValueOnce(Response.json({ left: true, mock: false }));
  fireEvent.click(screen.getByText('Potvrdi'));
  await screen.findByDisplayValue(target);
  expect(window.location.pathname).toBe('/join/' + target);
  expect(request.mock.calls[4][0]).toBe('/api/rooms/' + current + '/leave');
  expect(request.mock.calls.filter(([path, options]) => path.startsWith('/api/rooms/') && options?.method === 'POST')
    .map(([path]) => path)).toEqual(['/api/rooms/' + target + '/join', '/api/rooms/' + current + '/leave']);
});

it('ignores a membership recovery code that is not a valid room code', async () => {
  const request = visit('/join/XYZ789', Response.json({
    code: 'ACTIVE_ROOM_MEMBERSHIP', currentRoomCode: '../bad',
  }, { status: 409 }));
  await act(async () => {});
  fireEvent.click(await screen.findByText('Uđi u sobu'));
  expect((await screen.findByRole('alert')).textContent).toContain('Već si u drugoj sobi');
  expect(screen.queryByRole('button', { name: 'Vrati se u prethodnu sobu' })).toBeNull();
  expect(window.location.pathname).toBe('/join/XYZ789');
  expect(request).toHaveBeenCalledTimes(3);
});

it('shows a localized room conflict on creation and permits return in the same session', async () => {
  const request = visit('/create', Response.json({
    code: 'ACTIVE_ROOM_MEMBERSHIP', currentRoomCode: 'ABC123',
  }, { status: 409 }), Response.json(room));
  await act(async () => {});
  fireEvent.click(await screen.findByText('Napravi sobu'));
  fireEvent.click(await screen.findByRole('button', { name: 'Vrati se u prethodnu sobu' }));
  await screen.findByText('Domaćin sobe');
  expect(request.mock.calls[3][0]).toBe('/api/rooms/ABC123');
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([
  ['ROOM_CLOSED', 'Ova soba je zatvorena.'],
  ['ROOM_FINISHED', 'Ova igra je završena.'],
])('explains the room admission conflict %s', async (code, message) => {
  visit('/join/XYZ789', Response.json({ code }, { status: 409 }));
  await act(async () => {});
  fireEvent.click(await screen.findByText('Uđi u sobu'));
  expect((await screen.findByRole('alert')).textContent).toContain(message);
  expect(screen.queryByRole('button', { name: 'Vrati se u prethodnu sobu' })).toBeNull();
});

it('rejects malformed codes locally and shows a full room error', async () => {
  const request = visit('/join', Response.json({ error: 'The room is full.' }, { status: 409 }));
  const input = await screen.findByPlaceholderText('npr. BEO742');
  fireEvent.change(input, { target: { value: 'a/b' } });
  fireEvent.click(screen.getByText('Uđi u sobu'));
  await screen.findByText(/šest/i);
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.change(input, { target: { value: 'ABC123' } });
  fireEvent.click(screen.getByText('Uđi u sobu'));
  await screen.findByText(/soba je puna/i);
});

it('shows a localized retry delay without clearing the room code or exposing server text', async () => {
  const request = visit('/join');
  const input = await screen.findByPlaceholderText('npr. BEO742');
  request.mockResolvedValueOnce(Response.json(
    { code: 'RATE_LIMITED', error: 'Private server wording.' },
    { status: 429, headers: { 'Retry-After': '12' } },
  ));
  fireEvent.change(input, { target: { value: 'ABC123' } });
  fireEvent.click(screen.getByText('Uđi u sobu'));
  await screen.findByText(/12 sekundi/i);
  expect(screen.getByDisplayValue('ABC123')).toBe(input);
  expect(screen.queryByText(/Private server wording/i)).toBeNull();
});

it('blocks access on expiry while keeping the intended room route', async () => {
  visit('/room/ABC123', new Response(null, { status: 401 }));
  await screen.findByText(/sesija je istekla/i);
  expect(window.location.pathname).toBe('/room/ABC123');
  expect(screen.queryByText('Čekaonica')).toBeNull();
});

it('does not render a mock room as real membership', async () => {
  visit('/room/ABC123', Response.json({ ...room, mock: true }));
  await screen.findByText(/neispravne podatke/i);
  expect(screen.queryByText('Čekaonica')).toBeNull();
});

it('refreshes on a newer event and never rolls membership back', async () => {
  const newer = { ...room, stateVersion: 2, members: [host, guest] };
  const request = visit('/room/ABC123', Response.json(room), Response.json(newer), Response.json(room));
  await screen.findByText('Čekaonica');
  const [code, id, refresh] = vi.mocked(watchRoom).mock.calls[0];
  expect([code, id]).toEqual(['ABC123', 'r1']);
  await act(async () => { refresh(2); });
  await screen.findByText('Iva');
  await act(async () => { refresh(2); });
  expect(request).toHaveBeenCalledTimes(4);
  await act(async () => { refresh(); });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  expect(screen.getByText('Iva')).toBeTruthy();
});

const round = {
  roundId: 'round-1', number: 1, letter: 'A', endsAt: new Date(Date.now() + 90000).toISOString(),
  myAnswers: [], submittedAt: null, review: null,
};
const active = { ...room, phase: 'answering', stateVersion: 3, members: [host, guest], round };
const receipt = { roundId: round.roundId, roomCode: room.roomCode, stateVersion: 4, submitted: true,
  submittedAt: new Date().toISOString(), phase: 'answering', mock: false };

it('shows a shared preview with host-only confirmation and no answer inputs', async () => {
  visit('/room/ABC123', Response.json({ ...active, phase: 'preview', round: {
    ...round, myAnswers: null, canRedraw: true,
  } }));
  await screen.findByRole('button', { name: 'Potvrdi slovo' });
  expect(screen.getByRole('button', { name: 'Izvuci drugo slovo' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('changes language during a round without restarting the room or losing the unsent answer', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  const answer = await screen.findByRole('textbox');
  const subscriptions = vi.mocked(watchRoom).mock.calls.length;
  const requests = request.mock.calls.length;
  try {
    fireEvent.change(answer, { target: { value: 'Atina' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Jezik' }));
    fireEvent.click(screen.getByRole('option', { name: 'English' }));
    expect(screen.getByRole('heading', { name: 'Round letter' })).toBeTruthy();
    expect(screen.getByDisplayValue('Atina')).toBe(answer);
    expect(screen.getByText('Grad')).toBeTruthy();
    expect(window.location.pathname).toBe('/room/ABC123');
    expect(watchRoom).toHaveBeenCalledTimes(subscriptions);
    expect(request).toHaveBeenCalledTimes(requests);
  } finally {
    cleanup();
    await setLanguage(null);
  }
});

it('requires a successful read after an error even if cached data matches the event', async () => {
  const request = visit('/room/ABC123', Response.json(room));
  await screen.findByText('Čekaonica');
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(room));
  await act(async () => { expect(await refresh()).toBe(false); });
  await act(async () => { expect(await refresh(room.stateVersion)).toBe(true); });
  expect(request).toHaveBeenCalledTimes(5);
});

it('preserves a pending submission when another player triggers a room refresh', async () => {
  const hub = new HubConnectionBuilder().withUrl('http://localhost/hubs/game').build();
  vi.spyOn(hub, 'state', 'get').mockReturnValue(HubConnectionState.Connected);
  vi.spyOn(hub, 'invoke').mockResolvedValue({ subscribed: true });
  vi.spyOn(hub, 'stop').mockResolvedValue();
  const on = vi.spyOn(hub, 'on');
  vi.spyOn(HubConnectionBuilder.prototype, 'build').mockReturnValue(hub);
  const real = await vi.importActual<typeof import('./realtime/watchRoom')>('./realtime/watchRoom');
  vi.mocked(watchRoom).mockImplementationOnce(real.watchRoom);
  const request = visit('/room/ABC123', Response.json(active), Response.json(active));
  const button = await screen.findByRole('button', { name: 'Završi moj unos' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  let finishSave!: (response: Response) => void;
  let finishRead!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { finishSave = resolve; }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { finishRead = resolve; }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Atina' } });
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  const edit = JSON.parse(request.mock.calls[4][1].body);
  const changed = on.mock.calls.find(([event]) => event === 'AnswersSubmitted')![1];
  act(() => changed({ roomId: 'r1', roomVersion: 4 }));
  await act(async () => { finishRead(Response.json({ ...active, stateVersion: 4 })); });
  request.mockImplementationOnce(async (_url, init) => Response.json({ ...receipt, commandId: JSON.parse(init.body).commandId }))
    .mockResolvedValueOnce(Response.json({ ...active, stateVersion: 5, round: { ...round, submittedAt: receipt.submittedAt } }));
  finishSave(Response.json({ ...edit, roomCode: room.roomCode, roundId: round.roundId, columnId: 'city', mock: false }));
  await waitFor(() => expect(request.mock.calls.filter(([url]) => url.endsWith('/submit'))).toHaveLength(1));
});

const localTime = Date.UTC(2026, 0, 1, 12, 0, 0, 500);
const serverHeaders = (time: number) => ({ headers: { Date: new Date(time).toUTCString() } });

it.each([-120000, 120000])('keeps the room clock through start and invalid reads (offset %i)', async offset => {
  vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime + offset;
  const snapshot = { ...active, round: { ...round, endsAt: new Date(server + 90000) } };
  const request = visit('/room/ABC123',
    Response.json({ ...room, members: [host, guest] }, serverHeaders(server)),
    Response.json({ snapshot, mock: false }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pokreni rundu' }));
  expect((await screen.findByRole('timer')).textContent).toBe('01:30');
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  request.mockResolvedValueOnce(Response.json(snapshot, { headers: { Date: 'invalid' } }));
  await act(async () => { await refresh(); });
  expect(screen.getByRole('timer').textContent).toBe('01:30');
  expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(false);
});

it('ignores stale clock corrections and never transfers them to another room with the same code', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime + 120000;
  const snapshot = { ...active, round: { ...round, endsAt: new Date(server + 60000) } };
  const request = visit('/room/ABC123', Response.json(snapshot, serverHeaders(server)));
  await screen.findByText('01:00');
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  request.mockResolvedValueOnce(Response.json({ ...snapshot, stateVersion: 2 }, serverHeaders(localTime)));
  await act(async () => { await refresh(); });
  expect(screen.getByRole('timer').textContent).toBe('01:00');
  request.mockResolvedValueOnce(Response.json({ ...snapshot, roomId: 'r2', stateVersion: 1 }));
  await act(async () => { await refresh(); });
  await screen.findByText('03:00');
});

it('samples the start response and uses a valid zero offset when the device clock recovers', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime - 120000;
  const snapshot = { ...active, round: { ...round, endsAt: new Date(server + 90000) } };
  const request = visit('/room/ABC123', Response.json({ ...room, members: [host, guest] }),
    Response.json({ snapshot, mock: false }, serverHeaders(server)));
  fireEvent.click(await screen.findByRole('button', { name: 'Pokreni rundu' }));
  expect((await screen.findByRole('timer')).textContent).toBe('01:30');
  now.mockReturnValue(server);
  request.mockResolvedValueOnce(Response.json(snapshot, serverHeaders(server)));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](); });
  await waitFor(() => expect(screen.getByRole('timer').textContent).toBe('01:30'));
});

const delayedStarts = [[-120000, false], [120000, false], [120000, true]] as const;
it.each(delayedStarts)('keeps the newer GET clock after late start (offset %i, tie %s)', async (offset, tied) => {
  if (tied) vi.spyOn(performance, 'now').mockReturnValue(10);
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime + offset;
  const snapshot = { ...active, round: { ...round, endsAt: new Date(server + 90000).toISOString() } };
  const start = Response.json({ snapshot, mock: false }, serverHeaders(server));
  let release!: () => void;
  vi.spyOn(start, 'json').mockImplementation(() => new Promise(resolve => {
    release = () => resolve({ snapshot, mock: false });
  }));
  const request = visit('/room/ABC123', Response.json({ ...room, members: [host, guest] }), start);
  fireEvent.click(await screen.findByRole('button', { name: 'Pokreni rundu' }));
  await waitFor(() => expect(release).toBeDefined());
  now.mockReturnValue(server);
  request.mockResolvedValueOnce(Response.json(snapshot, serverHeaders(server)));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](snapshot.stateVersion); });
  await screen.findByText('01:30');
  await act(async () => { release(); });
  // Flush the queued React Query notification before checking the displayed clock.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(screen.getByRole('timer').textContent).toBe('01:30');
});

it('uses server time for rejoin deadlines and immediately replaces an expired review clock', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime - 120000;
  const members = [host, { ...guest, status: 'disconnected', reconnectDeadline: new Date(server + 27000) }];
  const request = visit('/room/ABC123',
    Response.json({ ...reviewing(0, true, server - 2000), members }, serverHeaders(server)));
  await screen.findByText('Vreme za glasanje je isteklo.');
  expect(screen.getByText(/Iva nema vezu/).textContent).toContain('27 s');
  request.mockResolvedValueOnce(Response.json({ ...reviewing(1, true, server + 15000), members }));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](6); });
  await screen.findByText('Kategorija 2 / 2');
  expect(screen.getByText('00:15')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Prihvati' }).disabled).toBe(false);
});

it('starts a real round and waits for the final save before submitting once', async () => {
  const request = visit('/room/ABC123', Response.json({ ...room, members: [host, guest] }),
    Response.json({ snapshot: active, mock: false }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pokreni rundu' }));
  const input = await screen.findByRole('textbox');
  expect(request.mock.calls[3][0]).toBe('/api/rooms/ABC123/start');
  let finishSave!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { finishSave = resolve; }));
  fireEvent.change(input, { target: { value: 'Atina' } });
  const button = screen.getByRole('button', { name: 'Završi moj unos' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  const [path, options] = request.mock.calls[4];
  expect(path).toBe('/api/rooms/ABC123/rounds/round-1/answers/city');
  expect(options.method).toBe('PUT');
  const edit = JSON.parse(options.body);
  expect(edit.answer).toBe('Atina');
  request.mockImplementationOnce(async (_url, init) => Response.json({ ...receipt, commandId: JSON.parse(init.body).commandId }))
    .mockResolvedValueOnce(Response.json({ ...active, stateVersion: 4, members: [{ ...host, submittedRound: true }, guest],
      round: { ...round, submittedAt: receipt.submittedAt, myAnswers: [{ columnId: 'city', answer: 'Atina', saved: true }] } }));
  finishSave(Response.json({ ...edit, roomCode: room.roomCode, roundId: round.roundId, columnId: 'city', mock: false }));
  await screen.findByText(/Završeno/);
  expect(request.mock.calls[5][0]).toBe('/api/rooms/ABC123/rounds/round-1/submit');
  const submit = JSON.parse(request.mock.calls[5][1].body);
  expect(submit).toEqual({ commandId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(submit.commandId).not.toEqual(edit.commandId);
  expect(input.hasAttribute('disabled')).toBe(true);
  expect(request.mock.calls.filter(([url]) => url.endsWith('/submit'))).toHaveLength(1);
});

it('keeps the guest draft and blocks submission when saving fails', async () => {
  const failures = vi.spyOn(logger, 'warn');
  const request = visit('/room/ABC123', Response.json({ ...active, currentPlayerId: guest.playerId }),
    new Response(null, { status: 500 }));
  const input = await screen.findByRole('textbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: 'Atina' } });
  fireEvent.click(screen.getByText('Završi moj unos'));
  await screen.findByRole('alert');
  expect(input.value).toBe('Atina');
  expect(failures.mock.calls.map(([event]) => event)).toEqual(['round.answer_save_failed']);
  expect(JSON.stringify(failures.mock.calls)).not.toContain('Atina');
  expect(input.disabled).toBe(false);
  expect(request.mock.calls.some(([url]) => url.endsWith('/submit'))).toBe(false);
});

it.each(['save', 'submit'])('checks server state after a %s timeout before repeating any write', async operation => {
  const request = visit('/room/ABC123', Response.json(active));
  const input = await screen.findByRole('textbox') as HTMLInputElement;
  const button = screen.getByText('Završi moj unos');
  let late!: (response: Response) => void;
  const saved = operation === 'save';
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { late = resolve; }))
    .mockResolvedValueOnce(Response.json({ ...active, stateVersion: 4, round: { ...round,
      submittedAt: saved ? null : receipt.submittedAt, myAnswers: [{ columnId: 'city', answer: 'Atina', saved: true }] } }));
  vi.useFakeTimers();
  try {
    if (saved) fireEvent.change(input, { target: { value: 'Atina' } });
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(saved ? 10001 : 15001); });
    expect(request.mock.calls[4]?.[0]).toBe('/api/rooms/ABC123');
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(request).toHaveBeenCalledTimes(5);
    if (saved) expect(input.value).toBe('Atina');
    else expect(input.disabled).toBe(true);
    expect(sessionStorage.getItem('roundDraft')).toBeNull();
    late(Response.json({}));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(request).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
  }
});

it('retains the submission after a failed timeout check and ignores the old receipt in the next round', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  const button = await screen.findByText('Završi moj unos');
  let late!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { late = resolve; }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ ...active, stateVersion: 6,
      round: { ...round, roundId: 'round-2', number: 2, letter: 'B' } }));
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(15001); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const { commandId } = JSON.parse(request.mock.calls[3][1].body);
    expect(sessionStorage.getItem('roundDraft')).toContain(commandId);
    fireEvent.click(screen.getByText('Pokušaj ponovo'));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    late(Response.json({ ...receipt, commandId }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.getByRole('textbox').hasAttribute('disabled')).toBe(false);
    expect(sessionStorage.getItem('roundDraft')).toBeNull();
    expect(request.mock.calls.filter(([url]) => url.endsWith('/submit'))).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it('reuses the submit UUID after an ambiguous network failure', async () => {
  const events = vi.spyOn(logger, 'info');
  const request = visit('/room/ABC123', Response.json(active));
  request.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(await screen.findByText('Završi moj unos'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: /Ponovi predaju/ }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  expect(request.mock.calls[3][1].body).toEqual(request.mock.calls[4][1].body);
  expect(events.mock.calls.filter(([event]) => event === 'round.submit_retry')).toHaveLength(1);
});

it('restores a private vote, locks it and closes review on refresh', async () => {
  const review = { column: { id: 'city', name: 'Grad' }, endsAt: new Date(Date.now() + 20000).toISOString(),
    answers: [
      { answerId: 'm1', authorId: 'm1', authorNickname: 'Ana', text: 'Atina', canVote: false, myVote: null },
      { answerId: 'm2', authorId: 'm2', authorNickname: 'Iva', text: 'Apatin', canVote: true, myVote: false },
    ] };
  const request = visit('/room/ABC123', Response.json({ ...active, phase: 'reviewing',
    round: { ...round, activeColumnId: review.column.id, review } }));
  const reject = await screen.findByRole('button', { name: 'Odbij' });
  expect(reject.getAttribute('aria-pressed')).toBe('true');
  expect(reject).toHaveProperty("disabled", true);
  request.mockResolvedValueOnce(Response.json({ ...active, stateVersion: 4, phase: 'results' }));
  await act(async () => { vi.mocked(watchRoom).mock.calls.at(-1)![2](4); });
  await screen.findByText('Provera je završena');
  expect(screen.queryByText('Prihvati')).toBeNull();
});

it('restores scored answers and joint winners from a results snapshot', async () => {
  const players = [host, guest].map(p => ({ playerId: p.playerId, nickname: p.nickname, total: 5, rank: 1,
    cells: [{ columnId: 'city', answer: 'Atina', points: 5, reason: 'duplicate', rejectionVotes: 0, eligibleVoters: 1 }] }));
  const scored = { ...active, phase: 'results', round: { ...round, results: { players, mock: false } } };
  const request = visit('/room/ABC123', Response.json(scored));
  await screen.findByText('Izjednačeno prvo mesto');
  expect(screen.getAllByText('5 bodova').length).toBe(3);
  expect(screen.getAllByText('Atina').length).toBeGreaterThan(0);
  expect(screen.getByText(/0\/1 odbilo/)).toBeTruthy();
  request.mockImplementationOnce(async (_url, init) => Response.json({ ...JSON.parse(init.body), ready: true,
    roomCode: room.roomCode, roundId: round.roundId, playerId: host.playerId, mock: false }))
    .mockResolvedValueOnce(Response.json({ ...scored, stateVersion: 4, members: [{ ...host, readyForNext: true }, guest] }));
  fireEvent.click(screen.getByRole('button', { name: 'Spreman za sledeću rundu' }));
  await screen.findByText('Iva (čeka)');
  await screen.findByText('Ana ✓');
  expect(request.mock.calls[3][0]).toContain('/rounds/round-1/continue');
  expect(screen.queryByRole('button', { name: 'Spreman za sledeću rundu' })).toBeNull();
});

it('keeps room actions in the header and returns focus after dismissing the desktop options', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  const toggle = await screen.findByRole('button', { name: 'Opcije sobe' });
  expect(toggle.closest('.game-header')).toBeTruthy();
  expect(document.querySelector('aside')).toBeNull();
  expect(screen.queryByText('Za sve igrače')).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Za sve igrače')).toBeTruthy();
  fireEvent.keyDown(screen.getByText('Prekini igru'), { key: 'Escape' });
  expect(document.activeElement).toBe(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  fireEvent.pointerDown(document.body);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText('Prekini igru'));
  expect(screen.getByRole('alertdialog').textContent).toContain('Prekini igru za sve igrače?');
  fireEvent.click(screen.getByText('Odustani'));
  expect(document.activeElement).toBe(toggle);
  expect(request).toHaveBeenCalledTimes(3);
});

it('places both direct host actions after the countdown and confirms them separately', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  const timer = await screen.findByRole('timer');
  const leave = screen.getByRole('button', { name: 'Napusti sobu' });
  const finish = screen.getByRole('button', { name: 'Kraj igre' });
  for (const button of [leave, finish]) {
    expect(timer.closest('.round-info')?.contains(button)).toBe(true);
    expect(timer.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  fireEvent.click(finish);
  expect(screen.getByRole('alertdialog').textContent).toContain('Prekini igru za sve igrače?');
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
  expect(document.activeElement).toBe(finish);
  fireEvent.click(leave);
  expect(screen.getByRole('alertdialog').textContent).toContain('Želiš li da napustiš sobu?');
  fireEvent.click(screen.getByText('Odustani'));
  expect(document.activeElement).toBe(leave);
  expect(request).toHaveBeenCalledTimes(3);
});

it('keeps both layouts leave-only for a guest in English', async () => {
  await setLanguage('en');
  try {
    visit('/room/ABC123', Response.json({ ...active, currentPlayerId: guest.playerId }));
    const toggle = await screen.findByRole('button', { name: 'Room options' });
    expect(screen.getByRole('button', { name: 'Leave room' })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.getAllByRole('button', { name: 'Leave room' })).toHaveLength(2);
    expect(screen.queryByText('End game')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave room' })[0]);
    expect(screen.getByRole('alertdialog').textContent).toContain('Leave this room?');
  } finally {
    await act(() => setLanguage(null));
  }
});

it.each([room, reviewing(), resultsRoom(), { ...active, phase: 'finished', round: null }])(
  'keeps room options available in $phase', async snapshot => {
    visit('/room/ABC123', Response.json(snapshot));
    fireEvent.click(await screen.findByRole('button', { name: 'Opcije sobe' }));
    expect(screen.getAllByRole('button', { name: 'Napusti sobu' }).length).toBeGreaterThan(0);
    expect(!!screen.queryByText('Prekini igru')).toBe(['reviewing', 'results'].includes(snapshot.phase));
  },
);

it('lets the host confirm finishing a live game', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  fireEvent.click(await screen.findByRole('button', { name: 'Opcije sobe' }));
  fireEvent.click(screen.getByText('Prekini igru'));
  expect(request).toHaveBeenCalledTimes(3);
  request.mockResolvedValueOnce(Response.json({ mock: false, finished: true }))
    .mockResolvedValueOnce(Response.json({ ...active, phase: 'finished', stateVersion: 7, round: null }));
  fireEvent.click(screen.getByText('Potvrdi'));
  await screen.findByText('Igra je završena');
  expect(request.mock.calls[3][0]).toContain('/ABC123/finish');
});

function reviewing(index = 0, canVote = true, endsAt = Date.now() + 20000) {
  const columns = [{ id: 'city', name: 'Grad' }, { id: 'country', name: 'Država' }];
  return { ...active, members: [...active.members], phase: 'reviewing', stateVersion: 5 + index,
    configuration: { ...room.configuration, columns },
    round: { ...round, activeColumnId: columns[index].id, review: { column: columns[index], endsAt: new Date(endsAt).toISOString(),
      answers: [
        { answerId: 'm1', authorId: 'm1', authorNickname: 'Ana', text: 'Atina', canVote: true, myVote: null },
        { answerId: 'm2', authorId: 'm2', authorNickname: 'Iva', text: index ? 'Austrija' : 'Apatin', canVote, myVote: null },
      ] } } };
}

it('offers a fresh read instead of answer entry when review data is missing', async () => {
  visit('/room/ABC123', Response.json({ ...active, phase: 'reviewing' }), Response.json(reviewing()));
  expect((await screen.findByRole('alert')).textContent).toContain('Server je vratio neispravne podatke.');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Prihvati')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovo' }));
  await screen.findByRole('button', { name: 'Prihvati' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the waiting screen to a late arrival without review data', async () => {
  visit('/room/ABC123', Response.json({ ...active, phase: 'reviewing', round: { ...round, waitingForNext: true } }));
  await screen.findByText(/Pridružuješ se sledećoj rundi/);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Prihvati')).toBeNull();
});

it('blocks cached answer entry and preserves the draft until a valid refresh', async () => {
  const request = await typeDraft('Ada');
  request.mockResolvedValueOnce(Response.json({ ...active, phase: 'reviewing', stateVersion: 4 }));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](4); });
  await screen.findByRole('alert');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Završi moj unos')).toBeNull();
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
  expect(request).toHaveBeenCalledTimes(4);
  request.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovo' }));
  await screen.findByText(/Server nije dostupan/);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
  request.mockResolvedValueOnce(answering()).mockImplementationOnce(saved);
  fireEvent.click(screen.getByRole('button', { name: 'Pokušaj ponovo' }));
  await screen.findByDisplayValue('Ada');
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  expect(JSON.parse(request.mock.calls[6][1].body).answer).toBe('Ada');
});

function deferVote(request: ReturnType<typeof visit>) {
  let confirmVote!: () => void;
  request.mockImplementationOnce((_url, init) => new Promise(resolve => {
    confirmVote = () => resolve(Response.json({ ...JSON.parse(init.body), roomCode: room.roomCode,
      roundId: round.roundId, voterId: host.playerId, answerId: 'm2', mock: false }));
  }));
  return () => confirmVote();
}

it('blocks cached voting when the refreshed category is inconsistent', async () => {
  const invalid = reviewing(1);
  invalid.round.activeColumnId = 'city';
  const request = visit('/room/ABC123', Response.json(reviewing()));
  const accept = await screen.findByRole('button', { name: 'Prihvati' });
  const confirmVote = deferVote(request);
  request.mockResolvedValueOnce(Response.json(invalid));
  fireEvent.click(accept);
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](6); });
  await screen.findByRole('alert');
  await act(async () => { confirmVote(); });
  expect(request).toHaveBeenCalledTimes(5);
  expect(screen.getByRole('alert').textContent).toContain('Server je vratio neispravne podatke.');
  expect(screen.queryByText('Prihvati')).toBeNull();
  expect(screen.queryByText('Odbij')).toBeNull();
});

function voteReceipt(_url: string, init: { body: string }) {
  return Promise.resolve(Response.json({ ...JSON.parse(init.body), roomCode: room.roomCode,
    roundId: round.roundId, voterId: host.playerId, answerId: guest.playerId, mock: false }));
}

it.each(['Prihvati', 'Odbij'])('keeps %s locked when an earlier read returns the same version', async name => {
  const snapshot = reviewing();
  const request = visit('/room/ABC123', Response.json(snapshot));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name });
  const refresh = vi.mocked(watchRoom).mock.calls.at(-1)![2];
  let finish!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockImplementationOnce(voteReceipt);
  const read = refresh();
  fireEvent.click(button);
  await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
  snapshot.round.review.answers[1].authorNickname = 'Ivana';
  await act(async () => { finish(Response.json(snapshot)); await read; });
  await screen.findByText('Ivana');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(request).toHaveBeenCalledTimes(5);
});

it.each(['network', 'server', 'invalid', '408'])('checks an uncertain decision before retrying it (%s)', async kind => {
  const snapshot = reviewing();
  const request = visit('/room/ABC123', Response.json(snapshot));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Odbij' });
  let finish!: (value: Response) => void;
  if (kind === 'network') request.mockRejectedValueOnce(new TypeError());
  else request.mockResolvedValueOnce(Response.json({}, { status: kind === 'server' ? 503 : kind === '408' ? 408 : 200 }));
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockImplementationOnce(voteReceipt);
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  expect(request.mock.calls[4][0]).toBe('/api/rooms/ABC123');
  expect(button.disabled).toBe(true);
  await act(async () => { finish(Response.json(snapshot)); });
  await screen.findByText('Glas nije potvrđen. Proveri svoj izbor.');
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(request).toHaveBeenCalledTimes(5);
  fireEvent.click(button);
  await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
  expect(request.mock.calls[5][1].body).toBe(request.mock.calls[3][1].body);
});

it('uses a new command when the player changes an unconfirmed vote after verification', async () => {
  const snapshot = reviewing();
  const request = visit('/room/ABC123', Response.json(snapshot), new Response(null, { status: 503 }),
    Response.json(snapshot)).mockImplementationOnce(voteReceipt);
  fireEvent.click(await screen.findByRole('button', { name: 'Odbij' }));
  await screen.findByText('Glas nije potvrđen. Proveri svoj izbor.');
  const accept = screen.getByRole('button', { name: 'Prihvati' });
  fireEvent.click(accept);
  await waitFor(() => expect(accept.getAttribute('aria-pressed')).toBe('true'));
  expect(JSON.parse(request.mock.calls[5][1].body).commandId).not.toBe(JSON.parse(request.mock.calls[3][1].body).commandId);
});

it('keeps an unconfirmed vote locked after a failed check and restores a negative vote on reconnect', async () => {
  const snapshot = reviewing();
  const request = visit('/room/ABC123', Response.json(snapshot), new Response(null, { status: 503 }),
    new Response(null, { status: 503 }));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Odbij' });
  fireEvent.click(button);
  await screen.findByRole('button', { name: 'Pokušaj ponovo' });
  expect(button.disabled).toBe(true);
  const restored = structuredClone(snapshot);
  Object.assign(restored.round.review.answers[1], { myVote: false });
  request.mockResolvedValueOnce(Response.json(restored));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](); });
  await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
  expect(button.disabled).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(request).toHaveBeenCalledTimes(6);
});

it('closes an unconfirmed vote when the deadline passes during verification', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing()), new Response(null, { status: 503 }),
    Response.json(reviewing(0, true, Date.now() - 2000)));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Prihvati' });
  fireEvent.click(button);
  await screen.findByText('Glasanje je zatvoreno.');
  expect(screen.queryByText('Glas nije potvrđen. Proveri svoj izbor.')).toBeNull();
  expect(button.disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(5);
});

it('restores a confirmed vote after a timeout without another command', async () => {
  const snapshot = reviewing(0, true, Date.now() + 60000);
  const request = visit('/room/ABC123', Response.json(snapshot));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Prihvati' });
  Object.assign(snapshot.round.review.answers[1], { myVote: true });
  request.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(Response.json(snapshot));
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(request).toHaveBeenCalledTimes(5);
  } finally {
    vi.useRealTimers();
  }
});

it('does not unlock an unconfirmed vote when another receipt arrives after a failed check', async () => {
  const snapshot = reviewing();
  snapshot.members.push({ ...guest, playerId: 'm3', nickname: 'Mia' });
  const answers = snapshot.round.review.answers;
  answers.push({ ...answers[1], authorId: 'm3', answerId: 'm3', authorNickname: 'Mia', text: 'Ada' });
  const request = visit('/room/ABC123', Response.json(snapshot));
  const [first, second] = await screen.findAllByRole<HTMLButtonElement>('button', { name: 'Prihvati' });
  let confirm!: () => void;
  request.mockImplementationOnce((url, init) => new Promise(resolve => {
    confirm = () => resolve(voteReceipt(url, init));
  })).mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockReturnValueOnce(new Promise(() => {}));
  fireEvent.click(first);
  fireEvent.click(second);
  await screen.findByRole('button', { name: 'Pokušaj ponovo' });
  await act(async () => { confirm(); });
  await waitFor(() => expect(first.getAttribute('aria-pressed')).toBe('true'));
  expect(second.disabled).toBe(true);
});

it('checks again after overlapping vote timeouts and stays locked through the final read', async () => {
  const snapshot = reviewing(0, true, Date.now() + 60000);
  snapshot.members.push({ ...guest, playerId: 'm3', nickname: 'Mia' });
  const answers = snapshot.round.review.answers;
  answers.push({ ...answers[1], authorId: 'm3', answerId: 'm3', authorNickname: 'Mia', text: 'Ada' });
  const request = visit('/room/ABC123', Response.json(snapshot));
  const buttons = await screen.findAllByRole('button', { name: 'Prihvati' }) as HTMLButtonElement[];
  const [first, second] = buttons.filter(button => !button.disabled);
  let finishFirst!: (value: Response) => void;
  let finishSecond!: (value: Response) => void;
  request.mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise(() => {}))
    .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));
  vi.useFakeTimers();
  try {
    fireEvent.click(first);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    fireEvent.click(second);
    await act(async () => { await vi.advanceTimersByTimeAsync(9500); });
    expect(request).toHaveBeenCalledTimes(6);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await act(async () => { finishFirst(Response.json(snapshot)); });
    expect(request).toHaveBeenCalledTimes(7);
    expect(first.disabled && second.disabled).toBe(true);
    await act(async () => { finishSecond(Response.json(snapshot)); });
    expect(first.disabled || second.disabled).toBe(false);
    request.mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(second);
    fireEvent.click(first);
    const ids = [3, 4, 7, 8].map(index => JSON.parse(request.mock.calls[index][1].body).commandId);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids.slice(2)).toEqual([ids[1], ids[0]]);
  } finally {
    vi.useRealTimers();
  }
});

it('renders configured review progress, avatars and neutral ineligible votes without host controls', async () => {
  visit('/room/ABC123', Response.json(reviewing(1, false)));
  await screen.findByText('Kategorija 2 / 2');
  expect(screen.getByText('Glasanje (15s)')).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByAltText('Ana avatar')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Rezultati' })).toBeNull();
  const buttons = screen.getAllByRole('button').filter(button => button.hasAttribute('aria-pressed')) as HTMLButtonElement[];
  expect(buttons).toHaveLength(2);
  expect(buttons.every(b => b.disabled && b.getAttribute('aria-pressed') === 'false')).toBe(true);
});

it('uses server time and locks votes even when the local clock is behind', async () => {
  const server = Date.now() + 120000;
  visit('/room/ABC123', Response.json(reviewing(0, true, server - 2000),
    { headers: { Date: new Date(server).toUTCString() } }));
  await screen.findByText('Vreme za glasanje je isteklo.');
  expect((screen.getByRole('button', { name: 'Prihvati' }) as HTMLButtonElement).disabled).toBe(true);
});

it('polls after the deadline when no SignalR event arrives', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing(0, true, Date.now() - 1000)),
    Response.json(reviewing(1)));
  await screen.findByText('Vreme za glasanje je isteklo.');
  await screen.findByText('Kategorija 2 / 2', {}, { timeout: 4000 });
  expect(screen.queryByText('Vreme za glasanje je isteklo.')).toBeNull();
  expect(request.mock.calls[3][0]).toBe('/api/rooms/ABC123');
});

it('discards an uncertain vote when verification finds an expired session', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing()), new Response(null, { status: 503 }),
    new Response(null, { status: 401 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prihvati' }));
  await screen.findByText(/sesija je istekla/i);
  expect(screen.queryByText('Apatin')).toBeNull();
  expect(request).toHaveBeenCalledTimes(5);
});

it('ignores a late vote failure after another tab takes over', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing()));
  let finish!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Prihvati' }));
  act(() => vi.mocked(watchRoom).mock.calls.at(-1)![3]('replaced'));
  await act(async () => { finish(new Response(null, { status: 401 })); });
  expect(screen.queryByText('Apatin')).toBeNull();
  expect(screen.queryByText(/sesija je istekla/i)).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

it('ignores a late receipt for the previous column and prevents duplicate votes', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing()));
  const accept = await screen.findByRole('button', { name: 'Prihvati' });
  const finish = deferVote(request);
  fireEvent.click(accept);
  fireEvent.click(accept);
  expect(request).toHaveBeenCalledTimes(4);
  request.mockResolvedValueOnce(Response.json(reviewing(1)));
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](6); });
  await screen.findByText('Austrija');
  await act(async () => { finish(); });
  expect(screen.getByRole('button', { name: 'Prihvati' }).getAttribute('aria-pressed')).toBe('false');
});

it('restores a private decision on reconnect after a rejected vote', async () => {
  const confirmed = reviewing();
  const request = visit('/room/ABC123', Response.json(confirmed), new Response(null, { status: 409 }),
    Response.json(confirmed));
  fireEvent.click(await screen.findByRole('button', { name: 'Odbij' }));
  await screen.findByText('Glas nije potvrđen. Proveri svoj izbor.');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  const [, , refresh, status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  act(() => status('offline'));
  await screen.findByText('Obnavljamo vezu…');
  act(() => status('synchronizing'));
  await screen.findByText('Osvežavamo stanje igre…');
  const accept = screen.getByRole<HTMLButtonElement>('button', { name: 'Prihvati' });
  expect(accept.disabled).toBe(true);
  fireEvent.click(accept);
  expect(request).toHaveBeenCalledTimes(5);
  const restored = JSON.parse(JSON.stringify(confirmed));
  restored.round.review.answers[1].myVote = true;
  request.mockResolvedValueOnce(Response.json(restored));
  await act(async () => { await refresh(); status('online'); });
  expect(accept.disabled).toBe(true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Prihvati' }).getAttribute('aria-pressed')).toBe('true'));
  expect(screen.queryByRole('alert')).toBeNull();
});

function resultsRoom(ready = false) {
  const columns = [{ id: 'city', name: 'Grad' }, { id: 'country', name: 'Država' }];
  const cell = { columnId: 'city', answer: 'Atina', points: 10, reason: 'unique', rejectionVotes: 0, eligibleVoters: 1 };
  const empty = { ...cell, columnId: 'country', answer: '', reason: 'empty', points: 0 };
  const players = [
    { playerId: 'm1', nickname: 'Ana', total: 10, rank: 1, cells: [cell, { ...empty, example: 'Austrija' }] },
    { playerId: 'm2', nickname: 'Iva', total: 0, rank: 2,
      cells: [{ ...cell, answer: 'Apatin', reason: 'rejected', rejectionVotes: 1, points: 0 }, { ...empty, example: null }] },
  ];
  return { ...active, phase: 'results', configuration: { ...room.configuration, columns },
    members: [{ ...host, readyForNext: ready }, guest], round: { ...round, results: { players, mock: false } } };
}


it('shows cumulative standings separately in results and after a finished room reload', async () => {
  const standings = [
    { playerId: 'm2', nickname: 'Iva', total: 35, rank: 1 },
    { playerId: 'm1', nickname: 'Ana', total: 20, rank: 2 },
  ];
  const snapshot = resultsRoom();
  const request = visit('/room/ABC123', Response.json({ ...snapshot, standings }));
  await screen.findByText('Ukupan poredak partije');
  expect(screen.getByText('Poredak u rundi')).toBeTruthy();
  expect(screen.getByText('35 bodova')).toBeTruthy();
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  request.mockResolvedValueOnce(Response.json({ ...snapshot, standings, phase: 'finished', round: null, stateVersion: snapshot.stateVersion + 1 }));
  await act(async () => { await refresh(); });
  await screen.findByText('Igra je završena');
  expect(screen.getByText('Ukupan poredak partije')).toBeTruthy();
  expect(screen.getByText('35 bodova')).toBeTruthy();
  expect(screen.queryByText('Poredak u rundi')).toBeNull();
});

it('keeps the final cumulative result after the last preview letter earns the sole-answer bonus', async () => {
  const scored = resultsRoom();
  scored.round.number = 2;
  scored.round.results.players[0].total = 20;
  scored.round.results.players[0].cells[0].points = 20;
  scored.round.results.players[1].cells[0] = {
    ...scored.round.results.players[1].cells[0], answer: '', reason: 'empty', rejectionVotes: 0, points: 0,
  };
  const standings = [
    { playerId: 'm1', nickname: 'Ana', total: 30, rank: 1 },
    { playerId: 'm2', nickname: 'Iva', total: 10, rank: 2 },
  ];
  const resultsSnapshot = { ...scored, standings, stateVersion: 5 };
  const preview = { ...scored, phase: 'preview', stateVersion: 3, standings: null,
    round: { ...round, number: 2, myAnswers: null, canRedraw: false } };
  const request = visit('/room/ABC123', Response.json(preview));
  await screen.findByRole('button', { name: 'Potvrdi slovo' });
  expect(screen.queryByRole('textbox')).toBeNull();
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  request.mockResolvedValueOnce(Response.json(resultsSnapshot));
  await act(async () => { await refresh(5); });
  await screen.findByText('Poredak u rundi');
  expect(screen.getByText('30 bodova')).toBeTruthy();
  request.mockResolvedValueOnce(Response.json({ ...resultsSnapshot, phase: 'finished', round: null, stateVersion: 6 }));
  await act(async () => { await refresh(6); });
  await screen.findByText('Igra je završena');
  expect(screen.getByText('30 bodova')).toBeTruthy();
  expect(screen.queryByText('Poredak u rundi')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Potvrdi slovo' })).toBeNull();
});

it.each(['http', 'signalr', 'missing'] as const)('stops reading cached results after access ends via %s', async source => {
  const request = visit('/room/ABC123', Response.json(resultsRoom()));
  await screen.findByText('Primer za slovo A: Austrija');
  const [, , refresh, status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  vi.useFakeTimers();
  try {
    request.mockImplementation(() => Promise.resolve(new Response(null, { status: source === 'missing' ? 404 : 403 })));
    if (source === 'signalr') {
      // A successful read just before losing the subscription also schedules the results timer.
      request.mockResolvedValueOnce(Response.json(resultsRoom()));
      await act(async () => { await refresh(); await vi.advanceTimersByTimeAsync(5); });
      act(() => status('unavailable'));
    } else {
      await act(async () => { await refresh(); await vi.advanceTimersByTimeAsync(5); });
    }
    const calls = request.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(request).toHaveBeenCalledTimes(calls);
    expect(screen.queryByText('Primer za slovo A: Austrija')).toBeNull();
    const message = screen.getByRole('alert').textContent;
    expect(message).toMatch(source === 'missing' ? /Soba nije pronađena/ : /5 minuta/);
    expect(message).not.toMatch(/pridruži|pomoću koda/i);
    fireEvent.click(screen.getByRole('button', { name: 'Nazad na početnu stranicu' }));
    expect(window.location.pathname).toBe('/');
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the English recovery screen when a delayed snapshot arrives after SignalR denial', async () => {
  await setLanguage('en');
  try {
    const request = visit('/room/ABC123', Response.json(resultsRoom()));
    await screen.findByText('Atina');
    const [, , refresh, status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
    let finish!: (value: Response) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => { void refresh(); });
    act(() => status('unavailable'));
    await act(async () => { finish(Response.json(resultsRoom())); });
    expect(screen.getByRole('alert').textContent).toMatch(/5 minutes/);
    expect(screen.getByRole('button', { name: 'Back to home' })).toBeTruthy();
    expect(screen.queryByText('Atina')).toBeNull();
    expect(request.mock.calls.at(-1)![1].signal.aborted).toBe(true);
  } finally {
    cleanup();
    await setLanguage(null);
  }
});

it('does not suggest joining by code when the initial room read is forbidden', async () => {
  visit('/room/ABC123', new Response(null, { status: 403 }));
  expect((await screen.findByRole('alert')).textContent).not.toMatch(/pridruži|pomoću koda/i);
  expect(screen.getByRole('button', { name: 'Nazad na početnu stranicu' })).toBeTruthy();
});

it('shows the selected player, examples or an unavailable message and actual rejection counts', async () => {
  visit('/room/ABC123', Response.json(resultsRoom(true)));
  await screen.findByText('Primer za slovo A: Austrija');
  expect(screen.getByAltText('Ana avatar')).toBeTruthy();
  expect(screen.getAllByText('10 bodova').length).toBe(2);
  expect(screen.getByText('Jedinstven odgovor', { exact: false })).toBeTruthy();
  expect(screen.queryByText(/prihvatilo/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Spreman za sledeću rundu' })).toBeNull();
  const other = screen.getByRole('button', { name: /Iva/ });
  fireEvent.click(other);
  expect(other.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('Apatin')).toBeTruthy();
  expect(screen.getAllByText('0 bodova').length).toBe(3);
  expect(screen.getByText(/1\/1 odbilo/)).toBeTruthy();
  expect(screen.queryByText(/Primer za slovo/)).toBeNull();
  expect(screen.getByText('Nema proverenog primera za slovo A.')).toBeTruthy();
  await act(() => setLanguage('en'));
  expect(screen.getByText('No verified example is available for A.')).toBeTruthy();
  await act(() => setLanguage('sr-Latn'));
});

it('blocks readiness until the room is synchronized', async () => {
  const request = visit('/room/ABC123', Response.json(resultsRoom()));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Spreman za sledeću rundu' });
  const [, , , status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  for (const phase of ['offline', 'synchronizing'] as const) {
    act(() => status(phase));
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(request.mock.calls.some(([url]) => url.endsWith('/continue'))).toBe(false);
  }
  act(() => status('online'));
  expect(button.disabled).toBe(false);
});

it('locks confirmed readiness even when an older snapshot is returned and resumes on the next event', async () => {
  const data = resultsRoom();
  const request = visit('/room/ABC123', Response.json(data));
  const button = await screen.findByRole('button', { name: 'Spreman za sledeću rundu' });
  request.mockImplementationOnce(async (_, init) => Response.json({ ...JSON.parse(init.body), ready: true,
    roomCode: room.roomCode, roundId: round.roundId, playerId: host.playerId, mock: false }))
    .mockResolvedValueOnce(Response.json(data));
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  await screen.findByText('Ana ✓');
  expect(screen.queryByRole('button', { name: 'Spreman za sledeću rundu' })).toBeNull();
  const [, , refresh, status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  act(() => status('offline'));
  await screen.findByText('Obnavljamo vezu…');
  request.mockResolvedValueOnce(Response.json({ ...active, stateVersion: 5, round: { ...round,
    number: 2, roundId: 'round-2', endsAt: new Date(Date.now() + 90000).toISOString() } }));
  await act(async () => { status('online'); await refresh(5); });
  await screen.findByText('Završi moj unos');
  expect(request.mock.calls.filter(([url]) => url.endsWith('/continue'))).toHaveLength(1);
});

it('retries an unconfirmed readiness command with its original ID', async () => {
  const events = vi.spyOn(logger, 'info');
  const request = visit('/room/ABC123', Response.json(resultsRoom()));
  const button = await screen.findByRole('button', { name: 'Spreman za sledeću rundu' });
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(resultsRoom()));
  fireEvent.click(button);
  await screen.findByRole('alert');
  request.mockImplementationOnce(async (_, init) => Response.json({ ...JSON.parse(init.body), ready: true,
    roomCode: room.roomCode, roundId: round.roundId, playerId: host.playerId, mock: false }))
    .mockResolvedValueOnce(Response.json(resultsRoom(true)));
  fireEvent.click(button);
  await screen.findByText('Ana ✓');
  expect(request.mock.calls[3][1].body).toEqual(request.mock.calls[5][1].body);
  expect(events).toHaveBeenCalledWith('round.confirm_retry');
});

it('preserves the room route on session expiry while confirming readiness', async () => {
  const request = visit('/room/ABC123', Response.json(resultsRoom()), new Response(null, { status: 401 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Spreman za sledeću rundu' }));
  await screen.findByText(/sesija je istekla/i);
  expect(window.location.pathname).toBe('/room/ABC123');
  expect(request).toHaveBeenCalledTimes(4);
});

it('ends the session immediately when a lifecycle command returns 401', async () => {
  const request = visit('/room/ABC123', Response.json(active), new Response(null, { status: 401 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Opcije sobe' }));
  fireEvent.click(screen.getByText('Prekini igru'));
  fireEvent.click(screen.getByText('Potvrdi'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/istekla/i));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

it('retries leaving with the same command ID after losing the receipt', async () => {
  const request = visit('/room/ABC123', Response.json(active));
  fireEvent.click(await screen.findByRole('button', { name: 'Napusti sobu' }));
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(active));
  fireEvent.click(screen.getByText('Potvrdi'));
  await screen.findByRole('alert');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
  request.mockResolvedValueOnce(Response.json({ left: true, mock: false }));
  fireEvent.click(screen.getByText('Potvrdi'));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(request.mock.calls[5][0]).toBe('/api/rooms/ABC123/leave');
  expect(request.mock.calls[5][1].body).toEqual(request.mock.calls[3][1].body);
});

it('blocks creation until the session check completes', async () => {
  const request = visit('/create');
  const create = await screen.findByText('Napravi sobu');
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(create.closest('fieldset')?.disabled).toBe(true);
  await act(async () => { finish(Response.json({
    participant: profile, expiresAt: new Date(Date.now() + 86400000), mock: false,
  })); });
  expect(create.closest('fieldset')?.disabled).toBe(false);
});

it('waits for session validation and then room synchronization before accepting readiness', async () => {
  const request = visit('/room/ABC123', Response.json(resultsRoom()));
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Spreman za sledeću rundu' });
  const [, , , status, wake] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  const resume = vi.fn(() => status('synchronizing'));
  wake!.addEventListener('resume', resume);
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(button.disabled).toBe(true);
  expect(resume).not.toHaveBeenCalled();
  await act(async () => { finish(Response.json({
    participant: profile, expiresAt: new Date(Date.now() + 86400000), mock: false,
  })); });
  expect(resume).toHaveBeenCalledOnce();
  expect(button.disabled).toBe(true);
  act(() => status('online'));
  expect(button.disabled).toBe(false);
});

function answering(answer = '') {
  return Response.json({ ...active, round: { ...round, endsAt: new Date(Date.now() + 90000),
    myAnswers: answer ? [{ columnId: 'city', answer }] : [] } });
}

async function typeDraft(value: string, base = '') {
  const request = visit('/room/ABC123', answering(base));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value } });
  return request;
}

function saved(_url: string, init: RequestInit) {
  return Promise.resolve(Response.json({ ...JSON.parse(String(init.body)), mock: false,
    roomCode: room.roomCode, roundId: round.roundId, columnId: 'city' }));
}

it.each([['Atina', ''], ['', 'Atina']])('recovers an edit before debounce on reload (%s)', async (value, base) => {
  const first = await typeDraft(value, base);
  cleanup();
  expect(first).toHaveBeenCalledTimes(3);
  const request = visit('/room/ABC123', answering(base));
  request.mockImplementationOnce(saved);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe(value);
  expect((await screen.findByRole<HTMLInputElement>('textbox')).value).toBe(value);
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
});

it.each([['ASCII', 'A'], ['Serbian', 'ž'], ['astral (U+20000)', '\u{20000}']])(
  'accepts 100 Unicode scalar values in a real answer field (%s)', async (_label, character) => {
    const request = visit('/room/ABC123', answering());
    const input = await screen.findByRole<HTMLInputElement>('textbox');
    const answer = character.repeat(100);
    expect(input.maxLength < 0 || input.maxLength >= answer.length).toBe(true);
    request.mockImplementationOnce(saved);
    fireEvent.change(input, { target: { value: answer } });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
    expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe(answer);
    await waitFor(() => expect(input.closest('label')?.textContent).toContain('Sačuvano'));
    expect(input.value).toBe(answer);
  });

it('rejects a 101st scalar or an oversized paste without changing an accepted answer or another field', async () => {
  const answer = '\u{20000}'.repeat(100);
  const columns = [...room.configuration.columns, { id: 'country', name: 'Država' }];
  const request = visit('/room/ABC123', Response.json({
    ...active, configuration: { ...room.configuration, columns },
    round: { ...round, myAnswers: [{ columnId: 'city', answer }, { columnId: 'country', answer: 'Austrija' }] },
  }));
  const [city, country] = await screen.findAllByRole<HTMLInputElement>('textbox');
  expect(city.value).toBe(answer);
  fireEvent.input(city, { target: { value: answer + 'A' }, inputType: 'insertText' });
  expect(city.value).toBe(answer);
  expect(city.closest('label')?.textContent).toContain('Odgovor je predugačak.');
  fireEvent.paste(city, { clipboardData: { getData: () => 'ž'.repeat(101) } });
  fireEvent.input(city, { target: { value: 'ž'.repeat(101) }, inputType: 'insertFromPaste' });
  expect(city.value).toBe(answer);
  expect(country.value).toBe('Austrija');
  expect(country.closest('label')?.textContent).toContain('Sačuvano');
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(request).toHaveBeenCalledTimes(3);

  // A valid replacement after a rejected paste still works.
  request.mockImplementationOnce(saved);
  const replacement = 'ž'.repeat(100);
  fireEvent.paste(city, { clipboardData: { getData: () => replacement } });
  fireEvent.input(city, { target: { value: replacement }, inputType: 'insertFromPaste' });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe(replacement);
  await waitFor(() => expect(city.closest('label')?.textContent).not.toContain('Odgovor je predugačak.'));
});

it('defers IME input until the committed 100-scalar value and saves it once', async () => {
  const base = 'A'.repeat(99);
  const request = visit('/room/ABC123', answering(base));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  const committed = base + '\u{20000}';
  fireEvent.compositionStart(input);
  // Intermediate conversion text can temporarily contain more scalars.
  fireEvent.change(input, { target: { value: base + 'zhong' } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(request).toHaveBeenCalledTimes(3);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  request.mockImplementationOnce(saved);
  fireEvent.compositionEnd(input, { target: { value: committed }, data: '\u{20000}' });
  fireEvent.input(input, { target: { value: committed }, inputType: 'insertText' });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe(committed);
  expect(input.value).toBe(committed);
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
});

it('rejects an over-limit IME commit without splitting a surrogate pair or saving an intermediate value', async () => {
  const base = '\u{20000}'.repeat(100);
  const request = visit('/room/ABC123', answering(base));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: base + '\u{20000}' } });
  fireEvent.compositionEnd(input, { target: { value: base + '\u{20000}' }, data: '\u{20000}' });
  fireEvent.input(input, { target: { value: base + '\u{20000}' }, inputType: 'insertText' });
  expect(input.value).toBe(base);
  expect(input.closest('label')?.textContent).toContain('Odgovor je predugačak.');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(request).toHaveBeenCalledTimes(3);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
});

it('restores an unsent 100-astral-character answer intact across reload and reconnection', async () => {
  const answer = '\u{20000}'.repeat(100);
  const first = await typeDraft(answer);
  cleanup();
  expect(first).toHaveBeenCalledTimes(3);
  const request = visit('/room/ABC123', answering());
  request.mockImplementationOnce(saved);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe(answer);
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  expect(input.value).toBe(answer);
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  const [, , refresh, status] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  act(() => status('offline'));
  fireEvent.change(input, { target: { value: answer + 'A' } });
  expect(input.value).toBe(answer);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();

  // The real SignalR reconnect reads the current personalized snapshot before
  // it declares the connection online; reproduce that ordering in the mock.
  act(() => status('synchronizing'));
  request.mockResolvedValueOnce(answering(answer));
  await act(async () => { expect(await refresh()).not.toBe(false); });
  act(() => status('online'));
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe(answer));
  expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it('keeps saved labels on other answers while editing and clearing a field', async () => {
  const columns = [...room.configuration.columns, { id: 'country', name: 'Država' }, { id: 'river', name: 'Reka' }];
  const myAnswers = [{ columnId: 'country', answer: 'Austrija' }, { columnId: 'river', answer: 'Amazon' }];
  const request = visit('/room/ABC123', Response.json({ ...active, configuration: { ...room.configuration, columns },
    round: { ...round, myAnswers } }));
  const [city, country, river] = await screen.findAllByRole('textbox');
  expect(city.closest('label')?.textContent).toContain('Čeka unos');
  expect(country.closest('label')?.textContent).toContain('Sačuvano');
  expect(river.closest('label')?.textContent).toContain('Sačuvano');
  request.mockImplementationOnce(saved);

  fireEvent.change(city, { target: { value: 'A' } });
  fireEvent.change(city, { target: { value: 'Atina' } });
  expect(city.closest('label')?.textContent).toContain('Uneto');
  expect(country.closest('label')?.textContent).toContain('Sačuvano');
  expect(river.closest('label')?.textContent).toContain('Sačuvano');
  await waitFor(() => expect(city.closest('label')?.textContent).toContain('Sačuvano'));

  fireEvent.change(country, { target: { value: '' } });
  expect(country.closest('label')?.textContent).toContain('Čeka unos');
  expect(city.closest('label')?.textContent).toContain('Sačuvano');
  expect(river.closest('label')?.textContent).toContain('Sačuvano');
});

it('recognizes a lost save receipt without sending another write', async () => {
  const first = await typeDraft('Atina');
  first.mockRejectedValueOnce(new Error('offline'));
  await screen.findByRole('alert');
  cleanup();
  const request = visit('/room/ABC123', answering('Atina'));
  await screen.findByRole('textbox');
  expect(request).toHaveBeenCalledTimes(3);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
});

it.each([true, false])('requires a choice for conflicting edits, mine=%s', async mine => {
  await typeDraft('Atina', 'Ada');
  cleanup();
  const request = visit('/room/ABC123', answering('Apatin'));
  const choice = await screen.findByText(mine ? 'Koristi moj odgovor' : 'Koristi odgovor sa servera');
  expect(request).toHaveBeenCalledTimes(3);
  expect(screen.getByText('Završi moj unos').hasAttribute('disabled')).toBe(true);
  request.mockImplementationOnce(saved);
  fireEvent.click(choice);
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  expect(request).toHaveBeenCalledTimes(mine ? 4 : 3);
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe(mine ? 'Atina' : 'Apatin');
});

it('recovers the original submit ID but waits for explicit retry', async () => {
  const first = visit('/room/ABC123', answering());
  first.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(await screen.findByText('Završi moj unos'));
  await screen.findByRole('alert');
  cleanup();
  const next = visit('/room/ABC123', answering());
  const retry = await screen.findByText('Ponovi predaju');
  expect(next).toHaveBeenCalledTimes(3);
  next.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(retry);
  await screen.findByRole('alert');
  expect(next.mock.calls[3][1].body).toBe(first.mock.calls[3][1].body);
});

it('saves an offline edit automatically only after room recovery', async () => {
  const request = visit('/room/ABC123', answering());
  const input = await screen.findByRole('textbox');
  const status = vi.mocked(watchRoom).mock.calls.at(-1)![3];
  act(() => status('offline'));
  fireEvent.change(input, { target: { value: 'Ada' } });
  act(() => status('synchronizing'));
  expect(request).toHaveBeenCalledTimes(3);
  request.mockImplementationOnce(saved);
  act(() => status('online'));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).answer).toBe('Ada');
});

it('retains a newer revision while an earlier save completes', async () => {
  const request = await typeDraft('Ada');
  let complete!: () => void;
  request.mockImplementationOnce((url, init) => new Promise(resolve => {
    complete = () => resolve(saved(url, init));
  }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Atina' } });
  request.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { complete(); });
  await screen.findByRole('alert');
  const [pending] = JSON.parse(sessionStorage.getItem('roundDraft')!).edits;
  expect(pending).toMatchObject({ answer: 'Atina', baseAnswer: 'Ada', revision: 2 });
  expect(pending.id).not.toBe(JSON.parse(request.mock.calls[3][1].body).commandId);
});

it('verifies a replayed receipt against current private answers', async () => {
  const first = await typeDraft('Atina');
  first.mockRejectedValueOnce(new Error('offline'));
  await screen.findByRole('alert');
  cleanup();
  const next = visit('/room/ABC123', answering());
  next.mockImplementationOnce(saved).mockResolvedValueOnce(answering('Ada'));
  await screen.findByText('Koristi odgovor sa servera');
  expect(next.mock.calls[3][1].body).toBe(first.mock.calls[3][1].body);
  expect(next.mock.calls[4][0]).toBe('/api/rooms/ABC123');
  expect(sessionStorage.getItem('roundDraft')).toContain('Atina');
});

it('erases private drafts on tab replacement and ignores late acknowledgements', async () => {
  const request = await typeDraft('Ada');
  let complete!: () => void;
  request.mockImplementationOnce((url, init) => new Promise(resolve => {
    complete = () => resolve(saved(url, init));
  }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  const status = vi.mocked(watchRoom).mock.calls.at(-1)![3];
  act(() => status('replaced'));
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  await act(async () => { complete(); });
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
});

it('drops local data when the server has finalized answers', async () => {
  await typeDraft('Ada');
  cleanup();
  const request = visit('/room/ABC123', Response.json({ ...active, round: { ...round,
    submittedAt: receipt.submittedAt, myAnswers: [{ columnId: 'city', answer: 'Atina' }] } }));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  expect(input.value).toBe('Atina');
  expect(input.disabled).toBe(true);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
});

it('never assumes missing private answers mean empty cells', async () => {
  await typeDraft('Ada');
  cleanup();
  const next = visit('/room/ABC123', Response.json({ ...active, round: { ...round, myAnswers: null } }));
  await screen.findByRole('alert');
  expect(next).toHaveBeenCalledTimes(3);
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
});

it('rechecks the room on wake when the device clock was set back while hidden', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const server = localTime - 120000;
  const snapshot = { ...active, round: { ...round, endsAt: new Date(server + 60000) } };
  const request = visit('/room/ABC123', Response.json(snapshot, serverHeaders(server)));
  await screen.findByText('01:00');
  const [, , refresh, , wake] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  wake!.addEventListener('resume', () => { void refresh(); });
  now.mockReturnValue(server + 30000);
  request.mockResolvedValueOnce(Response.json({ participant: profile, mock: false,
    expiresAt: new Date(server + 86400000) }))
    .mockResolvedValueOnce(Response.json(snapshot, serverHeaders(server + 30000)));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  expect(request.mock.calls.slice(3).map(([url]) => url)).toEqual(['/api/session/renew', '/api/rooms/ABC123']);
  await screen.findByText('00:30');
});

it.each(['saved', 'pending'])('verifies the round before unlocking a %s answer after local expiry', async state => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const snapshot = { ...active, round: { ...round, endsAt: new Date(localTime + 60000) } };
  const request = visit('/room/ABC123', Response.json(snapshot, serverHeaders(localTime)));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  if (state === 'saved') request.mockImplementationOnce(saved);
  fireEvent.change(input, { target: { value: 'Ada' } });
  if (state === 'saved') await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  const before = request.mock.calls.length;
  let complete!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  now.mockReturnValue(localTime + 120000);
  await waitFor(() => expect(input.disabled).toBe(true));
  now.mockReturnValue(localTime + 10000);
  await waitFor(() => expect(request.mock.calls.length > before || !input.disabled).toBe(true));
  expect(input.value).toBe('Ada');
  expect(input.disabled).toBe(true);
  expect(request.mock.calls.slice(before).map(([url]) => url)).toEqual(['/api/rooms/ABC123']);
  const myAnswers = state === 'saved' ? [{ columnId: 'city', answer: 'Ada' }] : [];
  request.mockImplementationOnce(saved);
  await act(async () => { complete(Response.json({ ...snapshot, round: { ...snapshot.round, myAnswers } },
    serverHeaders(localTime + 10000))); });
  await waitFor(() => expect(input.disabled).toBe(false));
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  expect(input.value).toBe('Ada');
  expect(request.mock.calls.filter(([, options]) => options.method === 'PUT')).toHaveLength(1);
});

it('keeps writes paused after a failed expiry check until a retry confirms the phase', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const snapshot = { ...active, round: { ...round, endsAt: new Date(localTime + 60000) } };
  const request = visit('/room/ABC123', Response.json(snapshot), new Response(null, { status: 503 }),
    Response.json(reviewing(0, true, localTime + 20000)));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  fireEvent.change(input, { target: { value: 'Ada' } });
  now.mockReturnValue(localTime + 120000);
  await waitFor(() => expect(input.disabled).toBe(true));
  now.mockReturnValue(localTime + 10000);
  const retry = await screen.findByRole('button', { name: 'Pokušaj ponovo' });
  expect(input.disabled).toBe(true);
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
  fireEvent.click(retry);
  await screen.findByText('Kategorija 1 / 2');
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  expect(request.mock.calls.slice(3).map(([url]) => url)).toEqual(['/api/rooms/ABC123', '/api/rooms/ABC123']);
});

it('preserves a draft through apparent expiry on wake and saves only after clock correction', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const snapshot = { ...active, round: { ...round, endsAt: new Date(localTime + 60000) } };
  const request = visit('/room/ABC123', Response.json(snapshot));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  const [, , refresh, status, wake] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  wake!.addEventListener('resume', () => status('synchronizing'));
  fireEvent.change(input, { target: { value: 'Ada' } });
  now.mockReturnValue(localTime + 120000);
  request.mockResolvedValueOnce(Response.json({ participant: profile, mock: false,
    expiresAt: new Date(localTime + 86400000) }));
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(input.disabled).toBe(true));
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
  expect(request).toHaveBeenCalledTimes(4);
  request.mockResolvedValueOnce(Response.json(snapshot, serverHeaders(localTime + 10000)))
    .mockImplementationOnce(saved);
  await act(async () => { await refresh(); status('online'); });
  await waitFor(() => expect(input.disabled).toBe(false));
  expect(screen.getByRole('timer').textContent).toBe('00:50');
  expect(input.value).toBe('Ada');
  await waitFor(() => expect(sessionStorage.getItem('roundDraft')).toBeNull());
  expect(request.mock.calls[5][1].method).toBe('PUT');
});

it('does not reuse a pre-sleep read for the wake read of the next category', async () => {
  const request = visit('/room/ABC123', Response.json(reviewing()));
  await screen.findByText('Kategorija 1 / 2');
  const [, , refresh] = vi.mocked(watchRoom).mock.calls.at(-1)!;
  let complete!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(Response.json(reviewing(1)));
  await act(async () => {
    const before = refresh(6);
    const after = refresh();
    complete(Response.json(reviewing()));
    await Promise.all([before, after]);
  });
  expect(request).toHaveBeenCalledTimes(5);
  await screen.findByText('Kategorija 2 / 2');
});

it('keeps a matching draft locked on reload until the server confirms review', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const snapshot = { ...active, round: { ...round, endsAt: new Date(localTime + 60000) } };
  visit('/room/ABC123', Response.json(snapshot));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Ada' } });
  cleanup();
  now.mockReturnValue(localTime + 120000);
  const request = visit('/room/ABC123', Response.json(snapshot), Response.json(reviewing()));
  expect((await screen.findByRole<HTMLInputElement>('textbox')).disabled).toBe(true);
  expect(sessionStorage.getItem('roundDraft')).toContain('Ada');
  await act(async () => { await vi.mocked(watchRoom).mock.calls.at(-1)![2](); });
  await screen.findByText('Kategorija 1 / 2');
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

it('clears expired drafts without replaying them', async () => {
  await typeDraft('Ada');
  cleanup();
  const next = visit('/room/ABC123', Response.json({ ...active, round: { ...round, endsAt: new Date(0) } }));
  const input = await screen.findByRole<HTMLInputElement>('textbox');
  expect(input.disabled).toBe(true);
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  expect(next).toHaveBeenCalledTimes(3);
});

it('removes pending answers on session expiry', async () => {
  const request = await typeDraft('Ada');
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/istekla/i));
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
});

it('saves normally when browser storage cannot be written', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  const request = await typeDraft('Ada');
  request.mockImplementationOnce(saved);
  await screen.findByText(/Pregledač ne može/);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Ada');
});

it('shows an empty question for three seconds without voting controls', async () => {
  const snapshot = reviewing(0, false, Date.now() + 3000);
  snapshot.round.review.answers.forEach(answer => { answer.text = ''; });
  visit('/room/ABC123', Response.json(snapshot));
  await screen.findByText('Niko nije dao odgovor');
  expect(screen.getByText('Glasanje (3s)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Prihvati' })).toBeNull();
});


it('wraps Tab and Shift+Tab inside the lifecycle dialog', async () => {
  visit('/room/ABC123', Response.json(active));
  fireEvent.click(await screen.findByRole('button', { name: 'Kraj igre' }));
  const dialog = screen.getByRole('alertdialog');
  const cancel = screen.getByRole('button', { name: 'Odustani' });
  const confirm = screen.getByRole('button', { name: 'Potvrdi' });

  cancel.focus();
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(confirm);

  confirm.focus();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(document.activeElement).toBe(cancel);
});


it('keeps the reconnect countdown out of the polite live announcement', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(localTime);
  const members = [host, {
    ...guest,
    status: 'disconnected',
    reconnectDeadline: new Date(localTime + 27000),
  }];
  visit('/room/ABC123', Response.json({ ...active, members }, serverHeaders(localTime)));
  await screen.findByText(/Iva nema vezu/);
  const live = document.querySelector('[aria-live="polite"]');
  expect(live?.textContent).not.toMatch(/\d+\s*s/);
});
