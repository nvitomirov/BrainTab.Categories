import { afterEach, expect, it, vi } from 'vitest';
import { persistDraft, readDraft, type Edit } from './draftStorage';
import { reconcile } from './draftRecovery';

const scope = { roomId: 'room', playerId: 'me', roundId: 'round', expiresAt: 100 };
const edit: Edit = { columnId: 'city', answer: 'Ada', baseAnswer: 'Apatin', id: crypto.randomUUID(), revision: 1, sent: false };
const read = () => readDraft(scope, ['city'], 50);

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.removeItem('roundDraft');
});

it('only accepts current drafts with matching scope and known columns', () => {
  for (const patch of [{ playerId: 'other' }, { roomId: 'other' }, { roundId: 'other' },
    { expiresAt: 50 }, { gameTab: 'other' }, { schemaVersion: 2 }, { edits: [{ ...edit, columnId: 'other' }] }]) {
    persistDraft(scope, [edit], null);
    expect(read()?.edits).toEqual([edit]);
    const record = JSON.parse(sessionStorage.getItem('roundDraft')!);
    sessionStorage.setItem('roundDraft', JSON.stringify({ ...record, ...patch }));
    expect(read()).toBeNull();
    expect(sessionStorage.getItem('roundDraft')).toBeNull();
  }
});

it('keeps a matching draft when only the estimated clock says the round ended', () => {
  persistDraft(scope, [edit], null);
  expect(readDraft(scope, ['city'], scope.expiresAt + 1)?.edits).toEqual([edit]);
  expect(read()?.edits).toEqual([edit]);
});

it('discards malformed records and tolerates disabled storage', () => {
  sessionStorage.setItem('roundDraft', '{');
  expect(read()).toBeNull();
  expect(sessionStorage.getItem('roundDraft')).toBeNull();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  expect(persistDraft(scope, [edit], null)).toBe(false);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(read()).toBeNull();
});

it('recognizes server normalization and distinguishes deletion from conflict', () => {
  const deletion = { ...edit, answer: '  ' };
  expect(reconcile(deletion, '')).toBe('saved');
  expect(reconcile(deletion, 'Apatin')).toBe('send');
  expect(reconcile(deletion, 'Ada')).toBe('conflict');
});
