import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useOverlayRoot } from '../../dock/overlay';
import { useViewport } from '../../layout/useGeometry';
import { useJourney, wellMouth } from '../r3/contract';
import { GRID_CV, WORM_CV } from './engine';
import { H9, R9, SUN9, WELL_ART, WH, CARD1, EASE } from './frame';
import { gravityEngine as engine, gravityInks, uiLine, useGravityView } from './journey';
import { GravityStub } from './stub';
import { useT } from '../../../i18n';
import './gravity.css';


export function GravityLayer() {
  const t = useT();
  const root = useOverlayRoot();
  const v = useGravityView();
  const { h: vh } = useViewport();
  const gridRef = useRef<HTMLCanvasElement>(null), wormRef = useRef<HTMLCanvasElement>(null);
  const gblurRef = useRef<HTMLDivElement>(null), homeRef = useRef<HTMLDivElement>(null);

  // Hand the engine its canvases (sized for the device pixel ratio) and the window it jolts.
  useLayoutEffect(() => {
    engine.gridCv = gridRef.current; engine.wormCv = wormRef.current;
    engine.sizeCanvases();
    engine.gblurEl = gblurRef.current; engine.homeEl = homeRef.current;
    engine.joltEl = document.querySelector<HTMLElement>('.oc-window');
    return () => { engine.gridCv = null; engine.wormCv = null; engine.gblurEl = null; engine.homeEl = null; engine.joltEl = null; };
  }, [root]);

  if (!root) return null;
  const sl = v.slow, ms = (x: number) => Math.round(x * sl);
  const m = v.mode, out = m === 'leave' && v.fade;
  const scene = m === 'thud' || m === 'form' || m === 'edit' || m === 'save' || (m === 'leave' && !v.fade);   // board scene (landing / edit / unwind)
  const inEdit = m === 'form' || m === 'edit' || m === 'save';                                                // board inEdit (mode 'edit' with show)
  const vis = inEdit && !v.saving, settled = v.settled;
  const layersOn = scene && m !== 'thud';
  const flowOn = vis && !v.bad && v.flowN > 0;
  const FP = ms(1500);

  // the sun (board sunCss): spat out from the button end during the squeeze, hidden behind the button when saving
  let sunCss: CSSProperties;
  if (v.saving) sunCss = { opacity: 0, transition: `opacity ${ms(200)}ms ease ${ms(120)}ms` };
  else if (!v.sunOut) sunCss = { opacity: 0, transform: 'translateX(-30px) scale(.2)', transition: `opacity ${ms(220)}ms ease, transform ${ms(260)}ms ease` };
  else if (!settled) sunCss = { animation: `drgSunOut${v.formN % 2 ? 'A' : 'B'} ${ms(v.formDur * 0.86)}ms cubic-bezier(.3,.1,.3,1) ${ms(v.formDur * 0.12)}ms both` };
  else sunCss = { opacity: 1, transform: 'none', transition: `opacity ${ms(220)}ms ease, transform ${ms(260)}ms ease` };

  // m3: the label morphs — DRAG TO SAVE ⇄ FIX THE AMBER ORBIT(S): the outgoing one blurs, spreads and fades, the incoming
  // one sharpens in (280 ms; into amber after 120 ms, back once the throat has opened: 260 ms)
  const morph = (on: boolean, dIn: number): CSSProperties => ({
    opacity: on ? 1 : 0, filter: `blur(${on ? 0 : 3}px)`, letterSpacing: on ? '.18em' : '.42em',
    transition: `opacity ${ms(280)}ms ease ${on ? ms(dIn) : 0}ms, filter ${ms(280)}ms ease ${on ? ms(dIn) : 0}ms, letter-spacing ${ms(320)}ms ${EASE} ${on ? ms(dIn) : 0}ms`,
  });
  const dtsCss: CSSProperties = { ...morph(!v.bad, 260),
    ...(flowOn ? { animation: `${v.flowN % 2 ? 'drgShA' : 'drgShB'} ${FP}ms linear ${ms(130)}ms 2 both` } : {}) };
  const fixText = v.badCount === 1 ? t('FIX THE AMBER ORBIT') : t('FIX THE AMBER ORBITS');
  const free = v.free && inEdit;

  const style = { ...gravityInks(), '--g-fp': `${FP}ms` } as CSSProperties;
  // board noteCss / arrowWrapCss: the note 14 px right of the editing list (cw 290 → 304), the arrow at the capsule's end
  const CW = v.cw;
  // Both stand on the capsule's centre line (board 22; S0402-04's option 2 moves it to 25, headB.ts): the note's top
  // 14 and the arrow's points follow it down (OC Main 12-04).
  const DY = engine.leaveAt.y - 22;
  return createPortal(
    <div className="dr-g" style={style} data-mode={m} aria-hidden>
      <div className="dr-g-frame" style={{ top: vh - 900 }}>
        {/* S0201-09: the blurs are hidden (visibility) once faded out: at opacity 0 a backdrop blur still costs a blur pass
            in every frame the window draws (they stay mounted in #oc-overlays). */}
        <div className="dr-g-gblur" ref={gblurRef} style={{ opacity: layersOn ? 1 : 0, visibility: layersOn ? 'inherit' : 'hidden',
          transition: `opacity ${ms(500)}ms ease, visibility 0s linear ${layersOn ? 0 : ms(500)}ms` }} />
        <canvas className="dr-g-grid" ref={gridRef} style={{ left: GRID_CV.x, top: GRID_CV.y, width: GRID_CV.w, height: GRID_CV.h }} />
        <div className="dr-g-wblur" style={{ opacity: inEdit && v.floatOn ? 1 : 0, visibility: inEdit && v.floatOn ? 'inherit' : 'hidden',
          transition: `opacity ${ms(420)}ms ease, visibility 0s linear ${inEdit && v.floatOn ? 0 : ms(420)}ms` }} />
        <canvas className="dr-g-worm" ref={wormRef} style={{ left: WORM_CV.x, top: WORM_CV.y, width: WORM_CV.w, height: WORM_CV.h,
          opacity: m === 'closed' || out ? 0 : 1, transition: `opacity ${m === 'fall' ? 0 : ms(300)}ms ease` }} />
        <div className="dr-g-home" ref={homeRef} style={{ left: H9.x, top: R9 }} />
        <svg className="dr-g-mlsvg" aria-hidden>
          <path className={flowOn ? (v.flowN % 2 ? 'dr-g-mlA' : 'dr-g-mlB') : ''} d={`M 60 ${R9} L 90 ${R9}`} />
        </svg>
        <div className="dr-g-flash" style={{ left: v.saving ? SUN9.x : H9.x, top: R9 }}>
          {v.flash && <i key={v.flash.n} style={v.flash.kind === 'corona'
            ? { animation: `drgCorona ${ms(700)}ms ease-out both`, borderWidth: 3 }
            : { animation: `drgRingOut ${ms(520)}ms ease-out both` }} />}
        </div>
        <div className="dr-g-sun" style={{ left: SUN9.x, top: R9 }}>
          <div style={sunCss}>
            <div className="glow" style={{ opacity: v.bad ? 0.85 : 1, transition: `opacity ${ms(380)}ms ease` }} />
            <div className="core" />
          </div>
        </div>
        <div className="dr-g-stextw" style={{ left: (WH.x0 + WH.x1) / 2, top: R9 + 32, opacity: vis && v.floatOn ? 1 : 0,
          transition: `opacity ${ms(300)}ms ease ${vis && !settled ? ms(300) : 0}ms` }}>
          <span className="dr-g-stext" style={dtsCss}>{t('DRAG TO SAVE')}</span>
          <span className="dr-g-fix" style={morph(v.bad, 120)}>{fixText}</span>
        </div>
        <div className="dr-g-saved" style={{ left: (WH.x0 + WH.x1) / 2, top: R9,
          ...(v.savedOn ? (out ? { opacity: 0, transition: `opacity ${ms(180)}ms ease` } : { animation: `drgSavedIn ${ms(420)}ms cubic-bezier(.2,.8,.2,1) both` }) : { opacity: 0 }) }}>
          <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7.4l2.6 2.6L11 4.4" /></svg>{t('LAYOUT SAVED')}
        </div>
      </div>
      <div className="dr-g-note" style={{ left: CW + 14, top: 14 + DY, opacity: free ? 1 : 0,
        filter: `blur(${free ? 0 : 4}px)`,
        transition: `opacity ${ms(260)}ms ease ${free ? ms(220) : 0}ms, filter ${ms(260)}ms ease ${free ? ms(220) : 0}ms` }}>
        {t('drag here to leave without saving')}
      </div>
      <svg className="dr-g-arrow" aria-hidden style={{ transform: `translate(${CW - 290}px, ${DY}px)` }}>
        <path pathLength={100} d="M 300 29 C 294 30, 288 27, 281 23"
          style={{ strokeDashoffset: free ? 0 : 100, transition: `stroke-dashoffset ${ms(free ? 420 : 160)}ms ease ${free ? ms(300) : 0}ms` }} />
        <path pathLength={100} d="M 285.6 19.3 L 280.4 22.6 L 285.9 25.4"
          style={{ strokeDashoffset: free ? 0 : 100, transition: `stroke-dashoffset ${ms(free ? 200 : 120)}ms ease ${free ? ms(700) : 0}ms` }} />
      </svg>
      <GravityStub />
      <WellArt vh={vh} />
    </div>,
    root,
  );
}

