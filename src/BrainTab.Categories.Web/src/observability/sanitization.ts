import { operations, type Fields } from './events';

const codes = new Set([
  'SESSION_EXPIRED', 'NETWORK_ERROR', 'TIMEOUT', 'INVALID_RESPONSE', 'INVALID_CODE', 'NICKNAME_REQUIRED',
  'ROOM_INVALID', 'NOT_MEMBER', 'ROOM_NOT_FOUND', 'ROOM_FULL', 'GAME_STARTED', 'CONFLICT', 'INACTIVE_GAME_TAB', 'UNKNOWN',
  'ACTIVE_ROOM_MEMBERSHIP', 'ROOM_CLOSED', 'ROOM_FINISHED',
]);

export function sanitize(input: Fields): Fields {
  const { operation, status, errorCode, durationMs, attempt, value } = input;
  const clean: Fields = {};
  if (operation && operations.includes(operation)) clean.operation = operation;
  if (errorCode && codes.has(errorCode)) clean.errorCode = errorCode;
  if (status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599) clean.status = status;
  if (attempt !== undefined && Number.isInteger(attempt) && attempt >= 1 && attempt <= 10000) clean.attempt = attempt;
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 86400000) {
    clean.durationMs = Math.round(durationMs);
  }
  if (value !== undefined && Number.isFinite(value) && value >= 0 && value <= 86400000) clean.value = value;
  return clean;
}
