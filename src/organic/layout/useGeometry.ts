// React hook: current geometry for the window size and layout. Owner: L1.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOC, type OCState } from '../../store';
import { shownLayout } from '../../store/slices/drag';
import { editingRowKey } from '../drawer/editing/stageLayout';
import { canSplit, computeGeometry, type OrganicGeometry } from './geometry';
import { paneFromKey, paneKey } from './sidechat';

export function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

/** canSplit for the current window and layout, kept up to date (resize, conversations added or removed). */
export function useCanSplit(): boolean {
  const layout = useOC(s => s.layout);
  const { w, h } = useViewport();
  return useMemo(() => canSplit(w, h, layout), [layout, w, h]);
}

export function useGeometry(): OrganicGeometry {
  // L4: the shown layout is the drag rehearsal while one is up (store dragPreview), so rehearsal = commit.
  // S0101-03: in Drawer r2 editing mode, the draft's order.
  const layout = useOC(shownLayout);
  // L4: an open Tide widens its Dock slot (the row reflows).
  const tide = useOC(s => s.dockTide);
  // S3001-04: the action button's island gives the leftmost bar's room the same way.
  const ll = useOC(s => s.llTide);
  // L1: an open sidechat pane takes room beside its parent (W16 make-way).
  const pane = useOC(paneKey);
  // S0101-03: editing mode's position-index row (computeGeometry reads it from the store).
  const row = useOC(editingRowKey);
  // S0201-03 (W7-06): the user's saved Auto count holds columns (geometry heldColumns reads it from the store).
  const held = useOC(s => s.autoColsOverride);
  const { w, h } = useViewport();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => computeGeometry(layout, w, h, tide, paneFromKey(pane), ll), [layout, w, h, tide, pane, ll, row, held]);
}

/** S0102-10 (W6-17): the geometry for a store state and window size, computed once per distinct input (the same
 *  inputs as useGeometry). */
let shared: { k: unknown[]; g: OrganicGeometry } | null = null;
export function geometryFor(s: OCState, w: number, h: number): OrganicGeometry {
  const layout = shownLayout(s), tide = s.dockTide, ll = s.llTide, pane = paneKey(s), row = editingRowKey(s);
  const k = [layout, w, h, tide, pane, ll, row, s.autoColsOverride];
  if (shared && shared.k.every((v, i) => v === k[i])) return shared.g;
  const g = computeGeometry(layout, w, h, tide, paneFromKey(pane), ll);
  shared = { k, g };
  return g;
}

/**
 * One value derived from the geometry, re-rendering only when that value changes (`eq`). useGeometry re-renders on
 * every input change: an opening Tide changes `dockTide` every frame of its spring, and every component holding the
 * geometry rendered with it (header planets, the closed Drawer, the action button) for a Dock row they do not use.
 * `pick` and `eq` should be stable (module level or memoised).
 */
export function useGeometryPick<T>(pick: (g: OrganicGeometry) => T, eq: (a: T, b: T) => boolean = Object.is): T {
  const { w, h } = useViewport();
  const last = useRef<{ v: T } | null>(null);
  const sel = useCallback((s: OCState) => {
    const v = pick(geometryFor(s, w, h));
    if (last.current && eq(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  }, [pick, eq, w, h]);
  return useOC(sel);
}
