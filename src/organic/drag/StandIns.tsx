// L4 test stand-ins, ONLY with ?scenario=l4 (demo-only, ARCHITECTURE rule 12): simple header planets, title
// capsules, composer bars with a grip, and Dock planets, placed from the shown geometry and marked with the takeover
// contract (data-oc-conv / data-oc-part), so drag and Pulse can be checked before L1's and L2's real parts merge.
// The real parts replace all of this; nothing in the product path reads it.
import { useEffect } from 'react';
import { Planet } from '../../celestial/Planet';
import { useOC } from '../../store';
import { useGeometry } from '../layout/useGeometry';
import './standins.css';

export const standInsOn = () => typeof location !== 'undefined' && /[?&]scenario=l4\b/.test(location.search);

export function StandIns() {
  const g = useGeometry();
  const convs = useOC(s => s.conversations);
  useEffect(() => {
    document.documentElement.classList.add('l4-standins-on');
    return () => document.documentElement.classList.remove('l4-standins-on');
  }, []);
  return (
    <div className="l4-standins">
      {g.separators.map((s, i) => (
        <div key={`sep${i}`} className="l4s-sep" style={{ transform: `translate(${s.x}px,${s.y0}px)`, height: s.y1 - s.y0 }} />
      ))}
      {g.columns.map(c => {
        const conv = convs[c.id];
        const goal = conv?.items.find(i => i.kind === 'user')?.text ?? '';
        return (
          <div key={c.id}>
            <div className="l4s-orb" data-oc-conv={c.id} data-oc-part="header-orb"
              style={{ transform: `translate(${c.orb.cx - c.orb.d / 2}px,${c.orb.cy - c.orb.d / 2}px)`, width: c.orb.d, height: c.orb.d }}>
              <Planet conv={c.id} size={c.orb.d} variant="header" />
            </div>
            <div className="l4s-title" data-oc-conv={c.id} data-oc-part="title"
              style={{ transform: `translate(${c.title.x}px,${c.title.y}px)`, width: c.title.w, height: c.title.h }}>
              <span className="l4s-dots">···</span><span className="l4s-tt">{conv?.title}</span><span className="l4s-chev">›</span>
            </div>
            <div className="l4s-body" style={{ transform: `translate(${c.body.x}px,${c.body.y}px)`, width: c.body.w, height: c.body.h }}>
              {c.full ? <p className="l4s-user">{goal}</p> : <><div className="l4s-goal">Goal</div><div className="l4s-goalt">{goal}</div></>}
            </div>
            <div className="l4s-bar" data-oc-conv={c.id} data-oc-part="bar"
              style={{ transform: `translate(${c.bar.x}px,${c.bar.y}px)`, width: c.bar.w, height: c.bar.h }}>
              <span className="l4s-grip" />
              <span className="l4s-ph">{conv?.draft || (c.full ? 'Message Codex' : 'Reply…')}</span>
              <span className="l4s-model">{conv?.model.name.replace('GPT-', '')}</span>
              {c.full && <span className="l4s-send">↑</span>}
            </div>
          </div>
        );
      })}
      <div className="l4s-ll" style={{ transform: `translate(${g.ll.cx - g.ll.d / 2}px,${g.ll.cy - g.ll.d / 2}px)` }}>LL</div>
      {g.dockOrbs.map(o => (
        <div key={o.id} className="l4s-orb" data-oc-conv={o.id} data-oc-part="dock-orb"
          style={{ transform: `translate(${o.cx - o.d / 2}px,${o.cy - o.d / 2}px)`, width: o.d, height: o.d }}>
          <Planet conv={o.id} size={o.d} variant="dock" />
        </div>
      ))}
    </div>
  );
}
