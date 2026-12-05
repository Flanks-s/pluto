import { useEffect, useState } from 'react';
import { CoreClient } from '../core/client';
import { HISTORY_PAGE_SIZE } from '../core/history';
import { transcriptRow } from '../core/normalize';
import { useOC } from '../store';
import type { TranscriptItem } from '../store/types';

/** Like Long Index, read one bounded window around the selected summary row without moving the transcript pager. */
export function useBriefHistory(conv: string, target: TranscriptItem | undefined, visible: boolean) {
  const instance = useOC(s => s.core?.health?.instanceId);
  const key = instance && target ? JSON.stringify([instance, conv, target.turnId, target.id]) : undefined;
  const [context, setContext] = useState<{ key: string; rows?: TranscriptItem[] }>();
  const turnId = target?.turnId;
  const itemId = target?.id;
  const sortDirection = target?.kind === 'user' ? 'asc' : 'desc';

  useEffect(() => {
    if (!key || !visible || !turnId || !itemId || !window.ocCore || context?.key === key) return;
    const core = new CoreClient(window.ocCore);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const [anchor, page] = await Promise.all([
          core.rpc('thread/items/read', { threadId: conv, turnId, itemIds: [itemId] }),
          core.rpc('thread/items/list', { threadId: conv, turnId, limit: HISTORY_PAGE_SIZE - 1,
            cursor: { type: 'item', itemId }, sortDirection, deferOutput: { commandExecution: true, mcpToolCall: true } }),
        ]);
        const exact = anchor.data.find(row => row.turnId === turnId && row.item.id === itemId);
        if (!exact) throw new Error('Missing the selected history item');
        const nearby = page.data.filter(row => row.turnId === turnId && row.item.id !== itemId);
        const rows = sortDirection === 'asc' ? [exact, ...nearby] : [...nearby.reverse(), exact];
        if (!cancelled) setContext({ key, rows: rows.map(row => transcriptRow(row)) });
      } catch {
        if (!cancelled) setContext({ key });
      }
    }, 160);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [key, conv, visible, turnId, itemId, sortDirection, context?.key]);

  return context?.key === key ? context?.rows : undefined;
}
