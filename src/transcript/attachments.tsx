// What sits above a user bubble (S0102-08, W6-32): app-shot cards and context chips, aligned with the native Codex
// user row (ChatGPT.app 26.1120.50957, webview `407859…js` `qGHI` "user-message": a column, items at the end, 8 px
// apart: the media strip `hide-scrollbar flex max-w-full flex-row-reverse self-end overflow-x-auto` > `flex min-w-max
// items-end gap-2`, then the chip strip, then the bubble). The app-shot card is `lgdh.z` with `variant:"thread"`
// (webview `205718…js`): 232 px wide, `rounded-2xl` (16 px), `pt-[10px]`, inner `pb-2`; the screenshot well is 232 × 140
// with the image bottom-aligned and fitted (aspect kept), `drop-shadow(0px 10px 5px rgba(0,0,0,0.3))` and a mask
// fading to the bottom (`rgba(0,0,0,1) 0%, rgba(0,0,0,0.21) 79%, rgba(0,0,0,0) 100%`); the 24 px app icon overlaps the
// well's bottom centre (we have none: no icon is drawn); the caption is `mt-1 truncate text-center text-[13px]
// leading-[17px] font-medium` (window title, else app name). Click, Enter or Space opens the image view; "View text"
// shows the accessibility text and "Show screenshot" returns. Colours are the WebUI's theme ink and glass.
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { create } from 'zustand';
import { oc, useOC } from '../store';
import { tr, useLang, useT } from '../i18n';
import type { ConvId } from '../store/types';
import type { ImageRef } from '../core/normalize';
import type { AppShotEnvelope, ContextChip } from '../core/userContent';
import { useEscape } from '../organic/dock/overlay';
import './attachments.css';

export interface AppShot extends AppShotEnvelope { image?: ImageRef }

// ---- Image bytes ---------------------------------------------------------------------------------------------------

/** Decoded-pixel cap for any image the transcript shows; the same 40 MP / 16384 px as the main-process read
 *  (electron/core-attachments.cjs LIMITS). */
const PIXELS_MAX = 40e6, SIDE_MAX = 16384;
type Loaded = { src?: string; state: 'none' | 'loading' | 'ready' | 'failed' };
const reads = new Map<string, Promise<string | undefined>>();
const done = new Map<string, string | null>();

function readLocal(conv: ConvId, local: NonNullable<ImageRef['local']>): Promise<string | undefined> {
  const key = `${conv}\u0000${local.itemId}\u0000${local.part}`;
  let read = reads.get(key);
  if (!read) {
    const bridge = window.ocCore?.readAttachment;
    read = !bridge ? Promise.resolve(undefined) : bridge({ threadId: conv, itemId: local.itemId, part: local.part })
      .then(reply => reply.ok ? reply.value.dataUrl : undefined, () => undefined);
    read.then(src => {
      done.set(key, src ?? null);
      // Data URLs are large: keep the last 24 reads.
      if (done.size > 24) { const first = done.keys().next().value!; done.delete(first); reads.delete(first); }
    });
    reads.set(key, read);
  }
  return read;
}

/** The bytes for an image: an accepted inline data URL, or a typed local part read through the validated main-process
 *  read. A path from an envelope attribute is never read. */
export function useImage(conv: ConvId, ref: ImageRef | undefined): Loaded {
  const key = ref?.local ? `${conv}\u0000${ref.local.itemId}\u0000${ref.local.part}` : undefined;
  const cached = key ? done.get(key) : undefined;
  const [state, setState] = useState<Loaded>(() => ref?.source ? { src: ref.source, state: 'ready' }
    : cached ? { src: cached, state: 'ready' } : cached === null ? { state: 'failed' }
    : ref?.local && window.ocCore?.readAttachment ? { state: 'loading' } : { state: 'none' });
  useEffect(() => {
    if (ref?.source || !ref?.local || state.state !== 'loading') return;
    let live = true;
    void readLocal(conv, ref.local).then(src => { if (live) setState(src ? { src, state: 'ready' } : { state: 'failed' }); });
    return () => { live = false; };
  }, [conv, ref, state.state]);
  return state;
}

