// Canonical codes mirror Domain.Rooms.RoomCode; legacy invitations remain valid.
export const roomCodePattern = /^(?:[A-Z0-9]{6}|(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5})$/;

export function normalizeRoomCode(input: string): string | null {
  const trimmed = input.trim();
  if (!/^[A-Za-z0-9]+$/.test(trimmed)) return null;
  const code = trimmed.toUpperCase();
  return roomCodePattern.test(code) ? code : null;
}
