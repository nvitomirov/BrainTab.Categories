import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setLanguage, t } from '../i18n';
import { WaitingRoomScreen } from '../screens/WaitingRoomScreen';
import { DesignPreview, previewScreens } from './DesignPreview';
import { catalog } from './previewLanguages';

afterEach(async () => {
  cleanup();
  await setLanguage('sr-Latn');
});

let currentScreen = '';
const missing: string[] = [];

it('reports the screen and key for a missing parameter even in an accessible name', () => {
  currentScreen = 'probe';
  missing.length = 0;
  render(<button aria-label={t('lobby:duration')}>{'User {{content}}'}</button>);
  expect(missing, currentScreen).toEqual(['probe: lobby:duration']);
});

it.each(['sr-Latn', 'en'] as const)('checks interpolations on every preview in %s', async language => {
  await setLanguage(language);
  for (const name of previewScreens) {
    currentScreen = name;
    missing.length = 0;
    const view = render(<DesignPreview screen={name} />);
    expect(missing, name).toEqual([]);
    view.unmount();
  }
});

it.each([30, 90, 300])('formats %i seconds in settings and the lobby', async seconds => {
  await setLanguage('en');
  const view = render(<DesignPreview screen="create" />);
  fireEvent.change(screen.getByRole('slider'), { target: { value: seconds } });
  expect(screen.getByText(t('lobby:durationTitle'))).toBeTruthy();
  expect(screen.getAllByText(seconds === 300 ? '5 min' : seconds + ' sec').length).toBeGreaterThan(0);
  view.unmount();
  render(<WaitingRoomScreen room={{
    code: 'ABC123', maxSeats: 4, roundDurationSec: seconds, categories: catalog[0].columns,
    gameLanguage: catalog[0].locale, alphabet: catalog[0].alphabet, hostId: 'a',
    players: [{ id: 'a', nickname: '{{player}}', avatar: 'fox', connected: true }],
  }} playerId="a" onLeave={() => {}} />);
  expect(screen.getByText(seconds + ' seconds')).toBeTruthy();
  expect(screen.getByText(/\{\{player\}\}/)).toBeTruthy();
});
