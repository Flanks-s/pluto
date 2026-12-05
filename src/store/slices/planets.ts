// Planets (W5-28, S3002-06): who holds which of the 11 conversation bodies. Rules: src/celestial/allocation.ts;
// when they run and where they are kept: src/celestial/planetStore.ts. A conversation not in `planets` has no planet.
import type { StateCreator } from 'zustand';
import type { OCState } from '../index';
import type { ConvId, PlanetBody } from '../types';
import type { ReservedBodies } from '../../organic/drawer/arrangement';

export interface PlanetSlice {
  /** Holder -> its body (at most 11, no body twice). Everyone else has no planet (a ring where one is drawn). */
  planets: Record<ConvId, PlanetBody>;
  /** Explicit r2 locks for holders or reserved owners. */
  planetLocks: ConvId[];
  /** Body -> locked owner outside Organic. */
  planetReserved: ReservedBodies;
}

export const createPlanetSlice: StateCreator<OCState, [], [], PlanetSlice> = () => ({
  planets: {},
  planetLocks: [],
  planetReserved: {},
});
