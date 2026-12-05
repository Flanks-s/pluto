// Sidechat anchors (W16, Sidechat02): each margin sidechat leaves an 8 px dot in the parent's right margin, beside its
// words. The words themselves are tinted (moon colour, 18 %) only while that sidechat's pane is open or its dot is
// hovered, so nothing that looks like a selection stays behind (U22). The tint uses the CSS Custom Highlight API (no
// wrapper elements in the text, so markdown rendering and selection stay as they are).
import type { ConvId } from '../../store/types';
import type { OCState } from '../../store';

export interface Anchor { side: ConvId; itemId: string; quote: string; color: string }

/** A stable string for a parent's anchors (selectors must return stable values). */
export function anchorKey(s: OCState, parent: ConvId): string {
  let out = '';
  for (const c of Object.values(s.conversations)) {
    if (c.parentId !== parent) continue;
    for (const anchor of [...(c.anchor ? [c.anchor] : []), ...(c.sidechatAnchors ?? [])]) {
      out += `${c.id}\u0001${anchor.itemId}\u0001${anchor.quote}\u0001${c.color}\u0002`;
    }
  }
  return out;
}

export function parseAnchors(key: string): Anchor[] {
  return key.split('\u0002').filter(Boolean).map(r => {
    const [side, itemId, quote, color] = r.split('\u0001');
    return { side, itemId, quote, color };
  });
}

/** The first place `quote` appears in the text under `root` (across text nodes; whitespace-insensitive). */
export function findQuote(root: Element, quote: string): Range | null {
  const want = quote.replace(/\s+/g, ' ').trim();
  if (!want) return null;
  const nodes: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text);
  // Flatten with whitespace collapsed, remembering where each flat character came from.
  let flat = '';
  const map: { node: Text; off: number }[] = [];
  let lastSpace = true;
  for (const node of nodes) {
    const t = node.data;
    for (let i = 0; i < t.length; i++) {
      const space = /\s/.test(t[i]);
      if (space && lastSpace) continue;
      flat += space ? ' ' : t[i];
      map.push({ node, off: i });
      lastSpace = space;
    }
  }
  const at = flat.indexOf(want);
  if (at < 0) return null;
  const a = map[at], b = map[at + want.length - 1];
  const r = document.createRange();
  r.setStart(a.node, a.off);
  r.setEnd(b.node, b.off + 1);
  return r;
}

// One highlight for every transcript on screen; each transcript keeps its own ranges here.
const ranges = new Map<string, { side: ConvId; range: Range }[]>();

type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): void };
type HighlightCtor = new (...r: Range[]) => unknown;

function registry(): { reg: HighlightRegistry; H: HighlightCtor } | null {
  const reg = (CSS as unknown as { highlights?: HighlightRegistry }).highlights;
  const H = (window as unknown as { Highlight?: HighlightCtor }).Highlight;
  return reg && H ? { reg, H } : null;
}

/** The tinted quote ranges of one transcript (empty list: none). */
export function setRanges(owner: string, list: { side: ConvId; range: Range }[]) {
  if (!list.length && !ranges.has(owner)) return;
  if (list.length) ranges.set(owner, list); else ranges.delete(owner);
  const r = registry();
  if (!r) return;
  const all = [...ranges.values()].flat().map(x => x.range);
  if (all.length) r.reg.set('oc-anchor', new r.H(...all)); else r.reg.delete('oc-anchor');
}

/** The selection being asked about stays visible while the ask field has the keyboard. */
export function setAsking(range: Range | null) {
  const r = registry();
  if (!r) return;
  if (range) r.reg.set('oc-asking', new r.H(range)); else r.reg.delete('oc-asking');
}
