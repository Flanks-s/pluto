// What the model picker keeps beside the conversation's own `model` (store `conversations[id].model`, which stays the
// one source for the model and reasoning shown everywhere). Owner: L6 (R20).
//
// Canopy (design/canopy/Prototype.dc.html:953-964) and macOS 0.8 (Core/ModelSettings.swift ModelSettings) keep, per
// conversation: the model, its reasoning, the speed, Daybreak, and the level each model was last used with (`memory`,
// so switching back restores it). They also keep the settings the chat last ran with (`base`): when the next message
// differs, the label turns accent with a pending dot and the picker shows "Reset to This Chat's Settings"
// (bundle.css:253-256, NativeComposerControls.swift:27). `base` is taken when the conversation is first seen and again
// each time a message of the user's lands in it (a send).
import { create } from 'zustand';
import { oc, useOC } from '../../store';
import type { ConvId } from '../../store/types';
import { onReset, register } from '../../debug/api';
import { catalogOf, coreModelChoice, effortFor, modelDef, type Speed } from './models';

export interface PickerSettings { name: string; id?: string; effort: string; speed: Speed; daybreak: boolean }
interface Extra { speed: Speed; daybreak: boolean; memory: Record<string, string> }
interface PickerState { extra: Record<ConvId, Extra>; base: Record<ConvId, PickerSettings> }

const NO_EXTRA: Extra = { speed: 1, daybreak: false, memory: {} };

export const usePicker = create<PickerState>()(() => ({ extra: {}, base: {} }));

const extraOf = (id: ConvId) => usePicker.getState().extra[id] ??
  (oc().conversations[id]?.coreDaybreak ? { ...NO_EXTRA, daybreak: true } : NO_EXTRA);

/** The conversation's settings for its next message. */
export function settingsOf(id: ConvId): PickerSettings | null {
  const c = oc().conversations[id];
  if (!c) return null;
  const m = modelDef(c.model.id ?? c.model.name) ?? catalogOf().find(v => v.isDefault) ?? catalogOf()[0];
  if (!m) return null;
  const x = extraOf(id);
  return { name: m.name, id: m.id, effort: effortFor(m, c.model.effort), speed: x.speed, daybreak: x.daybreak };
}

export const memoryOf = (id: ConvId) => extraOf(id).memory;

function takeBase(id: ConvId) {
  const s = settingsOf(id);
  if (s) usePicker.setState(p => ({ base: { ...p.base, [id]: s } }));
}

export const baseOf = (id: ConvId): PickerSettings | null => usePicker.getState().base[id] ?? null;

const same = (a: PickerSettings, b: PickerSettings) =>
  a.id === b.id && a.name === b.name && a.effort === b.effort && a.speed === b.speed && a.daybreak === b.daybreak;

/** Writes the next message's settings: model and reasoning into the conversation, the rest here. */
export function applySettings(id: ConvId, next: PickerSettings) {
  const cur = settingsOf(id);
  if (!cur) return;
  const live = oc().source === 'live-core';
  const definition = modelDef(next.id ?? next.name);
  if (live && (!definition || (definition.efforts.length && !definition.efforts.includes(next.effort)) ||
    !definition.speeds?.includes(next.speed) || (next.daybreak && !definition.daybreak))) return;
  if (!baseOf(id)) takeBase(id);
  const x = extraOf(id);
  // The level each model was last used with (macOS selectModel: memory[old] = effort before switching).
  const memory = { ...x.memory, [cur.id ?? cur.name]: cur.effort, [next.id ?? next.name]: next.effort };
  usePicker.setState(p => ({ extra: { ...p.extra, [id]: { speed: next.speed, daybreak: next.daybreak, memory } } }));
  if (cur.name !== next.name || cur.effort !== next.effort || (live && oc().conversations[id].model.id !== next.id)) {
    const model = live && definition ? coreModelChoice(definition.id, definition.wireEfforts?.[next.effort]) : { name: next.name, effort: next.effort };
    oc().patchConversation(id, { model });
  }
  const scope = oc().coreScope;
  if (live && scope) {
    try { localStorage.setItem(`${scope}:model:${id}`, JSON.stringify(next)); } catch { /* Optional local preference. */ }
  }
}

const modelKey = (m: { id?: string; name: string }) => m.id ?? m.name;

/** The label's speed, Daybreak, and pending change for the next message. `changed` (W5-17, Q11): the next message's
 *  model is not the one the chat last ran with, i.e. a model was switched in the picker since the last send. */
export function useModelMarks(id: ConvId) {
  const speed = usePicker(p => p.extra[id]?.speed ?? 1);
  const picked = usePicker(p => p.extra[id]?.daybreak);
  const reported = useOC(s => s.conversations[id]?.coreDaybreak);
  const daybreak = picked ?? reported ?? false;
  const base = usePicker(p => p.base[id]);
  const model = useOC(s => s.conversations[id]?.model);
  const pending = !!base && !!model && !same(base, { id: model.id, name: model.name, effort: model.effort, speed, daybreak });
  const changed = !!base && !!model && modelKey(base) !== modelKey(model);
  return { speed, daybreak, pending, changed };
}

