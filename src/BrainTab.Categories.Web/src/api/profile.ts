import { z } from 'zod';
import { ApiError, post, request } from './http';

const participant = z.object({
  playerId: z.string().min(1), nickname: z.string().min(1), avatar: z.string().nullable(), mock: z.literal(false),
});
export type ParticipantProfile = z.infer<typeof participant>;
export type PlayerProfile = Pick<ParticipantProfile, 'nickname' | 'avatar'>;

export async function getProfile(): Promise<ParticipantProfile | null> {
  try {
    return await request('profile', '/profile', participant);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function createProfile(profile: PlayerProfile): Promise<ParticipantProfile> {
  const nickname = profile.nickname.trim();
  if (!nickname) throw new ApiError(0, 'NICKNAME_REQUIRED');
  return request('createProfile', '/profile', participant, post({ nickname, avatar: profile.avatar }));
}

export function renewSession() {
  return request('renew', '/session/renew', z.object({
    participant, expiresAt: z.iso.datetime({ offset: true }), mock: z.literal(false),
  }), { method: 'POST' });
}
