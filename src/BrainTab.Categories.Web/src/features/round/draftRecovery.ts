import type { Edit } from './draftStorage';

export function normalized(value: string) {
  return value.trim() ? value : '';
}

export function reconcile(edit: Edit, server: string) {
  if (normalized(edit.answer) === server) return 'saved';
  return edit.baseAnswer === server ? 'send' : 'conflict';
}
