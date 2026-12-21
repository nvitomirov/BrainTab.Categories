import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { catalog } from './design/previewLanguages';

const profile = { playerId: 'participant', nickname: 'Ana', avatar: 'fox', mock: false };
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('opens a direct create link after restoring and renewing the session', async () => {
  window.history.replaceState(null, '', '/create');
  const request = vi.fn().mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(Response.json({ participant: profile, expiresAt: new Date(Date.now() + 86400000), mock: false }));
  vi.stubGlobal('fetch', (url: string, ...args: unknown[]) =>
    url === '/api/game-languages' ? Promise.resolve(Response.json(catalog)) : request(url, ...args));
  render(<App />);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/session/renew',
    expect.objectContaining({ method: 'POST', credentials: 'include' })));
  await screen.findByRole('radio', { name: 'Srpski' });
});

function firstVisit(path: string) {
  window.history.replaceState(null, '', path);
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json(profile));
  vi.stubGlobal('fetch', (url: string, ...args: unknown[]) =>
    url === '/api/game-languages' ? Promise.resolve(Response.json(catalog)) : request(url, ...args));
  render(<App />);
}

function saveProfile() {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sačuvaj profil' }));
}

it.each([
  ['/join', 'Napravi sobu', '/create', 'Pravljenje sobe'],
  ['/create', 'Pridruži se sobi', '/join', 'Pridruživanje sobi'],
])('honors the explicit action after dismissing the initial dialog on %s', async (path, action, target, heading) => {
  firstVisit(path);
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  fireEvent.click(screen.getByRole('button', { name: action }));
  saveProfile();
  expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
  expect(window.location.pathname).toBe(target);
});

it.each(['/create', '/join'])('keeps %s when saving without selecting a different action', async path => {
  firstVisit(path);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).not.toContain('Pozvan si u sobu');
  saveProfile();
  await screen.findByText('Ana');
  expect(window.location.pathname).toBe(path);
});

it('describes the invitation inside the first dialog and preserves the prefilled code on save', async () => {
  firstVisit('/join/ABC123');
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('Pozvan si u sobu ABC123');
  expect(dialog.textContent).toContain('Unesi nadimak i izaberi avatar');
  expect(screen.getByRole('dialog', { description: /ABC123/ })).toBe(dialog);
  saveProfile();
  await screen.findByDisplayValue('ABC123');
  expect(window.location.pathname).toBe('/join/ABC123');
});

it('preserves an invitation through profile creation and routes back home', async () => {
  firstVisit('/join/ABC123');
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  expect(screen.getByRole('main').textContent).toContain('Pozvan si u sobu ABC123');
  fireEvent.click(screen.getByText('Nastavi u sobu ABC123'));
  expect(screen.getByRole('dialog').textContent).toContain('Pozvan si u sobu ABC123');
  saveProfile();
  await screen.findByDisplayValue('ABC123');
  fireEvent.click(screen.getByRole('button', { name: /nazad/i }));
  await waitFor(() => expect(window.location.pathname).toBe('/'));
});

it('keeps the original route on a failed save and honors the selected action on retry', async () => {
  window.history.replaceState(null, '', '/create');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(profile)));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pridruži se sobi' }));
  saveProfile();
  await screen.findByRole('alert');
  expect(window.location.pathname).toBe('/create');
  expect(screen.getByDisplayValue('Ana')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sačuvaj profil' }));
  await screen.findByRole('heading', { name: 'Pridruživanje sobi' });
  expect(window.location.pathname).toBe('/join');
});

it('prevents protected actions when renewal returns 401', async () => {
  window.history.replaceState(null, '', '/create');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(new Response(null, { status: 401 })));
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/istekla/i);
  expect(screen.queryByRole('radio', { name: 'Srpski' })).toBeNull();
});
