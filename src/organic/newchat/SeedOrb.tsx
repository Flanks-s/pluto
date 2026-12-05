// macOS 0.8 New Chat orb, OrbComponent content `.seed` (Orb/OrbComponent.swift:215-218,
// 561-571; OrbConfiguration.swift liquidLevel .seed 0.12): a glass sphere with no texture, liquid at 12 % in
// #cfe9dc @ 0.32 -> #5fae94 @ 0.5, and the "sparkle" glyph at 26/88 of its size in the secondary label colour. The
// draft keeps the same seed across the Organic header, flights, and Normie page.
import type { ConvId } from '../../store/types';
import './newchat.css';

export function SeedOrb({ conv, size }: { conv?: ConvId; size: number }) {
  const glyph = (size * 26) / 88;
  return (
    <div className="oc-seed" data-seed-conv={conv} style={{ width: size, height: size }} aria-hidden>
      <div className="oc-seed-liquid" />
      {/* SF Symbol "sparkle": a four-pointed star with concave sides. */}
      <svg className="oc-seed-spark" width={glyph} height={glyph} viewBox="0 0 24 24">
        <path d="M12 1.5C12.7 7.6 16.4 11.3 22.5 12C16.4 12.7 12.7 16.4 12 22.5C11.3 16.4 7.6 12.7 1.5 12C7.6 11.3 11.3 7.6 12 1.5Z"
          fill="currentColor" />
      </svg>
    </div>
  );
}
