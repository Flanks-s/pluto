// Tide room in the Dock row and new conversations. Owner: L4. Answers go through L3's data actions
// (respondApproval, answerQuestion, skipQuestion).
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { Conversation, ConvId } from '../types';
import { incomingBody, tintOf } from '../../celestial/allocation';

export interface NotifySlice {
  /**
   * A Dock planet open as a Tide in the Dock row (IslandTide02): its slot is `w` wide and the row reflows around it
   * (geometry: computeGeometry / arrangement `tide`). One at a time; null while nothing is out or while dragging.
   */
  dockTide: { conv: ConvId; w: number; room: number } | null;
  setDockTide: (t: { conv: ConvId; w: number; room: number } | null) => void;
  /**
   * S3001-04: the action button's island in the Dock row. `room` is how far the leftmost bar's left end gives way,
   * set every frame by the island's spring (src/organic/ll/LLIsland.tsx) so the bar and the capsule move as one
   * (geometry withLLIsland). Null while it is folded.
   */
  llTide: { room: number } | null;
  setLLTide: (t: { room: number } | null) => void;
  /** A new, empty conversation arrives at the front of the Dock with its own planet (W13, M37, M38). Returns its id.
   *  `outside`: Organic is full (W5-28 Q12), it is only in the Organic Drawer's list. */
  newConversation: (opts?: { title?: string; toColumn?: boolean; outside?: boolean }) => ConvId | null;
}

let serial = 0;

export const createNotifySlice: StateCreator<OCState, [], [], NotifySlice> = (set, get) => ({
  dockTide: null,
  setDockTide: t => set(s => {
    const cur = s.dockTide;
    if (cur === t || (cur && t && cur.conv === t.conv && cur.w === t.w && cur.room === t.room)) return s;
    return { dockTide: t };
  }),
  llTide: null,
  setLLTide: t => set(s => {
    const cur = s.llTide;
    if (cur === t || (cur && t && cur.room === t.room) || (!cur && !t)) return s;
    return { llTide: t };
  }),
  newConversation: (opts = {}) => {
    const s = get();
    if (s.editingDraft) return null;
    // W5-28 (S3002-06): its identity is the planet it takes coming into Organic (celestial/allocation.ts).
    const body = incomingBody({ holders: s.planets, locks: s.planetLocks, reserved: s.planetReserved }, s);
    const pick = { body, color: tintOf(body) };
    serial += 1;
    let id = `N${serial}`;
    while (s.conversations[id]) id = `N${++serial}`;
    const conv: Conversation = {
      id, title: opts.title ?? 'New conversation', body: pick.body, color: pick.color, contextUsed: 0, run: 'idle',
      items: [], subAgents: [], model: { name: 'GPT-6.1 Sol', effort: 'High' }, draft: '', queued: [], unread: 0,
      updatedMinutesAgo: 0,
    };
    const l = s.layout;
    if (opts.outside) { set({ conversations: { ...s.conversations, [id]: conv } }); return id; }
    const next = opts.toColumn
      ? { ...l, columns: [id, ...l.columns.slice(0, 2)], dock: [...l.columns.slice(2), ...l.dock], full: id }
      : { ...l, dock: [id, ...l.dock] };
    // Data first, then the layout; React batches both into one commit, so the planet and its Dock slot appear together.
    set({ conversations: { ...s.conversations, [id]: conv } });
    s.applyLayout(next);
    return id;
  },
});
