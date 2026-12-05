// W17 Customize: what a conversation can be given in mock, and how each reads (PanelsOrbital02 PL / NT).
import { BODIES, CONVERSATION_BODIES } from '../celestial/bodies';
import type { NotifyLevel, PlanetBody } from '../store/types';
import { t, type Msg } from '../i18n';

// Names here are English msgids: the view translates them where it draws them (t(name)); comparisons stay English.
/** Bodies on the Planet fan: the Solar maps a conversation may take. Earth is the browser's (W15), never offered. */
export const BODY_CHOICES: { id: PlanetBody; name: Msg }[] = CONVERSATION_BODIES.map(id => ({ id, name: BODIES[id].name }));

/**
 * Colours on the Colour fan: each body's identity colour, named the way the board names it (PanelsOrbital02 PL.cn).
 * It reads "<colour> / <body>" on hover: the colour first, the planet it comes from after (user rule, 11-27).
 * Sky Blue comes from Earth: Earth itself is not a choice, its colour is (C starts with it).
 */
export const COLOUR_CHOICES: { hex: string; name: Msg; from: Msg }[] = [
  { hex: '#BDB7B0', name: 'Silver', from: 'Mercury' },
  { hex: '#F0B98A', name: 'Peach', from: 'Venus' },
  { hex: '#5DB4F0', name: 'Sky Blue', from: 'Earth' },
  { hex: '#F2734D', name: 'Coral', from: 'Mars' },
  { hex: '#E2A86E', name: 'Caramel', from: 'Jupiter' },
  { hex: '#E8C45A', name: 'Gold', from: 'Saturn' },
  { hex: '#7ED6C8', name: 'Turquoise', from: 'Uranus' },
  { hex: '#7F9BF5', name: 'Cornflower', from: 'Neptune' },
  { hex: '#C39BF0', name: 'Lavender', from: 'Pluto' },
  { hex: '#A8C48A', name: 'Sage', from: 'Ceres' },
  { hex: '#CFE6F2', name: 'Ice', from: 'Haumea' },
  { hex: '#ECE6D3', name: 'Ivory', from: 'Eris' },
];

/** A body's own colour (picking a planet takes its colour too, as the board's pickPlanet does). */
export function colourOfBody(body: PlanetBody): string {
  const name = BODIES[body]?.name;
  return COLOUR_CHOICES.find(c => c.from === name)?.hex ?? BODIES[body]?.hex ?? '#BDB7B0';
}

export function colourIndex(hex: string): number {
  return COLOUR_CHOICES.findIndex(c => c.hex.toLowerCase() === hex.toLowerCase());
}

export function colourLabel(hex: string): string {
  const c = COLOUR_CHOICES[colourIndex(hex)];
  return c ? t('{colour} / {body}', { colour: t(c.name), body: t(c.from) }) : hex.toUpperCase();
}

const BELL = 'M7 2.3v1.2M3.3 10.2h7.4l-.9-1.3V6.5a2.8 2.8 0 0 0-5.6 0v2.4zM5.9 11.9a1.2 1.2 0 0 0 2.2 0';
/** Notifications: All / Important / Off (board NT, its icons). Important = only what needs you or failed. */
export const NOTIFY_CHOICES: { id: NotifyLevel; name: Msg; detail: string; icon: string }[] = [
  { id: 'all', name: 'All', detail: 'Every Pulse and Tide', icon: `${BELL}M1.7 5.7a5.4 5.4 0 0 1 1.5-3M12.3 5.7a5.4 5.4 0 0 0-1.5-3` },
  { id: 'important', name: 'Important', detail: 'Only what needs you or failed', icon: `${BELL}M11.7 2.4a1.1 1.1 0 1 1-.01 0` },
  { id: 'off', name: 'Off', detail: 'No Pulse, no Tide', icon: `${BELL}M2.2 2.2l9.6 9.6` },
];
