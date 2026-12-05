// Drag layer (W09), owner L4: carrier, make-way floats, rehearsal indicators, trash and its Undo surfaces.
// Structure only; DragController writes every moving value straight to these nodes each frame.
// Glass lives in this layer, which has no filter / opacity / transform of its own, so backdrop-filter sees the
// real content underneath (ARCHITECTURE rule 6).
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Planet } from '../../celestial/Planet';
import { useOC } from '../../store';
import { DragController, K, barLanding, leftOrganicText, removedText, type Scene } from './DragController';
import { landing } from './landing';
import { StandIns, standInsOn } from './StandIns';
import { takenKeys } from './takeover';
import { titleText, useT } from '../../i18n';
import './drag.css';

const EMPTY: Scene = { carrier: null, floats: [], slot: null, removed: null };

/** "Split with ⦿": one sentence with the planet in its place (its word order is the language's). */
function SplitWith({ recv }: { recv: string }) {
  const t = useT();
  const [before, after = ''] = t('Split with {planet}').split('{planet}');
  return (
    <>
      {before.trim() && <span>{before.trim()}</span>}
      <span className="l4-slot-mini"><Planet conv={recv} size={16} variant="drag" satellites={false} /></span>
      {after.trim() && <span>{after.trim()}</span>}
    </>
  );
}

let current: DragController | null = null;
/** The window's drag controller (debug, notify). */
export const dragController = () => current;

export function DragLayer() {
  const t = useT();
  const [scene, setSceneState] = useState<Scene>(EMPTY);
  const ctl = useRef<DragController | null>(null);
  if (!ctl.current) {
    ctl.current = new DragController((patch, sync) => {
      const apply = () => setSceneState(s => ({ ...s, ...patch }));
      if (sync) flushSync(apply); else apply();
    });
  }
  const c = ctl.current;
  const dom = c.dom;
  const titleOf = titleText(useOC(s => (scene.slot ? s.conversations[scene.slot.conv]?.title : '') ?? ''), t);

  useEffect(() => {
    c.attach();
    current = c;
    const api = window.__oc;
    api?.register('l4.drag', () => c.debug());
    api?.register('l4.taken', () => takenKeys());
    api?.register('l4.reset', () => c.reset());
    api?.register('l4.resetTip', () => useOC.getState().setTrashTipSeen(false));
    api?.register('l4.landing', () => landing().probe());
    api?.register('l4.barLanding', (on) => { barLanding.on = on !== false; return barLanding.on; });
    return () => { c.detach(); if (current === c) current = null; };
  }, [c]);

  return (
    <div className="l4-root" aria-hidden={!scene.removed}>
      {standInsOn() && <StandIns />}

      {/* A carried bar's slot outline, only with barLanding off (R13: the landing line marks every drop otherwise). */}
      <div className="l4-slot" ref={el => { dom.slot = el; }}>
        <div className="l4-slot-words" ref={el => { dom.slotWords = el; }}>
          {scene.slot && (
            <>
              <span className="l4-slot-ring"><Planet conv={scene.slot.conv} size={22} variant="drag" satellites={false} /></span>
              {scene.slot.recv
                ? <SplitWith recv={scene.slot.recv} />
                : <span className="l4-slot-title">{titleOf}</span>}
            </>
          )}
        </div>
      </div>

      {/* Planets making way: the swap target floats to the carried planet's seat and sways there. */}
      {scene.floats.map(id => (
        <div key={id} className="l4-float" ref={el => { if (el) dom.floats.set(id, el); else dom.floats.delete(id); }}>
          <Planet conv={id} size={K.PLANET} variant="drag" satellites={false} />
        </div>
      ))}

      {/* Trash: only while something that can leave Organic is carried, while it swallows, and while its tip is out (U20). */}
      <div className="l4-halo" ref={el => { dom.halo = el; }} />
      <div className="l4-trash l4-glass" ref={el => { dom.trash = el; }}>
        <span className="l4-trash-tint" ref={el => { dom.trashTint = el; }} />
        <div className="l4-trash-glyph" ref={el => { dom.trashGlyph = el; }} aria-hidden="true">
          <span className="l4-trash-can">
            <svg width="22" height="22" viewBox="0 0 22 22"><path d="M5.4 6.2l.85 11.5a1.6 1.6 0 0 0 1.6 1.5h6.3a1.6 1.6 0 0 0 1.6-1.5L16.6 6.2M9.2 10v5.6M12.8 10v5.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <span className="l4-trash-lid" ref={el => { dom.trashLid = el; }}>
            <svg width="22" height="22" viewBox="0 0 22 22"><path d="M3.6 6h14.8M8.4 6V4.4a1.2 1.2 0 0 1 1.2-1.2h2.8a1.2 1.2 0 0 1 1.2 1.2V6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
        <div className="l4-toast" ref={el => { dom.toast = el; }}
          onMouseEnter={() => c.promptHover(true)} onMouseLeave={() => c.promptHover(false)}
          onFocus={() => c.promptFocus(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) c.promptFocus(false); }}>
          <div className="l4-undo-contents">
            <span role="status">{scene.removed?.how === 'toast' ? removedText(scene.removed.title) : ''}</span>
            <button type="button" className="l4-btn" ref={el => { dom.toastUndo = el; }} onClick={() => c.undo()}>{t('Undo')}</button>
          </div>
        </div>
      </div>

      {/* First-time tip: real glass that grows out of the trash and shrinks back into it (U12, U13, U14). */}
      <div className="l4-bubble l4-glass-panel" ref={el => { dom.bubble = el; }}>
        <svg className="l4-bubble-edge" aria-hidden="true"><path ref={el => { dom.bubbleEdge = el; }} /></svg>
      </div>
      <div className="l4-bubble-words" ref={el => { dom.bubbleWords = el; }}
        onMouseEnter={() => c.promptHover(true)} onMouseLeave={() => c.promptHover(false)}
        onFocus={() => c.promptFocus(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) c.promptFocus(false); }}>
        <div className="l4-bt" ref={el => { if (el) dom.bubbleLines[0] = el; }}>
          {scene.removed?.how === 'bubble' ? leftOrganicText(scene.removed.title) : ''}
        </div>
        <div className="l4-bb" ref={el => { if (el) dom.bubbleLines[1] = el; }}>
          {t('It stays in the sidebar, and its planet is free again.')}
        </div>
        <div className="l4-ba" ref={el => { if (el) dom.bubbleLines[2] = el; }}>
          <button type="button" className="l4-btn" onClick={() => c.undo()}>{t('Undo')}</button>
          <button type="button" className="l4-link" onClick={() => c.dismissForever()}>{t('Don’t show again')}</button>
        </div>
      </div>

      {/* The carried thing. A bar keeps its own material while it closes into its planet (U30, U32). */}
      <div className="l4-carrier" ref={el => { dom.carrier = el; }}>
        <div className="l4-carrier-words" ref={el => { dom.carrierWords = el; }} />
        <div className="l4-carrier-planet" ref={el => { dom.carrierPlanet = el; }}>
          {scene.carrier && <Planet conv={scene.carrier} size={K.PLANET} variant="drag" satellites={false} />}
        </div>
      </div>

      {/* While carrying, nothing underneath reacts to the pointer: no Dock zoom, Peek or tooltip (M42). */}
      <div className="l4-shield" ref={el => { dom.shield = el; }} />
    </div>
  );
}
