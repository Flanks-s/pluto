// Orb detail (R10): the canvas's sample content for the tabs our store has no data for yet (Library, Background,
// and Outputs). Copied from PanelsOrbital02.dc.html (COV, FILT, WALL,
// FAN, T, SHELF) so the panes look exactly as on the board. Owner: L3.
import type { Msg } from '../i18n';

export interface DiffRow { c: string; t: string }
const pv = (t: [string, string][]): DiffRow[] => t.map(l => ({ c: l[0], t: l[1] }));
const A = 'oy-diffa', R = 'oy-diffr', C = 'oy-dctx';

export interface Cover {
  k: 'img' | 'pdf' | 'art'; d?: string; tone?: string; sm?: string; big?: string; sm2?: string; code?: string;
  name: string; meta: string; step: string; ly: string; amb: string;
}
export const COV: Cover[] = [
  { k: 'img', d: 'd-side d-tight', name: 'sidebar-after.png', meta: 'Image · 1280 × 820 · Turn 4',
    step: 'Captured the sidebar after the pass', ly: 'This is the sidebar now', amb: '#6d7682' },
  { k: 'pdf', tone: 't2', sm: 'PDF · 14 pages', big: 'HIG', sm2: 'Sidebars and row metrics', name: 'HIG-sidebars.pdf',
    meta: 'PDF · attached by you', step: 'Read the sidebar guidelines', ly: '28 pt is the system row', amb: '#5f6a78' },
  { k: 'art', tone: 't1', sm: 'Row height', big: '28 pt', sm2: 'Down from 32\nGap 6, clearance 12',
    name: 'Row metrics table', meta: 'Artifact · HTML · Turn 3', step: 'Tabulated the row metrics',
    ly: 'Every metric in one table', amb: '#3e7da8' },
  { k: 'art', tone: 't3', sm: 'Swift', code: 'enum Metrics {\n  static let rowHeight = 28\n  static let rowGap = 6\n}',
    name: 'Metrics.swift', meta: 'Artifact · Swift · Turn 4', step: 'Moved the numbers into Metrics',
    ly: 'The numbers live in one place', amb: '#565a78' },
  { k: 'art', d: 'd-bars', name: 'Row height chart', meta: 'Artifact · HTML · 7 runs',
    step: 'Charted row height over 7 runs', ly: 'Down from 32 to 28', amb: '#2f8fd1' },
  { k: 'img', d: 'd-side d-narrow', name: 'narrow-window.png', meta: 'Image · 640 × 820 · Turn 5',
    step: 'Captured the narrow window', ly: 'The list still breathes at 640', amb: '#a87f4f' },
  { k: 'pdf', tone: 't5', sm: 'PDF · 6 pages', big: '12', sm2: 'findings, 3 still open', name: 'Density audit.pdf',
    meta: 'PDF · Turn 2', step: 'Audited density across the app', ly: 'Twelve findings, three open', amb: '#96713f' },
  { k: 'img', d: 'd-side d-capsule', name: 'profile-capsule.png', meta: 'Image · 480 × 320 · Turn 5',
    step: 'Checked the profile capsule', ly: 'It clears the list by 12', amb: '#9a5f50' },
  { k: 'art', d: 'd-flow', name: 'Layout pass diagram', meta: 'Artifact · SVG · Turn 3', step: 'Mapped the layout pass',
    ly: 'Metrics first, then the list', amb: '#4f76b3' },
];
/** The Library's filter words: English msgids, translated where they are drawn. The covers and shelf items below are
 *  sample conversation content (like src/mock) and stay as the board wrote them. */
export const FILT: [string, Msg][] = [['all', 'All'], ['img', 'Images'], ['pdf', 'PDFs'], ['art', 'Artifacts']];
export const WALL = {
  s: 0.555, pitchX: 157.3, pitchY: 113, top: 44, labelY: 86, rad: 18, tile: 0.135, tileTop: 208, tileX: 236, tileY: 28,
};

export interface DeckCard {
  dir: string; name: string; add?: number; del?: number; lines?: DiffRow[];
}
export const FAN = { top: 28, pitch: 26, back: -1.2, front: 0.5 };

export interface BgTask {
  id: number; cmd: string; run: boolean; base: number; p?: number; rate?: number; restart?: boolean;
  log: string;
}
export const T: BgTask[] = [
  { id: 0, cmd: 'swift test --filter SidebarSnapshot', run: true, base: 72, p: 0.64, rate: 0.0028,
    log: 'SidebarSnapshotTests.testWide2x passed\nSidebarSnapshotTests.testWide1x passed\n'
      + 'SidebarSnapshotTests.testNarrow2x started' },
  { id: 1, cmd: 'xcodebuild -scheme Organic archive', run: true, base: 220, p: 0.22, rate: 0.0015,
    log: 'CompileSwift normal arm64 SidebarRow.swift\nCompileSwift normal arm64 Metrics.swift\n'
      + 'Ld Organic normal arm64' },
  { id: 2, cmd: 'swift build', run: false, base: 48, log: '' },
  { id: 3, cmd: 'rg -n "rowInsets" native/', run: false, base: 1, log: '' },
  { id: 4, cmd: 'tail -f build.log', run: false, base: 300, restart: true, log: '' },
];

export interface ShelfItem {
  name: string; meta: string; tone?: string; t?: string; p?: string; d?: string; l?: string; lines?: DiffRow[];
}
export const SHELF: ShelfItem[] = [
  { name: 'Sidebar density patch', meta: 'Diff · 4 files · +43 −14', tone: 't4', t: 'Patch', lines: pv([
    [C, ' HStack(spacing: rowGap)'], [R, '-  .frame(width: 18)'], [A, '+  .frame(width: 16)'],
      [R, '- .frame(height: 32)'],
    [A, '+ .frame(height: rowHeight)'], [C, ' ForEach(rows)'], [R, '-  .listRowInsets(custom)'],
    [A, '+  .listRowInsets(nil)'], [R, '- .padding(.bottom, 8)'], [A, '+ .padding(.bottom, 12)']]) },
  { name: 'PR description', meta: 'Markdown · 18 lines', tone: 't2', t: 'Tighten sidebar rows to system metrics',
    p: 'Removes the last custom list insets, moves row height and clearance into Metrics, and re-records the sidebar '
      + 'snapshots.\n\n8 of 8 pass at 1x and 2x.' },
  { name: 'Snapshot report', meta: 'HTML · 8 of 8 passing', d: 'd-bars' },
  { name: 'sidebar-after.png', meta: 'Image · 1280 × 820', d: 'd-side d-tight' },
  { name: 'Density notes', meta: 'Text · 6 lines', tone: 't5',
    l: 'Rows are 28 pt now.\nInsets come from the list.\nThe capsule clears by 12.' },
];