const tooLarge = (img: HTMLImageElement) => img.naturalWidth * img.naturalHeight > PIXELS_MAX ||
  img.naturalWidth > SIDE_MAX || img.naturalHeight > SIDE_MAX;

// ---- Image view (overlay) --------------------------------------------------------------------------------------------

interface ViewContent { src?: string; alt: string; title: string; text?: string; opener?: HTMLElement | null }
const useView = create<{ content: ViewContent | null; textMode: boolean }>()(() => ({ content: null, textMode: false }));

let mounted = false;
function ensureLayer() {
  if (mounted) return;
  const host = document.getElementById('oc-overlays');
  if (!host) return;
  mounted = true;
  const el = document.createElement('div');
  el.className = 'oc-iv-host';
  host.appendChild(el);
  createRoot(el).render(<ImageViewLayer />);
}

export function openImageView(content: ViewContent) {
  ensureLayer();
  useView.setState({ content, textMode: !content.src });
  oc().openOverlay({ kind: 'imageView' });
}

function closeImageView() {
  const opener = useView.getState().content?.opener;
  if (oc().overlay.kind === 'imageView') oc().closeOverlay();
  opener?.focus({ preventScroll: true });
}

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

function ImageViewLayer() {
  const open = useOC(s => s.overlay.kind === 'imageView');
  const content = useView(s => s.content);
  const textMode = useView(s => s.textMode);
  const reduced = useReducedMotion();
  const t = useT();
  const lang = useLang();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEscape(open, closeImageView);
  const dialog = useRef<HTMLDivElement>(null);
  // Focus moves into the view (the dialog itself, so a mouse open draws no focus ring on a button) and back to the
  // opener on close (closeImageView).
  useEffect(() => { if (open) { setZoom(1); setPan({ x: 0, y: 0 }); requestAnimationFrame(() => dialog.current?.focus({ preventScroll: true })); } },
    [open, content]);
  const step = (dir: 1 | -1) => setZoom(z => {
    const next = dir > 0 ? ZOOMS.find(v => v > z + 1e-3) ?? z : [...ZOOMS].reverse().find(v => v < z - 1e-3) ?? z;
    if (next <= 1) setPan({ x: 0, y: 0 });
    return next;
  });
  const fade = { duration: reduced ? 0 : 0.18, ease: [0.2, 0.75, 0.25, 1] as const };
  const show = open && content;
  return (
    <AnimatePresence>
      {show && (
        <motion.div key="iv" ref={dialog} tabIndex={-1} className="oc-iv" role="dialog" aria-modal="true" aria-label={tr(content.title, undefined, lang)}
          data-image-view={textMode ? 'text' : 'image'}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}
          onPointerDown={e => { if (e.target === e.currentTarget) closeImageView(); }}>
          <motion.div className="oc-iv-stage" initial={{ scale: reduced ? 1 : 0.96 }} animate={{ scale: 1 }}
            exit={{ scale: reduced ? 1 : 0.96 }} transition={fade}
            onPointerDown={e => { if (e.target === e.currentTarget) closeImageView(); }}
            onWheel={e => { if (!textMode && content.src) step(e.deltaY < 0 ? 1 : -1); }}>
            {textMode && content.text ? (
              <div className="oc-iv-text" data-image-view-text>
                <div className="oc-iv-text-head">{content.title}</div>
                <pre className="oc-iv-text-body">{content.text}</pre>
              </div>
            ) : content.src ? (
              <img className="oc-iv-img" src={content.src} alt={tr(content.alt, undefined, lang)} draggable={false}
                style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, cursor: zoom > 1 ? 'grab' : 'default' }}
                onPointerDown={e => {
                  if (zoom <= 1) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
                }}
                onPointerMove={e => { const d = drag.current; if (d) setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }); }}
                onPointerUp={() => { drag.current = null; }} />
            ) : null}
          </motion.div>
          <div className="oc-iv-bar" role="toolbar" aria-label={t('Image view')}>
            {content.text && content.src && (
              <button type="button" className="oc-iv-btn oc-iv-mode" data-image-view-toggle
                aria-label={textMode ? t('Show screenshot') : t('Show accessibility text')}
                onClick={() => useView.setState({ textMode: !textMode })}>{textMode ? t('Show screenshot') : t('View text')}</button>
            )}
            {!textMode && content.src && <>
              <button type="button" className="oc-iv-btn" aria-label={t('Zoom out')} disabled={zoom <= ZOOMS[0]} onClick={() => step(-1)}><Minus /></button>
              <button type="button" className="oc-iv-btn oc-iv-pct" aria-label={t('Fit to window')}
                onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>{`${Math.round(zoom * 100)}%`}</button>
              <button type="button" className="oc-iv-btn" aria-label={t('Zoom in')} disabled={zoom >= ZOOMS.at(-1)!} onClick={() => step(1)}><Plus /></button>
            </>}
            <button type="button" className="oc-iv-btn" aria-label={t('Close')} data-image-view-close onClick={closeImageView}><Cross /></button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const icon = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const Minus = () => <svg {...icon}><path d="M3.5 8h9" /></svg>;
