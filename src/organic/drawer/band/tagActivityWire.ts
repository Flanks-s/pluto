import { activityCount, activityShown, useActivity } from '../../notify/activity';
import { setTagActivitySource, type TagActivity } from './bandSignals';

export function tagActivityFromRegistry(id: string): TagActivity | null {
  const t = activityShown(id);
  if (!t) return null;
  const { at, total } = activityCount(t);
  return {
    label: t.label,
    progress: total > 0 ? Math.min(1, t.done / total) : undefined,
    count: total > 0 ? `${at}/${total}` : undefined,
    done: t.state === 'ready',
  };
}

/** The registry as a tag source; the band's mock demo (band.liveDemo) hands back to it when it ends. */
export const registryTagSource = {
  get: tagActivityFromRegistry,
  subscribe: (f: () => void) => useActivity.subscribe(f),
};
setTagActivitySource(registryTagSource);
