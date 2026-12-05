import { create } from 'zustand';
import { oc, useOC } from '../store';
import { EDITION, isDist } from '../edition';
import { register } from '../debug/api';

const MAIN = new URLSearchParams(location.search).get('window') !== 'settings';

/** Opened again from Settings › About in this window. */
export const useWelcome = create<{ again: boolean }>()(() => ({ again: false }));

export const welcomeShown = (seen: boolean, again: boolean) => isDist && (again || (MAIN && !seen));

export function useWelcomeShown() {
  const seen = useOC(s => s.settings.welcomeSeen);
  const again = useWelcome(w => w.again);
  return welcomeShown(seen, again);
}

export const openWelcome = () => useWelcome.setState({ again: true });

/** "Got it": seen for good (every window), and closed here. */
export function closeWelcome() {
  useWelcome.setState({ again: false });
  if (!useOC.getState().settings.welcomeSeen) oc().setSetting('welcomeSeen', true);
}

// Tests and screenshots (mock data only): the edition, and whether the guide shows; `open` opens it again.
register('welcome', (action?: unknown) => {
  if (action === 'open') openWelcome();
  const seen = useOC.getState().settings.welcomeSeen;
  return { edition: EDITION, shown: welcomeShown(seen, useWelcome.getState().again), seen };
});
