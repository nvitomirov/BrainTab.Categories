import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); vi.resetModules(); });

async function loadTab(type: string) {
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as PerformanceNavigationTiming]);
  vi.resetModules();
  return (await import('./http')).gameTab;
}

it('preserves the tab identity after reload', async () => {
  const original = await loadTab('navigate');
  expect(await loadTab('reload')).toBe(original);
});

it('replaces an identity copied into a duplicated tab', async () => {
  const original = await loadTab('navigate');
  expect(sessionStorage.getItem('gameTab')).toBe(original);
  const duplicate = await loadTab('navigate');
  expect(duplicate).not.toBe(original);
  expect(sessionStorage.getItem('gameTab')).toBe(duplicate);
});

it('uses a fresh identity when browser storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Storage denied'); });
  expect(await loadTab('reload')).toMatch(/^[0-9a-f-]{36}$/);
});

it('sends the persisted identity with commands', async () => {
  await loadTab('navigate');
  const { gameTab, post } = await import('./http');
  expect(post({ commandId: crypto.randomUUID() }).headers).toHaveProperty('X-Game-Tab', gameTab);
});
