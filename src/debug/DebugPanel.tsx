// Debug panel (macOS Debug › Mock Engine / Inject Event / State, plain): Reset, autoplay, pause, a conversation
// picker and the ten inject buttons plus New Conversation Arrives. Ctrl+Shift+D toggles it; `?panel=1` opens it.
// Every button goes through the engine's guarded functions, so nothing here can throw into the app.
import { useMemo } from 'react';
import { useOC } from '../store';
import type { ConvId } from '../store/types';
import { MOCK_EVENTS, useMock, type MockEvent } from '../mock/engineStore';
import { browser } from '../organic/dock/browser';
import { keys } from '../shell/keys';
import { TRACK_LAYOUTS, VARIANTS, VARIANT_NAMES, setOrbVariant, setTrackLayout,
  useOrbVariant, useTrackLayout } from '../customize/variants';
import type { CoreConnection } from '../core/client';
import { CoreDebug } from './CoreDebug';
import { ScheduledJobs } from './ScheduledJobs';
import { convFacts } from '../store/convFacts';

export interface EngineControls {
  reset: () => void;
  inject: (e: MockEvent, id?: ConvId | null) => boolean;
  arrive: () => unknown;
  setAutoplay: (secs: number) => void;
  setPaused: (p: boolean) => void;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const titleFacts = convFacts(c => ({ title: c.title }));

function StateRows() {
  const conversations = useOC(s => s.conversations);
  const layout = useOC(s => s.layout);
  const order = useMemo(() => [...layout.columns, ...layout.dock], [layout]);
  return (
    <div className="ocd-state">
      {order.map(id => {
        const c = conversations[id];
        if (!c) return null;
        const subsRun = c.subAgents.filter(a => a.run === 'running').length;
        const flags = [c.pending?.approval ? 'approval' : '', c.pending?.question ? 'question' : '', c.queued.length ? `queued ${c.queued.length}` : '']
          .filter(Boolean).join(' · ');
        return (
          <div key={id} className="ocd-state-row">
            <span className="ocd-id">{id}</span>
            <span className={`ocd-run ${c.run}`}>{c.run}</span>
            <span>{`ctx ${c.contextKnown === false ? '—' : pct(c.contextUsed)}`}</span>
            <span>{`sub ${subsRun}/${c.subAgents.length}`}</span>
            {c.plan?.length ? <span title={`plan updated ${c.planRev ?? 0} times`}>{`plan ${c.plan.filter(p => p.done).length}/${c.plan.length}`}</span> : null}
            {flags && <span className="ocd-flag">{flags}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function DebugPanel({ engine, core }: { engine?: EngineControls; core?: CoreConnection }) {
  const m = useMock();
  // S0102-10 (W6-17): whether the target exists, not every conversation (a new map on every streamed token).
  const targetKnown = useOC(s => !!(m.target && s.conversations[m.target]));
  const titles = useOC(titleFacts);
  const layout = useOC(s => s.layout);
  const browserOpen = useOC(s => !!s.layout.browserOpen);
  const orbVariant = useOrbVariant();
  const trackLayout = useTrackLayout();
  const ids = [...layout.columns, ...layout.dock];
  const target = m.target && targetKnown ? m.target : layout.full ?? ids[0] ?? '';
  if (!m.panelOpen) return null;
  return (
    <div className={`ocd-panel ${m.panelSide}`} role="dialog" aria-label="Debug">
      <div className="ocd-head">
        <span className="ocd-title">Debug</span>
        <span className="ocd-keys">{keys('Ctrl+Shift+D', '⌥⇧⌘D')}</span>
        <button type="button" className="ocd-icon" title="Move to the other side"
          onClick={() => useMock.setState(s => ({ panelSide: s.panelSide === 'right' ? 'left' : 'right' }))}>⇆</button>
        <button type="button" className="ocd-icon" title="Close" onClick={() => useMock.setState({ panelOpen: false })}>×</button>
      </div>

      <ScheduledJobs connection={core} />
      {core && <CoreDebug connection={core} />}
      {engine && <>
      <div className="ocd-sec">Mock engine</div>
      <div className="ocd-row">
        <button type="button" className="ocd-btn strong" onClick={() => engine.reset()}>Reset</button>
        <button type="button" className={`ocd-btn ${m.paused ? 'on' : ''}`} onClick={() => engine.setPaused(!m.paused)}>{m.paused ? 'Paused' : 'Pause'}</button>
      </div>
      <div className="ocd-row">
        <label className="ocd-check">
          <input type="checkbox" checked={m.autoplaySecs > 0} onChange={e => engine.setAutoplay(e.target.checked ? m.autoplayLast : 0)} />
          <span>Autoplay events</span>
        </label>
        <span className="ocd-every">every</span>
        <input className="ocd-num" type="number" min={3} max={120} value={m.autoplaySecs > 0 ? m.autoplaySecs : m.autoplayLast}
          onChange={e => { const v = Number(e.target.value); if (v >= 3) engine.setAutoplay(m.autoplaySecs > 0 ? v : 0); useMock.setState({ autoplayLast: v >= 3 ? v : m.autoplayLast }); }} />
        <span className="ocd-every">s</span>
      </div>
      <div className="ocd-row">
        <label className="ocd-check">
          <input type="checkbox" checked={m.subAgentTicks} onChange={e => useMock.setState({ subAgentTicks: e.target.checked })} />
          <span>Background sub-agent events</span>
        </label>
      </div>

      <div className="ocd-sec">Inject event</div>
      <div className="ocd-row">
        <span className="ocd-label">Conversation</span>
        <select className="ocd-select" value={target} onChange={e => useMock.setState({ target: e.target.value })}>
          {ids.map(id => <option key={id} value={id}>{`${id} · ${titles[id]?.title ?? ''}`}</option>)}
        </select>
      </div>
      <div className="ocd-grid">
        {MOCK_EVENTS.map(e => (
          <button key={e.id} type="button" className="ocd-btn" onClick={() => engine.inject(e.id, target)}>{e.label}</button>
        ))}
      </div>
      <div className="ocd-row">
        <button type="button" className="ocd-btn wide" onClick={() => engine.arrive()}>New Conversation Arrives</button>
      </div>
      <div className="ocd-row">
        <button type="button" className="ocd-btn wide" title="A becomes the ~100k-character mixed Chinese/English case, streaming. Reset brings A back."
          onClick={() => { (window as unknown as { __oc?: { actions: Record<string, () => unknown> } }).__oc?.actions.loadLong?.(); }}>
          Long conversation (100k)
        </button>
      </div>
      <div className="ocd-row">
        <button type="button" className={`ocd-btn wide ${browserOpen ? 'on' : ''}`}
          title="The browser Earth (W15) at the Dock's right end, in Auto (macOS Debug: Browser Orb, explicit mock). Reset hides it."
          onClick={() => browser.show(!browserOpen)}>
          {browserOpen ? 'Hide Browser Earth' : 'Browser Earth'}
        </button>
      </div>
      <div className="ocd-row">
        <button type="button" className="ocd-btn wide" onClick={() => { const p = useOC.getState().layout.full; if (p) useOC.getState().newSidechat(p); }}>
          New Sidechat (full column)
        </button>
      </div>

      {/* R10: where the orb detail puts the menu items the canvas has no place for (variants.ts). */}
      <div className="ocd-sec">Orb detail · menu items</div>
      <div className="ocd-row" role="radiogroup" aria-label="Orb detail menu variant">
        {VARIANTS.map(v => (
          <button key={v} type="button" role="radio" aria-checked={orbVariant === v} title={VARIANT_NAMES[v]}
            className={`ocd-btn wide ${orbVariant === v ? 'on' : ''}`} onClick={() => setOrbVariant(v)}>
            {`${v} · ${VARIANT_NAMES[v]}`}
          </button>
        ))}
      </div>

      <div className="ocd-sec">Brief</div>
      <div className="ocd-row">
        <label className="ocd-check">
          <input type="checkbox" checked={m.richBrief} onChange={e => useMock.setState({ richBrief: e.target.checked })} />
          <span>File covers</span>
        </label>
      </div>
      </>}
      <div className="ocd-sec">Orb detail · left track</div>
      <div className="ocd-row" role="radiogroup" aria-label="Left track layout" title="Applies to the next orb detail opening">
        {TRACK_LAYOUTS.map(layout => (
          <button key={layout} type="button" role="radio" aria-checked={trackLayout === layout}
            className={`ocd-btn wide ${trackLayout === layout ? 'on' : ''}`} onClick={() => setTrackLayout(layout)}>
            {layout === 'grouped' ? 'Grouped (new)' : 'Flat (S29-01)'}
          </button>
        ))}
      </div>

      <div className="ocd-sec">State</div>
      <StateRows />
      {m.log.length > 0 && (
        <>
          <div className="ocd-sec">Log</div>
          <div className="ocd-log">{m.log.map((l, i) => <div key={`${i}-${l}`}>{l}</div>)}</div>
        </>
      )}
    </div>
  );
}
