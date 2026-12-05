import { oc } from '../../store';
import type { ConvId } from '../../store/types';
import { t } from '../../i18n';

// macOS DockNode.refusal: the capsule's x offsets over 240 ms.
const SHAKE = [[0, 0], [40, -6], [85, 5], [130, -3], [180, 2], [240, 0]];
let tip: HTMLDivElement | undefined;

export function refuseSplit(receiving: ConvId) {
  const { arrangement, columns } = oc().layout;
  const ids = arrangement === 'split' ? columns : [receiving];
  const bars = ids.flatMap(id => [...document.querySelectorAll<HTMLElement>(`.oc-stage-organic [data-bar="${CSS.escape(id)}"]`)]);
  const overlays = document.getElementById('oc-overlays');
  if (!overlays || !bars.length) return;
  const bounds = bars.map(el => el.getBoundingClientRect());
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const ll = arrangement !== 'auto' ? overlays.querySelector<HTMLElement>('.oc-ll') : null;
    const frames = SHAKE.map(([t, x]) => ({ offset: t / 240, translate: `${x}px 0` }));
    for (const el of ll ? [...bars, ll] : bars) {
      el.getAnimations().find(a => a.id === 'split-refusal')?.cancel();
      el.animate(frames, { id: 'split-refusal', duration: 240 });
    }
  }

  tip?.remove();
  const hint = document.createElement('div');
  hint.className = 'oc-dock-tip oc-dock-tip-t';
  hint.dataset.splitRefusal = '';
  hint.setAttribute('role', 'status');
  overlays.append(hint);
  // Written once, in the language of the moment: the tip lives 2 s and is made again on the next refusal.
  hint.textContent = t('No room for another conversation. Widen the window.');
  const cx = (Math.min(...bounds.map(b => b.left)) + Math.max(...bounds.map(b => b.right))) / 2;
  const x = Math.max(12, Math.min(cx - hint.offsetWidth / 2, innerWidth - hint.offsetWidth - 12));
  const y = Math.max(12, Math.min(...bounds.map(b => b.top)) - hint.offsetHeight - 14);
  hint.style.transform = `translate3d(${x}px,${y}px,0)`;
  hint.style.zIndex = '42';
  const fade = hint.animate([
    { opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.95 }, { opacity: 0 },
  ], { duration: 2000 });
  fade.onfinish = () => hint.remove();
  tip = hint;
}
