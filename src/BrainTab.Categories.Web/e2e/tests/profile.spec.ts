import { expect, test } from '../fixtures/players';

test('E2E-01 @smoke opens the anonymous home screen', async ({ host }) => {
  await host.page.goto('/');
  await expect(host.page.getByRole('dialog', { name: 'Tvoj profil za igru' })).toBeVisible();
  await expect(host.nickname).toBeEditable();
  await expect(host.nickname).toHaveValue('');
  await expect(host.nickname).toHaveAttribute('required', '');
});

test('E2E-02 @smoke creates a real server profile', async ({ host }) => {
  const profile = await host.identify('Ana', 'create');
  expect(profile).toMatchObject({ nickname: 'Ana', mock: false, playerId: expect.any(String) });
  await expect(host.page).toHaveURL('/create');
  await expect(host.page.getByRole('heading', { name: 'Pravljenje sobe' })).toBeVisible();
});

test('E2E-03 restores the same identity after reload', async ({ host }) => {
  const profile = await host.identify('Ana', 'join');
  await host.button('Nazad na početnu stranicu').click();
  await expect(host.page.getByTitle('Ana')).toBeVisible();
  const restored = host.response('GET', '/api/profile');
  await host.page.reload();
  expect(await (await restored).json()).toMatchObject({ playerId: profile.playerId, nickname: 'Ana' });
  await expect(host.page.getByTitle('Ana')).toBeVisible();
  await expect(host.page.getByRole('dialog')).toHaveCount(0);
});
