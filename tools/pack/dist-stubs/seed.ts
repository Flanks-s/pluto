// Dist edition stand-in for src/mock/seed.ts (tools/pack/vite-dist.mjs): no mock conversations, layout or diffs. The
// dist edition is packaged, and packaged runs are live only, so the mock data would never show. Same exports.
import type { Conversation, OrganicLayout } from '../store/types';

export type DiffLine = { k: '+' | '-' | ' '; t: string };

export function seedDiff(_path: string, _added: number, _removed: number): DiffLine[] {
  return [];
}

export function seedConversations(): Record<string, Conversation> {
  return {};
}

export function seedLayout(): OrganicLayout {
  return { arrangement: 'auto', columns: [], full: null, dock: [] };
}
