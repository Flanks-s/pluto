import { useRef, type ReactNode } from 'react';
import type { HistoryDirection } from '../core/history';
import { useT } from '../i18n';
import type { TranscriptEdge } from '../store/slices/live';
import { useDockLift } from './dockLift';

/** The pill for a page on its way (or one that failed) at either edge. Styles: transcript.css (W5-01, W5-16). */
export function HistoryLoading({ older, newer, opening, retry }: {
  older: TranscriptEdge; newer: TranscriptEdge; opening?: boolean; retry: (direction: HistoryDirection) => void;
}) {
  const t = useT();
  return (['older', 'newer'] as const).map(direction => {
    const edge = direction === 'older' ? older : newer;
    if (!edge.loading && !edge.error) return null;
    return (
      <HistoryPill key={direction} direction={direction}>
        {edge.error ? <button type="button" onClick={() => retry(direction)}>
          {direction === 'older' ? t('Retry loading older messages') : t('Retry loading newer messages')}</button>
          : <span><i className="oc-history-ring" aria-hidden />{opening ? t('Loading history…')
            : direction === 'older' ? t('Loading older messages…') : t('Loading newer messages…')}</span>}
      </HistoryPill>
    );
  });
}

/** The newer pill stands over Jump to latest, so it rises with the Dock row as that does (W6-45). */
function HistoryPill({ direction, children }: { direction: HistoryDirection; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDockLift(ref);
  return <div ref={ref} className="oc-core-history-state" data-direction={direction} data-smear="solid" role="status">{children}</div>;
}
