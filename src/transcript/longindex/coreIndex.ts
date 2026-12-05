import { CoreClient } from '../../core/client';
import { epochMs, num, transcriptRow } from '../../core/normalize';
import { workedFor } from '../../core/duration';
import type { CoreTurn } from '../../core/wire';
import type { TranscriptItem } from '../../store/types';
import { exchangesOf } from './model';

function client() {
  if (!window.ocCore) throw new Error('Core is unavailable');
  return new CoreClient(window.ocCore);
}

export async function readIndexPage(threadId: string, cursor?: string) {
  const page = await client().rpc('thread/turns/list', { threadId, cursor, limit: 3, itemsView: 'summary', sortDirection: 'desc' });
  return {
    entries: page.data.slice().reverse().flatMap(turn => {
      const start = epochMs(num(turn.startedAt)), end = epochMs(num(turn.completedAt));
      const rows = turn.items?.filter(item => ['userMessage', 'agentMessage', 'fileChange'].includes(item.type))
        .map(item => transcriptRow({ turnId: turn.id, item })) ?? [];
      const worked = workedNote(turn);
      if (worked) rows.push(worked);
      return exchangesOf(rows, new Map([[turn.id, { start, end }]]));
    }),
    cursor: page.nextCursor || undefined,
    turns: page,
  };
}

function workedNote(turn: CoreTurn): TranscriptItem | undefined {
  const ms = turn.durationMs;
  if (turn.status !== 'completed' || ms == null || ms < 1000) return;
  // W6-04: the same native duration as the transcript's note (core/duration.ts).
  return { id: `core-worked:${turn.id}`, turnId: turn.id, kind: 'note', text: workedFor(ms), meta: { variant: 'worked' } };
}
