// window.__oc: a small, never-throwing API for drivers, the debug panel and acceptance scripts.
// Rule (WinUI lesson U-CRASH): nothing here may throw into the app. Every entry point catches and reports.
import { oc } from '../store';
import { flags, type Flags } from '../flags';

type Fn = (...args: never[]) => unknown;

function safe<T extends Fn>(name: string, fn: T): T {
  return ((...args: Parameters<T>) => {
    try {
      return fn(...args);
    } catch (err) {
      console.warn(`[__oc.${name}] ignored error`, err);
      return undefined;
    }
  }) as T;
}

export interface OcDebugApi {
  /** Full reset: mock engine timers, data, layout, overlays (M-RESET, M26). */
  reset: () => void;
  /** Snapshot of the store for drivers (plain JSON). */
  state: () => unknown;
  /** Lanes register extra actions here (e.g. inject events) via register(). */
  actions: Record<string, (...args: unknown[]) => unknown>;
  register: (name: string, fn: (...args: unknown[]) => unknown) => void;
}

declare global {
  interface Window { __oc?: OcDebugApi }
}

/** Set by the mock engine: stops its timers, re-seeds the store and starts again. */
let resetHandler: (() => void) | null = null;
export function setResetHandler(fn: (() => void) | null) { resetHandler = fn; }

function storeReset() {
  const s = oc();
  s.resetData();
  s.resetLayout();
  s.resetOverlays();
}

/** Lanes that keep state outside the store (drag in flight, notifications, mode flights) clear it on Reset. */
const resetSubscribers = new Set<() => void>();

/**
 * Subscribe to Reset (`window.__oc.reset()` and the debug panel's Reset). Called after the mock engine has stopped
 * its timers and re-seeded the store, in subscription order, each one guarded. Returns the unsubscribe function.
 */
export function onReset(fn: () => void): () => void {
  resetSubscribers.add(fn);
  return () => { resetSubscribers.delete(fn); };
}

/** The one Reset: engine (or store) first, then every subscriber. Never throws. */
export function resetAll() {
  if (oc().editingDraft) return;
  try {
    if (resetHandler) resetHandler();
    else storeReset();
  } catch (err) {
    console.warn('[reset] ignored error', err);
  }
  for (const fn of [...resetSubscribers]) {
    try { fn(); } catch (err) { console.warn('[reset subscriber] ignored error', err); }
  }
}

export function installDebugApi() {
  const actions: OcDebugApi['actions'] = {};
  window.__oc = {
    reset: safe('reset', resetAll),
    state: safe('state', () => {
      const { conversations, layout, mode, overlay, layoutRev } = oc();
      return JSON.parse(JSON.stringify({ conversations, layout, mode, overlay, layoutRev }));
    }),
    actions,
    register: (name, fn) => { actions[name] = safe(name, fn as Fn) as (...args: unknown[]) => unknown; },
  };
  // S0102-04 W6-33: the code-level switches (src/flags.ts), read and, for self-judging steps, flipped. Booleans only.
  actions.flags = safe('flags', (patch?: unknown) => {
    if (patch && typeof patch === 'object') {
      for (const [k, v] of Object.entries(patch)) if (k in flags && typeof v === 'boolean') flags[k as keyof Flags] = v;
    }
    return { ...flags };
  }) as (...args: unknown[]) => unknown;
}

/** Register an action on window.__oc.actions (wrapped so it never throws). Safe to call before install: it waits. */
const early: [string, (...args: unknown[]) => unknown][] = [];
export function register(name: string, fn: (...args: unknown[]) => unknown) {
  if (window.__oc) window.__oc.register(name, fn);
  else {
    early.push([name, fn]);
    queueMicrotask(() => {
      if (!window.__oc) return;
      for (const [n, f] of early.splice(0)) window.__oc.register(n, f);
    });
  }
}
