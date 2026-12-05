// Normie mode: a Codex-like window (sidebar of projects and chats, one conversation, composer at the bottom).
// Owner: L5. Layers carry data-normie-layer so the mode flight (src/organic/flight) can slide the sidebar and
// cross-fade the rest without re-rendering React every frame.
import { OverlayBoundary } from '../organic/SurfaceBoundary';
import { useCallback, useState } from 'react';
import { useOC } from '../store';
import { TranscriptView } from '../transcript';
import { useViewport } from '../organic/layout/useGeometry';
import { Planet } from '../celestial/Planet';
import { ModelPicker } from '../organic/composer/ModelPicker';
import { Sidebar } from './Sidebar';
import { Composer } from './Composer';
import { Inspector, useChanges } from './Inspector';
import { Icon } from './bits';
import { N, normieGeometry } from './layout';
import { useNormieSelection } from './selection';
import { isMac } from '../shell/keys';
import { SeedOrb } from '../organic/newchat/SeedOrb';
import './normie.css';
import { useShallow } from 'zustand/react/shallow';
import { titleText, useT } from '../i18n';

export function NormieView() {
  const t = useT();
  const sel = useNormieSelection();
  const { w: vw, h: vh } = useViewport();
  // macOS: entering Organic closes the inspector and coming back does not restore it; local state does that.
  const [inspector, setInspector] = useState(false);
  const [compH, setCompH] = useState(N.compMinH);
  const onHeight = useCallback((h: number) => setCompH(h), []);
  const g = normieGeometry(vw, vh, inspector, compH);

  return (
    <div className="oc-normie">
      <div className="nm-main" data-normie-layer="main">
        <div className="nm-main-in" data-normie-layer="content">
          {sel ? (
            <>
              <TitleRow conv={sel} vw={vw} inspector={inspector} onToggle={() => setInspector(v => !v)} onOpen={() => setInspector(true)} />
              <div className="nm-read" style={{ left: g.read.x, top: g.read.y, width: g.read.w, height: g.read.h }}>
                <TranscriptView key={sel} conv={sel} width={g.read.w} height={g.read.h} />
                <EmptyChat conv={sel} />
              </div>
              <Composer conv={sel} x={g.composer.x} w={g.composer.w} bottom={g.composer.bottom} onHeight={onHeight} />
              <Inspector conv={sel} open={inspector} rect={g.inspector} />
            </>
          ) : (
            <div className="nm-empty" style={{ left: g.content.x, width: g.content.w }}>{t('No chats yet')}</div>
          )}
        </div>
      </div>
      <Sidebar />
      {/* L1's model picker, shared with Organic's bars; it portals into the App-level #oc-overlays. */}
      <OverlayBoundary kind="modelPicker"><ModelPicker /></OverlayBoundary>
    </div>
  );
}

/** A conversation with no messages yet (New Chat) says what it is instead of an empty page (M43). Laid out like
 *  macOS NormieNewChatView: a 44 px hero, the project in 22 semibold, one secondary line, 10 px apart, centred above
 *  the composer. The hero is the chat's own planet (macOS: an SF Symbols leaf, which is Apple-only); for an open New
 *  Chat draft it is the same seed orb as its Organic header. */
function EmptyChat({ conv }: { conv: string }) {
  const t = useT();
  // S0102-10 (W6-17): whether it is empty and its project, not the chat (a new object on every streamed token).
  const c = useOC(useShallow(s => {
    const x = s.conversations[conv];
    return x ? { empty: x.items.length === 0, project: x.project } : undefined;
  }));
  const draft = useOC(s => s.newChatDraft);
  const live = useOC(s => s.source === 'live-core');
  if (!c || !c.empty || (live && draft !== conv)) return null;
  return (
    <div className="nm-new" data-normie-empty={conv}>
      {draft === conv ? <SeedOrb conv={conv} size={44} /> : <Planet conv={conv} size={44} variant="peek" satellites={false} />}
      <div className="nm-new-t">{c.project ?? t('No Project')}</div>
      <div className="nm-new-s">
        {c.project
          ? isMac ? t('New chat on This Mac. Enter sends, Shift+Enter adds a line.')
            : t('New chat on This PC. Enter sends, Shift+Enter adds a line.')
          : isMac ? t('New chat without a project on This Mac. Enter sends, Shift+Enter adds a line.')
            : t('New chat without a project on This PC. Enter sends, Shift+Enter adds a line.')}
      </div>
    </div>
  );
}

function TitleRow({ conv, vw, inspector, onToggle, onOpen }: {
  conv: string; vw: number; inspector: boolean; onToggle: () => void; onOpen: () => void;
}) {
  const t = useT();
  const c = useOC(useShallow(s => {
    const x = s.conversations[conv];
    return x ? { title: x.title, project: x.project } : undefined;
  }));
  const changes = useChanges(conv);
  if (!c) return null;
  const plus = changes.reduce((n, f) => n + f.added, 0), minus = changes.reduce((n, f) => n + f.removed, 0);
  // Buttons end left of the Windows caption buttons (138 x 36 px, top right); on Mac at the window's edge (the traffic
  // lights are top left).
  const right = vw - (isMac ? 8 : N.captionW + 8);
  return (
    <>
      <div className="nm-tb-title" style={{ left: N.side + 16, maxWidth: right - 140 - N.side - 16 }}>
        <span className="nm-tb-name">{titleText(c.title, t)}</span>
        {c.project && <span className="nm-tb-proj">{c.project}</span>}
      </div>
      {changes.length > 0 && (
        <button type="button" className="nm-ibtn nm-tb-stat oc-no-drag" style={{ left: right - 36 - 8 - 84, width: 84 }}
          aria-label={t('Show changes: {plus} added, {minus} removed', { plus, minus })} title={t('Changes')}
          onClick={onOpen}>
          <span className="plus">+{plus}</span><span className="minus">−{minus}</span>
        </button>
      )}
      {/* settings/shortcuts.ts Show Changes finds this button by its label in either language
          (tr('Toggle inspector')). */}
      <button type="button" className={`nm-ibtn oc-no-drag${inspector ? ' on' : ''}`} style={{ left: right - 36 }}
        aria-label={t('Toggle inspector')} aria-pressed={inspector} title={t('Inspector')}
        onClick={onToggle}>
        {Icon.inspector}
      </button>
    </>
  );
}
