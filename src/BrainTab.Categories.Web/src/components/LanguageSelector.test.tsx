import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../App';
import { setLanguage } from '../i18n';

vi.mock('../i18n/resources', async importOriginal => {
  const { resources } = await importOriginal<typeof import('../i18n/resources')>();
  return { resources: { ...resources, en: {
    common: { logo: 'Categories' },
    profile: {
      language: 'Language', title: 'Your profile', missingNickname: 'Enter a nickname', save: 'Save profile',
      invited: 'Invitation to <code>{{code}}</code>', bear: 'Bear',
    },
    errors: { NETWORK_ERROR: 'Server unavailable' },
  } } };
});

const player = { playerId: 'p1', nickname: 'Ana', avatar: 'bear', mock: false };

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  await setLanguage(null);
});

it('switches the open dialog and errors without losing the draft, focus or invitation', async () => {
  window.history.replaceState(null, '', '/join/ABC123');
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(player));
  vi.stubGlobal('fetch', request);
  render(<App />);
  const selector = await screen.findByRole('combobox', { name: 'Jezik' });
  expect(screen.getByRole('option', { name: 'English' }).lang).toBe('en');
  fireEvent.click(screen.getByText('Sačuvaj profil'));
  fireEvent.click(screen.getByRole('radio', { name: 'Medved' }));
  selector.focus();
  fireEvent.change(selector, { target: { value: 'en' } });
  expect(document.activeElement).toBe(selector);
  expect(screen.getByRole('alert').textContent).toBe('Enter a nickname');
  expect(screen.getByRole('dialog', { name: 'Your profile' }).textContent).toContain('Invitation to ABC123');
  expect(screen.getByRole('radio', { name: 'Bear', checked: true })).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await screen.findByText('Server unavailable');
  fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: 'sr-Latn' } });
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
  fireEvent.change(selector, { target: { value: 'en' } });
  expect(screen.getByRole('combobox', { name: 'Language' })).toBe(selector);
  expect(document.documentElement.lang).toBe('en');
  expect(document.title).toBe('Categories');
  expect(localStorage.getItem('braintab.categories.language')).toBe('en');
  expect(screen.getByText('Ana').closest('button')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