const Plus = () => <svg {...icon}><path d="M3.5 8h9M8 3.5v9" /></svg>;
const Cross = () => <svg {...icon}><path d="M4 4l8 8M12 4l-8 8" /></svg>;

// ---- App-shot card ---------------------------------------------------------------------------------------------------

/** Native screenshot height in the 232 × 140 well (`lgdh.f`): min(232 / w, 140 / h) × h, 140 until it has loaded. */
const fitHeight = (w: number, h: number) => w > 0 && h > 0 ? Math.min(232 / w, 140 / h) * h : 140;

export const AppShotCard = memo(function AppShotCard({ shot, conv }: { shot: AppShot; conv: ConvId }) {
  const t = useT();
  const title = shot.title?.trim() || shot.app;
  const image = useImage(conv, shot.image);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [bad, setBad] = useState(false);
  // No bytes (no image part, a refused or failed read, an image over the caps): the caption-only card, no well.
  const well = (image.state === 'ready' || image.state === 'loading') && !bad;
  const canOpen = (image.state === 'ready' && !bad) || !!shot.text;
  const open = (el: HTMLElement) => openImageView({ src: image.state === 'ready' && !bad ? image.src : undefined,
    alt: 'Appshot attachment', title, text: shot.text, opener: el });
  // The column under the card closes any open overlay on a click that reaches it (columnClicks.ts switchTo, U19): the
  // press that opens the view stops here.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(e.currentTarget); }
  };
  return (
    <div className={`oc-appshot${well ? '' : ' bare'}`} data-appshot={well ? 'image' : 'caption'}
      {...(canOpen ? { role: 'button', tabIndex: 0, 'aria-label': title, 'data-no-switch': true, onClick: e => { e.stopPropagation(); open(e.currentTarget); },
        onKeyDown: onKey } : {})}>
      <div className="oc-appshot-card">
        {well && <div className="oc-appshot-well">
          <div className="oc-appshot-shot" style={{ height: size ? fitHeight(size.w, size.h) : 140 }}>
            {image.src && <img src={image.src} alt={t('Appshot attachment')} draggable={false}
              onLoad={e => { const img = e.currentTarget; if (tooLarge(img)) setBad(true); else setSize({ w: img.naturalWidth, h: img.naturalHeight }); }}
              onError={() => setBad(true)} />}
          </div>
        </div>}
        <div className="oc-appshot-cap">{title}</div>
      </div>
    </div>
  );
});

// ---- Ordinary images in the bubble ----------------------------------------------------------------------------------

const ImageGlyph = () => <svg {...icon} width={12} height={12}><rect x="2.5" y="3" width="11" height="10" rx="2" /><circle cx="6" cy="6.5" r="1" /><path d="M13.5 11l-3.5-3.5-5.5 5.5" /></svg>;

