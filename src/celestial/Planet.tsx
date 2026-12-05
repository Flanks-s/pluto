// A conversation's planet at any size: its Solar body in a glass orb, lit from LL's side, lit area = context used
// (user 11-27, M01: no second "fill" shows the same number), sub-agent satellites orbiting while they run, and its
// state in colour on top of that phase (macOS M11.45, render.ts PHASE): amber night side while it waits for the user,
// a blood moon when it stopped on an error, ash grey when cancelled, a hazy terminator while it runs with no plan.
// Every place a conversation's planet is drawn goes through here, so header, Dock, Peek, flights, Customize agree.
// Owner: L2. The `Planet` export and its props are a contract with L1 (header islands): keep them stable.
// W5-28 (S3002-06): most chats have no planet (./allocation.ts); outside Organic they draw ./NoPlanet.tsx instead.
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useOC } from '../store';
import type { ConvId } from '../store/types';
import { useGeometryPick } from '../organic/layout/useGeometry';
import type { OrganicGeometry } from '../organic/layout/geometry';
import { planetDiameter, type BodyKey } from './bodies';
import { bodyOf } from './allocation';
import { lastBody } from './planetStore';
import { NoPlanet } from './NoPlanet';
import { lightAngle, litOf, type PhaseSt } from './render';
import type { Conversation } from '../store/types';
import { BodyCanvas } from './BodyCanvas';
import { Satellites } from './Satellites';
import { useOutIds } from './constellationState';
import { SidechatMoons } from './SidechatMoons';
import './celestial.css';

export interface PlanetProps {
  conv: ConvId;
  /** Diameter in px. */
  size: number;
  /** Where it is drawn; sizes and detail follow (header 44–56, Dock 32, Peek, drag carrier). */
  variant?: 'header' | 'dock' | 'peek' | 'drag' | 'menu';
  /** Show sub-agent satellites (default true for header and dock). */
  satellites?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Optional: draw the map at this many times `size` (the Dock passes its magnified size so a zoomed orb stays crisp). */
  pixelScale?: number;
}

// S0102-10 (W6-17): memo: a parent's render (a header, the Dock, the Drawer's list) no longer redraws its planets.
export const Planet = memo(function Planet(props: PlanetProps) {
  const { conv, variant = 'header' } = props;
  // Organic's own drawings (header, Dock) never draw a ring: a chat there always has a planet (Q12), and one that has
  // just left with its planet taken (a Dock ghost fading out) keeps the body it held.
  const organic = variant === 'header' || variant === 'dock';
  const body = useOC(s => bodyOf(s, conv) ?? (organic ? lastBody(conv) : null));
  if (!body) return <NoPlanet conv={conv} size={props.size} variant={variant} className={props.className} style={props.style} />;
  return <PlanetOrb {...props} body={body} />;
});

function PlanetOrb({ conv, size, variant = 'header', satellites, className, style, pixelScale = 1, body }:
  PlanetProps & { body: BodyKey }) {
  const lit = useOC(s => litOf(s.conversations[conv]?.contextUsed ?? 0));
  const st = useOC(s => phaseOf(s.conversations[conv]));
  const running = useOC(s => (s.conversations[conv]?.subAgents ?? [])
    .filter(a => a.run === 'running' || a.run === 'waiting' || (variant === 'header' && a.run === 'failed'))
    .map(a => a.id).join(','));
  // Header moons keep their phase while a plate is out, for the hand-off driven by the column's live form.
  // Dock moons still leave their orbit for the duration of a plate's flight and hold.
  const outIds = useOutIds(conv);
  const satIds = useMemo(() => {
    if (!outIds || variant === 'header') return running;
    const o = new Set(outIds.split(','));
    return running.split(',').filter(id => id && !o.has(id)).join(',');
  }, [running, outIds, variant]);
  const ref = useRef<HTMLDivElement>(null);
  const dir = useLightDir(conv, variant, ref);
  const showSats = (satellites ?? (variant === 'header' || variant === 'dock')) && satIds.length > 0;
  return (
    <div ref={ref} className={`oc-planet oc-planet--${variant}${className ? ` ${className}` : ''}`}
      data-conv={conv} data-body={body} style={{ width: size, height: size, ...style }}
      {...(variant === 'header' ? { 'data-oc-conv': conv, 'data-oc-part': 'header-orb' } : {})}>
      {showSats && <Satellites ids={satIds.split(',')} size={size} dir={dir} layer="back" />}
      <div className="oc-orb">
        <BodyCanvas body={body} size={size} planet={planetDiameter(size) / size} lit={lit} dir={dir} st={st}
          pixelScale={pixelScale} />
      </div>
      {showSats && <Satellites ids={satIds.split(',')} size={size} dir={dir} layer="front" />}
      {(variant === 'header' || variant === 'dock') && <SidechatMoons conv={conv} size={size} dir={dir} />}
    </div>
  );
}

/** The state colour of a conversation (macOS ConversationPhaseFacts.state, without "completed" and "running with a
 *  plan", which change only the lit side there; here the lit side is the context). */
export function phaseOf(c: Conversation | undefined): PhaseSt {
  if (!c) return 'none';
  if (c.run === 'failed') return 'fail';
  if (c.run === 'cancelled') return 'cancel';
  if (c.run === 'waiting' || c.pending?.approval || c.pending?.question) return 'wait';
  if (c.run === 'running' && !c.plan?.length) return 'haze';
  return 'none';
}

/** Light comes from LL. Header and Dock planets use their layout target (stable through transitions); other
 *  variants measure where they were mounted. */
function useLightDir(conv: ConvId, variant: PlanetProps['variant'], ref: RefObject<HTMLDivElement | null>): number {
  // S0102-10 (W6-17): only the angle and LL's place, not the whole geometry: a Tide's spring changes the Dock row
  // every frame and re-rendered every planet (header ones too) with it. Joined as text: numbers round-trip exactly.
  const pick = useCallback((g: OrganicGeometry) => {
    let a: number | null = null;
    if (variant === 'header') {
      const c = g.columns.find(c => c.id === conv);
      if (c) a = lightAngle(c.orb.cx, c.orb.cy, g.ll.cx, g.ll.cy);
    }
    if (variant === 'dock' || variant === 'peek' || variant === 'menu') {
      const o = g.dockOrbs.find(o => o.id === conv);
      if (o) a = lightAngle(o.cx, o.cy, g.ll.cx, g.ll.cy);
    }
    return `${a ?? ''}|${g.ll.cx}|${g.ll.cy}`;
  }, [conv, variant]);
  const [aText, llx, lly] = useGeometryPick(pick).split('|');
  const fromLayout = aText === '' ? null : Number(aText);
  const llcx = Number(llx), llcy = Number(lly);
  const [measured, setMeasured] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (fromLayout != null || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    if (r.width > 0) setMeasured(lightAngle(r.x + r.width / 2, r.y + r.height / 2, llcx, llcy));
  }, [fromLayout, llcx, llcy, ref]);
  return fromLayout ?? measured ?? Math.PI * 0.75;
}
