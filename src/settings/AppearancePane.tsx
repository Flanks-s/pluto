import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useOC } from '../store';
import {
  DEFAULT_SETTINGS, NO_COLORS, type AppearanceMode, type CodeFont, type GlassStyle, type SettingsValues,
} from '../store/slices/settings';
import { isMac } from '../shell/keys';
import { CodeBlock } from '../transcript/CodeBlock';
import {
  ACCENTS, MIN_MARK_CONTRAST, THEMES, canopyLook, contrast, themeOf, type Look, type Mode, type WindowTheme,
} from '../theme/canopy';
import { lookInput, resolveMode } from '../theme/apply';
import { CODE_FONTS, CODE_SIZES, CODE_THEMES, TEXT_SIZES, codeTheme, type CodeTheme } from './catalog';
import { IconButton, Popup, Row, Section, Stepper, StepSlider, Sym } from './controls';
import { ColorPicker, PICKER_OUT_FALLBACK_MS, PickerLayer } from './ColorPicker';
import { useT, type Msg } from '../i18n';

const SAMPLE_CODE = `// Keep the sidebar on system metrics.
struct SidebarRow: View {
    let item: Item
    var body: some View {
        Label(item.title, systemImage: "bubble.left")
            .help(item.updatedDescription)
    }
}`;

/** Tile art colours (board art(): --tb ground, --tf text, --ta accent, --t2 second colour, code colours). */
const windowArt = (t: WindowTheme): CSSProperties => ({
  '--tb': t.bg, '--tf': t.fg, '--ta': t.accent, '--t2': t.ty, '--tk': t.kw, '--ts': t.str, '--tc': t.com,
} as CSSProperties);
const codeArt = (t: CodeTheme): CSSProperties => ({
  '--tb': t.bg ?? '#171717', '--tf': t.fg, '--ta': t.number, '--t2': t.type, '--tk': t.keyword,
  '--ts': t.string, '--tc': t.comment,
} as CSSProperties);

const ArtLines = () => (
  <><i className="a-side" /><i className="a-l1" /><i className="a-l2" /><i className="a-l3" /><i className="a-l4" />
    <i className="a-dock" /><i className="a-send" /></>
);

/** A strip of theme tiles (Canopy .cn-strip); Show All wraps it, and each separator then starts a new row. */
function Strip({ kind, title, count, children }: { kind: 'window' | 'code'; title: string; count: number;
  children: React.ReactNode }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  // Opening the pane shows the chosen tile (a theme picked far along the strip would otherwise sit out of view).
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = strip.current, on = el?.querySelector<HTMLElement>('.ocs-theme.on');
    if (!el || !on) return;
    const left = on.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    if (left < el.scrollLeft || left + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left - 4;
  }, []);
  return (
    <Section title={title} plain actions={
      <button type="button" className="ocs-textlink" aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}>{expanded ? t('Show Less') : t('Show All ({n})', { n: count })}</button>
    }>
      <div ref={strip} className={`ocs-themes${expanded ? ' expanded' : ''}`} data-kind={kind} aria-label={title}
        role="radiogroup">
        {children}
      </div>
    </Section>
  );
}

const Sep = () => <span className="ocs-strip-sep" aria-hidden />;

function ThemeTile({ id, name, on, art, kind, badge, onPick }: { id: string; name: string; on: boolean;
  art: CSSProperties; kind: 'window' | 'code'; badge?: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} title={name} data-theme={id}
      className={`ocs-theme${on ? ' on' : ''}`} onClick={onPick}>
      <span className={`ocs-theme-art art-${kind}`} style={art} aria-hidden>
        <ArtLines />
        {badge && <em className="a-badge"><svg width="9" height="9" viewBox="0 0 12 12"><path
          d="M5 7l2-2M4.2 5.6L3 6.8a1.9 1.9 0 0 0 2.7 2.7l1.2-1.2M7.8 6.4L9 5.2a1.9 1.9 0 0 0-2.7-2.7L5.1 3.7"
          stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" /></svg></em>}
      </span>
      <span className="ocs-theme-name">{name}</span>
    </button>
  );
}

