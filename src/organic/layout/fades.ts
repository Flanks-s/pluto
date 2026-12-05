// How the forms of a column (brief / full) and its presence (entering / leaving) show while they change. Owner: L1.
// One place for the columns' bodies and the Dock bars, so both read the same at every frame.
import { smoothstep } from './spring';
import { CROSS } from './crossing';

/**
 * Brief <-> full, a column's bar words: the two forms hand over at form .5, where the form spring is fastest and the
 * words are smeared (motion/smear.ts). The two alphas add up to 1 in every frame, so the glass is never without words
 * (director 11-27, M50/M51; L3-20), and never shows both: S0102-05 (W6-06, user rec 00:03.057) found the old .4-.6
 * crossfade drew "Reply…" over "Message Codex" at half strength each, two layers of words in one glass. The leaving
 * form keeps its own width and is clipped, so nothing squeezes or reflows (U07, U08).
 */
export const fullAlpha = (form: number) => (form >= 0.5 ? 1 : 0);
export const briefAlpha = (form: number) => 1 - fullAlpha(form);

/**
 * Presence as seen, entering and leaving alike (a leaving column's p falls, an entering one's rises, on the same spring).
 * In a swap these are different conversations in one slot, so they barely overlap (U09): at the crossing both are at
 * ~0.35 for about one frame, never both gone.
 */
export const presenceAlpha = (p: number) => smoothstep(0.42, 0.62, p);

/**
 * A column that leaves with nothing taking its place (Auto -> Focused, Split -> Focused, ...) is gone in its first few
 * frames (p .95 -> .72, about four frames at 60 Hz), before the columns that stay slide over where it was: Split ->
 * Focused showed both conversations' words side by side otherwise (runs/w11f f003).
 */
export const leaveAlpha = (p: number) => smoothstep(0.72, 0.95, p);

/** Presence as seen for one column right now. */
export const shownPresence = (g: { presence: number; leaving: boolean; replaced: boolean }) =>
  g.leaving && !g.replaced ? leaveAlpha(g.presence) : presenceAlpha(g.presence);

/**
 * A column's bar glass as seen (R02, WM11 / WM12; macOS DockNode: one glass node per conversation, a bar or an orb).
 * A bar turning into its Dock planet as its column goes to the Dock keeps its glass while it changes shape and hands
 * over to the planet over the last 30 % of the change (the planet comes in as the glass goes). One growing out of its
 * planet as its column comes out is glass from the start, where the planet was (L2's ghost of the planet fades over
 * it). Every other bar shows with its column.
 */
export const barPresence = (g: { presence: number; leaving: boolean; replaced: boolean; docked?: number }) =>
  g.docked ? (g.leaving ? 1 - smoothstep(0.7, 1, g.docked) : 1) : shownPresence(g);

type HeadLike = { presence: number; leaving: boolean; replaced: boolean; replacing: boolean; headVis: number };
/** Coming or going with nothing in its place (not a swap). */
const headAlone = (g: HeadLike) => (g.leaving ? !g.replaced : !g.replacing && g.presence < 0.999);

/**
 * A column's header group (its planet, capsule, sub-agent plates, L4's Pulse) as seen. One that comes or goes with
 * nothing in its place fades in / out where it stands on the crossing springs and grows from / shrinks to 0.8, as a
 * Dock planet does (L2-16: never in a frame); in a swap it crossfades on presence (U09); while it crosses another
 * header it is out of sight (crossing.ts). `headVis` carries all of it.
 */
export const headAlpha = (g: HeadLike) => (headAlone(g) ? g.headVis : shownPresence(g) * g.headVis);
export const headScale = (g: HeadLike) => (headAlone(g) ? CROSS.scale + (1 - CROSS.scale) * g.headVis : 1);

/** Gaussian blur on a fading layer, at most this many px (bars less: their words must stay readable). */
export const BODY_BLUR = 4;
export const BAR_BLUR = 2;

/** `headVis`: a pane out of sight while columns pass under it in a reorder (crossing.ts, L1-06). */
type PaneLike = { presence: number; replaced: boolean; replacing: boolean; reveal: number; pane: { seam: string } | null;
  headVis?: number };
const crossVis = (g: PaneLike) => g.headVis ?? 1;

/**
 * A sidechat pane (W16) as it opens out of its seam and folds back (L1 make-way): its content shows over the last part
 * of its width (45% .. 90% of its rest width), so it comes in once the room is mostly made and goes first when the room
 * closes (Sidechat02 PANE_IN .16 s, CLOSE_CARVE_AT .08 s). Panes trading places (another sidechat of the same parent)
 * crossfade in place on presence.
 */
export const paneAlpha = (g: PaneLike) =>
  (g.replaced || g.replacing ? presenceAlpha(g.presence) : smoothstep(0.45, 0.9, g.reveal)) * crossVis(g);

/** The pane's own ground (its dark wash over the canvas): there early, so the pane hides what it stands over before
 *  its words come and after they go (no two texts over each other while a pane stands over a column). */
export const paneGroundAlpha = (g: PaneLike) =>
  (g.replaced || g.replacing ? presenceAlpha(g.presence) : smoothstep(0, 0.25, g.reveal)) * crossVis(g);

/** The pane composer's glass and words: the glass buds early out of the parent's bar end and goes last; the words
 *  follow the pane's content. In a trade the entering glass is there at once and the leaving one gives way. */
export function paneBarAlpha(g: PaneLike & { bar: { w: number } }): { glass: number; words: number; ghost: boolean } {
  // `ghost`: no glass of its own (the entering bar's is there), only its words fading over it (as Dock bars swap).
  const k = crossVis(g);
  // A bud out of a seam shows from 22 px on, once its send arrow fits in it, and is whole from 34 px (Sidechat02
  // MB_START 24; L3, explore round 3: a 27-39 px bud at full glass with nothing in it for ~80 ms as it folded back).
  // A trade that comes out of the seam (another sidechat opened as the last one folds) buds the same way.
  const bud = smoothstep(22, 34, g.bar.w);
  if (g.replacing) return { glass: k * bud, words: presenceAlpha(g.presence) * k, ghost: false };
  if (g.replaced) return { glass: presenceAlpha(g.presence) * k, words: k, ghost: true };
  return { glass: bud * k, words: paneAlpha(g), ghost: false };
}

