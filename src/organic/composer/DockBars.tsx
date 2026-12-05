// Each column's composer bar in the Dock row (W05). Owner: L1.
//
// A bar is placed every frame from its column's live geometry by the same engine that moves the column
// (docs/ARCHITECTURE.md rule 2). Inside the glass shape the full form (attach, editor, queued count, model label,
// stop, send) and the brief form ("Reply…") are each laid out at their own width and crossfade with the column's
// form; the leaving one keeps its width and is clipped, never squeezed (U07, U08), and is unmounted once the column
// settles (U10, U11, M50, M51).
import { OverlayBoundary } from '../SurfaceBoundary';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { oc, useOC } from '../../store';
import { useShallow } from 'zustand/react/shallow';
import type { ConvId, ModelChoice } from '../../store/types';
import { BAR_INSET, bindColumn, columnMotion, liveColumn, useColumnViews, type ColumnLive, type ColumnView } from '../layout/columnMotion';
import { PANE, paneBar } from '../layout/geometry';
import { bindDockRise, dockRise } from '../layout/dockRise';
import { BAR_BLUR, barPresence, briefAlpha, fullAlpha, paneBarAlpha, shownPresence } from '../layout/fades';
import { measureText } from '../columns/measure';
import { ModelChip, modelChipWidths } from './ModelChip';
import { ModelPicker, openModelPicker } from './ModelPicker';
import { PermissionPicker } from './PermissionPicker';
import { permissionLabel, usePermissionMode } from './permissions';
import { useModelMarks } from './pickerStore';
import { isSendKey } from '../../settings/sendKey';
import { blockedSend, blockedStop, readOnlyThread } from '../../core/controls';
import { CoreWriteFeedback } from './CoreWriteFeedback';
import { BriefMarks, briefMarksWidths } from './marks';
import { useLLFocusTarget } from '../ll/focusTarget';
import { MAX_STRETCH, dropSmear, smearOf } from '../motion/smear';
import { t as translate, useT } from '../../i18n';
import './composer.css';

const LINE = 19;
const MAX_LINES = 8;


/** Fades a form; while the bar is narrower than the form, its right-hand controls ride the bar's live right edge
 *  instead of being cut off by it (the editor between them is what gets less room, its placeholder never folds).
 *  `lead`: how far the lead (attach and editor) is slid right (Focused's LL inset). `edW`: the editor's rest width.
 *  The editor gives up what the controls come nearer, cut at its right end (never under them: coordinator 11-27,
 *  nothing in a bar touches), and the controls never come over the lead: past that they are cut by the glass. */
function fadeForm(el: HTMLElement | null, a: number, moving: boolean, formW: number | undefined, barW: number,
  lead = 0, edW = Infinity) {
  if (!el) return;
  const right = el.querySelector<HTMLElement>(':scope > .oc-bar-right');
  let dx = formW !== undefined ? barW - formW : 0;
  const near = Math.max(0, lead - dx);
  if (near > edW) dx = lead - edW;
  if (right) right.style.transform = dx === 0 ? '' : `translate3d(${dx.toFixed(2)}px,0,0)`;
  const ed = el.querySelector<HTMLElement>('.oc-ed');
  if (ed) ed.style.clipPath = near > 0.01 ? `inset(-40px ${Math.min(near, edW).toFixed(2)}px -40px -40px)` : '';
  el.style.opacity = a >= 1 ? '' : String(a);
  el.style.filter = a > 0 && a < 1 ? `blur(${((1 - a) * BAR_BLUR).toFixed(2)}px)` : '';
  el.style.visibility = a <= 0.001 ? 'hidden' : '';
  el.style.pointerEvents = a < 0.5 ? 'none' : '';
  el.classList.toggle('is-moving', moving);
}

/**
 * W6-06 (motion/smear.ts, the user's 10-28 rule "glyphs accumulate, solids stretch"): a bar's glass and grip are
 * solids, its words and controls ink. The glass covers what its two ends swept this frame (an end that moves outward
 * leaves its trail inside the glass; one that moves inward or along drags it out behind); the words by the left end
 * (attach, editor, placeholder) smear by that end's step, the controls by the right end's.
 */