// S0201-14: English msgids, translated where drawn. Theme names (Canopy, Dracula …) are names and stay as they are.
const MODES: [AppearanceMode, Msg][] = [['auto', 'appearance|Auto'], ['light', 'appearance|Light'],
  ['dark', 'appearance|Dark']];
const GLASS: [GlassStyle, Msg][] = [['clear', 'glass|Clear'], ['tinted', 'glass|Tinted']];
const APPEARANCE_KEYS = ['appearance', 'windowTheme', 'glass', 'accent', 'customBg', 'customFg', 'customAccent',
  'textSize', 'codeTheme', 'codeSize', 'codeFont'] as const;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// ---- W6-44: editable Background / Foreground wells and the Custom accent (Canopy pane_appearance colorRow, the
// Custom dot and openColorPicker) ----

type PickKey = 'bg' | 'fg' | 'accent';
interface Picking { id: number; key: PickKey; anchor: HTMLElement; mode: Mode; start: string; closing: boolean }
const PICK_TITLE: Record<PickKey, Msg> = { bg: 'Background', fg: 'Foreground', accent: 'Accent Color' };
/** Canopy's accent dot names (src/theme/canopy.ts ACCENTS), as macOS names its accent colours. */
const ACCENT_NAME: Record<string, Msg> = {
  multi: 'accent|Multicolor', blue: 'accent|Blue', purple: 'accent|Purple', pink: 'accent|Pink', red: 'accent|Red',
  orange: 'accent|Orange', yellow: 'accent|Yellow', green: 'accent|Green', graphite: 'accent|Graphite',
};
/** Canopy s.cpickSeen: the first press of the Custom dot opens the picker; later it only selects the dot, and a press
 *  on the chosen dot opens it. For the page's lifetime. */
let customSeen = false;

/** The appearance a setting resolves to, kept live under Auto (the wells show the mode on screen). */
function useResolvedMode(appearance: AppearanceMode): Mode {
  const [, bump] = useState(0);
  useEffect(() => {
    if (appearance !== 'auto') return;
    let q: MediaQueryList | null = null;
    try { q = window.matchMedia('(prefers-color-scheme: dark)'); } catch { return; }
    const on = () => bump(n => n + 1);
    q.addEventListener?.('change', on);
    return () => q?.removeEventListener?.('change', on);
  }, [appearance]);
  return resolveMode(appearance);
}

/** The ink note (OC Design 12-01): a swatch of the ink in use, one line, no hex. */
const InkNote = ({ look }: { look: Look }) => {
  const t = useT();
  return <span className="ocs-ink-note" data-note="ink"><i className="ocs-ink-swatch" style={{ background: look.fg }} />
    {t('Too close to the background. Text is adjusted to stay readable.')}</span>;
};
/** OC Design 12-01: a dark ground picked in Light takes the dark look (canopyLook's tone); the row says so. */
const ToneNote = ({ look }: { look: Look }) => {
  const t = useT();
  return <span className="ocs-ink-note" data-note="tone"><i className="ocs-ink-swatch" style={{ background: look.bg }} />
    {t('Dark background — using the dark look.')}</span>;
};
const AccentNote = () => {
  const t = useT();
  return <span className="ocs-ink-note" data-note="accent">{t('Hard to see on this background.')}</span>;
};

