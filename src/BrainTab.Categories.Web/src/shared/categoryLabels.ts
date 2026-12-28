import type { RoomColumn } from '../api/rooms';
import { t } from '../i18n';

// Match the create-room duplicate rule, independent of interface language.
export const categoryNameKey = (name: string) => name.trim().normalize().toLowerCase();

function origin(column: RoomColumn): 'custom' | 'default' {
  // The client creates custom IDs with this prefix; catalog IDs are unchanged.
  return column.id.startsWith('custom-') ? 'custom' : 'default';
}

// Presentation only. Never replace a column's identity, original name or order.
export function categoryLabels(columns: readonly RoomColumn[]): Map<string, string> {
  const groups = new Map<string, RoomColumn[]>();
  for (const column of columns) {
    const key = categoryNameKey(column.name);
    const group = groups.get(key) ?? [];
    group.push(column);
    groups.set(key, group);
  }

  // Reserve raw names too, so a generated label cannot mask an unrelated
  // category whose original name happens to look like a qualified label.
  const used = new Set(groups.keys());
  const labels = new Map<string, string>();
  for (const column of columns) {
    const group = groups.get(categoryNameKey(column.name))!;
    if (group.length === 1) {
      labels.set(column.id, column.name);
      continue;
    }

    const kind = origin(column);
    const qualifier = t(kind === 'custom' ? 'common:categoryCustom' : 'common:categoryDefault');
    const sameOrigin = group.filter(item => origin(item) === kind);
    let ordinal = sameOrigin.findIndex(item => item.id === column.id) + 1;
    let label = sameOrigin.length === 1
      ? t('common:categoryDisambiguated', { name: column.name, qualifier })
      : t('common:categoryDisambiguatedOrdinal', { name: column.name, qualifier, index: ordinal });
    while (used.has(categoryNameKey(label))) {
      label = t('common:categoryDisambiguatedOrdinal', { name: column.name, qualifier, index: ordinal });
      ordinal++;
    }
    used.add(categoryNameKey(label));
    labels.set(column.id, label);
  }
  return labels;
}
