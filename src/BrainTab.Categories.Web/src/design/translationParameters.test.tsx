import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { i18n, setLanguage, t } from '../i18n';
import { WaitingRoomScreen } from '../screens/WaitingRoomScreen';
import { DesignPreview, previewScreens } from './DesignPreview';
import { catalog } from './previewLanguages';

// Inspect translations before React places them in text or accessible attributes.
// Do not scan rendered player names, answers or other user input.
const original = i18n.options.postProcess;
i18n.use({
  type: 'postProcessor' as const,
  name: 'checkParameters',
  process(value: string, keys: string[], options: Record<string, unknown>) {
    if (/\{\{[^}]+\}\}/.test(value)) {
      const key = keys[0];
      const [namespace, resource] = key.includes(':') ? key.split(':') : ['common', key];
      const template = i18n.getResource(i18n.language, namespace, resource);
      if (typeof template !== 'string') throw new Error(currentScreen + ': ' + key);
      for (const [, parameter] of template.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)) {
        if (options[parameter] == null) missing.push(currentScreen + ': ' + key);
      }
    }
    return value;
  },
});

beforeEach(() => {
  i18n.options.postProcess = ['checkParameters'];
});

afterEach(async () => {
  i18n.options.postProcess = original;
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
  const settings = screen.getByRole('slider').previousElementSibling;
  expect(settings?.textContent).toContain(seconds === 300 ? '5 min' : seconds + ' sec');
  view.unmount();
  render(<WaitingRoomScreen room={{
    code: 'ABC123', maxSeats: 4, roundDurationSec: seconds, categories: catalog[0].columns,
    gameLanguage: catalog[0].locale, alphabet: catalog[0].alphabet, hostId: 'a',
    players: [{ id: 'a', nickname: '{{player}}', avatar: 'fox', connected: true }],
  }} playerId="a" onLeave={() => {}} />);
  expect(screen.getByText(seconds + ' seconds')).toBeTruthy();
  expect(screen.getByText(/\{\{player\}\}/)).toBeTruthy();
});