function barSmear(id: ConvId, g: ColumnLive, shape: HTMLElement | null, grip: HTMLElement | null,
  full: HTMLElement | null, brief: HTMLElement | null, send: HTMLElement | null) {
  const f = columnMotion.frameNo, y = g.bar.y;
  const l = g.bar.x, r = g.bar.x + g.bar.w;
  const sl = smearOf(`${id}:barL`), sr = smearOf(`${id}:barR`), sc = smearOf(`${id}:barC`);
  sl.move(l, y, f); sr.move(r, y, f); sc.move((l + r) / 2, y, f);
  if (shape) {
    // It stretches only by how far it moved as a whole: the part of its two ends' steps they share (both left or
    // both right), never by a resize. Its centre's step was not enough: a bar opening wide for Focused moves its centre
    // while both ends go outward, and its trail covered the Dock planet beside it (R1 "C x D 28-32 px"); its ends'
    // own steps drew a bar closing into its 32 px Dock planet 64-80 px wide (R5). A resizing glass leaves its trail
    // inside itself or nowhere (agreed 12-02). At most MAX_STRETCH, as every solid.
    const w = Math.max(1, g.bar.w);
    const dl = sl.length * sl.dx, dr = sr.length * sr.dx;
    // A bar turning into its Dock planet (R02, g.docked) is changing shape, not moving: no trail (R5: sliding toward
    // its Dock seat while it closed, it was drawn 56-69 px wide where the planet is 32).
    const shared = !g.docked && dl * dr > 0 ? Math.sign(dl) * Math.min(Math.abs(dl), Math.abs(dr)) : 0;
    const sx = Math.min(MAX_STRETCH, 1 + Math.abs(shared) / w);
    const shift = -Math.sign(shared) * ((sx - 1) * w) / 2;
    const on = sx > 1.0005;
    shape.style.scale = on ? `${sx.toFixed(4)} 1` : '';
    shape.style.translate = on ? `${shift.toFixed(2)}px 0` : '';
    // The words inside are ink, never stretched (the 10-28 rule: stretching text only distorts its outline): each
    // form takes the inverse about the glass's centre, so a word stays where it is and only smears by its own step
    // (S3002-04: a still "Reply…" was drawn 2 px wider while the glass stretched on a window resize).
    for (const form of [full, brief]) {
      if (!form) continue;
      form.style.transformOrigin = on ? `${(w / 2).toFixed(2)}px 50%` : '';
      form.style.scale = on ? `${(1 / sx).toFixed(5)} 1` : '';
      form.style.translate = on ? `${(-shift / sx).toFixed(2)}px 0` : '';
    }
    if (send) {
      // .oc-send-shared: right 11, 26 wide (composer.css), so its left is w - 37: no layout read in a frame.
      send.style.transformOrigin = on ? `${(37 - w / 2).toFixed(2)}px 50%` : '';
      send.style.scale = on ? `${(1 / sx).toFixed(5)} 1` : '';
      send.style.translate = on ? `${(-shift / sx).toFixed(2)}px 0` : '';
    }
  }
  if (grip) {
    const st = sc.length ? Math.min(MAX_STRETCH, 1 + sc.length / 34) : 1;
    grip.style.scale = st > 1.0005 ? `${st.toFixed(4)} 1` : '';
    grip.style.translate = st > 1.0005 ? `${(-Math.sign(sc.dx) * (st - 1) * 17).toFixed(2)}px 0` : '';
  }
  const part = (key: string, el: Element | null | undefined, at: number) => {
    const m = smearOf(`${id}:${key}`);
    m.move(at, y, f);
    m.apply(el as HTMLElement | null ?? null);
  };
  part('barL:full', full?.querySelector(':scope > .oc-bar-lead'), l);
  part('barR:full', full?.querySelector(':scope > .oc-bar-right'), r);
  part('barL:brief', brief?.querySelector(':scope > .oc-ed'), l);
  part('barR:brief', brief?.querySelector(':scope > .oc-bar-right'), r);
  part('barR:send', send, r);
}

/** The bar's round end (its glass is 48 high; taller drafts keep it). */
const END_R = 24;
/** How far past its box a bar's shadow reaches (0 6px 18px): the clip that keeps it off a neighbour starts here. */
const SHADOW_REACH = 40;

function fuse(el: HTMLElement, g: ColumnLive, last: boolean) {
  const k = Math.min(1, Math.max(0, g.split));
  const inL = g.slot > 0 ? k : 0, inR = last ? 0 : k;
  if (inL < 1e-3 && inR < 1e-3) {
    if (el.dataset.fused) { el.style.borderRadius = ''; el.style.clipPath = ''; delete el.dataset.fused; }
    return;
  }
  el.dataset.fused = '1';
  const rl = (END_R * (1 - inL)).toFixed(2), rr = (END_R * (1 - inR)).toFixed(2);
  el.style.borderRadius = `${rl}px ${rr}px ${rr}px ${rl}px`;
  const cl = (-SHADOW_REACH * (1 - inL)).toFixed(2), cr = (-SHADOW_REACH * (1 - inR)).toFixed(2);
  el.style.clipPath = `inset(-${SHADOW_REACH}px ${cr}px -${SHADOW_REACH}px ${cl}px)`;
}

