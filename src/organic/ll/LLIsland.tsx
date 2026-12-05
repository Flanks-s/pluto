// The action button's island (S3001-04). Board Flow, "LL's own island": the button widens in place into a 44 px glass
// capsule in the Dock row and the leftmost bar gives way (down to 84), like a Dock planet's Tide squeezes the last bar.
// One line, a primary button, ✕. One channel for three kinds:
// - help: 3 right-clicks on empty space within 10 s (intent/askHelp, once a session; off by src/flags.ts
//   askHelpIsland since W6-33): "Looking for something?" [Options] opens the button's menu. The menu's "What can this
//   button do?" answers instead (S0102-07, principle 5: context aware): the button's gestures in one line, no button
//   (showHowIsland).
// - notice: what used to be LL's badge and attention panel. A conversation outside the Organic layout (no column, no
//   Dock planet, so no Pulse and no Tide can show it) starts to need the user: its title, why, [Open].
// - error (W4-19): an operation the user asked for failed or was refused (problems.ts: a sidechat that cannot start,
//   Core refusing a send, a stop or a rename): what, why, and [Show] / the reporter's own action.
// - undo (S3002-04, W5-17, board 3): a confirmed model switch, "Model → GPT-6 Luna High" over "From your next message",
//   and [Undo 8s] counting down; it goes when the 8 s are up (Q11) or the first message is sent with the new model.
// It folds away while anything is dragged, while the trash is out, and while the button is out of sight;
// it comes back after. Hovering it opens nothing; it only holds a notice or an error open.
//
// Motion: the capsule's room is one spring (L4's Tide springs, NotifyController N.T_OPEN .42/.80, T_CLOSE .50/.86),
// published to the store every frame (llTide) so the bar's edge and the capsule move as one (L4 WM02). The words keep
// their own width and are clipped by the capsule (rule 4); they come in as it widens and go as it narrows, so the glass
// is never bare (board: content blur 6 px).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { oc, useOC } from '../../store';
import type { Conversation, ConvId } from '../../store/types';
import { Planet } from '../../celestial/Planet';
import { attentionOf } from '../dock/status';
import { onAskHelp } from '../intent';
import { onReset } from '../../debug/api';
import { dragController } from '../drag/DragLayer';
import { Loop, Spr, sm, type Tune } from '../drag/kit';
import type { LLIslandGeometry } from '../layout/geometry';
import { onProblem, type Problem } from './problems';
import { onModelSwitch, undoSwitch, useModelUndo } from '../composer/pickerStore';
import { tr, useLang, useT, type Lang, type Msg, type Vars } from '../../i18n';

export type IslandKind = 'help' | 'notice' | 'error' | 'undo';

/** S0201-14: what the island says. A plain string shows as it is (a conversation's title, Core's own message);
 *  `{ msg }` is English product text, said in the current language where shown (an unknown one, e.g. another lane's
 *  problem not in the dictionary, shows as given). Kept as msgids so a language switch reaches an island that is out. */
/** `names`: vars that are themselves msgids (the Drawer's name), said in the language too. */
type Words = string | { msg: string; vars?: Vars; names?: string[] };
const said = (msg: Msg, vars?: Vars, names?: string[]): Words => ({ msg, vars, names });
function say(words: Words | undefined, lang?: Lang): string {
  if (words === undefined) return '';
  if (typeof words === 'string') return words;
  const vars = words.vars && words.names ? Object.fromEntries(Object.entries(words.vars).map(([k, v]) =>
    [k, words.names!.includes(k) ? tr(String(v), undefined, lang) : v])) : words.vars;
  return tr(words.msg, vars, lang);
}

interface Item {
  id: number;
  kind: IslandKind;
  title: Words;
  sub?: Words;
  primary?: Words;
  run?: () => void;
  conv?: ConvId;
  /** A notice for a conversation outside the Organic layout (it folds once that one comes in). */
  outside?: boolean;
  /** Seconds it stays out unhovered (null: until dismissed). */
  ttl: number | null;
  /** A hard end (ms, Date.now()), hovered or not: Undo's 8 s (Q11). */
  until?: number;
  /** The title over its line, as Undo draws them (the "What can this button do?" answer). */
  stack?: boolean;
}