export function BubbleImage({ conv, image }: { conv: ConvId; image: ImageRef }) {
  const t = useT();
  const loaded = useImage(conv, image);
  // An image without a file name is "Image" (core/normalize.ts): its alt text in the interface language.
  const alt = image.label === 'Image' ? t('Image') : image.label;
  const [bad, setBad] = useState(false);
  if (loaded.state === 'ready' && !bad) {
    // `data-no-switch`: a click here opens the view; it never also switches columns (columnClicks.ts INTERACTIVE).
    return <img src={loaded.src} alt={alt} loading="lazy" role="button" tabIndex={0} data-no-switch
      onClick={e => { e.stopPropagation(); openImageView({ src: loaded.src, alt: image.label, title: image.label, opener: e.currentTarget }); }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImageView({ src: loaded.src, alt: image.label, title: image.label, opener: e.currentTarget }); } }}
      onLoad={e => { if (tooLarge(e.currentTarget)) setBad(true); }} onError={() => setBad(true)} />;
  }
  if (loaded.state === 'loading') return null;
  // Native: a known image without bytes is a small generic tile (`J5` / `cA`); here the file chip with its name. An
  // image with no name has nothing true to show and is not drawn.
  return image.label && image.label !== 'Image'
    ? <span className="oc-directive-chip" title={image.label}><span className="oc-directive-ic"><ImageGlyph /></span>
      <span className="oc-directive-title">{image.label}</span></span>
    : null;
}

// ---- Context chips ---------------------------------------------------------------------------------------------------

const FileGlyph = () => <svg {...icon} width={12} height={12}><path d="M4 2.5h5l3 3v8H4z" /><path d="M9 2.5v3h3" /></svg>;
const QuoteGlyph = () => <svg {...icon} width={12} height={12}><path d="M3 5h10M3 8h7M3 11h5" /></svg>;
const CommentGlyph = () => <svg {...icon} width={12} height={12}><path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" /></svg>;
const BranchGlyph = () => <svg {...icon} width={12} height={12}><circle cx="5" cy="4" r="1.5" /><circle cx="5" cy="12" r="1.5" /><circle cx="11" cy="6" r="1.5" /><path d="M5 5.5v5M11 7.5c0 2.5-6 1.5-6 3" /></svg>;
const HistoryGlyph = () => <svg {...icon} width={12} height={12}><path d="M3 8a5 5 0 1 0 1.5-3.5M3 3v2.5h2.5M8 5.5V8l2 1.5" /></svg>;
const AppGlyph = () => <svg {...icon} width={12} height={12}><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" /><path d="M2.5 6h11" /></svg>;

const CHIP_ICON: Record<ContextChip['kind'], () => ReactNode> = {
  file: FileGlyph, pasted: FileGlyph, selection: QuoteGlyph, comments: CommentGlyph, checks: BranchGlyph, pr: BranchGlyph,
  prior: HistoryGlyph, mcp: AppGlyph, mode: BranchGlyph,
};

export function ContextChips({ chips }: { chips: ContextChip[] }) {
  const lang = useLang();
  const [ref, edges] = useStripEdges();
  return (
    <div className="oc-user-strip oc-user-chips" data-user-chips ref={ref} data-fade={edges || undefined}>
      <div>{chips.map((chip, i) => {
        const Icon = CHIP_ICON[chip.kind];
        // The product's own chip titles in the interface language; file names and selections as they are.
        const title = chip.l10n ? tr(chip.l10n.msg, chip.l10n.vars, lang) : chip.title;
        return <span key={i} className="oc-directive-chip" data-chip={chip.kind} title={chip.detail || title}>
          <span className="oc-directive-ic"><Icon /></span><span className="oc-directive-title">{title}</span>
        </span>;
      })}</div>
    </div>
  );
}

/** Which ends of a sideways strip hide cards: those ends fade (never a hard cut at the column's edge). In a
 *  row-reverse box scrollLeft is 0 at the right end and negative towards the left. */
function useStripEdges() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState('');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const hidden = el.scrollWidth - el.clientWidth;
      const left = hidden > 1 && el.scrollLeft > -hidden + 1, right = hidden > 1 && el.scrollLeft < -1;
      setEdges([left && 'left', right && 'right'].filter(Boolean).join(' '));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { watch.disconnect(); el.removeEventListener('scroll', measure); };
  }, []);
  return [ref, edges] as const;
}

export function AppShotStrip({ shots, conv }: { shots: AppShot[]; conv: ConvId }) {
  const [ref, edges] = useStripEdges();
  return (
    <div className="oc-user-strip oc-user-media" data-user-media ref={ref} data-fade={edges || undefined}>
      <div>{shots.map((shot, i) => <AppShotCard key={`${shot.bundleId}-${shot.imageName ?? i}`} shot={shot} conv={conv} />)}</div>
    </div>
  );
}
