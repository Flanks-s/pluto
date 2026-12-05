import { create } from 'zustand';
import { onReset } from '../debug/api';
import { oc, useOC } from '../store';
import { onSwap } from './swap';

export interface BriefAnchor { turnId: string; id: string }
interface Reading { anchor?: BriefAnchor; wheelAt?: number }

export const useBriefReading = create<Record<string, Reading | undefined>>(() => ({}));
export const briefReadingKey = (conv: string, scope?: string) => JSON.stringify([scope, conv]);

export function rememberBrief(key: string, anchor?: BriefAnchor, wheelAt?: number) {
  const previous = useBriefReading.getState()[key];
  if (previous?.anchor?.id === anchor?.id && previous?.anchor?.turnId === anchor?.turnId && wheelAt === undefined) return;
  useBriefReading.setState({ [key]: { anchor, wheelAt } });
}

onSwap((conv, phase, follow) => {
  if (phase === 'in' && follow) useBriefReading.setState({ [briefReadingKey(conv, oc().coreScope)]: undefined });
});
useOC.subscribe((next, prev) => {
  if (next.coreScope !== prev.coreScope || (next.core?.health?.instanceId !== prev.core?.health?.instanceId))
    useBriefReading.setState({}, true);
});
onReset(() => useBriefReading.setState({}, true));
