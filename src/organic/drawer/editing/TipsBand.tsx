import type { CSSProperties } from 'react';
import { textWidth, type EditGeo } from '../positionGeometry';
import { useBandTip, type BandTip } from '../band/bandSignals';
import type { VoyPlace } from './voyager/voyagerArt';
import type { VoyState } from './voyager/Voyager';
import { t as tNow, useT, type Msg } from '../../../i18n';

/** Board TIPS (text, short text and 16-unit icons). English msgids: measured and shown in the current language. */
const TIPS: { key: Exclude<BandTip, null>; text: Msg; short: Msg; icon: string }[] = [
  { key: 'tag', text: 'Tear a name onto another orbit', short: 'Tear a name', icon: 'M3 9.5 L8 4.5 H13 V9.5 L8 14.5 Z M10.5 7 h.01' },
  { key: 'lock', text: 'Locked pairs move together', short: 'Locks pair',
    icon: 'M4.5 8 H11.5 V13.5 H4.5 Z M5.8 8 V5.8 A2.2 2.2 0 0 1 10.2 5.8 V8' },
  { key: 'drop', text: 'Drop a name on the list to leave', short: 'Drop to leave', icon: 'M13.5 8 H4 M7 5 L4 8 L7 11 M2 3 V13' },
];
const GAP = 26, TOP = 33;

/** Where the tips sit and in which form (board renderVals: voyRow, tipsRight, longW / shortW / iconW, tipLvl). The
 *  widths are the current language's: a caller subscribes to it (useT / useLang) so a switch lays the tips out again. */
export function tipsLayout(G: EditGeo, V: VoyPlace) {
  const FT = G.fit, boxLeft = FT.left;
  const voyRow = V.leftIn(29, 59, boxLeft + 60);
  const right = (Number.isFinite(voyRow) ? voyRow : G.W - 12) - 20;
  const sum = (k: 'text' | 'short') => TIPS.reduce((a, t) => a + textWidth(tNow(t[k]), 11.5) + 22, 0) + GAP * 2;
  const longW = sum('text'), shortW = sum('short'), iconW = 3 * 15 + GAP * 2;
  let level = 0, left = boxLeft;
  if (longW <= right - FT.x) { level = 2; left = FT.x; }
  else if (longW <= right - boxLeft) { level = 2; left = boxLeft; }
  else if (shortW <= right - FT.x) { level = 1; left = FT.x; }
  else if (shortW <= right - boxLeft) { level = 1; left = boxLeft; }
  const hidden = level === 0 && iconW > right - boxLeft;
  return { level, left, hidden, width: level === 2 ? longW : level === 1 ? shortW : iconW };
}

export function TipsBand({ G, voy, vis, entering }: { G: EditGeo; voy: VoyState; vis: boolean; entering: boolean }) {
  const tt = useT();
  const active = useBandTip();
  const L = tipsLayout(G, voy.place);
  const style: CSSProperties = {
    left: L.left, top: TOP, opacity: L.hidden || !vis ? 0 : 1,
    transition: `left 300ms cubic-bezier(.32,.72,.24,1), opacity ${vis ? 400 : 200}ms ease ${vis && entering ? 300 : 0}ms`,
  };
  return (
    <div className="oc-ed-tips" style={style} role="note" aria-label={tt('Editing tips')} data-level={L.level}>
      {TIPS.map(t => (
        <div key={t.key} className="oc-ed-tip" data-tip={t.key} data-on={active === t.key || undefined}>
          <svg aria-hidden width="15" height="15" viewBox="0 0 16 16"><path d={t.icon} /></svg>
          {L.level > 0 && <span>{tt(L.level === 2 ? t.text : t.short)}</span>}
        </div>
      ))}
    </div>
  );
}
