// Ablation flags (S0201-17): read by one-line hooks in product files (bleed.ts, flights.ts, smear.ts). Off by default;
// only src/debug/ablate.ts turns them on (test only). No imports, so any module can read them without a cycle.
export type AblateKind = 'pills' | 'pills-blur' | 'edges-top' | 'edges-bottom' | 'shadows' | 'ambient' | 'spinners'
  | 'flights' | 'orbs' | 'background' | 'bleed' | 'outline';
export const ABLATE: Record<AblateKind, boolean> = {
  pills: false, 'pills-blur': false, 'edges-top': false, 'edges-bottom': false, shadows: false, ambient: false,
  spinners: false, flights: false, orbs: false, background: false, bleed: false, outline: false,
};
