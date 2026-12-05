import { oc, useOC } from '../../../store';
import { register } from '../../../debug/api';
import { savedArrangement } from '../editingState';
import { APP_MIN, SLOT, chatCount, editGeo, maxCols, minWindow, nameSlot, setChatCount, setNameSlot, textWidth,
  windowMin } from '../positionGeometry';
import { shortNameOf } from '../../../core/shortNames';
import { TAG_PAD } from '../band/bandFrame';

const idle = (fn: () => void) => {
  const ric = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(fn, { timeout: 1500 }); else window.setTimeout(fn, 200);
};

let writtenCw = '';
let minAsked = '';

function organicCount(): number {
  try { return savedArrangement(oc()).arr.length; } catch { return chatCount(); }
}
/** The widest short name's tag among the chats in Organic (board SLOT). A chat whose short name has not been made yet
 *  shows its title, uncut, but does not widen the slot: a title is the stand-in until the indexer's short name arrives
 *  (requested on entering editing), and must not push the window's minimum toward the cap. */
function organicSlot(): number {
  try {
    const s = oc();
    let w = 0;
    for (const id of savedArrangement(s).arr) {
      const name = shortNameOf(id, s);
      if (name) w = Math.max(w, textWidth(name) + TAG_PAD);
    }
    return w || SLOT;
  } catch { return nameSlot(); }
}

export function editColumnWidth(): number {
  try { return editGeo(window.innerWidth, window.innerHeight, chatCount()).fit.cw; } catch { return 290; }
}

/** The column width for this window and count, on <html> as --dr-cw (only when it changed). */
function writeCw() {
  const G = editGeo(window.innerWidth, window.innerHeight, chatCount());
  const v = `${G.fit.cw}px`;
  if (v === writtenCw) return;
  writtenCw = v;
  document.documentElement.style.setProperty('--dr-cw', v);
}

/** The stage's place for editingPhase's transform (S0102-D4b writes these at load / resize / theme; when only the
 *  chat count changed the fit may differ, so they are refreshed here, only if a value is already there and differs). */
function refreshStageVars() {
  const root = document.documentElement.style;
  if (!root.getPropertyValue('--oc-ed-s')) return;
  const f = editGeo(window.innerWidth, window.innerHeight, chatCount()).fit;
  const want: Record<string, string> = { '--oc-ed-x': `${f.x.toFixed(2)}px`, '--oc-ed-y': `${f.y.toFixed(2)}px`,
    '--oc-ed-s': f.sx.toFixed(5) };
  for (const [k, v] of Object.entries(want)) if (root.getPropertyValue(k) !== v) root.setProperty(k, v);
}

function askMinSize() {
  const shell = (window as Window & { ocShell?: { setMinSize?: (w: number, h: number) => void } }).ocShell;
  if (!shell?.setMinSize) return;
  const organic = oc().mode === 'organic';
  idle(() => {
    try {
      const m = organic ? windowMin(chatCount()) : APP_MIN;
      const key = `${m.w}x${m.h}`;
      if (key === minAsked) return;
      minAsked = key;
      shell.setMinSize!(m.w, m.h);
    } catch (e) { console.error('[oc.editLayout] min size', e); }
  });
}

function sync(countChanged: boolean) {
  try {
    writeCw();
    if (countChanged) refreshStageVars();
  } catch (e) { console.error('[oc.editLayout]', e); }
  askMinSize();
}

if (typeof window !== 'undefined') {
  // The count follows Organic's chats, except while a draft is open (it holds the count it opened with).
  useOC.subscribe((s, prev) => {
    if (s.editingDraft) return;
    const relevant = s.layout !== prev.layout || s.autoSnapshot !== prev.autoSnapshot || s.newChatDraft !== prev.newChatDraft
      || s.newChatHidden !== prev.newChatHidden || s.planets !== prev.planets || s.mode !== prev.mode
      || s.conversations !== prev.conversations || s.shortNames !== prev.shortNames || !!prev.editingDraft;
    if (!relevant) return;
    const was = chatCount(), wasSlot = nameSlot();
    setChatCount(organicCount());
    setNameSlot(organicSlot());
    const changed = chatCount() !== was || nameSlot() !== wasSlot;
    if (changed || s.mode !== prev.mode || !!prev.editingDraft) sync(changed);
  });
  window.addEventListener('resize', () => sync(false));
  window.setTimeout(() => { try { setChatCount(organicCount()); setNameSlot(organicSlot()); } catch { /* */ } sync(true); }, 0);
}

register('editLayout.state', () => {
  const W = window.innerWidth, H = window.innerHeight, n = chatCount();
  const G = editGeo(W, H, n);
  return { W, H, n, slot: nameSlot(), kmax: maxCols(W), cw: G.fit.cw, why: G.why, fit: G.fit, min: minWindow(n),
    ask: windowMin(n), minAsked };
});
/** Checks: the minimum for n chats with this name slot (the board's numbers come with its 85 px slot). */
register('editLayout.minWindow', (n: unknown, sl: unknown) =>
  minWindow(typeof n === 'number' ? n : chatCount(), typeof sl === 'number' ? sl : nameSlot()));
register('editLayout.geo', (w: unknown, h: unknown, n: unknown, sl: unknown) => {
  const G = editGeo(Number(w) || window.innerWidth, Number(h) || window.innerHeight, Number(n) || chatCount(),
    typeof sl === 'number' ? sl : nameSlot());
  return { cw: G.fit.cw, why: G.why, fit: G.fit, kmax: G.kmax, ROW: G.ROW };
});
/** Checks on mock data only: give Organic's chats these titles, in order (the board's names, so the band and the window
 *  minimum are compared on the board's own data). Refused outside the mock. */
register('editLayout.titles', (titles: unknown) => {
  const s = oc();
  if (s.source !== 'mock' || !Array.isArray(titles)) return false;
  savedArrangement(s).arr.forEach((id, i) => { if (typeof titles[i] === 'string') s.patchConversation(id, { title: titles[i] }); });
  return true;
});
