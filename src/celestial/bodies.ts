// Solar bodies: map, pose and exposure. Numbers from the PlanetBodies / MoonPhase boards
// (organic-shell-v2/design/orrery/project) and macOS Bodies/BodyProfile.swift. Owner: L2.
import type { PlanetBody } from '../store/types';
import type { Msg } from '../i18n';

export type BodyKey = PlanetBody | 'moon' | 'earth';

export interface BodyDef {
  /** English msgid (shown through t(); compared as English, customize/catalog.ts). */
  name: Msg;
  /** Texture file in public/tex (without extension). */
  tex: string;
  /** Axial tilt (deg, north pole leaning right) and elevation of the pole toward the viewer (deg). PlanetBodies BD. */
  tilt: number;
  elev: number;
  /** Fixed turn (0..1 of a revolution). Bodies never spin at rest (macOS BodyProfile.fixedTurn). */
  turn: number;
  /** Map exposure (MoonPhase TEX.exp). */
  exposure: number;
  /** Identity tint used before the map has loaded and for glows. */
  hex: string;
  ring?: boolean;
  /** Atmosphere rim colour, 0..1 (Venus: MoonPhase TEX.venus_atmosphere.atm). */
  atm?: [number, number, number];
  /** A cloud map blended over the surface (Earth). */
  clouds?: string;
}

/** Earth faces home: the longitude of this machine's time zone, from its UTC offset (BrowserOrb goHome; no
 *  location is read). Returned as the body's fixed turn. */
function homeTurn(): number {
  try { return ((new Date().getTimezoneOffset() / 60) * 15) / 360; } catch { return 0; }
}

export const BODIES: Record<BodyKey, BodyDef> = {
  mercury: { name: 'Mercury', tex: 'mercury', tilt: 0, elev: 14, turn: 0.1, exposure: 1.18, hex: '#bdb7b0' },
  venus: { name: 'Venus', tex: 'venus_atmosphere', tilt: 3, elev: 14, turn: 0, exposure: 1.0, hex: '#f0b98a', atm: [0.96, 0.82, 0.58] },
  mars: { name: 'Mars', tex: 'mars', tilt: 25, elev: 16, turn: 0.82, exposure: 1.12, hex: '#f2734d' },
  jupiter: { name: 'Jupiter', tex: 'jupiter', tilt: 3.1, elev: 10, turn: 0.4, exposure: 1.06, hex: '#e2a86e' },
  saturn: { name: 'Saturn', tex: 'saturn', tilt: 26.7, elev: 24, turn: 0, exposure: 1.08, hex: '#e8c45a', ring: true },
  uranus: { name: 'Uranus', tex: 'uranus', tilt: 98, elev: 14, turn: 0, exposure: 1.1, hex: '#7ed6c8' },
  neptune: { name: 'Neptune', tex: 'neptune', tilt: 28, elev: 14, turn: 0.3, exposure: 1.12, hex: '#7f9bf5' },
  pluto: { name: 'Pluto', tex: 'pluto', tilt: 0, elev: 35, turn: 0, exposure: 1.1, hex: '#c39bf0' },
  ceres: { name: 'Ceres', tex: 'ceres_fictional', tilt: 4, elev: 14, turn: 0, exposure: 1.1, hex: '#a8c48a' },
  haumea: { name: 'Haumea', tex: 'haumea_fictional', tilt: 10, elev: 28, turn: 0, exposure: 1.1, hex: '#cfe6f2' },
  eris: { name: 'Eris', tex: 'eris_fictional', tilt: 18, elev: 14, turn: 0, exposure: 1.1, hex: '#ece6d3' },
  moon: { name: 'Moon', tex: 'moon', tilt: 6.7, elev: 6, turn: 0, exposure: 1.3, hex: '#c9c9c4' },
  // The browser (W15): BrowserOrb BODY.earth + K.ELEV 20, rim [93, 180, 240]. Never a conversation's body.
  earth: { name: 'Earth', tex: 'earth_day', clouds: 'earth_clouds', tilt: 23.4, elev: 20, turn: homeTurn(), exposure: 1.08, hex: '#5db4f0', atm: [93 / 255, 180 / 255, 240 / 255] },
};

/** Bodies a conversation may hold, in hand-out order (Earth is the browser's, the Moon the satellites'). There are
 *  only these 11: most conversations have no planet (W5-28, ./allocation.ts says who holds which). */
export const CONVERSATION_BODIES: PlanetBody[] = [
  'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'ceres', 'haumea', 'eris',
];

/** A body's identity tint (macOS OrbIdentity / OrbTint, in CONVERSATION_BODIES order): the colour a conversation
 *  takes with the body when nobody chose another (store/slices/newchat.ts IDENTITIES, the live Core's identities). */
export const IDENTITY_TINTS: Partial<Record<PlanetBody, string>> = {
  mercury: '#BDB7B0', venus: '#F0B98A', mars: '#F2734D', jupiter: '#E2A86E', saturn: '#E8C45A', uranus: '#6ED7DD',
  neptune: '#5DB4F0', pluto: '#E89DAA', ceres: '#A7B4C2', haumea: '#7FD9A8', eris: '#C3A6F2',
};

/** A conversation body, or undefined for anything else (the Moon, Earth, an unknown name). */
export function conversationBody(body: string | undefined): PlanetBody | undefined {
  return body && (CONVERSATION_BODIES as string[]).includes(body) ? body as PlanetBody : undefined;
}

/** Planet diameter inside a glass orb of `outer` (macOS BodyProfile.bodyDiameter anchors, framing .orb). */
export function planetDiameter(outer: number): number {
  const a: [number, number][] = [[22, 19], [26, 22], [32, 28], [36, 31.5], [44, 39], [48, 48 * 50 / 56], [56, 50], [150, 140]];
  if (outer <= a[0][0]) return outer * 19 / 22;
  for (let i = 1; i < a.length; i++) {
    if (outer <= a[i][0]) {
      const [x0, y0] = a[i - 1], [x1, y1] = a[i];
      return y0 + (y1 - y0) * (outer - x0) / (x1 - x0);
    }
  }
  return outer * 140 / 150;
}
