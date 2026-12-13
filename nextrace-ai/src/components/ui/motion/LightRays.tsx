// Ambient light rays behind the app, adapted from Magic UI's Light Rays (MIT):
// https://magicui.design/docs/components/light-rays
// Kept still on purpose: fixed positions, theme colours (lightRays.css), no animation.
import type { CSSProperties } from 'react';
import './lightRays.css';

/** left: % of the window, rotate: degrees, width: px, opacity: strength of the ray. */
const RAYS = [
  { left: 14, rotate: -24, width: 220, opacity: 0.5 },
  { left: 27, rotate: -15, width: 170, opacity: 0.35 },
  { left: 39, rotate: -7, width: 280, opacity: 0.45 },
  { left: 52, rotate: 1, width: 180, opacity: 0.3 },
  { left: 64, rotate: 9, width: 300, opacity: 0.45 },
  { left: 76, rotate: 17, width: 180, opacity: 0.35 },
  { left: 88, rotate: 25, width: 240, opacity: 0.5 },
];

export function LightRays() {
  return (
    <div className="nx-rays" aria-hidden="true">
      {RAYS.map(ray => (
        <div
          key={ray.left}
          className="nx-rays__ray"
          style={{
            '--ray-left': `${ray.left}%`,
            '--ray-width': `${ray.width}px`,
            opacity: ray.opacity,
            transform: `rotate(${ray.rotate}deg)`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}
