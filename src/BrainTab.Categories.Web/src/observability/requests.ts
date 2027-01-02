import type { ErrorCode } from '../api/http';
import type { EventName, Operation } from './events';
import { logger } from './logger';

const outcomes: Record<Operation, { success?: EventName; failure: EventName }> = {
  profile: { failure: 'session.load_failed' },
  gameLanguages: { failure: 'room.catalog_load_failed' },
  createProfile: { success: 'session.created', failure: 'session.create_failed' },
  renew: { success: 'session.renewed', failure: 'session.renew_failed' },
  createRoom: { success: 'room.created', failure: 'room.create_failed' },
  joinRoom: { success: 'room.joined', failure: 'room.join_failed' },
  loadRoom: { success: 'room.loaded', failure: 'room.load_failed' },
  changeLetterPreview: { success: 'round.preview_changed', failure: 'round.preview_failed' },
  startRound: { success: 'round.started', failure: 'round.start_failed' },
  saveAnswer: { failure: 'round.answer_save_failed' },
  submitAnswers: { success: 'round.submitted', failure: 'round.submit_failed' },
  vote: { success: 'review.voted', failure: 'review.vote_failed' },
  leave: { failure: 'room.leave_failed' },
  finish: { failure: 'room.finish_failed' },
  confirmNextRound: { success: 'round.confirmed', failure: 'round.confirm_failed' },
};

export function recordRequest(operation: Operation, start: number, status: number,
  errorCode?: ErrorCode, cancelled = false) {
  const fields = { operation, status, durationMs: performance.now() - start };
  logger.debug('http.request_completed', fields);
  if (cancelled || status === 401) return; // Session lifecycle owns expiry, visitors have no profile.
  const { success, failure } = outcomes[operation];
  if (errorCode === 'INVALID_RESPONSE') logger.error('http.invalid_response', { ...fields, errorCode });
  else if (errorCode) logger.warn(failure, { ...fields, errorCode });
  else if (success) logger.info(success, fields);
}
