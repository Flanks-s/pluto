// Deliberate frame drops (S0401-03): a build that misses frames on purpose, each mode with an answer known in advance,
// to prove the motion expression tool (tools/motion/expr.mjs) right before it judges the app (ARCHITECTURE rule 13).
// Test only; off by default ('none'). Owner: lane motion (sprint 261204); the director merges.
//
// On: `?jank=<mode>` (Electron `--jank=<mode>` / OC_JANK=<mode>; turns the motion log on too), or live
// `window.__ocMotion.jank('<mode>')` / `__oc.actions['motion.jank']('<mode>')`. Only src/debug/motionLog.ts reads it,
// inside its own hooks, so a mode does nothing while the motion log is off.
//   busy  every 4th moving frame of a column motion keeps the main thread busy 40 ms after it has written its frame.
//         Answer: a busy frame takes ceil((40 ms + its own work) / vsync) refreshes, the next frame waits for it; the
//         refreshes it covers show nothing new. tools/motion/check-fixture.py counts the same refreshes from the trace
//         alone and the two must agree within 0.02.
//   comp  a test-only probe (a 16 px dot, top left) moves 600 px on a compositor animation (WAAPI transform, 900 ms,
//         linear) from the motion's start, and the 9th motion frame blocks the main thread 250 ms. Answer: inside the
//         block the probe is expressed in (nearly) every refresh, the columns in none.
//   skip  every other motion frame writes nothing (no column applier, no frame listener: flights, the Dock row's rides
//         and the rest), while a 1 px dot at 0.4 % opacity changes colour every motion frame so that every frame still
//         commits and is presented. Answer: about half of those refreshes are expressed although nearly all are
//         presented (this is where motion expression differs from the presented ratio).
//   hold  the 11th motion frame adds a designed 100 ms hold (columnMotion's own holdLeft: step 0, as a crossing hold).
//         Answer: none of the hold's refreshes is in the denominator.
export type JankMode = 'none' | 'busy' | 'comp' | 'skip' | 'hold';
const MODES: readonly JankMode[] = ['none', 'busy', 'comp', 'skip', 'hold'];
export const JANK: { mode: JankMode } = { mode: 'none' };

/** The probe's plan (comp): CSS px and ms. */
export const PROBE = { px: 600, ms: 900 } as const;
/** busy: which moving frames and how long; comp: which frame blocks and how long; hold: which frame and how long. */
export const JANK_AT = { busyEvery: 4, busyMs: 40, blockFrame: 8, blockMs: 250, holdFrame: 10, holdS: 0.1 } as const;

const r2 = (v: number) => Math.round(v * 100) / 100;

export function setJank(mode: unknown): JankMode {
  const m = String(mode ?? 'none').trim() as JankMode;
  JANK.mode = MODES.includes(m) ? m : 'none';
  if (JANK.mode !== 'skip') { touchEl?.remove(); touchEl = null; }
  if (JANK.mode !== 'comp') { probe?.remove(); probe = null; }
  return JANK.mode;
}

/** The main thread is busy on purpose for `ms` (a spin: nothing else runs on it meanwhile). */
export function jankBusy(ms: number) {
  const end = performance.now() + ms;
  while (performance.now() < end) { /* spin */ }
}

let touchEl: HTMLElement | null = null;
let touchN = 0;
/** skip: a change the main thread commits without moving anything (an invisible 1 px dot changes colour). */
export function jankTouch() {
  try {
    if (!touchEl || !touchEl.isConnected) {
      touchEl = document.createElement('div');
      touchEl.id = 'oc-jank-touch';
      touchEl.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.004;pointer-events:none;z-index:2147483647';
      document.body.appendChild(touchEl);
    }
    touchEl.style.background = (touchN++ & 1) ? '#010101' : '#020202';
  } catch { /* never breaks the app */ }
}

let probe: HTMLElement | null = null;
/** comp: the probe starts its compositor animation now; its plan goes to the log through `emit`. */
export function jankProbe(emit: (rec: Record<string, unknown>) => void) {
  try {
    probe?.remove();
    const el = document.createElement('div');
    el.id = 'oc-jank-probe';
    el.style.cssText = 'position:fixed;left:40px;top:96px;width:16px;height:16px;border-radius:8px;background:#ff3d7f;'
      + 'pointer-events:none;z-index:2147483647;will-change:transform';
    document.body.appendChild(el);
    probe = el;
    const at = performance.now();
    const a = el.animate([{ transform: 'translateX(0px)' }, { transform: `translateX(${PROBE.px}px)` }],
      { duration: PROBE.ms, easing: 'linear', fill: 'forwards' });
    const dpr = devicePixelRatio || 1;
    emit({ k: 'c', at: r2(at), id: 'probe', t0: r2(at), ms: PROBE.ms, px: r2(PROBE.px * dpr) });
    // Its start time as the compositor resolved it (the document timeline: performance.now()'s clock).
    a.ready.then(() => {
      const t0 = Number(a.startTime);
      if (Number.isFinite(t0)) emit({ k: 'c0', at: r2(performance.now()), id: 'probe', t0: r2(t0) });
    }).catch(() => {});
    a.finished.then(() => { if (probe === el) { el.remove(); probe = null; } }).catch(() => {});
  } catch { /* idem */ }
}
