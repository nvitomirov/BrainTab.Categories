import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { JoinRoomScreen } from './JoinRoomScreen';
import { WaitingRoomScreen } from './WaitingRoomScreen';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('accepts a full pasted word code and normalizes legacy input on the same join screen', () => {
  const join = vi.fn();
  render(<JoinRoomScreen initialCode="" onJoinRoom={join} serverError={null}
    onBack={() => {}} onGoCreate={() => {}} onClearError={() => {}} />);
  const input = screen.getByPlaceholderText<HTMLInputElement>('npr. BEO742');
  expect(input.maxLength).toBeGreaterThanOrEqual(12);
  fireEvent.change(input, { target: { value: '  zepakotiva  ' } });
  fireEvent.click(screen.getByText('Uđi u sobu'));
  expect(join).toHaveBeenLastCalledWith('ZEPAKOTIVA');
  fireEvent.change(input, { target: { value: ' abc123 ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(join).toHaveBeenLastCalledWith('ABC123');
});

it.each(['ABC123', 'ZEPAKOTIVA'])('copies the complete code and invite path for %s', async code => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  render(<WaitingRoomScreen room={{ code, invitationPath: '/join/' + code, maxSeats: 2,
    roundDurationSec: 90, categories: [{ id: 'city', name: 'Grad' }], gameLanguage: 'sr-Latn',
    hostId: 'host', players: [{ id: 'host', nickname: 'Ana', avatar: 'fox', connected: true }] }}
    playerId="host" onLeave={() => {}} />);
  fireEvent.click(screen.getByText('Kopiraj kod'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
  fireEvent.click(screen.getByText('Kopiraj link'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(window.location.origin + '/join/' + code));
});