/** Numbers: board Flow ISLAND (h 44, words from 54 = the button + 10, right pad 6) and NotifyController's Tide springs. */
export const ISLAND = {
  h: 44,
  /** The words start this far from the capsule's left: the 36 px button sits 4 in, then 10 (board: 44 + 10 = 54). */
  textLeft: 50,
  padRight: 6,
  open: [0.42, 0.8] as Tune,
  close: [0.5, 0.86] as Tune,
  /** The words: in over this much widening past the button, blurred 6 px when out (board icBlur 6). */
  wordsSpan: 90,
  blur: 6,
  /** Pinned in the drawer's slot the island floats over the drawer, at most this wide. */
  pinnedMax: 300,
  /** Too little room in the row for the buttons and some words (a narrow window): the island rises out of the button
   *  instead and floats this far above its place (the 44 px capsule plus a 12 px gap), squeezing nothing. */
  rise: 56,
  /** Floating, the words start 14 in (the button is not inside it). */
  floatLeft: 14,
  /** The fewest words worth showing beside the buttons before the island floats instead. */
  minWords: 96,
  /** Read time unhovered: a notice 8 s, an error 12 s, the help ask 20 s (the boards keep them until ✕; these keep a
   *  missed one from holding the bar narrow for good). */
  ttl: { notice: 8, error: 12, help: 20, undo: 8 } as Record<IslandKind, number>,
} as const;

/** Where the island anchors: LL's drawn centre and whether it shows (LLButton writes it every LL frame). */
export const islandAnchor = { x: 0, y: 0, visible: true, pinned: false };

let serial = 0;

class IslandCtl {
  want: Item | null = null;
  shown: Item | null = null;
  readonly r = new Spr(0);
  /** The words' natural width for `shown` (measured once it renders). */
  natural = 0;
  /** Everything but the words (dot, buttons, gaps): what the capsule needs besides `minWords`. */
  fixed = 0;
  measuredFor = -1;
  /** The language the words were measured in (a switch measures them again). */
  measuredLang = '';
  /** Where the words start: after the button inside the capsule, or near its left end when it floats free of it. */
  lead() { return this.floating ? ISLAND.floatLeft : ISLAND.textLeft; }
  /** The capsule floats above the button (no room in the row for it); `floatR` is the room it opens to there. */
  floating = false;
  private floatR = 1;
  hover = false;
  /** Read time left (s) while it is not running; `deadline` (ms) while it runs (out, not hovered). */
  private left = Infinity;
  private deadline: number | null = null;
  private ttlTimer = 0;
  geo: LLIslandGeometry | undefined;
  /** The view re-renders when `shown` changes. */
  onShown: () => void = () => {};
  el: { box: HTMLElement | null; row: HTMLElement | null } = { box: null, row: null };
  readonly loop = new Loop(dt => this.tick(dt));

  show(it: Omit<Item, 'id'>) {
    this.want = { ...it, id: ++serial };
    this.left = it.ttl ?? Infinity;
    this.deadline = null;
    this.kick();
  }
  dismiss(kind?: IslandKind) {
    if (!this.want || (kind && this.want.kind !== kind)) return;
    this.want = null;
    this.kick();
  }
  kick() { this.loop.kick(); }
  get open() { return !!this.shown && this.shown === this.want && this.r.x > 0.5; }

  /** Anything carried, the trash, the button out of sight, a mode flight, the menu over it: fold. */
  blocked() {
    const s = oc();
    return s.mode !== 'organic' || s.dragging || s.llCarry || !islandAnchor.visible
      || !!dragController()?.trashOut() || s.overlay.kind === 'llMenu' || !!document.querySelector('.oc-flight-catch');
  }

