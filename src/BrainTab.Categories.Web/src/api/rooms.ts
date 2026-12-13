import { z } from 'zod';
import { ApiError, post, request } from './http';

const id = z.string().min(1);
const codePattern = /^[A-Z0-9]{6}$/;
const snapshot = z.object({
  roomId: id, roomCode: z.string().regex(codePattern), invitationPath: id,
  stateVersion: z.int().positive(), phase: z.enum(['lobby', 'inGame']),
  currentPlayerId: id, hostPlayerId: id, mock: z.literal(false),
  configuration: z.object({
    playerCapacity: z.int().min(2).max(8), roundDurationSeconds: z.int().min(30).max(300),
    reviewDurationSeconds: z.int().positive(), columns: z.array(z.object({ id, name: id })).nonempty(),
  }),
  members: z.array(z.object({
    playerId: id, nickname: id, avatar: z.string().nullable(), isHost: z.boolean(), isActive: z.boolean(),
  })),
}).refine(room => room.invitationPath === '/join/' + room.roomCode &&
  room.members.some(m => m.playerId === room.currentPlayerId) &&
  room.members.some(m => m.playerId === room.hostPlayerId));
const command = z.object({ snapshot, mock: z.literal(false) });
export type Room = z.infer<typeof snapshot>;

const categoryIds = new Map([
  ['Grad', 'city'], ['Država', 'country'], ['Planina', 'mountain'], ['Životinja', 'animal'],
  ['Biljka', 'plant'], ['Predmet', 'object'], ['Ime', 'name'],
]);
export const defaultCategories = Array.from(categoryIds.keys());

function checkCode(code: string) {
  if (!codePattern.test(code)) throw new Error('Kod sobe mora imati šest slova ili cifara.');
}

export async function createRoom(playerCapacity: number, roundDurationSeconds: number, categories: string[]) {
  const columns = categories.map(name => ({ id: categoryIds.get(name) ?? 'custom-' + crypto.randomUUID(), name }));
  const result = await request('/rooms', command, post({
    commandId: crypto.randomUUID(), configuration: { playerCapacity, roundDurationSeconds, columns },
  }));
  return result.snapshot;
}

export async function joinRoom(code: string) {
  checkCode(code);
  const result = await request('/rooms/' + code + '/join', command, post({ commandId: crypto.randomUUID() }));
  if (result.snapshot.roomCode !== code) throw new Error('Server je vratio pogrešnu sobu.');
  return result.snapshot;
}

export async function getRoom(code: string, signal: AbortSignal) {
  checkCode(code);
  return request('/rooms/' + code, snapshot.refine(room => room.roomCode === code), { signal });
}

export function roomError(error: Error | null) {
  if (!(error instanceof ApiError)) return error?.message ?? null;
  switch (error.status) {
    case 400: return 'Proveri kod i podešavanja sobe.';
    case 403: return 'Nisi član ove sobe. Pridruži se pomoću koda.';
    case 404: return 'Soba nije pronađena.';
    case 409:
      if (error.detail.includes('full')) return 'Soba je puna.';
      if (error.detail.includes('started')) return 'Igra je već počela.';
      return 'Zahtev nije prihvaćen. Proveri stanje sobe.';
    default: return error.message;
  }
}
