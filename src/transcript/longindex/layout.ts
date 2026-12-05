import { plural, t } from '../../i18n';

/** Board `this.K` (times in seconds, distances in px). */
export const K = {
  GAP: 34, RISE: 8, BLUR: 2.5, STAG_Y: .0004,
  LINE_IN: .12, LINE_OUT: .06, OPEN_IN: .2, OPEN_OUT: .16,
  ZOOM_A: 30, ZOOM_S: 40, ZOOM: [.2, .9], ZOOM_P: [.12, 1], LY: [.38, .84],
  GLANCE_V: 260, GLANCE_HOLD: .07, SLANT: 16, PV_IN: .1, PV_OUT: .1, PV_SCRIM: .42, SLANT_R: [.14, .8],
  MARK: [.24, .86], HI: [.18, 1], BUMP: [.32, .62], SCROLL: [.4, .9],
  EDGE_HOLD: .8, NUDGE: [.3, .55], ZONE: [.18, 1], WHEEL_BIG: 40, WHEEL_STEP: 60,
  // The summary swap: old text blurs out while the new sharpens in (W6-37, the error translation's crossfade), 420 ms,
  // blur 6; widths and heights on springs.
  SWAP: .42, SWAP_BLUR: 6, WIDTH: [.38, .74], HEIGHT: [.34, .82], POP: .26,
  // B: the mini card and its expansion.
  CARD_IN: .07, CARD_OUT: .12, CARD_Y: [.06, 1], MORPH: .46,
  // The line art's hover ladder (11-29): wait, a slow creep with a visible fill; at 30 % it fires, then rushes.
  LAD_WAIT: .4, LAD_CREEP: .65, LAD_FIRE: .3, LAD_RUSH: .14, LAD_BACK: .22,
} as const;

/** Board bezier `bzIn` (.2,.8,.2,1), `bzOut` (.22,1,.36,1) and `bzMorph` (.45,0,.18,1). */
export const EASE_IN = [.2, .8, .2, 1] as const;
export const EASE_OUT = [.22, 1, .36, 1] as const;
export const EASE_MORPH = [.45, 0, .18, 1] as const;

/** A board spring as Motion options (stiffness / damping from response and ratio, as the board's `sp`). */
export function spring([seconds, ratio]: readonly number[], restDelta = .01) {
  const omega = 2 * Math.PI / seconds;
  return { type: 'spring' as const, stiffness: omega * omega, damping: 2 * omega * ratio, mass: 1, restDelta, restSpeed: .05 };
}

/** Board `sm`: the smoothstep every linear fade goes through. */
export const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** One place for the words the index shows (director 12-02: the board's meaning). S0201-14: in the interface language,
 *  read when drawn (every component that shows them subscribes with useLang / useT). */
export const WORDS = {
  stage: (n: number, of: number) => t('Stage {n} / {of}', { n, of }),
  exchanges: (n: number) => plural(n, '1 exchange', '{n} exchanges'),
  get queued() { return t('Waiting to summarise'); },
  get writing() { return t('Summarising…'); },
  get writingFull() { return t('full|Summarising…'); },
  get ready() { return t('Smart summary ready'); },
  get failed() { return t('Summary failed'); },
  get outputs() { return t('Outputs of this stage'); },
  results: (n: number) => plural(n, '1 result', '{n} results'),
  files: (n: number) => plural(n, '1 file', '{n} files'),
  /** "+3 files" under the file cards. */
  more: (n: number) => plural(n, '+1 file', '+{n} files'),
  get back() { return t('Hover to return'); },
  get expand() { return t('Expand'); },
  /** The key's name. */
  space: 'Space',
};

export interface Columns {
  /** Stage names (board LAB_X 104): beside the rail, whose ticks stand at 52. */
  labX: number;
  /** Your words, right-aligned in a 200-wide box ending 42 before the answers; the hairline halfway. */
  capX: number;
  capW: number;
  divX: number;
  ansX: number;
  ansW: number;
  /** The stage column (null = too narrow to show it). */
  stX: number;
  stW: number;
  stage: boolean;
  /** The wheel steps stages left of this x and messages right of it (board ZONE_X). */
  zoneX: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The index's columns for a window `width` wide. 0.4 is drawn at 1280 (caption 336, answers 578 / 352, stage 982 /
 *  250) and the board at 1600 (480, 722 / 400, 1176 / 320): between and above them positions follow the same line
 *  (widths stop growing at the 1920 values); below 1280 everything scales with the window, and under 1040 the stage
 *  column goes and the answers take its room (pre-7th WebUI port, 7043d76 media rules). */
export function columns(width: number): Columns {
  const labX = 104, capW = 200;
  if (width >= 1280) {
    const t = (width - 1280) / 320;
    const ansX = lerp(578, 722, t), stX = lerp(982, 1176, t);
    const ansW = Math.min(lerp(352, 400, t), 448), stW = Math.min(lerp(250, 320, t), 390);
    return { labX, capX: ansX - 242, capW, divX: ansX - 20.5, ansX, ansW, stX, stW, stage: true, zoneX: ansX - 262 };
  }
  const s = width / 1280;
  if (width >= 1040) {
    const ansX = 578 * s;
    return { labX, capX: ansX - 242, capW, divX: ansX - 20.5, ansX, ansW: 352 * s, stX: 982 * s, stW: 250 * s, stage: true,
      zoneX: ansX - 262 };
  }
  const ansX = Math.max(labX + 160 + 242, 578 * s * .9);
  return { labX, capX: ansX - 242, capW, divX: ansX - 20.5, ansX, ansW: Math.max(220, width - ansX - 40), stX: width, stW: 0,
    stage: false, zoneX: ansX - 262 };
}

/** The index's band: rows from `top` to `bottom` (board TOP 136 / BOT 850 in a 960 window, 0.4 112 / 714 in 820; the
 *  bottom stays 38 above the composer's glass, board BOT = bar 888 - 38). */
export function band(height: number, barTop: number) {
  const top = Math.round(Math.min(136, Math.max(96, lerp(112, 136, (height - 820) / 140))));
  return { top, bottom: Math.max(top + 120, barTop - 38) };
}
