// Sub-agent satellites: small Moons on a tilted, flattened orbit round their planet. The only motion allowed at rest
// (user rule 11-05), so it runs entirely on the compositor: CSS keyframes on transform and opacity, no per-frame JS
// (U-PERF: WinUI drove satellites per frame on the UI thread).
// Orbit from macOS Orb/OrbMotion.swift + OrbSatellites.swift: radius .68 x size, flatten .3, tilt -18°, phase offset
// index x 2.399 rad (golden angle), rate 1 + .09 x (index mod 3), scale .9 + .1 sin θ, front half drawn over the
// planet and back half under it (two copies on the same clock, as macOS does). Owner: L2.
import type { CSSProperties } from 'react';
import { BodyCanvas } from './BodyCanvas';

const ORBIT = { radius: 0.68, flatten: 0.3, tiltDeg: -18, speed: 0.9 /* rad/s, between OrbTuning.slow .45 and fast 2.6 */ };

export function satelliteDiameter(size: number) {
  return Math.max(7, Math.min(14, Math.round(size * 0.24)));
}

/** `orbit` overrides the shape: the browser's tab moons ride a wider, rounder ellipse (BrowserOrb K: rx d/2 + 10,
 *  ry 16, moon 12, one lap in 18 s). */
export function Satellites({ ids, size, dir, layer, orbit }: {
  ids: string[]; size: number; dir: number; layer: 'front' | 'back'; orbit?: { rx: number; ry: number; d: number; lap: number };
}) {
  const d = orbit?.d ?? satelliteDiameter(size);
  const rx = orbit?.rx ?? size * ORBIT.radius, ry = orbit?.ry ?? rx * ORBIT.flatten;
  return (
    <div className={`oc-sats oc-sats--${layer}`} aria-hidden>
      {ids.map((id, i) => {
        const w = (orbit ? (2 * Math.PI) / orbit.lap : ORBIT.speed) * (1 + 0.09 * (i % 3));
        const T = (2 * Math.PI) / w, th0 = i * 2.399;
        const dx = ((th0 / w) % T + T) % T;           // x = rx cos(θ), θ = w t + th0
        const dy = (dx + T / 4) % T;                   // y = ry sin(θ): the same wave a quarter turn later
        const st = {
          '--rx': `${rx.toFixed(2)}px`, '--ry': `${ry.toFixed(2)}px`, '--half': `${(T / 2).toFixed(3)}s`,
          '--dx': `${(-dx).toFixed(3)}s`, '--dy': `${(-dy).toFixed(3)}s`, '--d': `${d}px`,
          '--tilt': `${ORBIT.tiltDeg}deg`, '--untilt': `${-ORBIT.tiltDeg}deg`,
        } as CSSProperties;
        return (
          <div key={id} className="oc-sat" data-sat={id} style={st}>
            <div className="oc-sat-x"><div className="oc-sat-y"><div className="oc-sat-v">
              <BodyCanvas body="moon" size={d} planet={1} lit={0.85} dir={dir} className="oc-sat-moon" />
            </div></div></div>
          </div>
        );
      })}
    </div>
  );
}