function Well({ k, label, hex, custom, open, note, onOpen, onRevert }: {
  k: 'bg' | 'fg'; label: string; hex: string; custom: boolean; open: boolean; note?: React.ReactNode;
  onOpen: (el: HTMLElement) => void; onRevert: () => void;
}) {
  const t = useT();
  const HEX = hex.toUpperCase();
  const aria = custom ? t('{label}: {value}', { label, value: HEX })
    : t('{label}: {value} (from the theme)', { label, value: HEX });
  return (
    <Row title={label} detail={note} warn>
      <button type="button" className={`ocs-well${custom ? ' custom' : ''}`} data-well={k} data-cp-anchor
        aria-haspopup="dialog" aria-expanded={open} aria-label={aria} title={aria}
        onClick={e => onOpen(e.currentTarget)}>
        <i style={{ background: hex }} />{HEX}
      </button>
      <IconButton symbol="arrow.uturn.backward" label={k === 'bg' ? t('Use the Theme’s Background')
        : t('Use the Theme’s Foreground')} hidden={!custom}
        onClick={onRevert} />
    </Row>
  );
}

export function AppearancePane() {
  const t = useT();
  const s = useOC(st => st.settings);
  const set = useOC(st => st.setSetting);
  const patch = useOC(st => st.patchSettings);
  const reset = useOC(st => st.resetAppearance);
  const ti = Math.max(0, TEXT_SIZES.findIndex(t => t.id === s.textSize));
  const isDefault = APPEARANCE_KEYS.every(key => same(s[key], DEFAULT_SETTINGS[key]));
  const fonts = CODE_FONTS.map(f => f.id !== 'system' ? f
    : { ...f, label: isMac ? t('System (SF Mono)') : t('System Monospace') });
  const wt = themeOf(s.windowTheme);
  // The wells show the ground and text in use in the mode on screen (board 8; W6-44: the user's own when set).
  const mode = useResolvedMode(s.appearance);
  const look = canopyLook(lookInput(s, mode));
  const customBg = !!s.customBg[mode], customFg = !!s.customFg[mode];
  const accentLow = (s.accent === 'custom' || customBg) && contrast(look.accent, look.bg) < MIN_MARK_CONTRAST;
  const toneDark = mode === 'light' && look.dark;

  // The open picker (Canopy s.cpick): which colour, its well, the mode it edits and the colour it started from.
  const [cp, setCp] = useState<Picking | null>(null);
  const cpNow = useRef(cp);
  cpNow.current = cp;
  const ids = useRef(0);
  const outTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(outTimer.current), []);
  const closePicker = useCallback(() => {
    const c = cpNow.current;
    if (!c || c.closing) return;
    let reduced = false;
    try { reduced = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* no media queries */ }
    if (reduced) { setCp(null); return; }
    setCp({ ...c, closing: true });
    window.clearTimeout(outTimer.current);
    outTimer.current = window.setTimeout(() => gone(c.id), PICKER_OUT_FALLBACK_MS);
  }, []);
  /** The shrink has ended: the bubble goes (if it is still the one that was closing). */
  const gone = (id: number) => setCp(x => (x && x.id === id && x.closing ? null : x));
  const current = (key: PickKey) => key === 'bg' ? look.bg : key === 'fg' ? look.fgWanted
    : (s.customAccent || look.t.accent);
  const openPicker = (key: PickKey, anchor: HTMLElement) => {
    const c = cpNow.current;
    if (c && c.key === key && !c.closing) { closePicker(); return; }
    window.clearTimeout(outTimer.current);
    setCp({ id: ++ids.current, key, anchor, mode, start: current(key), closing: false });
  };
  /** Canopy cpSet: the accent picker sets the Custom dot and selects it; a well sets this mode's colour. */
  const change = (key: PickKey, hex: string) => {
    const st = useOC.getState().settings, m = cpNow.current?.mode ?? mode;
    if (key === 'accent') { patch({ accent: 'custom', customAccent: hex }); return; }
    const field = key === 'bg' ? 'customBg' : 'customFg';
    patch({ [field]: { ...st[field], [m]: hex } } as Partial<SettingsValues>);
  };
  const revert = (key: 'bg' | 'fg') => {
    const field = key === 'bg' ? 'customBg' : 'customFg';
    patch({ [field]: { ...useOC.getState().settings[field], [mode]: '' } } as Partial<SettingsValues>);
    if (cpNow.current?.key === key) closePicker();
  };
  const pickCustomAccent = (el: HTMLElement) => {
    const st = useOC.getState().settings;
    const was = st.accent === 'custom';
    patch({ accent: 'custom', customAccent: st.customAccent || look.t.accent });
    if (was || !customSeen) openPicker('accent', el);
    customSeen = true;
  };
  // Canopy cpVals: the theme's own colours, each once.
  const presets = [wt.bg, wt.fg, wt.accent, wt.kw, wt.ty, wt.str, wt.fn, wt.com]
    .filter((c, i, a) => a.indexOf(c) === i);
  // Code themes: Same as Window (Canopy 'match'), then the WebUI's own Codex default with Canopy's two, then the rest.
  const [, codex, ...canopyCode] = CODE_THEMES;

  return (
    <>
      <Section>
        <Row title={t('Appearance')} className="tall fit">
          <div className="ocs-modes" role="radiogroup" aria-label={t('Appearance')}>
            {MODES.map(([id, label]) => (
              <button type="button" role="radio" aria-checked={s.appearance === id} key={id} data-mode={id}
                className="ocs-mode" onClick={() => set('appearance', id)}>
                <span className={`ocs-mode-thumb mt-${id}`} aria-hidden><span className="mt-l"><i /></span>
                  <span className="mt-d"><i /></span></span>{t(label)}
              </button>
            ))}
          </div>
        </Row>
        <Row title={t('Text size')} className="fit">
          <StepSlider label={t('Text size')} index={ti} count={TEXT_SIZES.length} text={t(TEXT_SIZES[ti].label)}
            onChange={i => set('textSize', TEXT_SIZES[i].id)} />
        </Row>
        <div className="ocs-row ocs-sample oc-tr">
          <p className="oc-md-p">Found one custom inset in <code className="oc-md-ic">SidebarView.swift</code> and
            removed it. 侧栏行高现在跟随系统列表，个人资料胶囊不再遮住最后一行。</p>
        </div>
      </Section>
      <Strip kind="window" title={t('Window Theme')} count={THEMES.length}>
        {THEMES.map((t, i) => (
          <Fragment key={t.id}>
            {i === 2 && <Sep />}
            <ThemeTile id={t.id} name={t.name} kind="window" on={s.windowTheme === t.id} art={windowArt(t)}
              onPick={() => patch({ windowTheme: t.id, customBg: NO_COLORS, customFg: NO_COLORS })} />
          </Fragment>
        ))}
      </Strip>
      <Section>
        <Row title={t('Glass')} className="choice-row">
          <div className="ocs-choices" role="radiogroup" aria-label={t('Glass')}>
            {GLASS.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={s.glass === id} className="ocs-choice"
                data-glass={id} onClick={() => set('glass', id)}>
                <span className={`ocs-thumb th-glass-${id}`} aria-hidden>
                  <i className="t-side" /><i className="t-l1" /><i className="t-l2" /><i className="t-dock" />
                </span>
                <span className="ocs-choice-label">{t(label)}</span>
              </button>
            ))}
          </div>
        </Row>
        <Well k="bg" label={t('Background')} hex={look.bg} custom={customBg} open={cp?.key === 'bg' && !cp.closing}
          note={toneDark ? <ToneNote look={look} /> : undefined}
          onOpen={el => openPicker('bg', el)} onRevert={() => revert('bg')} />
        <Well k="fg" label={t('Foreground')} hex={look.fgWanted} custom={customFg} open={cp?.key === 'fg' && !cp.closing}
          note={look.fgAdjusted ? <InkNote look={look} /> : undefined}
          onOpen={el => openPicker('fg', el)} onRevert={() => revert('fg')} />
        <Row title={t('Accent color')} className="acc-row" detail={accentLow ? <AccentNote /> : undefined} warn>
          <div className="ocs-accents" role="radiogroup" aria-label={t('Accent color')}>
            <span className={`ocs-acell${s.accent === 'custom' ? ' sel' : ''}`}>
              <button type="button" role="radio" aria-checked={s.accent === 'custom'} aria-label={t('Custom')}
                aria-haspopup="dialog" aria-expanded={cp?.key === 'accent' && !cp.closing} data-accent="custom"
                data-cp-anchor className={`ocs-adot custom${s.customAccent ? ' set' : ''}`}
                style={{ '--c': s.customAccent || 'transparent' } as CSSProperties}
                onClick={e => pickCustomAccent(e.currentTarget)}>
                <Sym name={s.customAccent ? 'eyedropper' : 'plus'} />
              </button>
              <em>{t('Custom')}</em>
            </span>
            <span className="ocs-adot-div" aria-hidden />
            {ACCENTS.map(a => {
              const name = ACCENT_NAME[a.id] ? t(ACCENT_NAME[a.id]) : a.name;
              return (
                <span key={a.id} className={`ocs-acell${s.accent === a.id ? ' sel' : ''}`}>
                  <button type="button" role="radio" aria-checked={s.accent === a.id} aria-label={name}
                    data-accent={a.id} className={`ocs-adot${a.id === 'multi' ? ' multi' : ''}`}
                    style={{ '--c': a.id === 'multi' ? wt.accent : a.color } as CSSProperties}
                    onClick={() => { set('accent', a.id); if (cpNow.current?.key === 'accent') closePicker(); }} />
                  <em>{name}</em>
                </span>
              );
            })}
          </div>
        </Row>
      </Section>
      <Strip kind="code" title={t('Code Theme')} count={CODE_THEMES.length}>
        <ThemeTile id="match" name={t('Same as Window')} kind="code" badge on={s.codeTheme === 'match'}
          art={codeArt(codeTheme(wt.id))} onPick={() => set('codeTheme', 'match')} />
        <Sep />
        {[codex, ...canopyCode].map((t, i) => (
          <Fragment key={t.id}>
            {i === 3 && <Sep />}
            <ThemeTile id={t.id} name={t.name} kind="code" on={s.codeTheme === t.id} art={codeArt(t)}
              onPick={() => set('codeTheme', t.id)} />
          </Fragment>
        ))}
      </Strip>
      <Section>
        <Row title={t('Font')}>
          <Popup<CodeFont> label={t('Font')} value={s.codeFont} options={fonts} onChange={v => set('codeFont', v)} />
        </Row>
        <Row title={t('Size')}>
          <Stepper label={t('Code size')} values={CODE_SIZES} value={s.codeSize} unit={isMac ? 'pt' : 'px'}
            onChange={v => set('codeSize', v)} />
        </Row>
      </Section>
      <Section plain>
        <div className="ocs-code-preview oc-tr">
          <CodeBlock lang="swift" code={SAMPLE_CODE} copyText={SAMPLE_CODE} />
        </div>
        <div className="ocs-actions">
          <button type="button" className="ocs-btn" disabled={isDefault} onClick={reset}>{t('Reset to Defaults')}</button>
        </div>
      </Section>
      <PickerLayer anchor={cp?.anchor ?? null} open={!!cp && !cp.closing} onClose={closePicker}>
        {place => cp && (
          <ColorPicker key={cp.id} title={t(PICK_TITLE[cp.key])} value={cp.start} start={cp.start} presets={presets}
            presetLabel={t('{theme} palette', { theme: wt.name })} place={place} closing={cp.closing}
            note={cp.key === 'accent' ? (accentLow ? <AccentNote /> : undefined)
              : (cp.key === 'bg' && toneDark) || look.fgAdjusted ? <>{cp.key === 'bg' && toneDark &&
                <ToneNote look={look} />}{look.fgAdjusted && <InkNote look={look} />}</> : undefined}
            onChange={hex => change(cp.key, hex)} onGone={() => gone(cp.id)} />
        )}
      </PickerLayer>
    </>
  );
}
