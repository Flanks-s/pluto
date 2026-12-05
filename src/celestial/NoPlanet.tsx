// A chat without a planet (W5-28, S3002-06): most chats have none (only 11 bodies, ./allocation.ts). Drawn where a
// chat's planet would be outside Organic: Organic Drawer rows, Normie's sidebar, a Peek or a carried drawer row.
// Look (S0101-02, board "Drawer r2" list rows, replacing S3002-06's provisional tinted ring): a dashed circle, 3/4 of
// the body a glass orb of this size would hold (the board's 12 px circle for a 16 px planet), so rows keep their rhythm.
// The look lives here and in celestial.css `.oc-noplanet-ring` only.
import type { CSSProperties } from 'react';
import type { ConvId } from '../store/types';
import { planetDiameter } from './bodies';
import type { PlanetProps } from './Planet';

export function NoPlanet({ conv, size, variant = 'menu', className, style }: {
  conv: ConvId; size: number; variant?: PlanetProps['variant']; className?: string; style?: CSSProperties;
}) {
  const d = Math.round(planetDiameter(size) * 0.75 * 2) / 2;
  return (
    <div className={`oc-planet oc-planet--${variant} oc-noplanet${className ? ` ${className}` : ''}`}
      data-conv={conv} data-body="none" style={{ width: size, height: size, ...style }} aria-hidden>
      <span className="oc-noplanet-ring" style={{ width: d, height: d, '--np-d': `${d}px` } as CSSProperties} />
    </div>
  );
}