  /** The widest the capsule may be where it is (in the row: what the bar can give; floating or pinned: its own). */
  private most(): number {
    if (islandAnchor.pinned) return ISLAND.pinnedMax;
    if (this.floating) return Math.max(ISLAND.h, innerWidth - 12 - (islandAnchor.x - ISLAND.h / 2));
    const g = this.geo;
    return g ? g.cap + g.base : ISLAND.h;
  }
  /** Whether the row has room for the buttons and some words; decided when the island opens (not while it moves). */
  private decideFloat() {
    const g = this.geo, need = ISLAND.textLeft + this.fixed + ISLAND.minWords + ISLAND.padRight;
    this.floating = !islandAnchor.pinned && !!g && g.cap + g.base < Math.min(need, ISLAND.textLeft + this.natural + ISLAND.padRight);
  }
  private target(): number {
    const it = this.shown;
    if (!it || it !== this.want || this.measuredFor !== it.id || this.blocked()) return 0;
    if (this.r.x <= 0.5) this.decideFloat();
    const w = Math.min(this.lead() + this.natural + ISLAND.padRight, this.most());
    if (islandAnchor.pinned || this.floating) { this.floatR = Math.max(1, w - ISLAND.h); return w - ISLAND.h; }
    return Math.max(0, w - (this.geo?.base ?? 0));
  }
  /** The capsule's width for room `r`. */
  width(r = this.r.x) {
    if (islandAnchor.pinned || this.floating) return ISLAND.h + r;
    return Math.max(ISLAND.h, r + (this.geo?.base ?? 0));
  }

  private tick(dt: number): boolean {
    // The one that wants the row is not the one out: fold first, then change hands (as L4's Tide row).
    if (this.want !== this.shown && this.r.x <= 0.5) {
      this.shown = this.want; this.r.set(0);
      this.onShown();
    }
    const goal = this.target();
    const moving = this.r.step(goal, dt, goal > this.r.x ? ISLAND.open : ISLAND.close);
    const s = oc();
    const room = Math.round(this.r.x * 10) / 10;
    s.setLLTide(!islandAnchor.pinned && !this.floating && room > 0.05 ? { room } : null);
    this.paint();
    // Read time runs only while it is out (fully settled or not) and not hovered; folded or hovered, it waits.
    const t = performance.now();
    const running = !!this.want && this.want === this.shown && this.open && !this.hover && Number.isFinite(this.left);
    if (running && this.deadline === null) this.deadline = t + this.left * 1000;
    if (!running && this.deadline !== null) { this.left = Math.max(0, (this.deadline - t) / 1000); this.deadline = null; }
    clearTimeout(this.ttlTimer); this.ttlTimer = 0;
    const until = this.want?.until;
    if (until !== undefined && Date.now() >= until) { this.want = null; this.deadline = null; return true; }
    if (this.deadline !== null) {
      if (t >= this.deadline) { this.want = null; this.deadline = null; return true; }
      this.ttlTimer = window.setTimeout(() => this.kick(), this.deadline - t + 10);
    }
    if (until !== undefined && !this.ttlTimer) {
      this.ttlTimer = window.setTimeout(() => this.kick(), until - Date.now() + 10);
    }
    return moving || (this.want !== this.shown);
  }

  private painted = '';
  paint() {
    const { box, row } = this.el;
    if (!box) return;
    const w = this.width();
    // Nothing changed since the last frame (the anchor, the width, what is out): write nothing.
    const key = `${islandAnchor.x.toFixed(2)},${islandAnchor.y.toFixed(2)},${w.toFixed(2)},${this.open},${this.shown?.id ?? 0},${this.natural},${this.geo?.cap ?? 0},${this.geo?.base ?? 0},${this.floating}`;
    if (key === this.painted) return;
    this.painted = key;
    const k = sm((w - ISLAND.h) / 12);
    // Floating, it rises out of the button as it widens and sinks back into it as it folds.
    const up = this.floating ? ISLAND.rise * sm(this.r.x / this.floatR) : 0;
    box.style.left = `${(islandAnchor.x - ISLAND.h / 2).toFixed(2)}px`;
    box.style.top = `${(islandAnchor.y - ISLAND.h / 2 - up).toFixed(2)}px`;
    box.style.width = `${w.toFixed(2)}px`;
    box.style.opacity = k.toFixed(3);
    box.style.visibility = k <= 0.001 ? 'hidden' : 'visible';
    box.style.pointerEvents = this.open && w > ISLAND.h + 40 ? 'auto' : 'none';
    if (row) {
      const q = sm((w - ISLAND.h - 8) / ISLAND.wordsSpan);
      row.style.opacity = q.toFixed(3);
      const b = (1 - q) * ISLAND.blur, bq = b < 0.75 ? 0 : Math.round(b / 1.5) * 1.5;
      row.style.filter = bq === 0 ? 'none' : `blur(${bq}px)`;
      // The words keep the width they will have open (rule 4): the capsule clips them while it moves.
      const full = this.shown ? this.lead() + this.natural + ISLAND.padRight : w;
      const finalW = Math.min(full, this.most());
      row.style.left = `${this.lead()}px`;
      row.style.width = `${Math.max(0, finalW - this.lead() - ISLAND.padRight).toFixed(1)}px`;
    }
  }

