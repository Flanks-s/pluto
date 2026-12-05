
export interface Problem {
  /** One short line, e.g. "Couldn't start a sidechat". English product text: the island says it in the current
   *  language when the dictionary has it (S0201-14: add it to your area's dictionary, src/i18n/zh). */
  title: string;
  /** Why, in a few words (board: "Core refused"): product text like the title, or `{ text }` for words shown as they
   *  are (Core's own message, a conversation's title). */
  sub?: string | { text: string };
  /** The primary button: its word (product text, like the title) and what it does (board: "Retry"). None: only ✕. */
  action?: { label: string; run: () => void };
}

type Listener = (p: Problem) => void;
const listeners = new Set<Listener>();

/** Report a failed or refused operation. Never throws (ARCHITECTURE rule 12). */
export function reportProblem(p: Problem) {
  for (const l of [...listeners]) { try { l(p); } catch { /* rule 12 */ } }
}

/** The island subscribes here. Returns the unsubscribe function. */
export function onProblem(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
