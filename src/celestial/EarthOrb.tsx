// W15: the browser's planet. The current tab is the Earth (day map + clouds, facing home, lit from LL like every
// body); every other tab is a Moon on the Earth's own orbit. It is drawn with the same parts as a conversation's
// planet (glass orb, BodyCanvas, Satellites), so it shares every property and transition a Dock planet has and its
// moons are its children: they move with it (M11, M12, M35). Owner: L2.
import type { CSSProperties } from 'react';
import { planetDiameter } from './bodies';
import { BodyCanvas } from './BodyCanvas';
import { Satellites } from './Satellites';
import './celestial.css';

/** BrowserOrb K: moons 12 pt on rx = d/2 + 10, ry 16, tilt -18, one lap in 18 s. */
const MOON = { d: 12, rxAdd: 10, ry: 16, lap: 18 };

export function EarthOrb({ size, moons, dir, pixelScale = 1, style, className }: {
  size: number; moons: string[]; dir: number; pixelScale?: number; style?: CSSProperties; className?: string;
}) {
  const orbit = { rx: size / 2 + MOON.rxAdd, ry: MOON.ry, d: MOON.d, lap: MOON.lap };
  return (
    <div className={`oc-planet oc-planet--dock oc-earth${className ? ` ${className}` : ''}`} data-body="earth"
      style={{ width: size, height: size, ...style }}>
      {moons.length > 0 && <Satellites ids={moons} size={size} dir={dir} layer="back" orbit={orbit} />}
      <div className="oc-orb">
        {/* The browser is not a conversation: no context, so it is lit like a body at rest (BodyProfile restZ .8 ~ 81%). */}
        <BodyCanvas body="earth" size={size} planet={planetDiameter(size) / size} lit={0.81} dir={dir} pixelScale={pixelScale} />
      </div>
      {moons.length > 0 && <Satellites ids={moons} size={size} dir={dir} layer="front" orbit={orbit} />}
    </div>
  );
}
