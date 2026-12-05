/** Pluto 0.8 editions (design/release-08/NIGHT-261205-DECISIONS.md): 'self' (the user's own build, the default) or
 *  'dist' (for friends: onboarding, no mock data, its own data folder). Set at build time: VITE_PLUTO_EDITION=dist. */
export type Edition = 'self' | 'dist';
export const EDITION: Edition = import.meta.env.VITE_PLUTO_EDITION === 'dist' ? 'dist' : 'self';
export const isDist = EDITION === 'dist';
