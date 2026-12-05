import { useOC } from '../store';

type Policy = { fresh: boolean; backfill: boolean };
type TitleBridge = { setTitlePolicy?(policy: Policy): Promise<unknown> };

export function syncTitlePolicy() {
  const bridge = (window as unknown as { ocCore?: TitleBridge }).ocCore;
  if (typeof bridge?.setTitlePolicy !== 'function') return;
  const send = ({ titleFresh, titleBackfill }: { titleFresh: boolean; titleBackfill: boolean }) => {
    void bridge.setTitlePolicy!({ fresh: titleFresh, backfill: titleBackfill }).catch(() => {});
  };
  send(useOC.getState().settings);
  useOC.subscribe((s, p) => {
    if (s.settings.titleFresh !== p.settings.titleFresh || s.settings.titleBackfill !== p.settings.titleBackfill) {
      send(s.settings);
    }
  });
}