  state() {
    // The title in English, as the checks read it in every language.
    return { kind: this.shown?.kind ?? null, want: this.want?.kind ?? null, title: this.shown ? say(this.shown.title, 'en') : null,
      room: Math.round(this.r.x * 10) / 10, w: Math.round(this.width() * 10) / 10, open: this.open, floating: this.floating };
  }
}

/** The one island (the button, its menu and the reporters talk to it). */
export const island = new IslandCtl();

/** The 3-right-click ask (intent/askHelp): "Looking for something?" [Options] opens the button's menu. */
export function showHelpIsland() {
  island.show({ kind: 'help', title: said('Looking for something?'), primary: said('Options'), ttl: ISLAND.ttl.help,
    run: () => oc().openOverlay({ kind: 'llMenu' }) });
}

/** The menu's "What can this button do?" answered where it was asked (S0102-07; director 12-01 from lane S0102-04's
 *  CANDIDATES: the ask "Looking for something?" [Options] only reopened the same menu): its gestures per HANDOFF-W6-15
 *  (click, drag, right-click; no hold), the title over one line (the capsule's room at 1296 wide is ~250 px of words),
 *  nothing to press but ✕. Drag: onto a chat focuses it, into the well edits, onto the trash leaves Organic. */
export function showHowIsland() {
  island.show({ kind: 'help', title: said('Click: {drawer}', { drawer: 'Drawer' }, ['drawer']),
    sub: said('Drag: focus, edit or leave · Right-click: menu'),
    stack: true, ttl: ISLAND.ttl.help });
}

/** Bring a conversation forward: into its column, or into the full column's place from the Dock (or from outside the
 *  Organic layout, by way of the Dock). */
function bringIn(id: ConvId) {
  const s = oc(), l = s.layout;
  if (s.mode !== 'organic' || s.editingDraft) return;
  if (l.columns.includes(id)) { if (l.arrangement !== 'focused') s.focusColumn(id); return; }
  if (!l.dock.includes(id)) s.applyLayout({ ...l, dock: [id, ...l.dock] });
  const n = oc().layout;
  if (n.arrangement === 'focused' || !n.full) s.openFocused(id);
  else s.swapIntoColumn(id, n.full);
}

function problemItem(p: Problem): Omit<Item, 'id'> {
  const sub = p.sub === undefined ? undefined : typeof p.sub === 'string' ? { msg: p.sub } : p.sub.text;
  return { kind: 'error', title: { msg: p.title }, sub, primary: p.action && { msg: p.action.label }, run: p.action?.run,
    ttl: ISLAND.ttl.error };
}

/** What a conversation needs from the user, red or yellow only: dock/status attentionOf's lines, without copying its
 *  items (this runs on every store change, over every conversation Core knows). */
function needs(c: Conversation): Msg | null {
  if (c.run === 'failed') return 'Stopped by an error';
  if (c.run === 'running') {
    for (let i = c.items.length - 1; i >= 0; i--) {
      const it = c.items[i];
      if (it.kind === 'error') { if (it.meta?.stillRunning) return 'Error, still running'; break; }
    }
  }
  if (c.pending?.approval) return '1 approval needs you';
  if (c.pending?.question) return 'A question for you';
  return null;
}
const needsCache = new WeakMap<Conversation, Msg | null>();

