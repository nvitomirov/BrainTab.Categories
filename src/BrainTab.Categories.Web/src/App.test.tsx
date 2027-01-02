import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { catalog } from './design/previewLanguages';
import { getProfile, createProfile } from './api/profile';
import { resources } from './i18n/resources';
import { setLanguage } from './i18n';

vi.mock('./api/profile', () => ({ getProfile: vi.fn(), createProfile: vi.fn(), renewSession: vi.fn(async () => ({
  participant: { playerId: 'server-id', nickname: 'Iva', avatar: null, mock: false },
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
})) }));
afterEach(async () => {
  vi.unstubAllGlobals();
  cleanup();
  await setLanguage(null);
  window.history.replaceState(null, '', '/');
});

it('uses Mozgalo in the initial title and shared link before the app starts', () => {
  const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  expect(page.title).toBe('Mozgalo – Zanimljiva geografija');
  expect(page.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(page.title);
});

it('shows the Mozgalo wordmark with the hedgehog and keeps the brand if loading fails', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  render(<App />);
  const name = 'Mozgalo – Zanimljiva geografija';
  const logo = await screen.findByRole('img', { name });
  expect(logo.querySelector('title')?.textContent).toBe('Mozgalo');
  expect(logo.querySelector('path')).toBeTruthy();
  expect(logo.querySelector('text')).toBeNull();
  const mascot = logo.querySelector('image')!;
  expect(mascot.getAttribute('href')).toContain('/assets/brand/braintab.png');
  expect(mascot.parentElement?.getAttribute('width')).toBe('710');
  expect(mascot.parentElement?.getAttribute('overflow')).toBe('hidden');
  fireEvent.error(mascot);
  const fallback = screen.getByRole('img', { name });
  expect(fallback.firstElementChild?.textContent).toBe('M');
  expect(fallback.lastElementChild?.textContent).toBe('Mozgalo');
  expect(fallback.querySelector('image')).toBeNull();
});

it.each(['sr-Latn', 'en'] as const)('shows the home screen without a footer in %s', async language => {
  vi.mocked(getProfile).mockResolvedValue(null);
  await setLanguage(language);
  render(<App />);
  await screen.findByRole('heading', { name: resources[language].profile.headline });
  expect(screen.queryByRole('contentinfo', { hidden: true })).toBeNull();
});

it('offers only bundled languages and remembers an explicit choice even when it matches the suggestion', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  render(<App />);
  const selector = await screen.findByRole('combobox', { name: 'Jezik' });
  fireEvent.click(selector);
  const english = screen.queryByRole('option', { name: 'English' });
  expect(english !== null).toBe(Object.hasOwn(resources, 'en'));
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByRole('option', { selected: true }).lang).toBe('sr-Latn');
  fireEvent.click(screen.getByRole('option', { name: 'Srpski (latinica)' }));
  expect(selector.textContent).toContain('Srpski (latinica)');
  expect(localStorage.getItem('braintab.categories.language')).toBe('sr-Latn');
});

it('creates the profile before opening the room form', async () => {
  vi.stubGlobal('fetch', async () => Response.json(catalog));
  vi.mocked(getProfile).mockResolvedValue(null);
  vi.mocked(createProfile).mockResolvedValue({ playerId: 'server-id', nickname: 'Ana', avatar: 'koala', mock: false });
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  fireEvent.click(screen.getByRole('button', { name: 'Napravi sobu' }));
  const input = screen.getByPlaceholderText('npr. Milica, Stefan...');
  fireEvent.change(input, { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sačuvaj profil' }));
  await screen.findByRole('radio', { name: 'Srpski' });
  expect(screen.getByRole('banner').textContent).toContain('Ana');
  expect(createProfile).toHaveBeenCalledWith({ nickname: 'Ana', avatar: 'koala' });
});

it('restores a profile and opens the join form without creating another identity', async () => {
  vi.mocked(getProfile).mockResolvedValue({ playerId: 'server-id', nickname: 'Iva', avatar: null, mock: false });
  render(<App />);
  await screen.findByText('Iva');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('Iva').closest('button')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pridruži se sobi' }));
  await waitFor(() => expect(screen.getByPlaceholderText('npr. BEO742')).toBeTruthy());
  expect(createProfile).not.toHaveBeenCalled();
});

it('retains the draft when closing and returns focus to the control that opened the dialog', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  const join = screen.getByRole('button', { name: 'Pridruži se sobi' });
  join.focus();
  fireEvent.click(join);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Nina' } });
  fireEvent.click(screen.getByRole('button', { name: 'Zatvori' }));
  expect(document.activeElement).toBe(join);
  expect(createProfile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Tvoj profil za igru' }));
  expect(screen.getByDisplayValue('Nina')).toBeTruthy();
});

it('keeps creation failures visible without navigating', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  vi.mocked(createProfile).mockRejectedValue(new Error('Private implementation detail'));
  render(<App />);
  fireEvent.change(await screen.findByPlaceholderText('npr. Milica, Stefan...'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sačuvaj profil' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Profil nije sačuvan.');
  expect(screen.getByRole('dialog').contains(screen.getByRole('alert'))).toBe(true);
  expect(screen.getByDisplayValue('Ana')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: 'Srpski' })).toBeNull();
});

it('validates the first visit, saves a chosen local avatar once and keeps the saved profile read-only', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  vi.mocked(createProfile).mockResolvedValue({ playerId: 'me', nickname: 'Vuk', avatar: 'bear', mock: false });
  render(<App />);
  await screen.findByRole('dialog', { name: 'Tvoj profil za igru' });
  const nickname = screen.getByRole('textbox');
  expect(document.activeElement).toBe(nickname);
  expect(nickname.getAttribute('maxlength')).toBe('24');
  expect(screen.getAllByRole('radio')).toHaveLength(5);
  fireEvent.change(nickname, { target: { value: '  ' } });
  fireEvent.click(screen.getByText('Sačuvaj profil'));
  expect(nickname.getAttribute('aria-invalid')).toBe('true');
  expect(createProfile).not.toHaveBeenCalled();
  fireEvent.change(nickname, { target: { value: 'Vuk' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Medved' }));
  fireEvent.click(screen.getByText('Sačuvaj profil'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(createProfile).toHaveBeenCalledExactlyOnceWith({ nickname: 'Vuk', avatar: 'bear' });
  expect(screen.getByText('Vuk').closest('button')).toBeNull();
  expect(screen.getByRole('banner').querySelector('img')?.getAttribute('src')).toBe('/assets/bear.png');
  expect(window.location.pathname).toBe('/');
});
