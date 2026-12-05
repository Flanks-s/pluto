// Editing layers (S3001-06; board EditDrag): while a row is carried out of the floating drawer, a tag beside it says
// what a drop does and the drop zone is outlined (the column area, the place the columns open, the Dock tray). The
// outlines are in the overlay root, the tag above the drawer's cards (the carried planet itself is above the overlay
// root, DragController EDIT.Z). Nothing here animates at rest: opacity and moves are CSS transitions on a change, and
// the opening column's outline is written by L1's column motion while it moves.
// S0101-03: Drawer r2's editing mode (editing/EditingStage.tsx) mounts here too. It replaced the S3001 pinned look
// (the UI as a card on a dotted ground beside the pinned drawer, column cards, the separators giving way).
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { Rect } from '../layout/geometry';
import { editDom, useEditView } from '../drag/editView';
import { columnCard } from '../drag/edit';
import { bindColumn, type ColumnLive } from '../layout/columnMotion';
import { EditingStage } from './editing/EditingStage';
import { tr, useT } from '../../i18n';
import './edit.css';

/** The last rect shown (kept while it fades out), and whether it just came in (it appears in place, no slide). */
function useLatched(rect: Rect | null) {
  const last = useRef<Rect | null>(null);
  const wasOn = useRef(false);
  const jump = !!rect && !wasOn.current;
  if (rect) last.current = rect;
  useEffect(() => { wasOn.current = !!rect; });
  return { rect: last.current, on: !!rect, jump };
}

function Outline({ rect, className, children }: { rect: Rect | null; className: string; children?: React.ReactNode }) {
  const l = useLatched(rect);
  if (!l.rect) return null;
  const r = l.rect;
  const style: CSSProperties = {
    transform: `translate(${r.x.toFixed(1)}px,${r.y.toFixed(1)}px)`, width: r.w, height: r.h,
    opacity: l.on ? 1 : 0,
    ...(l.jump ? { transition: 'opacity 160ms ease' } : {}),
  };
  return <div className={className} style={style}>{children}</div>;
}

/** A column's outline (board EditDrag hole: radius 22, reaching up round its header). Written from L1's column motion
 *  in the column's own frame, so it moves and fades with its column (rule 2). */
function ColumnCard({ id, slot, className }: { id: string; slot: string; className: string }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => bindColumn(id, slot, (g: ColumnLive) => {
    const e = el.current;
    if (!e) return;
    const r = columnCard(g.frame);
    e.style.transform = `translate(${r.x.toFixed(2)}px,${r.y.toFixed(2)}px)`;
    e.style.width = `${Math.max(0, r.w).toFixed(2)}px`;
    e.style.height = `${Math.max(0, r.h).toFixed(2)}px`;
    const v = Math.max(0, Math.min(1, g.presence));
    e.style.opacity = v >= 0.999 ? '' : v.toFixed(3);
  }), [id, slot]);
  return <div ref={el} className={className} />;
}

/** The column a join opens, outlined (board hole): bound to that column's own motion, so the outline opens with the
 *  column as the others make room, never ahead of it at its rest place. */
function OpeningColumn({ id, on }: { id: string | null; on: boolean }) {
  const last = useRef(id);
  if (id) last.current = id;
  if (!last.current) return null;
  return (
    <div className="oc-edit-holewrap" data-on={on || undefined}>
      <ColumnCard key={last.current} id={last.current} slot="s3001-06-hole" className="oc-edit-hole" />
    </div>
  );
}

export function EditLayer() {
  // S0201-14: the tag and the tray's word are msgids (drag/edit.ts TAGS), said in the current language here.
  useT();
  const v = useEditView();
  const t = v.target;
  const tagOn = (v.carrying || v.nope) && !!t;
  // The tag keeps the last words while it fades out.
  const words = useRef({ tag: '', tone: 'grey' });
  if (t) words.current = { tag: t.tag, tone: t.tone };
  return (
    <>
      <EditingStage />
      <div className="oc-edit-layer" aria-hidden>
        <Outline rect={v.carrying ? v.area : null} className="oc-edit-area" />
        <OpeningColumn id={v.conv} on={v.carrying && !!v.hole} />
        <Outline rect={v.carrying ? v.tray : null} className="oc-edit-tray">
          <span className="oc-edit-tray-word">{tr(v.trayWord)}</span>
        </Outline>
      </div>
      {/* Above the drawer's cards (z 40): the tag reads over the drawer too. */}
      <div className="oc-edit-tags" aria-hidden>
        <div className="oc-edit-tag" data-tone={words.current.tone} data-on={tagOn || undefined}
          ref={el => { editDom.tag = el; }}>{tr(words.current.tag)}</div>
      </div>
    </>
  );
}
