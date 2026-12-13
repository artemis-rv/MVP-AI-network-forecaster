// NEXTRACE AI — Canvas-drawn sprites for the 3D graph: text labels and camera-facing rings.
// Text is drawn with fillText (never parsed as HTML) and every texture is freed with its material.

import * as THREE from 'three';

const DPR = () => Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const SANS = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';

export interface LabelSpec {
  title: string;
  mono?: boolean;
  /** Optional coloured badge before the subtitle (forecast role). */
  badge?: { text: string; color: string } | null;
  subtitle?: string;
  /** Border colour; defaults to a neutral slate. */
  accent?: string;
  compact?: boolean;
}

export interface ScreenSprite extends THREE.Sprite {
  userData: { wPx: number; hPx: number; key: string };
}

function textureFrom(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draw a label card (title line + optional badge/subtitle line). Sizes are CSS pixels. */
function drawLabel(spec: LabelSpec): { canvas: HTMLCanvasElement; wPx: number; hPx: number } {
  const dpr = DPR();
  const titleSize = spec.compact ? 10 : 11.5;
  const subSize = 9.5;
  const padX = 6, padY = 4, lineGap = 2;
  const title = spec.title.slice(0, 48);
  const sub = (spec.subtitle ?? '').slice(0, 48);
  const badge = spec.badge ? { ...spec.badge, text: spec.badge.text.slice(0, 16) } : null;
  const hasLine2 = !!(badge || sub);

  const measure = document.createElement('canvas').getContext('2d');
  const titleFont = `700 ${titleSize}px ${spec.mono ? MONO : SANS}`;
  const subFont = `500 ${subSize}px ${SANS}`;
  const badgeFont = `800 ${subSize - 1}px ${SANS}`;
  let titleW = title.length * titleSize * 0.62, subW = sub.length * subSize * 0.55, badgeW = 0;
  if (measure) {
    measure.font = titleFont; titleW = measure.measureText(title).width;
    measure.font = subFont; subW = sub ? measure.measureText(sub).width : 0;
    if (badge) { measure.font = badgeFont; badgeW = measure.measureText(badge.text).width + 8; }
  }
  const line2W = badgeW + (badge && sub ? 4 : 0) + subW;
  const wPx = Math.ceil(Math.max(titleW, line2W) + padX * 2);
  const hPx = Math.ceil(padY * 2 + titleSize + (hasLine2 ? lineGap + subSize + 3 : 0));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(wPx * dpr);
  canvas.height = Math.ceil(hPx * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas, wPx, hPx };
  ctx.scale(dpr, dpr);
  roundRect(ctx, 0.5, 0.5, wPx - 1, hPx - 1, 4);
  ctx.fillStyle = 'rgba(10,10,10,0.86)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = spec.accent ?? 'rgba(117,117,117,0.55)';
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.font = titleFont;
  ctx.fillStyle = '#f4f4f4';
  ctx.fillText(title, padX, padY);
  if (hasLine2) {
    const y = padY + titleSize + lineGap;
    let x = padX;
    if (badge) {
      roundRect(ctx, x, y, badgeW, subSize + 3, 3);
      ctx.fillStyle = badge.color;
      ctx.fill();
      ctx.font = badgeFont;
      ctx.fillStyle = '#0d0d0d';
      ctx.fillText(badge.text, x + 4, y + 2);
      x += badgeW + 4;
    }
    if (sub) {
      ctx.font = subFont;
      ctx.fillStyle = '#a3a3a3';
      ctx.fillText(sub, x, y + 1.5);
    }
  }
  return { canvas, wPx, hPx };
}

export const labelKey = (s: LabelSpec) => [s.title, s.mono ? 1 : 0, s.badge?.text ?? '', s.badge?.color ?? '', s.subtitle ?? '', s.accent ?? '', s.compact ? 1 : 0].join('|');

/**
 * Screen-space label: constant pixel size regardless of zoom (sizeAttenuation off), drawn on top
 * of the scene so it stays readable. Its scale and anchor are set each frame by the label pass.
 */
export function createScreenLabel(spec: LabelSpec): ScreenSprite {
  const { canvas, wPx, hPx } = drawLabel(spec);
  const tex = textureFrom(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false });
  mat.addEventListener('dispose', () => mat.map?.dispose());   // whichever texture is current
  const sprite = new THREE.Sprite(mat) as ScreenSprite;
  sprite.userData = { wPx, hPx, key: labelKey(spec) };
  sprite.renderOrder = 30;
  sprite.visible = false;          // the label pass decides
  return sprite;
}

/** Replace a label's picture in place when its text changes (texture swapped, old one freed). */
export function updateScreenLabel(sprite: ScreenSprite, spec: LabelSpec) {
  const key = labelKey(spec);
  if (sprite.userData.key === key) return;
  const { canvas, wPx, hPx } = drawLabel(spec);
  const mat = sprite.material as THREE.SpriteMaterial;
  const old = mat.map;
  mat.map = textureFrom(canvas);
  mat.needsUpdate = true;
  old?.dispose();
  sprite.userData = { wPx, hPx, key };
}

/**
 * Pixel size → sprite scale for sizeAttenuation:false sprites: on screen a sprite spans
 * scale × P[1][1] × viewportHeight / 2 pixels (same factor horizontally).
 */
export function placeScreenLabel(sprite: ScreenSprite, p11: number, viewportH: number, offsetPx: number, above = false) {
  const { wPx, hPx } = sprite.userData;
  const k = 2 / (p11 * viewportH);
  sprite.scale.set(wPx * k, hPx * k, 1);
  // Anchor: label hangs below the node (or sits above a zone), `offsetPx` away from the anchor point.
  sprite.center.set(0.5, above ? -offsetPx / hPx : 1 + offsetPx / hPx);
}

/** Camera-facing ring in world units (scales with zoom like the node it surrounds). */
export function createRingSprite(color: string, opts: { worldRadius: number; thickness: number; dashed?: boolean; fill?: number; opacity?: number }): THREE.Sprite {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const r = size / 2 - opts.thickness / 2 - 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    if (opts.fill) {
      ctx.globalAlpha = opts.fill;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (opts.dashed) ctx.setLineDash([14, 10]);
    ctx.lineWidth = opts.thickness;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  const tex = textureFrom(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: opts.opacity ?? 1, toneMapped: false });
  mat.addEventListener('dispose', () => tex.dispose());
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(opts.worldRadius * 2, opts.worldRadius * 2, 1);
  return sprite;
}
