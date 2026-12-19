import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';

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
  vi.stubGlobal('fetch', request);
  render(<App />);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/session/renew',
    expect.objectContaining({ method: 'POST', credentials: 'include' })));
  await screen.findByText('Podesi mesta, trajanje runde i kategorije');
});

it('preserves an invitation through profile creation and routes back home', async () => {
  window.history.replaceState(null, '', '/join/ABC123');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json(profile)));
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Zatvori' }));
  fireEvent.click(screen.getByText('Nastavi u sobu ABC123'));
  fireEvent.change(screen.getByPlaceholderText('npr. Milica, Stefan...'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sačuvaj profil' }));
  await screen.findByDisplayValue('ABC123');
  fireEvent.click(screen.getByRole('button', { name: /nazad/i }));
  await waitFor(() => expect(window.location.pathname).toBe('/'));
});

it('prevents protected actions when renewal returns 401', async () => {
  window.history.replaceState(null, '', '/create');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(profile))
    .mockResolvedValueOnce(new Response(null, { status: 401 })));
  render(<App />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/istekla/i);
  expect(screen.queryByText('Podesi mesta, trajanje runde i kategorije')).toBeNull();
});