/** Conversations outside the Organic layout that need the user now (red or yellow), sidechats and archived left out. */
function outsideAttention(): Map<ConvId, Msg> {
  const s = oc(), l = s.layout;
  const inside = new Set([...l.columns, ...l.dock, ...(l.parked ?? [])]);
  const out = new Map<ConvId, Msg>();
  for (const c of Object.values(s.conversations)) {
    if (inside.has(c.id) || c.parentId || c.archived || c.id === s.newChatDraft) continue;
    let line = needsCache.get(c);
    if (line === undefined) { line = needs(c); needsCache.set(c, line); }
    if (line) out.set(c.id, line);
  }
  return out;
}

export function LLIsland({ geo }: { geo: LLIslandGeometry | undefined }) {
  const [, setN] = useState(0);
  // S0201-14: the words follow the language; a switch re-renders them and measures them again.
  const t = useT(), lang = useLang();
  const box = useRef<HTMLDivElement>(null), row = useRef<HTMLDivElement>(null);
  island.geo = geo;
  useLayoutEffect(() => {
    island.el = { box: box.current, row: row.current };
    island.onShown = () => setN(n => n + 1);
    island.paint();
    return () => { island.onShown = () => {}; };
  }, []);
  // The capsule follows the geometry's base and cap (a Tide on the same bar, a resize).
  useEffect(() => { island.kick(); }, [geo?.base, geo?.cap]);
  // Measure the words of what is out now, at their natural width.
  const shown = island.shown;
  useLayoutEffect(() => {
    const r = row.current;
    if (!r || !shown || (island.measuredFor === shown.id && island.measuredLang === lang)) return;
    r.style.width = 'max-content';
    island.natural = Math.ceil(r.getBoundingClientRect().width);
    // Everything that does not shrink (dot, buttons) and the gaps between the row's children.
    const kids = [...r.children] as HTMLElement[];
    const gap = parseFloat(getComputedStyle(r).columnGap) || 0;
    const words = '.oc-lli-t, .oc-lli-s, .oc-lli-stack';
    island.fixed = kids.filter(k => !k.matches(words)).reduce((a, k) => a + k.getBoundingClientRect().width, 0)
      + gap * Math.max(0, kids.length - 1);
    island.measuredFor = shown.id;
    island.measuredLang = lang;
    island.paint();
    island.kick();
  });

  // Sources: the right-click ask, problems, Core write failures, attention outside the layout; and the folds.
  useEffect(() => {
    const offs: (() => void)[] = [];
    offs.push(onAskHelp(() => showHelpIsland()));
    offs.push(onProblem(p => island.show(problemItem(p))));
    // W5-17: a model switch confirmed in Organic offers its Undo here (Normie shows it by its composer).
    offs.push(onModelSwitch(u => {
      if (oc().mode !== 'organic') return;
      // The model's name (and its effort word, as the picker gives it) is not translated.
      const model = `${u.next.name}${u.next.effort ? ` ${u.next.effort}` : ''}`;
      island.show({ kind: 'undo', title: said('Model → {model}', { model }),
        sub: said('From your next message'), primary: said('Undo'), conv: u.conv, ttl: null, until: u.until,
        run: () => { undoSwitch(u.n); } });
    }));
    // The Undo is gone (sent with the new model, undone, run out, Reset): its island goes with it.
    offs.push(useModelUndo.subscribe(m => { if (!m.undo && island.want?.kind === 'undo') island.dismiss('undo'); }));
    let seen = outsideAttention();
    offs.push(useOC.subscribe((s, prev) => {
      if (s.dragging !== prev.dragging || s.llCarry !== prev.llCarry || s.mode !== prev.mode || s.overlay !== prev.overlay
        || s.layout !== prev.layout || s.drawerPinned !== prev.drawerPinned) island.kick();
      if (s.coreWrites !== prev.coreWrites) {
        for (const [id, w] of Object.entries(s.coreWrites)) {
          const was = prev.coreWrites[id];
          const refused = w.receipt?.state === 'refused' && was?.receipt?.state !== 'refused';
          const failed = !!w.error && w.error !== was?.error;
          if (!refused && !failed) continue;
          const title = s.conversations[id]?.title;
          // Core's own message (or the conversation's title) shows as it is.
          const why = (refused && w.receipt && 'message' in w.receipt ? w.receipt.message : w.error) ?? title;
          island.show(problemItem({
            title: refused ? 'Couldn’t send' : 'Core couldn’t do that',
            sub: why === undefined ? undefined : { text: why },
            action: { label: 'Show', run: () => bringIn(id) },
          }));
        }
      }
      if (s.conversations !== prev.conversations || s.layout !== prev.layout) {
        const now = outsideAttention();
        for (const [id, line] of now) {
          if (seen.has(id)) continue;
          const c = s.conversations[id];
          if (c) island.show({ kind: 'notice', title: c.title, sub: { msg: line }, primary: said('Open'), conv: id, outside: true,
            ttl: ISLAND.ttl.notice, run: () => bringIn(id) });
        }
        // A notice whose conversation no longer needs the user, or (one from outside) came into the layout, folds.
        const w = island.want, wc = w?.conv ? s.conversations[w.conv] : undefined;
        const a = attentionOf(wc);
        if (w?.kind === 'notice' && w.conv && (!a || (a.tone !== 'red' && a.tone !== 'yellow') || (w.outside && !now.has(w.conv)))) island.dismiss('notice');
        seen = now;
      }
    }));
    offs.push(onReset(() => { island.want = null; island.shown = null; island.r.set(0); oc().setLLTide(null); seen = outsideAttention(); island.paint(); setN(n => n + 1); }));
    try {
      window.__oc?.register('ll.island', (kind?: unknown, a?: unknown, b?: unknown) => {
        if (kind === 'help') showHelpIsland();
        else if (kind === 'error') island.show(problemItem({ title: String(a ?? 'Couldn’t start a sidechat'), sub: String(b ?? 'Core refused') }));
        else if (kind === 'notice') {
          const c = oc().conversations[String(a)];
          if (c) {
            island.show({ kind: 'notice', title: c.title, sub: { msg: String(b ?? attentionOf(c)?.line ?? 'needs you') },
              primary: said('Open'), conv: c.id, ttl: null, run: () => bringIn(c.id) });
          }
        } else if (kind === 'dismiss') island.dismiss();
        return island.state();
      });
    } catch { /* debug only */ }
    return () => {
      for (const f of offs) f();
      oc().setLLTide(null);
    };
  }, []);

  const it = shown;
  const act = () => { const run = it?.run; island.dismiss(); try { run?.(); } catch { /* rule 12 */ } };
  return (
    <div className={`oc-lli oc-lli-${it?.kind ?? 'none'}`} ref={box} role={it ? 'status' : undefined}
      onPointerEnter={() => { island.hover = true; island.kick(); }}
      onPointerLeave={() => { island.hover = false; island.kick(); }}>
      <div className="oc-lli-row" ref={row} style={{ left: ISLAND.textLeft } as CSSProperties}>
        {it?.kind === 'notice' && it.conv && <span className="oc-lli-dot"><Planet conv={it.conv} size={14} variant="menu" satellites={false} /></span>}
        {it?.kind === 'error' && <span className="oc-lli-dot oc-lli-dot-red" />}
        {it?.kind === 'undo' || it?.stack ? (
          <span className="oc-lli-stack">
            <span className="oc-lli-t">{say(it.title)}</span>
            {it.sub && <span className="oc-lli-s">{say(it.sub)}</span>}
          </span>
        ) : (
          <>
            {it && <span className="oc-lli-t">{say(it.title)}</span>}
            {it?.sub && <span className="oc-lli-s">{say(it.sub)}</span>}
          </>
        )}
        {it?.primary && (
          <button type="button" className="oc-lli-p" data-island-action={it.kind} onClick={act}>
            {say(it.primary)}{it.until !== undefined && <> <Countdown until={it.until} /></>}
          </button>
        )}
        {it && it.kind !== 'undo' && (
          <button type="button" className="oc-lli-x" aria-label={t('Dismiss')} onClick={() => island.dismiss()}>✕</button>
        )}
      </div>
    </div>
  );
}

/** Seconds left on the Undo (board "Undo 8s"); ticks only while the island holds it. */
export function Countdown({ until }: { until: number }) {
  const t = useT();
  const left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const [n, setN] = useState(left);
  useEffect(() => {
    const t = window.setInterval(() => setN(left()), 250);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until]);
  return <span className="oc-lli-left">{t('{n}s', { n })}</span>;
}
