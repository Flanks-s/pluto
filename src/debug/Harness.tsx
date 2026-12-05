// DEV ONLY (`?harness=transcript`): mounts TranscriptView / BriefView in the column body rects of L1's geometry v0,
// so L3 can see its views in place before L1's real columns land. Never part of a product path.
import { useEffect, useState } from 'react';
import { useOC } from '../store';
import { computeGeometry } from '../organic/layout/geometry';
import { BriefView, TranscriptView } from '../transcript';

function HarnessComposer({ conv }: { conv: string }) {
  const draft = useOC(s => s.conversations[conv]?.draft ?? '');
  const setDraft = useOC(s => s.setDraft);
  const send = useOC(s => s.send);
  return (
    <input
      className="och-input"
      value={draft}
      placeholder="Message (harness) — Enter sends"
      onChange={e => setDraft(conv, e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(conv, draft); }
      }}
    />
  );
}

export function Harness() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const layout = useOC(s => s.layout);
  const conversations = useOC(s => s.conversations);
  const focus = useOC(s => s.focusColumn);
  const g = computeGeometry(layout, vp.w, vp.h);
  return (
    <div className="och-root">
      <div className="och-tag">L3 harness · transcript (dev only)</div>
      {g.separators.map((s, i) => <div key={i} className="och-sep" style={{ left: s.x, top: s.y0, height: s.y1 - s.y0 }} />)}
      {g.columns.map(c => {
        const conv = conversations[c.id];
        return (
          <div key={c.id}>
            <div className="och-title" style={{ left: c.title.x, top: c.title.y, width: c.title.w, height: c.title.h }}
              onClick={() => focus(c.id)}>{conv?.title}</div>
            <div className="och-body" style={{ left: c.body.x, top: c.body.y, width: c.body.w, height: c.body.h }}
              onClick={c.full ? undefined : () => focus(c.id)}>
              {c.full
                ? <TranscriptView conv={c.id} width={c.body.w} height={c.body.h} />
                : <BriefView conv={c.id} width={c.body.w} height={c.body.h} />}
            </div>
            <div className="och-bar" style={{ left: c.bar.x, top: c.bar.y, width: c.bar.w, height: c.bar.h }}>
              {c.full ? <HarnessComposer conv={c.id} /> : <span className="och-reply">Reply…</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