/**
 * S0201-13 r6 (round 5's measurement): the bar's drop shadow is drawn by a sibling just under the glass, which has no
 * backdrop-filter. On the glass itself the shadow made its render surface reach past the 12 px gap, so a change in one
 * column merged the next bar (and its edges) into the frame's damage, column after column. The sibling copies the
 * glass's box, round ends, fusion clip, presence and stretch every frame; nothing else changes.
 */
function mirrorShadow(sh: HTMLElement | null, shape: HTMLElement | null) {
  if (!sh || !shape) return;
  const a = shape.style, b = sh.style;
  b.height = a.height; b.transition = a.transition; b.opacity = a.opacity; b.borderRadius = a.borderRadius;
  b.clipPath = a.clipPath; b.scale = a.scale; b.translate = a.translate; b.visibility = a.visibility;
  sh.classList.toggle('is-ghost', shape.classList.contains('is-ghost'));
}

export function sendFrom(id: ConvId, trusted = false) {
  const s = oc();
  const text = s.conversations[id]?.draft ?? '';
  if (!text.trim()) return;
  if (s.source === 'live-core') {
    if (trusted && !blockedSend(s, id)) s.coreActions?.send(id, text);
    return;
  }
  s.send(id, text);
  s.clearAttachments(id);
}

/** Textarea with its own one-line placeholder; Enter sends, Shift+Enter breaks the line (U21, M02). `hint`: the
 *  placeholder as shown when the bar is too narrow for all of it (its short form, or none). */
function Editor({ id, placeholder, hint = placeholder, onLines }: {
  id: ConvId; placeholder: string; hint?: string; onLines: (n: number) => void;
}) {
  const t = useT();
  const readOnly = useOC(s => readOnlyThread(s, id));
  const draft = useOC(s => s.conversations[id]?.draft ?? '');
  const llTarget = useLLFocusTarget() === id; // S0102-07: the carried action button would focus this bar (Drawer board)
  const mirror = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(1);
  useLayoutEffect(() => {
    const m = mirror.current;
    if (!m) return;
    const n = Math.max(1, Math.round(m.scrollHeight / LINE));
    setLines(n);
    onLines(Math.min(n, MAX_LINES));
  }, [draft, onLines]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (isSendKey(e.nativeEvent)) {
      e.preventDefault();
      sendFrom(id, e.isTrusted && !e.repeat);
    } else if (e.key === 'Escape') {
      e.currentTarget.blur();
    }
  };
  const shown = Math.min(lines, MAX_LINES);
  return (
    <div className="oc-ed" data-smear="ink">
      <textarea className={`oc-ed-ta${lines > MAX_LINES ? ' scrolls' : ''}`} data-composer={id} data-dock-editor rows={1}
        style={{ height: shown * LINE }} value={draft} readOnly={readOnly} aria-label={readOnly ? t('Read-only mode') : placeholder} spellCheck={false}
        onChange={e => oc().setDraft(id, e.target.value)} onKeyDown={onKeyDown} onFocus={() => {
          const s = oc();
          if (s.layout.arrangement === 'split' && s.layout.full !== id && s.layout.columns.includes(id)) s.focusColumn(id);
        }} />
      {draft === '' && (hint !== '' || llTarget) && <span className="oc-ed-ph" aria-hidden data-ll-target={llTarget || undefined}>{llTarget ? t('Release to focus') : hint}</span>}
      <div ref={mirror} className="oc-ed-mirror" aria-hidden>{draft + '​'}</div>
    </div>
  );
}

const Plus = () => (
  <svg viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
);
const Up = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M7 11.5v-9M3.2 6.3 7 2.5l3.8 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
);
const Stop = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden><rect x="1.5" y="1.5" width="9" height="9" rx="1.8" fill="currentColor" /></svg>
);
const Doc = () => (
  <svg viewBox="0 0 12 12" aria-hidden><path d="M3 1.5h4l2.5 2.5v6.5H3z M7 1.5V4h2.5" stroke="currentColor" strokeWidth="1" fill="none" strokeLinejoin="round" /></svg>
);

const MOCK_FILES = ['design-spec.png', 'notes.md', 'trace.log', 'layout.json'];
const keepFocus = (e: MouseEvent) => e.preventDefault();