// ---------- W5-17: a confirmed model switch, and its Undo for 8 s (Q11) ----------

export const UNDO_MS = 8000;
export interface ModelUndo { conv: ConvId; prev: PickerSettings; next: PickerSettings; until: number; n: number }
export const useModelUndo = create<{ undo: ModelUndo | null }>()(() => ({ undo: null }));
let undoTimer: ReturnType<typeof setTimeout> | undefined;
let undoSerial = 0;
const listeners = new Set<(u: ModelUndo) => void>();

/** Reporters (the action button's island, Normie's composer) hear each confirmed switch. */
export function onModelSwitch(fn: (u: ModelUndo) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

function clearUndo(conv?: ConvId) {
  const u = useModelUndo.getState().undo;
  if (!u || (conv && u.conv !== conv)) return;
  clearTimeout(undoTimer);
  useModelUndo.setState({ undo: null });
}

/** The picker's "Switch to …" (or Return): the one way a model switch is applied. Level and speed alone never come
 *  here (they apply at once). The settings before it are kept for Undo. */
export function confirmSwitch(id: ConvId, next: PickerSettings) {
  const prev = settingsOf(id);
  if (!prev) return;
  applySettings(id, next);
  const now = settingsOf(id);
  if (!now || modelKey(now) === modelKey(prev)) return;
  clearTimeout(undoTimer);
  const undo: ModelUndo = { conv: id, prev, next: now, until: Date.now() + UNDO_MS, n: ++undoSerial };
  useModelUndo.setState({ undo });
  undoTimer = setTimeout(() => {
    if (useModelUndo.getState().undo === undo) useModelUndo.setState({ undo: null });
  }, UNDO_MS);
  for (const fn of [...listeners]) { try { fn(undo); } catch { /* a reporter never breaks the switch */ } }
}

/** Undo the last confirmed switch while its 8 s last; true if it did. */
export function undoSwitch(n?: number): boolean {
  const u = useModelUndo.getState().undo;
  if (!u || (n !== undefined && u.n !== n) || Date.now() > u.until) return false;
  clearUndo();
  applySettings(u.conv, u.prev);
  return true;
}

// A message of the user's landing in a conversation: what it was sent with becomes the chat's settings (so the
// "changed" ring goes and the Undo with it: board 3 send). Mock: new items are only ever appended, so only the new tail
// is looked at; a shorter list means a Reset, which forgets everything. Live Core: Core accepting a send (the write
// receipt turns `accepted` for a new turn); history pages that arrive later are not sends.
let watching = false;
export function watchSends() {
  if (watching) return;
  watching = true;
  const sent = (id: ConvId) => { if (baseOf(id)) takeBase(id); clearUndo(id); };
  useOC.subscribe((s, prev) => {
    if (s.source === 'live-core') {
      if (s.coreWrites === prev.coreWrites) return;
      for (const id in s.coreWrites) {
        const r = s.coreWrites[id]?.receipt, was = prev.coreWrites[id]?.receipt;
        if (r?.state === 'accepted' && r !== was && (was?.state !== 'accepted' || was.turnId !== r.turnId)) sent(id);
      }
      return;
    }
    if (s.conversations === prev.conversations) return;
    for (const id in s.conversations) {
      const c = s.conversations[id], p = prev.conversations[id];
      if (!p || c.items === p.items) continue;
      if (c.items.length < p.items.length) { forget(id); clearUndo(id); continue; }
      for (let i = p.items.length; i < c.items.length; i++) {
        if (c.items[i].kind === 'user') { sent(id); break; }
      }
    }
  });
  onReset(() => { usePicker.setState({ extra: {}, base: {} }); clearUndo(); });
}

function forget(id: ConvId) {
  usePicker.setState(p => {
    const extra = { ...p.extra }, base = { ...p.base };
    delete extra[id]; delete base[id];
    return { extra, base };
  });
}

export function restoreCorePicker(id: ConvId) {
  const scope = oc().coreScope;
  if (!scope || baseOf(id)) return;
  try {
    const saved = JSON.parse(localStorage.getItem(`${scope}:model:${id}`) ?? 'null') as PickerSettings | null;
    if (saved) applySettings(id, saved);
  } catch { /* Ignore obsolete local preferences. */ }
}

// Drivers (S3002-04 checks): set a chat's next-message settings directly, as the picker's applied state ({ name,
// effort, speed, daybreak } merged over the current ones), or read the switch and Undo state.
register('model.apply', (id, next) => {
  const cur = typeof id === 'string' ? settingsOf(id) : null;
  if (!cur || !next || typeof next !== 'object') return false;
  const n = { ...cur, ...(next as Partial<PickerSettings>) };
  const def = modelDef(n.id && n.name === cur.name ? n.id : n.name);
  if (!def) return false;
  applySettings(id as ConvId, { ...n, id: def.id, name: def.name, effort: effortFor(def, n.effort) });
  return settingsOf(id as ConvId);
});
register('model.undoState', () => {
  const u = useModelUndo.getState().undo;
  return u ? { conv: u.conv, prev: u.prev.name, next: u.next.name, left: Math.max(0, u.until - Date.now()) } : null;
});
