// Drawer r2 scope storage readers. Layout and Auto keep using their existing authorities and formats.
// The new Auto column key is optional so pre-r2 scopes retain the shipped default.
import type { Conversation, ConvId, OrganicLayout } from '../../store/types';
import { MAX_AUTO_COLS } from './arrangement';

export function readAutoCols(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_AUTO_COLS ? value : null;
}

/** Restore only existing top-level conversations, including an intentionally empty saved layout. */
export function restoreOrganicLayout(saved: unknown, conversations: Record<ConvId, Conversation>): OrganicLayout | null {
  if (!saved || typeof saved !== 'object') return null;
  const l = saved as Partial<OrganicLayout>;
  if (!Array.isArray(l.columns) || !Array.isArray(l.dock) ||
      (l.arrangement !== 'auto' && l.arrangement !== 'split' && l.arrangement !== 'focused')) return null;
  const seen = new Set<ConvId>();
  const keep = (id: ConvId) => typeof id === 'string' && Object.hasOwn(conversations, id) &&
    !conversations[id].archived && !conversations[id].parentId && !seen.has(id) && !!seen.add(id);
  const columns = l.columns.filter(keep);
  const dock = l.dock.filter(keep);
  if (!columns.length && !dock.length && l.columns.length + l.dock.length) return null;
  return {
    arrangement: l.arrangement, columns, dock,
    full: l.full && columns.includes(l.full) ? l.full : columns[0] ?? null,
    parked: Array.isArray(l.parked) ? l.parked.filter(id => dock.includes(id)) : undefined,
  };
}
