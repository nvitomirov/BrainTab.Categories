import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProfile, getProfile } from './profile';

const profile = { playerId: 'server-player', nickname: 'Ana', avatar: 'fox', mock: false };
afterEach(() => vi.unstubAllGlobals());

describe('profile API', () => {
  it('loads the server identity using the session cookie', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify(profile)));
    vi.stubGlobal('fetch', request);
    expect(await getProfile()).toEqual(profile);
    expect(request).toHaveBeenCalledWith('/api/profile', expect.objectContaining({ credentials: 'include' }));
  });

  it('treats an unauthorized session as an absent profile', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
    expect(await getProfile()).toBeNull();
  });

  it('creates a profile without sending a client-generated identity', async () => {
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify(profile)));
    vi.stubGlobal('fetch', request);
    expect(await createProfile({ nickname: ' Ana ', avatar: 'fox' })).toEqual(profile);
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ nickname: 'Ana', avatar: 'fox' });
    expect(request.mock.calls[0][1].credentials).toBe('include');
  });

  it('reports service failures instead of treating them as a new session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(getProfile()).rejects.toThrow();
  });

  it('rejects a blank nickname before calling the server', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    await expect(createProfile({ nickname: ' ', avatar: 'fox' })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