/** Re-renders once the UI font has loaded (widths measured before it were in a fallback font). */
function useFontsLoaded() {
  const [loaded, setLoaded] = useState(() => typeof document === 'undefined' || document.fonts?.status === 'loaded');
  useLayoutEffect(() => {
    if (loaded || !document.fonts) return;
    let live = true;
    void document.fonts.ready.then(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [loaded]);
  return loaded;
}

/**
 * How much of the full form a bar of rest width `width` shows (coordinator 11-27: nothing in a bar ever touches; at
 * least 4 px between neighbours). macOS NativeComposerControls narrows the same way (compact: short model label and
 * an icon-only access button, tight: no dictation, icon-only attachments under 220) and lets the editor have what is
 * left; here, in order, until everything fits with its gaps:
 *   0 all; 1 the short placeholder (macOS "Message…"); 2 try a compact chip with room for a draft, otherwise keep the
 *   short placeholder; 3 attachments as icons, the queued count as a number; 4 the buttons only; 5 no attach either.
 * From the rest width only, never from animation frames (NativeComposer: "never derive density from animation frames").
 */
function fullDensity(width: number, inset: number, p: {
  long: string; short: string; model?: ModelChoice;
  marks: Pick<ReturnType<typeof useModelMarks>, 'speed' | 'daybreak' | 'changed'>;
  permission: number; queued: number; files: string[]; running: boolean;
}): { d: number; chip?: { compact?: boolean; maxWidth?: number } } {
  const avail = width - inset - BAR_INSET;
  const ph = (t: string) => (t ? measureText(t, '400 13px') : 0);
  const chip = (t: string) => measureText(t, '600 11.5px') + 16;  // padding 8 + 8
  const att = (f: string) => Math.min(150, measureText(f, '500 11.5px') + 47), attIcon = 47;
  const need = (d: number, model = 0, editor = ph(d === 0 ? p.long : d <= 3 ? p.short : '') + 8) => {
    const right = [
      ...(d <= 2 ? p.files.map(att) : d === 3 ? p.files.map(() => attIcon) : []),
      ...(p.queued > 0 && d <= 3 ? [chip(d <= 2 ? translate('{n} queued', { n: p.queued }) : String(p.queued))] : []),
      p.permission,
      ...(model ? [model] : []),
      ...(p.running ? [26] : []),
      26,
    ];
    const lead = (d <= 4 ? 26 + 4 : 0) + editor;
    return lead + 4 + right.reduce((a, b) => a + b, 0) + 4 * (right.length - 1) + 1;
  };
  if (p.model) {
    const { speed, daybreak, changed } = p.marks;
    for (const compact of [false, true]) {
      const { rest, hover } = modelChipWidths(p.model, speed, daybreak, compact, changed);
      const max = Math.max(rest, hover);
      for (const d of [0, 1]) if (need(d, max) <= avail) return { d, chip: { compact } };
      if (compact) {
        // In a narrow split the editor keeps 16px and uses the flex gaps on either side.
        const maxWidth = avail - need(2, 1, 16) + 1;
        if (rest <= maxWidth) return { d: 2, chip: { compact, maxWidth } };
      }
    }
  }
  for (let d = 2; d < 5; d++) if (need(d) <= avail) return { d };
  return { d: 5 };
}

function FullComposer({ id, width, inset, onLines }: {
  id: ConvId; width: number; inset: number; onLines: (n: number) => void;
}) {
  const t = useT();
  const live = useOC(s => s.source === 'live-core');
  const readOnly = useOC(s => readOnlyThread(s, id));
  const stopDisabled = useOC(s => blockedStop(s, id));
  // S0102-10 (W6-17): the four facts read below, not the conversation (a new object on every streamed token).
  const conv = useOC(useShallow(s => {
    const c = s.conversations[id];
    return c ? { run: c.run, queued: c.queued, model: c.model, draft: c.draft } : undefined;
  }));
  const attachments = useOC(s => s.attachments[id]);
  const pickerOpen = useOC(s => s.overlay.kind === 'modelPicker' && s.overlay.conv === id);
  const fonts = useFontsLoaded();
  const running = conv?.run === 'running' || (live && conv?.run === 'waiting');
  const queued = conv?.queued.length ?? 0;
  const followUp = useOC(s => s.settings.followUp);
  const files = attachments ?? [];
  const marks = useModelMarks(id);
  const { speed, daybreak, changed } = marks;
  const permission = permissionLabel(usePermissionMode(id), !live, true);
  const split = useOC(s => s.layout.arrangement === 'split');
  // NativeComposerControls switches to an icon below 620 pt (560 in a split segment).
  const compact = width < (split ? 560 : 620);
  const permissionW = compact || !permission ? 26 : 49 + measureText(permission, '500 12px');
  const liveFollowUp = followUp === 'queue' ? t('Queue…') : t('Steer…');
  const long = readOnly ? t('Read-only mode') : running ? (live ? liveFollowUp : t('Steer or queue…')) : t('Message Codex');
  const short = readOnly ? t('Read only') : running ? (live ? liveFollowUp : t('Steer…')) : t('Message…');
  const { d, chip } = useMemo(() => fullDensity(width, inset, {
    long, short, model: conv?.model, marks: { speed, daybreak, changed }, permission: permissionW, queued, files,
    running,
  }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width, inset, long, short, conv?.model, speed, daybreak, changed, permissionW, queued, files.join('\u0001'),
      running, fonts, t]); // t: the chip's level and the queued count are measured in the language shown
  if (!conv) return null;
  const hasText = conv.draft.trim() !== '';
  return (
    <>
      <div className={`oc-bar-lead${d === 2 && chip ? ' tight-model' : ''}`} data-smear="ink">
        {d <= 4 && (
          <div className="oc-bar-side">
            <button type="button" className="oc-cbtn" aria-label={t('Attach')} title={t('Attach')} disabled={live} onMouseDown={keepFocus}
              onClick={() => oc().addAttachment(id, MOCK_FILES[files.length % MOCK_FILES.length])}><Plus /></button>
          </div>
        )}
        <Editor id={id} placeholder={long} hint={d === 0 ? long : d <= 3 && !(d === 2 && chip) ? short : ''} onLines={onLines} />
      </div>
      <div className="oc-bar-side oc-bar-right" data-density={d} data-smear="ink">
        {d <= 3 && files.map((f, i) => (
          <span key={`${f}-${i}`} className={`oc-att${d === 3 ? ' icon' : ''}`} title={f}>
            <Doc /><span className="oc-att-name">{f}</span>
            <button type="button" className="oc-att-x" aria-label={t('Remove {file}', { file: f })} onMouseDown={keepFocus}
              onClick={() => oc().removeAttachment(id, i)}>
              <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden><path d="M1.5 1.5l5 5M6.5 1.5l-5 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
            </button>
          </span>
        ))}
        {queued > 0 && d <= 3 && (
          <span className="oc-queued" data-queued={queued} title={conv.queued.map(q => t('Waiting: {message}', { message: q.split('\n')[0].slice(0, 60) })).join('\n')}>
            {d <= 2 ? t('{n} queued', { n: queued }) : queued}
          </span>
        )}
        <PermissionPicker id={id} surface="organic" compact={compact} />
        {chip && (
          <ModelChip id={id} model={conv.model} marks={marks} surface="organic" open={pickerOpen} {...chip}
            onClick={e => openModelPicker(id, e.currentTarget)} />
        )}
        {running && (
          <button type="button" className="oc-send oc-stop" disabled={stopDisabled} aria-label={t('Stop')} title={t('Stop')} onMouseDown={keepFocus}
            onClick={e => {
              if (!live) oc().patchConversation(id, { run: 'cancelled' });
              else if (e.isTrusted) oc().coreActions?.stop(id);
            }}><Stop /></button>
        )}
        {hasText ? <span className="oc-send-slot" aria-hidden /> : (
          <button type="button" className="oc-send" aria-label={t('Send')} title={t('Send')} disabled onMouseDown={keepFocus}><Up /></button>
        )}
      </div>
    </>
  );
}

/** S3002-04 W5-04 (board 3): which form of the approval and model marks a brief bar of rest width `width` holds:
 *  the words if they fit beside the whole placeholder, else the line art, else (a sliver of a bar) none. From the rest
 *  width only, never from animation frames (as fullDensity). */
function briefMarksForm(width: number, placeholder: string, w: { wide: number; narrow: number }) {
  // .oc-bar-brief padding 21 + 11, the editor's placeholder, and the send slot a draft brings (always reserved, so
  // typing never flips the form in a bar that is not moving). The words want the whole placeholder and 24 clear beside
  // it (the board's wide bar has room to spare); the line art 8.
  const room = width - 21 - 11 - (4 + 26) - 4;
  const ph = measureText(placeholder, '400 13px');
  if (room >= ph + 24 + w.wide) return 'wide';
  return room >= Math.min(ph, 40) + 8 + w.narrow ? 'narrow' : 'none';
}

function BriefComposer({ id, width, onLines }: { id: ConvId; width?: number; onLines: (n: number) => void }) {
  const t = useT();
  const readOnly = useOC(s => readOnlyThread(s, id));
  const hasText = useOC(s => (s.conversations[id]?.draft ?? '').trim() !== '');
  const model = useOC(s => s.conversations[id]?.model);
  const { speed, daybreak } = useModelMarks(id);
  const mode = usePermissionMode(id);
  const mock = useOC(s => s.source === 'mock');
  const fonts = useFontsLoaded();
  const placeholder = readOnly ? t('Read only') : t('Reply…');
  // `t`: the policy's words are measured in the language shown.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const marksW = useMemo(() => briefMarksWidths(mode, model?.name ?? '', speed, mock), [mode, model?.name, speed, mock, fonts, t]);
  const form = useMemo(() => model && width !== undefined ? briefMarksForm(width, placeholder, marksW) : 'none',
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [width, placeholder, marksW, !model]);
  return (
    <>
      <Editor id={id} placeholder={placeholder} onLines={onLines} />
      {(hasText || form !== 'none') && (
        <div className="oc-bar-side oc-bar-right" data-smear="ink">
          {model && form !== 'none' && (
            // The marks hold their final width from the first frame (rule 4: the editor never reflows mid-motion);
            // narrowing, the words still going spill left over the editor's empty end and are clipped away there.
            <span className="oc-bmk-slot" style={{ width: form === 'narrow' ? marksW.narrow : marksW.wide }}>
              <BriefMarks mode={mode} mock={mock} model={model.name} effort={model.effort} speed={speed} daybreak={daybreak}
                narrow={form === 'narrow'} />
            </span>
          )}
          {hasText && <span className="oc-send-slot" aria-hidden />}
        </div>
      )}
    </>
  );
}

// S0102-10 (W6-17): memo: a column's view keeps its object while unchanged, so the other bars no longer render on a
// Tide's frame.
const Bar = memo(function Bar({ v }: { v: ColumnView }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const shape = useRef<HTMLDivElement>(null);
  const shadow = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLSpanElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const brief = useRef<HTMLDivElement>(null);
  const shared = useRef<HTMLButtonElement>(null);
  const hasText = useOC(s => (s.conversations[v.id]?.draft ?? '').trim() !== '');
  const sendDisabled = useOC(s => blockedSend(s, v.id));
  const steering = useOC(s => s.source === 'live-core' && s.conversations[v.id]?.run === 'running');
  const [fullLines, setFullLines] = useState(1);
  const [briefLines, setBriefLines] = useState(1);
  const onFullLines = useCallback((n: number) => setFullLines(n), []);
  const onBriefLines = useCallback((n: number) => setBriefLines(n), []);
  const widths = useRef({ full: v.fullBarW, brief: v.briefBarW, inset: v.fullBarInset });
  widths.current = { full: v.fullBarW, brief: v.briefBarW, inset: v.fullBarInset };
  // Each form's editor at its rest width (transforms don't change it): how much it can give up in motion.
  const edW = useRef({ full: Infinity, brief: Infinity });
  useLayoutEffect(() => {
    const w = (f: HTMLDivElement | null) => f?.querySelector<HTMLElement>('.oc-ed')?.offsetWidth ?? Infinity;
    edW.current = { full: w(full.current), brief: w(brief.current) };
  });
  const last = useRef<ColumnLive | null>(null);
  const lastRef = useRef(v.last);
  lastRef.current = v.last;

  // Where the bar is: its column's live geometry, raised with the Dock (dockRise), in one transform.
  const place = useCallback(() => {
    const r = root.current, g = last.current;
    if (!r || !g) return;
    r.style.transform = `translate3d(${g.bar.x}px,${(g.bar.y - dockRise.get().px).toFixed(2)}px,0)`;
  }, []);

  useLayoutEffect(() => () => {
    for (const k of ['barL:full', 'barL:brief', 'barR:full', 'barR:brief', 'barR:send', 'barC', 'barL', 'barR']) dropSmear(`${v.id}:${k}`);
  }, [v.id]);
  useLayoutEffect(() => bindColumn(v.id, 'bar', (g: ColumnLive) => {
    const r = root.current;
    if (!r) return;
    last.current = g;
    place();
    r.style.width = `${g.bar.w}px`;
    barSmear(v.id, g, shape.current, grip.current, full.current, brief.current, shared.current);
    // L1 R02: a bar turning into its Dock planet (or growing out of one) takes the planet's height too, at once.
    const dockH = g.docked ? `${g.bar.h.toFixed(2)}px` : '';
    if (r.style.height !== dockH) { r.style.height = dockH; if (shape.current) { shape.current.style.height = dockH; shape.current.style.transition = dockH ? 'none' : ''; } }
    // Presence fades the glass itself, never an ancestor of it (an ancestor's opacity would cut its backdrop).
    // In a swap the slot keeps one glass: the entering bar's is there from the first frame and the leaving bar
    // gives up its own, so only the words change (no double glass, no blink).
    const pa = barPresence(g); // L1 R02: a bar turning into its Dock planet keeps its glass while it changes shape
    const glass = g.replacing ? 1 : g.replaced ? 1 : pa;
    const o = glass >= 1 ? '' : String(glass);
    if (shape.current) {
      shape.current.style.opacity = o;
      shape.current.style.pointerEvents = g.leaving ? 'none' : '';
      shape.current.classList.toggle('is-ghost', g.replaced);
      fuse(shape.current, g, lastRef.current);
    }
    mirrorShadow(shadow.current, shape.current);
    // Auto shows the grip at rest. A fused Split segment reveals its grip on hover, so picking it up leaves
    // the current editor alone.
    const gripA = g.replaced ? 0 : glass * (1 - Math.min(1, g.split)) * (1 - Math.min(1, g.embed))
      * (1 - Math.min(1, g.docked * 4)); // L1 R02: no grip on a bar turning into its Dock planet
    if (grip.current) {
      const splitGrip = g.split > 0.99 && !g.leaving;
      grip.current.classList.toggle('is-split', splitGrip);
      grip.current.style.opacity = splitGrip || gripA >= 1 ? '' : String(Math.max(0, gripA));
      grip.current.style.visibility = !splitGrip && gripA <= 0.01 ? 'hidden' : '';
    }
    // Focused: LL sits in the capsule's left end; the full form's lead slides from the bar's own inset to past LL.
    // S3001-04: while the action button's island is out, the capsule's left end has moved off LL (it is clear of it
    // once the room reaches the bar height plus a gap, 48 + 10 = 58: geometry withLLIsland base -14), so the lead
    // slides back to the bar's own inset as that room grows.
    const lead = full.current?.querySelector<HTMLElement>(':scope > .oc-bar-lead');
    let leadDx = 0;
    if (lead) {
      const llOut = g.embed > 0 ? Math.min(1, (oc().llTide?.room ?? 0) / 58) : 0;
      const inset = BAR_INSET + (g.bar.h - BAR_INSET) * Math.min(1, Math.max(0, g.embed)) * (1 - llOut);
      const dx = inset - widths.current.inset;
      leadDx = Math.abs(dx) < 0.01 ? 0 : dx;
      lead.style.transform = leadDx === 0 ? '' : `translate3d(${dx.toFixed(2)}px,0,0)`;
    }
    // The words live inside the glass, so they already carry its opacity: they get only what presence asks beyond it
    // (pa / glass: 1 when the glass fades with presence, pa in a swap where the glass stays). Multiplying by pa again
    // showed a glass at .47 over words at .22 (L3-20: an input glass with no words for 26-109 ms in long frames).
    const inGlass = glass > 0.001 ? Math.min(1, pa / glass) : 0;
    // Send is shared when both forms have it (a draft): it stays put at the bar's right end while the forms fade.
    if (shared.current) { shared.current.style.opacity = inGlass >= 1 ? '' : String(inGlass); }
    fadeForm(full.current, fullAlpha(g.form) * inGlass, g.moving, widths.current.full, g.bar.w, leadDx, edW.current.full);
    fadeForm(brief.current, briefAlpha(g.form) * inGlass, g.moving, widths.current.brief, g.bar.w, 0, edW.current.brief);
  }), [v.id, v.fullBarW, v.briefBarW, v.fullBarInset, hasText, place]);
  useLayoutEffect(() => bindDockRise(place), [place]);

  const lines = v.full ? fullLines : briefLines;
  const barH = 48 + (lines - 1) * LINE;

  // A press on the bar's glass (not on a control) puts the caret in its editor.
  const onDown = (e: MouseEvent<HTMLDivElement>) => {
    const s = oc();
    if (s.overlay.kind !== 'none') { s.closeOverlay(); e.preventDefault(); return; }
    const t = e.target as HTMLElement;
    if (t.closest('button, textarea')) return;
    e.preventDefault();
    const form = v.full ? full.current : brief.current;
    form?.querySelector('textarea')?.focus();
  };

  return (
    <div ref={root} className="oc-bar" data-bar={v.id} data-oc-conv={v.id} data-oc-part="bar"
      data-form={v.full ? 'full' : 'brief'}
      style={{ ['--bar-h' as string]: `${barH}px` }}>
      <div ref={shadow} className="oc-bar-shadow" aria-hidden />
      <div ref={shape} className="oc-bar-shape oc-glass-bar" data-smear="solid" data-smear-own onMouseDown={onDown}>
        {v.briefBarW !== undefined && (
          <div ref={brief} className="oc-bar-form oc-bar-brief" style={{ width: v.briefBarW }}>
            <BriefComposer id={v.id} width={v.briefBarW} onLines={onBriefLines} />
          </div>
        )}
        {v.fullBarW !== undefined && (
          <div ref={full} className="oc-bar-form oc-bar-full" style={{ width: v.fullBarW, paddingLeft: v.fullBarInset }}>
            <FullComposer id={v.id} width={v.fullBarW} inset={v.fullBarInset} onLines={onFullLines} />
          </div>
        )}
        {hasText && (
          <button ref={shared} type="button" className="oc-send oc-send-shared" data-smear="ink" aria-label={steering ? t('Steer') : t('Send')}
            title={steering ? t('Steer') : t('Send')} disabled={sendDisabled}
            onMouseDown={keepFocus} onClick={e => sendFrom(v.id, e.isTrusted)}><Up /></button>
        )}
      </div>
      <CoreWriteFeedback id={v.id} />
      {/* macOS DockNode grip: 34 x 5 at white .28 on the top edge; 44 x 6 at .55 when the pointer is on its
          64 x 16 handle. It is what a bar is picked up by (L4). */}
      <span ref={grip} className="oc-bar-grip-zone" data-grip={v.id} data-smear="solid" data-smear-own aria-hidden><span className="oc-bar-grip" /></span>
    </div>
  );
});

/**
 * The neck that joins a sidechat's composer to its parent's bar across the gap between them (Sidechat02 Dock row:
 * NECK_H 12 between the full column's bubble and the moon's). Drawn here, between the two bars' live edges, every frame
 * either moves; it shows with the pane (and goes with it) and only while the two bars are neighbours.
 */
function PaneNeck({ side, parent }: { side: ConvId; parent: ConvId }) {
  const el = useRef<HTMLDivElement>(null);
  const place = useCallback(() => {
    const n = el.current, p = liveColumn(parent), s = liveColumn(side);
    if (!n) return;
    if (!p || !s || !s.pane || s.pane.overlay) { n.style.visibility = 'hidden'; return; }
    const sb = paneBar(s.bar);
    const pr = p.bar.x + p.bar.w, sr = sb.x + sb.w;
    // Overlap each bar's round end by a pixel, so no seam shows where they meet.
    const [x0, x1] = s.pane.seam === 'before' ? [sr - 1, p.bar.x + 1] : [pr - 1, sb.x + 1];
    const a = Math.min(paneBarAlpha(s).glass, shownPresence(p));
    if (x1 - x0 <= 2 || x1 - x0 > 64 || a <= 0.01) { n.style.visibility = 'hidden'; return; }
    n.style.visibility = '';
    const cy = p.bar.y + p.bar.h / 2 - dockRise.get().px;
    n.style.transform = `translate3d(${x0.toFixed(2)}px,${(cy - PANE.neckH / 2).toFixed(2)}px,0)`;
    n.style.width = `${(x1 - x0).toFixed(2)}px`;
    n.style.opacity = a >= 1 ? '' : String(a);
  }, [side, parent]);
  useLayoutEffect(() => {
    const offs = [bindColumn(side, 'neck', place), bindColumn(parent, `neck:${side}`, place), bindDockRise(place)];
    return () => offs.forEach(f => f());
  }, [side, parent, place]);
  return <div ref={el} className="oc-pane-neck" style={{ height: PANE.neckH }} aria-hidden />;
}

export function DockBars() {
  const views = useColumnViews();
  return (
    <div className="oc-bars">
      {views.filter(v => v.pane).map(v => <PaneNeck key={`neck:${v.id}`} side={v.id} parent={v.pane!.parent} />)}
      {views.filter(v => !v.pane).map(v => <Bar key={v.key} v={v} />)}
      <OverlayBoundary kind="modelPicker"><ModelPicker /></OverlayBoundary>
    </div>
  );
}
