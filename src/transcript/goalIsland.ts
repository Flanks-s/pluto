import { create } from 'zustand';
import { useMemo } from 'react';
import { useOC } from '../store';
import type { Conversation, ConvId } from '../store/types';
import { briefGoal } from './brief';
import { useGoalSummary } from '../summary/goalLine';

/** How far each conversation's island has grown down past its resting height (px, 0 closed). */
export const useGoalIsland = create<Record<ConvId, number>>(() => ({}));

export function setGoalIslandGrowth(conv: ConvId, dh: number) {
  if ((useGoalIsland.getState()[conv] ?? 0) === dh) return;
  useGoalIsland.setState({ [conv]: dh });
}

/** The goal as the island shows it: the whole request and its one-liner (smart once written, local before). */
export function useGoal(conv: ConvId): { text: string; line: string; smart: boolean } | undefined {
  const c = useOC(s => s.conversations[conv]);
  const complete = useOC(s => s.source === 'mock' || !s.coreHistory[conv]?.hasOlder);
  const goal = useMemo(() => briefGoal(c as Conversation | undefined, complete), [c, complete]);
  const smart = useGoalSummary(conv, goal?.text);
  if (!goal?.text) return undefined;
  return { text: goal.text, line: smart ?? goal.line, smart: !!smart };
}