function WellArt({ vh }: { vh: number }) {
  const j = useJourney().j;
  // The slot is looked up after each commit that changes the journey (D4a's card mounts with the floating Drawer, in the
  // same commit as 'float'), and once more a frame later in case it mounts just after.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const look = () => { const el = document.querySelector<HTMLElement>('[data-dr-well-slot]'); setSlot(s => (s === el ? s : el)); };
    look();
    const id = requestAnimationFrame(look);
    return () => cancelAnimationFrame(id);
  }, [j]);
  const on = j === 'float', fading = j === 'fall';
  // The line colour is read (a computed-style read) only when the art shows, never in the thud's frame.
  const ink = useRef('#ffffff');
  if (on) ink.current = uiLine();
  const art = (
    <svg className="dr-g-well" aria-hidden style={{ opacity: on ? 1 : 0, transition: `opacity ${fading ? 300 : 0}ms ease`, stroke: ink.current }}>
      <path className="b" d={WELL_ART.back} />
      <path className="f" d={WELL_ART.front} />
      <path className="e" d={WELL_ART.edge} />
      {WELL_ART.rings.map((g, i) => <ellipse key={i} cx={0} cy={g.cy} rx={g.rx} ry={g.ry} strokeOpacity={g.o} />)}
    </svg>
  );
  if (slot && slot.isConnected) return createPortal(art, slot);
  const M = wellMouth(vh);
  return <div className="dr-g-wellstub" style={{ left: M.x, top: M.y, transform: `rotate(${CARD1.rot}deg)` }}>{art}</div>;
}
