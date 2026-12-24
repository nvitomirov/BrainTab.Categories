import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/http';
import { getRoom, saveAnswer, submitAnswers, type ActiveRound, type Room } from '../../api/rooms';
import { logger } from '../../observability/logger';
import { discardDraft, persistDraft, readDraft, type Edit } from './draftStorage';
import { normalized, reconcile } from './draftRecovery';
import { remainingMs, serverNow } from '../../shared/serverClock';

type RoundError = 'closed' | 'saveFailed' | 'unconfirmed' | 'submitFailed' | 'TIMEOUT';
type Props = {
  room: Room;
  round: ActiveRound;
  offline: boolean;
  closed: boolean;
  refresh: (reason?: unknown) => void;
  expire: () => void;
};

function values(round: ActiveRound): Map<string, string> {
  return new Map((round.myAnswers ?? []).map(item => [item.columnId, item.answer]));
}

// ActiveGame is keyed by round and membership. Only the current connection may
// acknowledge commands, including after a temporary disconnect in the same tab.
export function useAnswerDraft({ room, round, offline, closed, refresh, expire }: Props) {
  const { roomCode, roomId, currentPlayerId: playerId } = room;
  const { roundId } = round;
  const scope = { roomId, playerId, roundId, expiresAt: Date.parse(round.endsAt) };
  const [model] = useState(() => ({
    pending: new Map<string, Edit>(), server: values(round), conflicts: new Map<string, string>(),
    submission: null as string | null, timer: undefined as ReturnType<typeof setTimeout> | undefined,
    writer: null as Promise<void> | null, busy: false, generation: 0, restored: false,
    online: false, loaded: false, persisted: true,
  }));
  const [error, setError] = useState<RoundError | ''>('');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [view, setView] = useState(() => snapshot());
  const deadline = useRef({ endsAt: scope.expiresAt, offset: room.clock?.offsetMs });
  const submitted = confirmed || !!round.submittedAt ||
    room.members.some(m => m.playerId === playerId && m.submittedRound);
  const finished = submitted || room.phase !== 'answering';
  const locked = closed || finished;

  function snapshot() {
    const answers = new Map(model.server);
    for (const edit of model.pending.values()) answers.set(edit.columnId, edit.answer);
    return {
      answers: Object.fromEntries(answers), conflicts: new Map(model.conflicts),
      pendingColumns: new Set(model.pending.keys()),
      retry: !!model.submission, unsaved: model.pending.size > 0,
      restored: model.restored, persisted: model.persisted,
    };
  }

  function publish() {
    model.persisted = persistDraft(scope, [...model.pending.values()], model.submission);
    setView(snapshot());
  }

  function ready() {
    return model.online && remainingMs(deadline.current.endsAt, deadline.current.offset) > 0;
  }

  useLayoutEffect(() => {
    deadline.current = { endsAt: scope.expiresAt, offset: room.clock?.offsetMs };
  }, [scope.expiresAt, room.clock?.offsetMs]);

  useLayoutEffect(() => {
    setSaving(false);
    setSending(false);
    if (finished) {
      discardDraft();
      model.pending.clear();
      model.conflicts.clear();
      model.submission = null;
      model.restored = false;
      if (!confirmed) model.server = values(round);
      setView(snapshot());
      return;
    }
    if (!model.loaded) {
      model.loaded = true;
      const draft = readDraft(scope, room.configuration.columns.map(c => c.id), serverNow(room.clock?.offsetMs));
      if (draft) {
        for (const edit of draft.edits) model.pending.set(edit.columnId, edit);
        model.submission = draft.submission;
        model.restored = true;
        logger.info('draft.restored');
        setView(snapshot());
      }
    }
    // A local timeout pauses writes. Only a confirmed submission or phase change ends the draft.
    model.online = !offline && !locked;
    if (model.online) {
      model.server = values(round);
      model.conflicts.clear();
      for (const [column, edit] of model.pending) {
        const server = model.server.get(column) ?? '';
        const action = reconcile(edit, server);
        if (action === 'saved') model.pending.delete(column);
        if (action === 'conflict') model.conflicts.set(column, server);
      }
      if (model.conflicts.size) logger.info('draft.conflict');
      if (model.restored || model.pending.size) logger.info('draft.reconciled');
      setError(model.submission ? 'unconfirmed' : '');
      publish();
      if (model.pending.size) schedule(0);
    }
    return () => {
      model.online = false;
      model.generation++;
      clearTimeout(model.timer);
      model.writer = null;
      model.busy = false;
    };
    // Reconcile on entry and after the personalized resync, never on an unrelated room event.
  }, [offline, locked, finished]);

  function failed(reason: unknown, message: RoundError) {
    if (reason instanceof ApiError && reason.code === 'TIMEOUT') {
      setError('TIMEOUT');
      refresh(reason);
      return;
    }
    if (reason instanceof ApiError && reason.status === 401) return expire();
    if (reason instanceof ApiError && reason.code === 'INACTIVE_GAME_TAB') return;
    if (reason instanceof ApiError && reason.status === 409) {
      model.submission = null;
      publish();
      refresh();
      setError('closed');
      return;
    }
    if (model.restored) logger.warn('draft.sync_failed');
    setError(message);
  }

  function schedule(delay: number) {
    clearTimeout(model.timer);
    if (!ready()) return;
    const cycle = model.generation;
    model.timer = setTimeout(() => {
      void flush().catch(reason => {
        if (cycle === model.generation) failed(reason, 'saveFailed');
      });
    }, delay);
  }

  async function drain(cycle: number) {
    while (ready() && cycle === model.generation) {
      const edit = [...model.pending.values()].find(item => !model.conflicts.has(item.columnId));
      if (!edit) return;
      const { columnId, id, answer, sent } = edit;
      edit.sent = true;
      publish();
      await saveAnswer(roomCode, roundId, columnId, answer, id);
      if (cycle !== model.generation || !ready()) return;
      let current = normalized(answer);
      // A replay returns the original receipt even if a later edit replaced it.
      if (sent) {
        const fresh = await getRoom(roomCode);
        if (cycle !== model.generation || !ready()) return;
        if (fresh.roomId !== roomId || fresh.currentPlayerId !== playerId ||
          fresh.round?.roundId !== roundId || fresh.phase !== 'answering' || fresh.round.submittedAt) {
          throw new ApiError(409);
        }
        current = values(fresh.round).get(columnId) ?? '';
      }
      model.server.set(columnId, current);
      const latest = model.pending.get(columnId);
      if (current !== normalized(answer)) {
        model.conflicts.set(columnId, current);
        logger.info('draft.conflict');
      } else if (latest === edit) {
        model.pending.delete(columnId);
      } else if (latest) {
        latest.baseAnswer = current;
      }
      publish();
    }
  }

  function flush(): Promise<void> {
    clearTimeout(model.timer);
    if (model.writer) return model.writer;
    if (!model.pending.size) return Promise.resolve();
    const cycle = model.generation;
    setSaving(true);
    model.writer = drain(cycle).finally(() => {
      if (cycle !== model.generation) return;
      model.writer = null;
      setSaving(false);
    });
    return model.writer;
  }

  function change(columnId: string, answer: string) {
    if (locked || model.busy || model.submission || model.conflicts.has(columnId)) return;
    const previous = model.pending.get(columnId);
    model.pending.set(columnId, {
      columnId, answer, id: crypto.randomUUID(), sent: false,
      revision: (previous?.revision ?? 0) + 1,
      baseAnswer: previous?.baseAnswer ?? model.server.get(columnId) ?? '',
    });
    model.restored = false;
    setError('');
    publish();
    schedule(300);
  }

  function resolve(column: string, mine: boolean) {
    if (!ready() || !model.conflicts.delete(column)) return;
    const edit = model.pending.get(column)!;
    model.pending.delete(column);
    if (mine) {
      change(column, edit.answer);
      schedule(0);
    } else {
      publish();
    }
  }

  async function finish() {
    if (!ready() || locked || model.busy || model.conflicts.size) return;
    const cycle = model.generation;
    model.busy = true;
    setSending(true);
    setError('');
    try {
      await flush();
      if (cycle !== model.generation || !ready() || model.pending.size) return;
      if (model.submission) logger.info('round.submit_retry');
      model.submission ??= crypto.randomUUID();
      publish();
      await submitAnswers(roomCode, roundId, model.submission);
      if (cycle !== model.generation) return;
      discardDraft();
      setConfirmed(true);
      refresh();
    } catch (reason) {
      if (cycle === model.generation) failed(reason, model.submission ? 'unconfirmed' : 'submitFailed');
    } finally {
      if (cycle === model.generation) {
        model.busy = false;
        setSending(false);
      }
    }
  }

  return { ...view, saving, sending, submitted, error, change, resolve, finish };
}
