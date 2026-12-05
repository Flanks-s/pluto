// W13 / M43 (owner L4): a column whose conversation has no messages yet shows what it is, so an empty column never
// reads as a glitch. pointer-events none, so the column keeps every interaction, including width switching (M44).
// If L1 or L3 draw their own empty state, delete this.
// It is column-owned content (ARCHITECTURE): it rides L1's live column (`bindColumn(id, 'body')`'s geometry), never
// the target. A column that is entering shows it only once it has come in, then fades it in (macOS shows the empty
// state in a column that is in place); a column leaving takes it with its presence. Placed on the target geometry it
// stood at the new column's final place ~0.2 s before the column got there, over the old third column's words
// (CANDIDATES L5-08, hand test 6.2).
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Planet } from '../../celestial/Planet';
import { useOC } from '../../store';
import { readOnlyThread } from '../../core/controls';
import type { ConvId } from '../../store/types';
import { bindColumn, type ColumnLive } from '../layout/columnMotion';
import { shownPresence } from '../layout/fades';
import { useGeometryPick } from '../layout/useGeometry';
import type { OrganicGeometry } from '../layout/geometry';
import { titleText, useT } from '../../i18n';

// S0102-10 (W6-17): memo (no props): its parent's renders (a Dock frame, a notice scene) no longer render it.
export const EmptyColumns = memo(function EmptyColumns() {
  // The columns and which one is full, not the whole geometry (a Tide's spring changes it every frame).
  const colsKey = useGeometryPick(columnsOf);
  const cols = useMemo(() => (colsKey ? colsKey.split('\u0002').map(x => { const [id, f] = x.split('\u0001'); return { id, full: f === '1' }; }) : []),
    [colsKey]);
  const empty = useOC(s => cols.filter(c => !s.newChatHidden.includes(c.id) && s.conversations[c.id]?.items.length === 0).map(c => c.id).join('|'));
  const ids = new Set(empty.split('|').filter(Boolean));
  return <>{cols.filter(c => ids.has(c.id)).map(c => <EmptyColumn key={c.id} id={c.id} full={c.full} />)}</>;
});
const columnsOf = (g: OrganicGeometry) => g.columns.map(c => `${c.id}\u0001${c.full ? 1 : 0}`).join('\u0002');

function EmptyColumn({ id, full }: { id: ConvId; full: boolean }) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const readOnly = useOC(s => readOnlyThread(s, id));
  const loading = useOC(s => s.source === 'live-core' && s.newChatDraft !== id && !s.coreHistory[id]?.ready);
  const title = titleText(useOC(s => s.conversations[id]?.title), t);
  useLayoutEffect(() => {
    // Shown once its column has come in (presence, the same signal its header and words fade in on; not the last
    // spring tails of its width, which held it ~200 ms behind its header); from then on it stays with the column.
    let arrived = false;
    return bindColumn(id, 'l4-empty', (g: ColumnLive) => {
      const e = el.current;
      if (!e) return;
      const b = g.body;
      e.style.transform = `translate3d(${b.x}px,${b.y}px,0)`;
      e.style.width = `${b.w}px`;
      e.style.height = `${b.h}px`;
      if (!arrived && !g.leaving && g.presence >= 0.98) arrived = true;
      if (g.leaving) {
        // Out with its column, frame by frame (no transition behind it).
        e.classList.remove('is-in');
        e.style.transition = 'none';
        e.style.opacity = arrived ? String(shownPresence(g)) : '0';
      } else {
        e.style.transition = '';
        e.style.opacity = '';
        e.classList.toggle('is-in', arrived);
      }
    });
  }, [id]);
  return (
    <div ref={el} hidden={loading} className="l4n-empty" data-l4-empty={id}>
      <div className="l4n-empty-in">
        <div className="l4n-empty-planet"><Planet conv={id} size={full ? 40 : 32} variant="peek" satellites={false} /></div>
        <div className="l4n-empty-t">{title || t('New conversation')}</div>
        <div className="l4n-empty-s">
          {full && !readOnly ? t('Type below to start. Enter sends, Shift+Enter adds a line.') : t('Nothing here yet.')}
        </div>
      </div>
    </div>
  );
}
