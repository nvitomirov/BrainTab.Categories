export interface PlayerProfile {
  nickname: string;
  avatar: string | null;
}

export interface ParticipantProfile extends PlayerProfile {
  playerId: string;
  mock: boolean;
}

async function readProfile(response: Response): Promise<ParticipantProfile> {
  if (!response.ok) {
    throw new Error(`Profil nije dostupan (HTTP ${response.status}). Pokušaj ponovo.`);
  }
  const value = await response.json();
  if (typeof value.playerId !== 'string' || typeof value.nickname !== 'string'
      || (value.avatar !== null && typeof value.avatar !== 'string') || value.mock !== false) {
    throw new Error('Server je vratio neispravan profil.');
  }
  return value;
}

export async function getProfile(): Promise<ParticipantProfile | null> {
  const response = await fetch('/api/profile', { credentials: 'include', cache: 'no-store' });
  return response.status === 401 ? null : readProfile(response);
}

export async function createProfile(profile: PlayerProfile): Promise<ParticipantProfile> {
  const nickname = profile.nickname.trim();
  if (!nickname) throw new Error('Unesi nadimak.');
  return readProfile(await fetch('/api/profile', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatar: profile.avatar }),
  }));
}
