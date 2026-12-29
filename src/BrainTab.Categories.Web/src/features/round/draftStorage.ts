import { z } from 'zod';
import { gameTab } from '../../api/http';
import { logger } from '../../observability/logger';
import { answerError } from './answerValidation';

const key = 'roundDraft';
const text = z.string().refine(value => answerError(value) === null);
const edit = z.object({
  columnId: z.string().min(1), answer: text, baseAnswer: text,
  id: z.uuid(), revision: z.int().positive(), sent: z.boolean(),
});
const record = z.object({
  schemaVersion: z.literal(1), gameTab: z.string(), roomId: z.string(), roundId: z.string(),
  playerId: z.string(), expiresAt: z.number(), edits: z.array(edit), submission: z.uuid().nullable(),
});

export type Edit = z.infer<typeof edit>;
export type Draft = z.infer<typeof record>;
export type Scope = Pick<Draft, 'roomId' | 'roundId' | 'playerId' | 'expiresAt'>;

export function discardDraft() {
  try {
    if (sessionStorage.getItem(key) !== null) {
      sessionStorage.removeItem(key);
      logger.info('draft.discarded');
    }
  } catch {
    logger.warn('draft.storage_failed');
  }
}

export function readDraft(scope: Scope, columns: string[], now: number): Draft | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    let input: unknown;
    try { input = JSON.parse(raw); } catch { input = null; }
    const draft = record.safeParse(input).data;
    if (!draft || draft.gameTab !== gameTab || draft.roomId !== scope.roomId ||
      draft.playerId !== scope.playerId || draft.roundId !== scope.roundId ||
      // A matching round deadline may only appear expired while the clock is being corrected.
      (scope.expiresAt !== draft.expiresAt && Math.min(scope.expiresAt, draft.expiresAt) <= now) ||
      draft.edits.some(item => !columns.includes(item.columnId)) ||
      new Set(draft.edits.map(item => item.columnId)).size !== draft.edits.length ||
      (draft.submission && draft.edits.length)) {
      discardDraft();
      return null;
    }
    return draft;
  } catch {
    logger.warn('draft.storage_failed');
    return null;
  }
}

export function persistDraft(scope: Scope, edits: Edit[], submission: string | null) {
  try {
    if (edits.length || submission) {
      const draft: Draft = { schemaVersion: 1, gameTab, ...scope, edits, submission };
      sessionStorage.setItem(key, JSON.stringify(draft));
    } else {
      sessionStorage.removeItem(key);
    }
    return true;
  } catch {
    discardDraft();
    logger.warn('draft.storage_failed');
    return false;
  }
}
