import type { ErrorCode } from '../api/http';

export const operations = [
  'profile', 'createProfile', 'renew', 'gameLanguages', 'createRoom', 'joinRoom', 'loadRoom',
  'startRound', 'changeLetterPreview', 'saveAnswer', 'submitAnswers', 'vote', 'confirmNextRound', 'leave', 'finish',
] as const;
export type Operation = typeof operations[number];

export const events = [
  'app.render_failed', 'app.uncaught_error', 'app.unhandled_rejection',
  'http.request_completed', 'http.invalid_response',
  'draft.restored', 'draft.reconciled', 'draft.conflict', 'draft.discarded', 'draft.storage_failed', 'draft.sync_failed',
  'session.resume_started', 'session.resume_completed', 'session.resume_failed',
  'room.tab_replaced', 'room.lease_recovered',
  'session.created', 'session.restored', 'session.expired', 'session.renewed',
  'session.renew_failed', 'session.load_failed', 'session.create_failed',
  'room.catalog_load_failed',
  'room.leave_failed', 'room.finish_failed', 'room.created', 'room.joined', 'room.loaded', 'room.create_failed', 'room.join_failed', 'room.load_failed',
  'round.started', 'round.start_failed', 'round.preview_changed', 'round.preview_failed', 'round.answer_save_failed', 'round.submitted',
  'round.submit_failed', 'round.submit_retry', 'review.voted', 'review.vote_failed', 'review.expired',
  'round.confirmed', 'round.confirm_failed', 'round.confirm_retry',
  'signalr.connected', 'signalr.connection_failed', 'signalr.disconnected', 'signalr.reconnecting',
  'signalr.reconnected', 'signalr.subscription_failed', 'signalr.recovery_succeeded',
  'signalr.recovery_replaced', 'signalr.recovery_failed', 'signalr.recovery_cancelled',
  'signalr.delivery_received', 'signalr.delivery_displayed',
  'signalr.resync_completed', 'signalr.resync_failed',
  'performance.load', 'performance.lcp', 'performance.inp', 'performance.cls',
] as const;
export type EventName = typeof events[number];

export interface Fields {
  operation?: Operation;
  status?: number;
  errorCode?: ErrorCode;
  durationMs?: number;
  attempt?: number;
  value?: number;
}

export interface Diagnostic extends Fields {
  event: EventName;
  level: 'debug' | 'info' | 'warn' | 'error';
  timestamp: string;
  environment: 'development' | 'production' | 'test';
  revision: string;
}

export type Reporter = (entry: Diagnostic) => void | Promise<void>;
