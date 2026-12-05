// Normie geometry: one pure function from the viewport to every rect Normie owns.
// Numbers from Playground02.dc.html (NORMIE, playground.css) at 1280x820, which follows the official Codex
// desktop app; adapted for Windows: no traffic lights, native caption buttons in the top-right 138x36 px.
import type { Rect } from '../organic/layout/geometry';

export const N = {
  /** Sidebar width (board NORMIE.side; macOS NormieSidebarMetrics.minimumWidth). */
  side: 240,
  /** How far the sidebar slides out going to Organic (board: -248 = width + shadow). */
  sideTravel: 248,
  /** Main title row height (board toolbar: 52 at macOS; Windows caption is 36, the row keeps its buttons below it). */
  titleH: 52,
  /** Reading width of the transcript (board pane.cw / paneInsp.cw). */
  readW: 740,
  readWInsp: 692,
  /** Composer width (board comp.w / compInsp.w) and distance from the bottom edge. */
  compW: 768,
  compWInsp: 708,
  compBottom: 14,
  /** Composer height with an empty draft (board .pg-comp: 120). */
  compMinH: 120,
  compMaxH: 280,
  /** Trailing split-view pane (macOS NormieWorkbench); the reading area ends at its leading edge. */
  inspW: 292,
  /** Text column: without the inspector the board puts it 10 px left of the centre (pane.ml 140 of 1040); with it,
   *  centred (paneInsp.ml 24 of 740). */
  readShift: 10,
  /** L3's transcript scroller around the text column: 4 px row inset left, 4 px + the 10 px scroll gutter right. */
  readPadL: 4,
  readPadR: 14,
  /** Windows caption buttons (Electron titleBarOverlay): nothing interactive under them. */
  captionW: 138,
  captionH: 36,
  /** Profile row: avatar 26 px, 17 px from the left, its top 43 px above the bottom (board 777 of 820). */
  avatar: 26,
  avatarLeft: 17,
  avatarFromBottom: 43,
};

export interface NormieGeometry {
  main: Rect;
  /** Area the transcript and composer centre in (main minus the inspector when it is open). */
  content: Rect;
  read: Rect;
  composer: { x: number; w: number; bottom: number };
  inspector: Rect;
}

export function normieGeometry(vw: number, vh: number, inspector: boolean, composerH: number): NormieGeometry {
  const main = { x: N.side, y: 0, w: Math.max(0, vw - N.side), h: vh };
  const inspector_ = { x: vw - N.inspW, y: 0, w: N.inspW, h: vh };
  const contentR = inspector ? inspector_.x : vw;
  const content = { x: main.x, y: 0, w: Math.max(0, contentR - main.x), h: vh };
  const cx = content.x + content.w / 2;
  const textW = Math.min(inspector ? N.readWInsp : N.readW, content.w - 48);
  const compW = Math.min(inspector ? N.compWInsp : N.compW, content.w - 32);
  const compTop = vh - N.compBottom - composerH;
  // The rect handed to the transcript: the text column plus the scroller's own insets around it.
  const textX = Math.round(cx - textW / 2) - (inspector ? 0 : N.readShift);
  const read = {
    x: textX - N.readPadL, y: N.titleH, w: textW + N.readPadL + N.readPadR, h: Math.max(0, compTop - 10 - N.titleH),
  };
  return { main, content, read, composer: { x: Math.round(cx - compW / 2), w: compW, bottom: N.compBottom }, inspector: inspector_ };
}
