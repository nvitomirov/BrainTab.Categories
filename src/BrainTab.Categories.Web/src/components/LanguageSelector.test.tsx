import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../App';
import { setLanguage } from '../i18n';
import { LanguageSelector } from './LanguageSelector';

const player = { playerId: 'p1', nickname: 'Ana', avatar: 'bear', mock: false };

function expectFlag(element: HTMLElement, country: string) {
  expect(element.querySelector(`svg[data-flag="${country}"]`)?.getAttribute('aria-hidden')).toBe('true');
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  await setLanguage(null);
});

it('navigates by initial letter and discards an unconfirmed choice on blur', () => {
  render(<LanguageSelector />);
  const selector = screen.getByRole('combobox', { name: 'Jezik' });
  selector.focus();
  fireEvent.keyDown(selector, { key: 'e' });
  const english = screen.getByRole('option', { name: 'English' });
  expect(selector.getAttribute('aria-activedescendant')).toBe(english.id);
  fireEvent.blur(selector);
  expect(selector.getAttribute('aria-expanded')).toBe('false');
  expectFlag(selector, 'RS');
  expect(localStorage.getItem('braintab.categories.language')).toBeNull();
});

it('switches the open dialog and errors without losing the draft, focus or invitation', async () => {
  window.history.replaceState(null, '', '/join/ABC123');
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(player));
  vi.stubGlobal('fetch', request);
  render(<App />);
  const selector = await screen.findByRole('combobox', { name: 'Jezik' });
  expect(selector.textContent).toContain('Srpski (latinica)');
  expectFlag(selector, 'RS');
  fireEvent.click(screen.getByText('Sačuvaj profil'));
  fireEvent.click(screen.getByRole('radio', { name: 'Medved' }));
  selector.focus();
  fireEvent.click(selector);
  expectFlag(screen.getByRole('option', { name: 'Srpski (latinica)' }), 'RS');
  const english = screen.getByRole('option', { name: 'English' });
  expect(english.lang).toBe('en');
  expectFlag(english, 'GB');
  fireEvent.click(english);
  expectFlag(selector, 'GB');
  expect(document.activeElement).toBe(selector);
  expect(screen.getByRole('alert').textContent).toBe('Enter a nickname to create or join a room.');
  expect(screen.getByRole('dialog', { name: 'Your profile' }).textContent).toContain('You’re invited to room ABC123');
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Bear', checked: true })).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await screen.findByText('Can’t reach the server. Try again.');
  fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
  fireEvent.click(screen.getByRole('option', { name: 'Srpski (latinica)' }));
  expect(screen.getByRole('alert').textContent).toBe('Server nije dostupan. Pokušaj ponovo.');
  expect(screen.getByDisplayValue('Ana')).toBeTruthy();
  expect(window.location.pathname).toBe('/join/ABC123');
  fireEvent.click(screen.getByText('Sačuvaj profil'));
  await screen.findByDisplayValue('ABC123');
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ nickname: 'Ana', avatar: 'bear' });
});

it('lets a returning player change language without modifying their profile or session', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(player))
    .mockResolvedValueOnce(Response.json({ participant: player, expiresAt: new Date(Date.now() + 86400000), mock: false }));
  vi.stubGlobal('fetch', request);
  render(<App />);
  const selector = await screen.findByRole('combobox', { name: 'Jezik' });
  selector.focus();
  fireEvent.keyDown(selector, { key: 'ArrowDown' });
  fireEvent.keyDown(selector, { key: 'End' });
  expect(selector.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'English' }).id);
  fireEvent.keyDown(selector, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expectFlag(selector, 'RS');
  fireEvent.keyDown(selector, { key: 'ArrowDown' });
  fireEvent.keyDown(selector, { key: 'End' });
  fireEvent.keyDown(selector, { key: 'Enter' });
  expectFlag(selector, 'GB');
  expect(screen.getByRole('combobox', { name: 'Language' })).toBe(selector);
  expect(document.documentElement.lang).toBe('en');
  expect(document.title).toBe('Mozgalo – Categories');
  expect(localStorage.getItem('braintab.categories.language')).toBe('en');
  fireEvent.click(selector);
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByRole('option', { selected: true }).lang).toBe('en');
  fireEvent.click(screen.getByRole('option', { name: 'Srpski (latinica)' }));
  expectFlag(selector, 'RS');
  expect(document.documentElement.lang).toBe('sr-Latn');
  expect(document.title).toBe('Mozgalo – Zanimljiva geografija');
  expect(screen.getByRole('img', { name: document.title })).toBeTruthy();
  expect(localStorage.getItem('braintab.categories.language')).toBe('sr-Latn');
  expect(screen.getByText('Ana').closest('button')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
