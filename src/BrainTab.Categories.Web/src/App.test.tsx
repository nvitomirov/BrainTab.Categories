import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { getProfile, createProfile } from './api/profile';

vi.mock('./api/profile', () => ({ getProfile: vi.fn(), createProfile: vi.fn(), renewSession: vi.fn(async () => ({
  participant: { playerId: 'server-id', nickname: 'Iva', avatar: null, mock: false },
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
})) }));
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it('loads the supplied hedgehog on the home screen under a distinct URL from the old globe', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  render(<App />);
  const logo = await screen.findByRole('img', { name: 'BrainTab – Zanimljiva geografija' });
  expect(logo.getAttribute('src')).toContain('braintab-hedgehog-logo-v5');
});

it('creates the profile before opening the room form', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  vi.mocked(createProfile).mockResolvedValue({ playerId: 'server-id', nickname: 'Ana', avatar: 'koala', mock: false });
  render(<App />);
  const input = await screen.findByPlaceholderText('npr. Milica, Stefan...');
  fireEvent.change(input, { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Napravi sobu' }));
  await screen.findByText('Podesi mesta, trajanje runde i kategorije');
  expect(createProfile).toHaveBeenCalledWith({ nickname: 'Ana', avatar: 'koala' });
});

it('restores a profile and opens the join form without creating another identity', async () => {
  vi.mocked(getProfile).mockResolvedValue({ playerId: 'server-id', nickname: 'Iva', avatar: null, mock: false });
  render(<App />);
  await screen.findByDisplayValue('Iva');
  fireEvent.click(screen.getByRole('button', { name: 'Pridruži se sobi' }));
  await waitFor(() => expect(screen.getByPlaceholderText('npr. BEO742')).toBeTruthy());
  expect(createProfile).not.toHaveBeenCalled();
});

it('keeps creation failures visible without navigating', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
    vi.mocked(createProfile).mockRejectedValue(new Error('Private implementation detail'));
  render(<App />);
  fireEvent.change(await screen.findByPlaceholderText('npr. Milica, Stefan...'), { target: { value: 'Ana' } });
  fireEvent.click(screen.getByRole('button', { name: 'Napravi sobu' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Profil nije sačuvan.');
  expect(screen.queryByText('Podesi mesta, trajanje runde i kategorije')).toBeNull();
});
