import type { MediaQuality, SceneBlueprint, SceneElementKind } from '../types';
import { createSeededRandom, getDimensionsForAspectRatio, normalizeVideoDuration } from '../shared/mediaEngine';
import {
  drawMultiShotStoryboardFrame,
  drawSingleImageKineticFrame,
  preloadStoryboardShots,
} from './videoStoryboardRenderer';

export interface EncodedWebmResult {
  blobUrl: string | null;
  blob: Blob | null;
  mimeType: string | null;
  posterDataUrl: string;
  durationSec: number;
  width: number;
  height: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(255,255,255,${alpha})`;
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
}

function applyCameraTransform(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  t: number
): void {
  const eased = easeInOutSine(t);
  let scale = 1.03;
  let tx = 0;
  let ty = 0;

  switch (blueprint.cameraMotion) {
    case 'zoom-in':
      scale = 1.0 + 0.1 * eased;
      ty = -h * 0.015 * eased;
      break;
    case 'zoom-out':
      scale = 1.1 - 0.1 * eased;
      ty = h * 0.015 * (1 - eased);
      break;
    case 'pan-left':
      scale = 1.08;
      tx = w * 0.032 * (1 - 2 * eased);
      break;
    case 'orbit':
      scale = 1.07 + 0.025 * Math.sin(t * Math.PI * 2);
      tx = Math.sin(t * Math.PI * 2) * w * 0.02;
      ty = Math.cos(t * Math.PI * 2) * h * 0.012;
      break;
    case 'pan-right':
    default:
      scale = 1.08;
      tx = -w * 0.032 * (1 - 2 * eased);
      break;
  }

  ctx.translate(w / 2 + tx, h / 2 + ty);
  ctx.scale(scale, scale);
  ctx.translate(-w / 2, -h / 2);
}

function drawSkyAndAtmosphere(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  t: number
): void {
  const { palette, style } = blueprint;
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  skyGrad.addColorStop(0, palette.skyTop);
  skyGrad.addColorStop(0.54, palette.skyMid);
  skyGrad.addColorStop(0.84, palette.skyBottom);
  skyGrad.addColorStop(1, palette.ground);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft horizon glow
  const glow = ctx.createRadialGradient(
    w * 0.5,
    horizonY,
    w * 0.04,
    w * 0.5,
    horizonY,
    w * 0.72
  );
  glow.addColorStop(0, hexToRgba(palette.horizon, style === 'minimalist' ? 0.28 : 0.42));
  glow.addColorStop(1, hexToRgba(palette.horizon, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Watercolor translucent paper washes
  if (style === 'watercolor') {
    const rand = createSeededRandom(blueprint.seed + 77);
    for (let i = 0; i < 16; i++) {
      const cx = rand() * w;
      const cy = rand() * horizonY;
      const rx = w * (0.1 + rand() * 0.22);
      const ry = h * (0.05 + rand() * 0.13);
      const col = i % 3 === 0 ? palette.accent : i % 2 === 0 ? palette.horizon : palette.skyBottom;
      const g = ctx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, rx);
      g.addColorStop(0, hexToRgba(col, 0.16));
      g.addColorStop(1, hexToRgba(col, 0));
      ctx.save();
      ctx.translate(Math.sin(t * Math.PI * 2 + i) * 4, 0);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, (rand() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Blueprint drafting grid
  if (style === 'blueprint') {
    const minor = Math.max(18, Math.round(w / 40));
    const major = minor * 4;
    ctx.save();
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += minor) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += minor) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(191, 219, 254, 0.26)';
    for (let x = 0; x <= w; x += major) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += major) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawAurora(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  horizonY: number,
  t: number
): void {
  const phase = t * Math.PI * 2;
  ctx.save();
  for (let band = 0; band < 3; band++) {
    ctx.beginPath();
    const baseY = horizonY * (0.24 + band * 0.12);
    ctx.moveTo(0, baseY);
    for (let x = 0; x <= w; x += w / 28) {
      const wave =
        Math.sin((x / w) * Math.PI * (2.4 + band * 0.6) + phase + band * 1.4) * horizonY * 0.08 +
        Math.cos((x / w) * Math.PI * 4 - phase * 0.7) * horizonY * 0.03;
      ctx.lineTo(x, baseY + wave);
    }
    ctx.lineTo(w, baseY + horizonY * 0.24);
    ctx.lineTo(0, baseY + horizonY * 0.24);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, baseY - horizonY * 0.1, 0, baseY + horizonY * 0.24);
    const col = band === 1 ? '#38BDF8' : band === 2 ? '#A855F7' : '#34D399';
    grad.addColorStop(0, hexToRgba(col, 0));
    grad.addColorStop(0.45, hexToRgba(col, 0.34));
    grad.addColorStop(1, hexToRgba(col, 0));
    ctx.fillStyle = grad;
    ctx.fill();
  }
  ctx.restore();
}

function drawCelestialElement(
  ctx: CanvasRenderingContext2D,
  kind: 'sun' | 'moon' | 'planet',
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  t: number
): void {
  const { palette, style } = blueprint;
  const cx =
    kind === 'sun'
      ? style === 'synthwave'
        ? w * 0.5
        : w * 0.72
      : kind === 'moon'
      ? w * 0.24
      : w * 0.68;
  const cy =
    kind === 'sun'
      ? style === 'synthwave'
        ? horizonY * 0.72
        : horizonY * 0.42
      : kind === 'moon'
      ? horizonY * 0.3
      : horizonY * 0.36;
  const radius = Math.min(w, h) * (kind === 'sun' && style === 'synthwave' ? 0.17 : kind === 'planet' ? 0.115 : 0.085);
  const pulse = 1 + Math.sin(t * Math.PI * 2) * 0.03;

  ctx.save();
  // Halo
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.5, cx, cy, radius * 2.4 * pulse);
  const haloColor = kind === 'sun' ? palette.accent : kind === 'moon' ? '#E2E8F0' : palette.horizon;
  halo.addColorStop(0, hexToRgba(haloColor, 0.42));
  halo.addColorStop(1, hexToRgba(haloColor, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 2.4 * pulse, 0, Math.PI * 2);
  ctx.fill();

  if (kind === 'sun') {
    const sunGrad = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius);
    sunGrad.addColorStop(0, '#FEF08A');
    sunGrad.addColorStop(0.55, palette.accent);
    sunGrad.addColorStop(1, palette.horizon);
    ctx.fillStyle = style === 'blueprint' ? 'transparent' : sunGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    if (style === 'blueprint') {
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // Retro synthwave horizontal cutouts
    if (style === 'synthwave') {
      ctx.fillStyle = palette.skyBottom;
      for (let i = 0; i < 5; i++) {
        const stripeY = cy + radius * (0.14 + i * 0.17);
        const stripeH = Math.max(2, radius * (0.045 + i * 0.015));
        ctx.fillRect(cx - radius - 2, stripeY, radius * 2 + 4, stripeH);
      }
    }
  } else if (kind === 'moon') {
    ctx.fillStyle = style === 'blueprint' ? 'transparent' : '#F8FAFC';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    if (style === 'blueprint') {
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      // Soft craters
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.beginPath();
      ctx.arc(cx - radius * 0.28, cy - radius * 0.14, radius * 0.18, 0, Math.PI * 2);
      ctx.arc(cx + radius * 0.24, cy + radius * 0.22, radius * 0.13, 0, Math.PI * 2);
      ctx.arc(cx + radius * 0.12, cy - radius * 0.34, radius * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Ringed planet
    const pGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    pGrad.addColorStop(0, palette.accent);
    pGrad.addColorStop(0.6, palette.primary);
    pGrad.addColorStop(1, palette.secondary);
    ctx.fillStyle = style === 'blueprint' ? 'transparent' : pGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    if (style === 'blueprint') {
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.strokeStyle = hexToRgba(palette.horizon, 0.85);
    ctx.lineWidth = Math.max(3, radius * 0.14);
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * 1.9, radius * 0.42, -0.24 + Math.sin(t * Math.PI * 2) * 0.03, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMountains(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  horizonY: number,
  t: number
): void {
  const { palette, style, seed } = blueprint;
  const rand = createSeededRandom(seed + 101);
  const layers = [
    { color: palette.secondary, heightMul: 0.38, parallax: 0.012, alpha: style === 'watercolor' ? 0.58 : 0.85 },
    { color: palette.primary, heightMul: 0.28, parallax: 0.025, alpha: style === 'watercolor' ? 0.72 : 0.96 },
  ];

  layers.forEach((layer, idx) => {
    const offsetX = Math.sin(t * Math.PI * 2) * w * layer.parallax * (idx === 0 ? -1 : 1);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-w * 0.1, horizonY + 8);
    const peaks = 6 + idx * 2;
    for (let i = 0; i <= peaks; i++) {
      const px = -w * 0.08 + (w * 1.16 * i) / peaks + offsetX;
      const isPeak = i % 2 === 1;
      const py = isPeak
        ? horizonY - horizonY * layer.heightMul * (0.65 + rand() * 0.55)
        : horizonY - horizonY * layer.heightMul * (0.14 + rand() * 0.24);
      ctx.lineTo(px, py);
    }
    ctx.lineTo(w * 1.12, horizonY + 8);
    ctx.closePath();

    if (style === 'blueprint') {
      ctx.fillStyle = 'rgba(27, 79, 145, 0.32)';
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.primary, 0.75);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    } else {
      ctx.fillStyle = hexToRgba(layer.color, layer.alpha);
      ctx.fill();
    }
    ctx.restore();
  });
}

function drawDesert(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number
): void {
  const { palette, style } = blueprint;
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const yBase = horizonY + i * ((h - horizonY) * 0.24);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, yBase);
    ctx.bezierCurveTo(
      w * 0.28,
      yBase - h * (0.09 - i * 0.02),
      w * 0.62,
      yBase + h * 0.06,
      w,
      yBase - h * 0.04
    );
    ctx.lineTo(w, h);
    ctx.closePath();
    if (style === 'blueprint') {
      ctx.strokeStyle = hexToRgba(palette.primary, 0.7);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else {
      ctx.fillStyle = i === 0 ? palette.secondary : i === 1 ? palette.primary : palette.ground;
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawCity(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  horizonY: number,
  t: number
): void {
  const { palette, style, seed, timeOfDay } = blueprint;
  const rand = createSeededRandom(seed + 202);
  const count = 16;
  const slot = w / count;

  ctx.save();
  for (let i = 0; i < count; i++) {
    const bw = slot * (0.64 + rand() * 0.45);
    const bh = horizonY * (0.16 + rand() * 0.42);
    const bx = i * slot + (slot - bw) * 0.4;
    const by = horizonY - bh + 4;

    if (style === 'blueprint') {
      ctx.fillStyle = 'rgba(11, 37, 69, 0.42)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);
    } else {
      ctx.fillStyle = i % 2 === 0 ? palette.primary : palette.secondary;
      ctx.fillRect(bx, by, bw, bh);
    }

    // Lit windows at dusk/night/neon
    if (timeOfDay === 'night' || timeOfDay === 'neon' || timeOfDay === 'sunset' || style === 'synthwave') {
      const cols = Math.max(2, Math.floor(bw / 14));
      const rows = Math.max(3, Math.floor(bh / 16));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const litSeed = rand();
          if (litSeed > 0.45) {
            const flicker = 0.65 + 0.35 * Math.sin(t * Math.PI * 2 + litSeed * 12);
            ctx.fillStyle = hexToRgba(palette.accent, flicker * 0.82);
            ctx.fillRect(bx + 5 + c * ((bw - 10) / cols), by + 7 + r * ((bh - 14) / rows), 4.5, 6);
          }
        }
      }
    }
  }
  ctx.restore();
}

function drawForest(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  horizonY: number,
  t: number
): void {
  const { palette, style, seed } = blueprint;
  const rand = createSeededRandom(seed + 303);
  const count = 20;

  ctx.save();
  for (let i = 0; i < count; i++) {
    const tx = (w * (i + 0.5)) / count + (rand() - 0.5) * (w / count);
    const th = horizonY * (0.12 + rand() * 0.22);
    const tw = th * 0.46;
    const sway = Math.sin(t * Math.PI * 2 + i * 0.7) * 3.5;

    ctx.beginPath();
    ctx.moveTo(tx + sway, horizonY - th);
    ctx.lineTo(tx - tw / 2, horizonY + 8);
    ctx.lineTo(tx + tw / 2, horizonY + 8);
    ctx.closePath();

    if (style === 'blueprint') {
      ctx.strokeStyle = hexToRgba(palette.primary, 0.78);
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      ctx.fillStyle = i % 2 === 0 ? palette.primary : palette.ground;
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawOceanAndGround(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  hasOcean: boolean,
  t: number
): void {
  const { palette, style } = blueprint;
  const groundH = h - horizonY;

  ctx.save();
  if (style === 'synthwave') {
    // Ground plane + animated retro perspective grid
    const gGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    gGrad.addColorStop(0, '#1E1B4B');
    gGrad.addColorStop(1, '#09090F');
    ctx.fillStyle = gGrad;
    ctx.fillRect(0, horizonY, w, groundH);

    ctx.strokeStyle = hexToRgba(palette.accent, 0.65);
    ctx.lineWidth = 1.5;
    // Perspective vertical spokes
    const vanishX = w * 0.5;
    for (let i = -10; i <= 10; i++) {
      ctx.beginPath();
      ctx.moveTo(vanishX + i * (w * 0.03), horizonY);
      ctx.lineTo(vanishX + i * (w * 0.16), h);
      ctx.stroke();
    }
    // Scrolling horizontal depth lines
    const lines = 11;
    for (let i = 0; i < lines; i++) {
      const f = ((i + t * 2) % lines) / lines;
      const y = horizonY + Math.pow(f, 2.05) * groundH;
      ctx.strokeStyle = hexToRgba(palette.horizon, 0.25 + f * 0.65);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (hasOcean) {
    const seaGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    seaGrad.addColorStop(0, palette.skyBottom);
    seaGrad.addColorStop(0.25, palette.secondary);
    seaGrad.addColorStop(1, palette.ground);
    ctx.fillStyle = style === 'blueprint' ? 'rgba(19, 60, 115, 0.55)' : seaGrad;
    ctx.fillRect(0, horizonY, w, groundH);

    // Animated water shimmer ripples
    for (let i = 0; i < 16; i++) {
      const y = horizonY + 12 + (i / 16) * (groundH - 18);
      const waveOffset = Math.sin(t * Math.PI * 2 + i * 0.9) * 18;
      const width = w * (0.14 + (i / 16) * 0.34);
      ctx.strokeStyle = hexToRgba(palette.horizon, 0.25 + (1 - i / 16) * 0.35);
      ctx.lineWidth = style === 'blueprint' ? 1.2 : 2.2;
      ctx.beginPath();
      ctx.moveTo(w * 0.5 - width / 2 + waveOffset, y);
      ctx.lineTo(w * 0.5 + width / 2 + waveOffset, y);
      ctx.stroke();
    }
  } else {
    const landGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    landGrad.addColorStop(0, palette.ground);
    landGrad.addColorStop(1, palette.ink);
    ctx.fillStyle = style === 'blueprint' ? 'rgba(11, 37, 69, 0.48)' : landGrad;
    ctx.fillRect(0, horizonY, w, groundH);
    if (style === 'blueprint') {
      ctx.strokeStyle = palette.horizon;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, horizonY);
      ctx.lineTo(w, horizonY);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHeroSubject(
  ctx: CanvasRenderingContext2D,
  kind: SceneElementKind,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  t: number
): void {
  const { palette, style } = blueprint;
  const strokeOnly = style === 'blueprint';
  ctx.save();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 2.2;

  const fillOrStroke = (fillColor: string) => {
    if (strokeOnly) {
      ctx.stroke();
    } else {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
  };

  switch (kind) {
    case 'lighthouse': {
      const lx = w * 0.74;
      const baseY = horizonY + (h - horizonY) * 0.16;
      const lh = h * 0.34;
      // Sweeping beam
      const beamAngle = -0.35 + Math.sin(t * Math.PI * 2) * 0.35;
      ctx.save();
      ctx.translate(lx, baseY - lh + 12);
      ctx.rotate(beamAngle);
      const beamGrad = ctx.createLinearGradient(0, 0, -w * 0.55, 0);
      beamGrad.addColorStop(0, hexToRgba('#FEF08A', 0.6));
      beamGrad.addColorStop(1, hexToRgba('#FEF08A', 0));
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-w * 0.55, -h * 0.08);
      ctx.lineTo(-w * 0.55, h * 0.08);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Tower
      ctx.beginPath();
      ctx.moveTo(lx - 20, baseY);
      ctx.lineTo(lx - 11, baseY - lh);
      ctx.lineTo(lx + 11, baseY - lh);
      ctx.lineTo(lx + 20, baseY);
      ctx.closePath();
      fillOrStroke('#F8FAFC');

      // Accent stripes
      if (!strokeOnly) {
        ctx.fillStyle = palette.accent;
        ctx.fillRect(lx - 15, baseY - lh * 0.65, 30, lh * 0.14);
        ctx.fillRect(lx - 17, baseY - lh * 0.3, 34, lh * 0.14);
      }
      // Lantern cap
      ctx.beginPath();
      ctx.arc(lx, baseY - lh, 11, Math.PI, 0);
      fillOrStroke(palette.primary);
      break;
    }

    case 'sailboat': {
      const sx = w * 0.32 + Math.sin(t * Math.PI * 2) * w * 0.045;
      const sy = horizonY + (h - horizonY) * 0.34 + Math.sin(t * Math.PI * 4) * 3;
      const scale = Math.min(w, h) / 600;
      ctx.translate(sx, sy);
      ctx.rotate(Math.sin(t * Math.PI * 2) * 0.035);
      // Hull
      ctx.beginPath();
      ctx.moveTo(-42 * scale, 0);
      ctx.lineTo(44 * scale, 0);
      ctx.lineTo(30 * scale, 16 * scale);
      ctx.lineTo(-30 * scale, 16 * scale);
      ctx.closePath();
      fillOrStroke(palette.primary);
      // Main sail
      ctx.beginPath();
      ctx.moveTo(-4 * scale, -4 * scale);
      ctx.lineTo(-4 * scale, -78 * scale);
      ctx.lineTo(36 * scale, -6 * scale);
      ctx.closePath();
      fillOrStroke('#F8FAFC');
      // Jib sail
      ctx.beginPath();
      ctx.moveTo(-10 * scale, -6 * scale);
      ctx.lineTo(-10 * scale, -60 * scale);
      ctx.lineTo(-36 * scale, -8 * scale);
      ctx.closePath();
      fillOrStroke(palette.accent);
      break;
    }

    case 'castle': {
      const cx = w * 0.5;
      const baseY = horizonY + 8;
      const cw = w * 0.24;
      const ch = h * 0.26;
      ctx.beginPath();
      ctx.rect(cx - cw * 0.45, baseY - ch * 0.65, cw * 0.9, ch * 0.65);
      ctx.rect(cx - cw * 0.55, baseY - ch * 0.95, cw * 0.22, ch * 0.95);
      ctx.rect(cx + cw * 0.33, baseY - ch * 0.95, cw * 0.22, ch * 0.95);
      ctx.rect(cx - cw * 0.14, baseY - ch * 1.15, cw * 0.28, ch * 1.15);
      fillOrStroke(palette.primary);
      // Spires
      const towers = [
        { x: cx - cw * 0.44, top: baseY - ch * 0.95, r: cw * 0.14 },
        { x: cx + cw * 0.44, top: baseY - ch * 0.95, r: cw * 0.14 },
        { x: cx, top: baseY - ch * 1.15, r: cw * 0.18 },
      ];
      towers.forEach((tw) => {
        ctx.beginPath();
        ctx.moveTo(tw.x - tw.r, tw.top);
        ctx.lineTo(tw.x, tw.top - ch * 0.32);
        ctx.lineTo(tw.x + tw.r, tw.top);
        ctx.closePath();
        fillOrStroke(palette.accent);
      });
      break;
    }

    case 'rocket': {
      const rx = w * 0.5 + Math.sin(t * Math.PI * 2) * 10;
      const ry = horizonY * 0.72 - t * h * 0.18;
      const s = Math.min(w, h) / 560;
      ctx.translate(rx, ry);
      // Exhaust flame
      const flameH = (44 + Math.sin(t * Math.PI * 16) * 14) * s;
      const flameGrad = ctx.createLinearGradient(0, 32 * s, 0, 32 * s + flameH);
      flameGrad.addColorStop(0, '#FEF08A');
      flameGrad.addColorStop(0.5, '#F97316');
      flameGrad.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = flameGrad;
      ctx.beginPath();
      ctx.moveTo(-12 * s, 32 * s);
      ctx.lineTo(0, 32 * s + flameH);
      ctx.lineTo(12 * s, 32 * s);
      ctx.closePath();
      ctx.fill();
      // Fins
      ctx.beginPath();
      ctx.moveTo(-16 * s, 8 * s);
      ctx.lineTo(-34 * s, 34 * s);
      ctx.lineTo(-14 * s, 28 * s);
      ctx.moveTo(16 * s, 8 * s);
      ctx.lineTo(34 * s, 34 * s);
      ctx.lineTo(14 * s, 28 * s);
      fillOrStroke(palette.accent);
      // Body
      ctx.beginPath();
      ctx.moveTo(0, -64 * s);
      ctx.quadraticCurveTo(22 * s, -22 * s, 18 * s, 32 * s);
      ctx.lineTo(-18 * s, 32 * s);
      ctx.quadraticCurveTo(-22 * s, -22 * s, 0, -64 * s);
      ctx.closePath();
      fillOrStroke('#F8FAFC');
      // Window
      ctx.beginPath();
      ctx.arc(0, -14 * s, 8 * s, 0, Math.PI * 2);
      fillOrStroke(palette.horizon);
      break;
    }

    case 'robot': {
      const rx = w * 0.5;
      const ry = horizonY + (h - horizonY) * 0.3 + Math.sin(t * Math.PI * 4) * 5;
      const s = Math.min(w, h) / 560;
      ctx.translate(rx, ry);
      // Torso
      ctx.beginPath();
      ctx.roundRect(-34 * s, -48 * s, 68 * s, 64 * s, 12 * s);
      fillOrStroke(palette.primary);
      // Head
      ctx.beginPath();
      ctx.roundRect(-28 * s, -96 * s, 56 * s, 42 * s, 10 * s);
      fillOrStroke('#E2E8F0');
      // Glowing visor eyes
      const eyeGlow = 0.7 + 0.3 * Math.sin(t * Math.PI * 4);
      ctx.fillStyle = hexToRgba(palette.accent, eyeGlow);
      ctx.beginPath();
      ctx.arc(-11 * s, -75 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.arc(11 * s, -75 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.fill();
      // Antenna
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3 * s;
      ctx.beginPath();
      ctx.moveTo(0, -96 * s);
      ctx.lineTo(0, -116 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -118 * s, 5 * s, 0, Math.PI * 2);
      fillOrStroke(palette.accent);
      break;
    }

    case 'cat': {
      const cx = w * 0.5;
      const cy = horizonY + (h - horizonY) * 0.36;
      const s = Math.min(w, h) / 560;
      ctx.translate(cx, cy);
      // Body
      ctx.beginPath();
      ctx.ellipse(0, -16 * s, 28 * s, 38 * s, 0, 0, Math.PI * 2);
      fillOrStroke(palette.ink);
      // Head
      ctx.beginPath();
      ctx.arc(0, -64 * s, 22 * s, 0, Math.PI * 2);
      fillOrStroke(palette.ink);
      // Ears
      ctx.beginPath();
      ctx.moveTo(-18 * s, -78 * s);
      ctx.lineTo(-22 * s, -102 * s);
      ctx.lineTo(-4 * s, -84 * s);
      ctx.moveTo(18 * s, -78 * s);
      ctx.lineTo(22 * s, -102 * s);
      ctx.lineTo(4 * s, -84 * s);
      fillOrStroke(palette.ink);
      // Tail sway
      ctx.strokeStyle = strokeOnly ? palette.primary : palette.ink;
      ctx.lineWidth = 7 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(20 * s, 10 * s);
      ctx.quadraticCurveTo(54 * s, -6 * s + Math.sin(t * Math.PI * 2) * 14 * s, 44 * s, -34 * s);
      ctx.stroke();
      // Eyes
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(-8 * s, -66 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.arc(8 * s, -66 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'bird': {
      const count = 4;
      for (let i = 0; i < count; i++) {
        const bx = ((w * (0.2 + i * 0.16) + t * w * 0.24) % (w * 1.1)) - w * 0.05;
        const by = horizonY * (0.28 + (i % 2) * 0.14) + Math.sin(t * Math.PI * 4 + i) * 8;
        const flap = Math.sin(t * Math.PI * 10 + i * 1.3) * 8;
        ctx.strokeStyle = strokeOnly ? palette.primary : palette.ink;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(bx - 14, by + flap);
        ctx.quadraticCurveTo(bx - 6, by - 8, bx, by);
        ctx.quadraticCurveTo(bx + 6, by - 8, bx + 14, by + flap);
        ctx.stroke();
      }
      break;
    }

    case 'car': {
      const cx = w * 0.24 + t * w * 0.52;
      const cy = horizonY + (h - horizonY) * 0.45;
      const s = Math.min(w, h) / 600;
      ctx.translate(cx, cy);
      // Headlight beam
      const beam = ctx.createLinearGradient(54 * s, -12 * s, 180 * s, 0);
      beam.addColorStop(0, hexToRgba('#FEF08A', 0.55));
      beam.addColorStop(1, 'rgba(254,240,138,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(54 * s, -16 * s);
      ctx.lineTo(185 * s, -36 * s);
      ctx.lineTo(185 * s, 12 * s);
      ctx.lineTo(54 * s, -4 * s);
      ctx.closePath();
      ctx.fill();
      // Chassis
      ctx.beginPath();
      ctx.roundRect(-58 * s, -22 * s, 116 * s, 26 * s, 8 * s);
      fillOrStroke(palette.accent);
      // Cabin
      ctx.beginPath();
      ctx.moveTo(-34 * s, -22 * s);
      ctx.lineTo(-14 * s, -44 * s);
      ctx.lineTo(22 * s, -44 * s);
      ctx.lineTo(38 * s, -22 * s);
      ctx.closePath();
      fillOrStroke(palette.primary);
      // Wheels
      ctx.beginPath();
      ctx.arc(-32 * s, 6 * s, 12 * s, 0, Math.PI * 2);
      ctx.arc(32 * s, 6 * s, 12 * s, 0, Math.PI * 2);
      fillOrStroke('#0F172A');
      break;
    }

    case 'campfire': {
      const fx = w * 0.5;
      const fy = horizonY + (h - horizonY) * 0.56;
      const s = Math.min(w, h) / 560;
      // Warm glow
      const glow = ctx.createRadialGradient(fx, fy - 24 * s, 8 * s, fx, fy - 24 * s, 115 * s);
      glow.addColorStop(0, hexToRgba('#FB923C', 0.45 + Math.sin(t * Math.PI * 10) * 0.08));
      glow.addColorStop(1, 'rgba(251,146,60,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(fx, fy - 24 * s, 115 * s, 0, Math.PI * 2);
      ctx.fill();
      // Logs
      ctx.strokeStyle = '#7C2D12';
      ctx.lineWidth = 8 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx - 32 * s, fy + 8 * s);
      ctx.lineTo(fx + 32 * s, fy - 4 * s);
      ctx.moveTo(fx + 32 * s, fy + 8 * s);
      ctx.lineTo(fx - 32 * s, fy - 4 * s);
      ctx.stroke();
      // Flame
      const sway = Math.sin(t * Math.PI * 12) * 7 * s;
      ctx.beginPath();
      ctx.moveTo(fx - 20 * s, fy);
      ctx.quadraticCurveTo(fx - 18 * s, fy - 38 * s, fx + sway, fy - 62 * s);
      ctx.quadraticCurveTo(fx + 22 * s, fy - 36 * s, fx + 20 * s, fy);
      ctx.closePath();
      fillOrStroke('#F97316');
      ctx.beginPath();
      ctx.moveTo(fx - 10 * s, fy);
      ctx.quadraticCurveTo(fx - 6 * s, fy - 24 * s, fx + sway * 0.6, fy - 40 * s);
      ctx.quadraticCurveTo(fx + 10 * s, fy - 22 * s, fx + 10 * s, fy);
      ctx.closePath();
      fillOrStroke('#FEF08A');
      break;
    }

    case 'flower': {
      const fx = w * 0.5;
      const fy = horizonY + (h - horizonY) * 0.46;
      const s = Math.min(w, h) / 520;
      const sway = Math.sin(t * Math.PI * 2) * 8 * s;
      ctx.strokeStyle = strokeOnly ? palette.primary : '#16A34A';
      ctx.lineWidth = 5 * s;
      ctx.beginPath();
      ctx.moveTo(fx, fy + 40 * s);
      ctx.quadraticCurveTo(fx + sway * 0.5, fy - 20 * s, fx + sway, fy - 72 * s);
      ctx.stroke();
      // Petals
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4 + t * 0.4;
        ctx.save();
        ctx.translate(fx + sway, fy - 72 * s);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(24 * s, 0, 20 * s, 10 * s, 0, 0, Math.PI * 2);
        fillOrStroke(i % 2 === 0 ? palette.accent : palette.horizon);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(fx + sway, fy - 72 * s, 13 * s, 0, Math.PI * 2);
      fillOrStroke('#FEF08A');
      break;
    }

    case 'crystal': {
      const cx = w * 0.5;
      const cy = horizonY * 0.78 + Math.sin(t * Math.PI * 2) * 10;
      const s = Math.min(w, h) / 500;
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.moveTo(0, -76 * s);
      ctx.lineTo(42 * s, 0);
      ctx.lineTo(0, 76 * s);
      ctx.lineTo(-42 * s, 0);
      ctx.closePath();
      fillOrStroke(hexToRgba(palette.accent, 0.88));
      // Inner facet highlight
      ctx.beginPath();
      ctx.moveTo(0, -76 * s);
      ctx.lineTo(14 * s, 0);
      ctx.lineTo(0, 76 * s);
      ctx.lineTo(-14 * s, 0);
      ctx.closePath();
      fillOrStroke(hexToRgba('#FFFFFF', 0.35));
      break;
    }

    case 'dog': {
      const cx = w * 0.5;
      const cy = h * 0.62;
      const s = Math.min(w, h) / 720;
      const wag = Math.sin(t * Math.PI * 6) * 0.25;
      ctx.translate(cx, cy);
      // Tail
      ctx.save();
      ctx.translate(78 * s, 10 * s);
      ctx.rotate(-0.4 + wag);
      ctx.beginPath();
      ctx.ellipse(26 * s, -8 * s, 30 * s, 11 * s, -0.3, 0, Math.PI * 2);
      fillOrStroke(palette.accent);
      ctx.restore();
      // Body
      ctx.beginPath();
      ctx.ellipse(0, 26 * s, 82 * s, 54 * s, 0, 0, Math.PI * 2);
      fillOrStroke(palette.primary);
      // Chest patch
      ctx.beginPath();
      ctx.ellipse(-28 * s, 34 * s, 36 * s, 34 * s, 0, 0, Math.PI * 2);
      fillOrStroke('#F8FAFC');
      // Head
      ctx.beginPath();
      ctx.arc(-54 * s, -32 * s, 46 * s, 0, Math.PI * 2);
      fillOrStroke(palette.primary);
      // Pointed ears
      ctx.beginPath();
      ctx.moveTo(-88 * s, -54 * s);
      ctx.lineTo(-104 * s, -112 * s);
      ctx.lineTo(-56 * s, -72 * s);
      ctx.closePath();
      fillOrStroke(palette.secondary);
      ctx.beginPath();
      ctx.moveTo(-36 * s, -68 * s);
      ctx.lineTo(-12 * s, -114 * s);
      ctx.lineTo(-14 * s, -52 * s);
      ctx.closePath();
      fillOrStroke(palette.secondary);
      // Snout & nose
      ctx.beginPath();
      ctx.ellipse(-74 * s, -18 * s, 24 * s, 16 * s, 0, 0, Math.PI * 2);
      fillOrStroke('#FEF3C7');
      ctx.beginPath();
      ctx.arc(-92 * s, -22 * s, 7 * s, 0, Math.PI * 2);
      fillOrStroke('#0F172A');
      // Eyes
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(-68 * s, -42 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.arc(-42 * s, -40 * s, 5.5 * s, 0, Math.PI * 2);
      ctx.fill();
      // Legs
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(-52 * s, 62 * s, 20 * s, 42 * s);
      ctx.fillRect(28 * s, 62 * s, 20 * s, 42 * s);
      break;
    }

    case 'dragon': {
      const cx = w * 0.5;
      const cy = h * 0.44 + Math.sin(t * Math.PI * 2) * 14;
      const s = Math.min(w, h) / 720;
      const flap = Math.sin(t * Math.PI * 4) * 26 * s;
      ctx.translate(cx, cy);
      // Wings
      ctx.beginPath();
      ctx.moveTo(-10 * s, -8 * s);
      ctx.quadraticCurveTo(-120 * s, -155 * s + flap, -200 * s, -60 * s + flap);
      ctx.quadraticCurveTo(-110 * s, -20 * s, -26 * s, 24 * s);
      ctx.closePath();
      fillOrStroke(palette.secondary);
      ctx.beginPath();
      ctx.moveTo(10 * s, -8 * s);
      ctx.quadraticCurveTo(120 * s, -155 * s + flap, 200 * s, -60 * s + flap);
      ctx.quadraticCurveTo(110 * s, -20 * s, 26 * s, 24 * s);
      ctx.closePath();
      fillOrStroke(palette.secondary);
      // Serpentine body & tail
      ctx.beginPath();
      ctx.moveTo(-140 * s, 96 * s);
      ctx.quadraticCurveTo(-40 * s, 60 * s, 0, 12 * s);
      ctx.quadraticCurveTo(45 * s, -36 * s, 96 * s, -46 * s);
      ctx.lineWidth = 26 * s;
      ctx.strokeStyle = palette.primary;
      ctx.lineCap = 'round';
      ctx.stroke();
      // Head & horns
      ctx.beginPath();
      ctx.ellipse(106 * s, -52 * s, 32 * s, 18 * s, -0.15, 0, Math.PI * 2);
      fillOrStroke(palette.primary);
      // Fiery breath
      const fireGrad = ctx.createLinearGradient(132 * s, -48 * s, 255 * s, -30 * s);
      fireGrad.addColorStop(0, '#FEF08A');
      fireGrad.addColorStop(0.45, '#F97316');
      fireGrad.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = fireGrad;
      ctx.beginPath();
      ctx.moveTo(132 * s, -48 * s);
      ctx.lineTo(250 * s, -72 * s);
      ctx.lineTo(246 * s, -14 * s);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'astronaut': {
      const cx = w * 0.5;
      const cy = h * 0.5 + Math.sin(t * Math.PI * 2) * 16;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      ctx.rotate(Math.sin(t * Math.PI * 2) * 0.08);
      // Backpack
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.roundRect(-52 * s, -36 * s, 104 * s, 98 * s, 18 * s);
      ctx.fill();
      // Torso
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.roundRect(-42 * s, -28 * s, 84 * s, 100 * s, 22 * s);
      ctx.fill();
      // Chest control pack
      ctx.fillStyle = palette.accent;
      ctx.fillRect(-18 * s, 0, 36 * s, 24 * s);
      // Helmet
      ctx.beginPath();
      ctx.arc(0, -68 * s, 44 * s, 0, Math.PI * 2);
      fillOrStroke('#F8FAFC');
      // Gold visor
      const visor = ctx.createLinearGradient(-28 * s, -90 * s, 28 * s, -46 * s);
      visor.addColorStop(0, '#FDE047');
      visor.addColorStop(0.5, '#F59E0B');
      visor.addColorStop(1, '#78350F');
      ctx.fillStyle = visor;
      ctx.beginPath();
      ctx.ellipse(0, -68 * s, 32 * s, 24 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      // Limbs
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 22 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-40 * s, -8 * s);
      ctx.lineTo(-82 * s, -46 * s);
      ctx.moveTo(40 * s, -8 * s);
      ctx.lineTo(78 * s, 24 * s);
      ctx.moveTo(-20 * s, 68 * s);
      ctx.lineTo(-32 * s, 128 * s);
      ctx.moveTo(20 * s, 68 * s);
      ctx.lineTo(36 * s, 124 * s);
      ctx.stroke();
      break;
    }

    case 'coffee': {
      const cx = w * 0.5;
      const cy = h * 0.6;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      // Saucer
      ctx.beginPath();
      ctx.ellipse(0, 74 * s, 118 * s, 24 * s, 0, 0, Math.PI * 2);
      fillOrStroke('#E2E8F0');
      // Handle
      ctx.beginPath();
      ctx.arc(76 * s, 0, 34 * s, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.lineWidth = 14 * s;
      ctx.strokeStyle = '#F8FAFC';
      ctx.stroke();
      // Mug body
      ctx.beginPath();
      ctx.roundRect(-78 * s, -64 * s, 156 * s, 134 * s, [14 * s, 14 * s, 54 * s, 54 * s]);
      fillOrStroke('#F8FAFC');
      // Coffee top
      ctx.beginPath();
      ctx.ellipse(0, -60 * s, 70 * s, 18 * s, 0, 0, Math.PI * 2);
      fillOrStroke('#451A03');
      // Latte heart
      ctx.beginPath();
      ctx.arc(-8 * s, -60 * s, 12 * s, 0, Math.PI * 2);
      ctx.arc(8 * s, -60 * s, 12 * s, 0, Math.PI * 2);
      fillOrStroke('#FDE68A');
      // Animated rising steam ribbons
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 5 * s;
      ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        const sx = i * 28 * s;
        ctx.moveTo(sx, -88 * s);
        ctx.bezierCurveTo(
          sx - 18 * s + Math.sin(t * Math.PI * 2 + i) * 14 * s,
          -128 * s,
          sx + 18 * s - Math.sin(t * Math.PI * 2 + i) * 14 * s,
          -164 * s,
          sx,
          -204 * s
        );
        ctx.stroke();
      }
      break;
    }

    case 'pizza': {
      const cx = w * 0.5;
      const cy = h * 0.56;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      // Golden crust arc
      ctx.beginPath();
      ctx.moveTo(0, 120 * s);
      ctx.lineTo(-116 * s, -94 * s);
      ctx.quadraticCurveTo(0, -142 * s, 116 * s, -94 * s);
      ctx.closePath();
      fillOrStroke('#D97706');
      // Melted cheese triangle
      ctx.beginPath();
      ctx.moveTo(0, 110 * s);
      ctx.lineTo(-96 * s, -74 * s);
      ctx.quadraticCurveTo(0, -108 * s, 96 * s, -74 * s);
      ctx.closePath();
      fillOrStroke('#FACC15');
      // Pepperoni slices
      const peps = [
        [-38, -46, 20],
        [34, -42, 22],
        [0, -6, 22],
        [-22, 34, 18],
        [26, 22, 16],
      ];
      for (const [px, py, pr] of peps) {
        ctx.beginPath();
        ctx.arc(px * s, py * s, pr * s, 0, Math.PI * 2);
        fillOrStroke('#DC2626');
      }
      // Basil leaves
      ctx.fillStyle = '#16A34A';
      ctx.beginPath();
      ctx.ellipse(-6 * s, -48 * s, 14 * s, 7 * s, 0.5, 0, Math.PI * 2);
      ctx.ellipse(20 * s, -12 * s, 14 * s, 7 * s, -0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'guitar': {
      const cx = w * 0.5;
      const cy = h * 0.54;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      ctx.rotate(-0.42);
      // Neck
      ctx.fillStyle = '#78350F';
      ctx.fillRect(-14 * s, -220 * s, 28 * s, 220 * s);
      // Headstock
      ctx.fillStyle = palette.primary;
      ctx.beginPath();
      ctx.roundRect(-22 * s, -268 * s, 44 * s, 54 * s, 8 * s);
      ctx.fill();
      // Guitar body
      ctx.beginPath();
      ctx.arc(0, 18 * s, 68 * s, 0, Math.PI * 2);
      ctx.arc(0, 96 * s, 92 * s, 0, Math.PI * 2);
      fillOrStroke(palette.primary);
      // Soundhole / pickguard
      ctx.beginPath();
      ctx.arc(0, 32 * s, 30 * s, 0, Math.PI * 2);
      fillOrStroke('#0F172A');
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 4 * s;
      ctx.stroke();
      // Strings
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5 * s;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 4.5 * s, -220 * s);
        ctx.lineTo(i * 5 * s, 118 * s);
        ctx.stroke();
      }
      break;
    }

    case 'fish': {
      const s = Math.min(w, h) / 720;
      for (let i = 0; i < 4; i++) {
        const fx = ((w * (0.2 + i * 0.22) + t * w * (0.22 + i * 0.04)) % (w + 160)) - 80;
        const fy = h * (0.34 + (i % 3) * 0.18) + Math.sin(t * Math.PI * 4 + i * 1.4) * 18;
        const fScale = (0.75 + (i % 2) * 0.35) * s;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.scale(fScale, fScale);
        // Tail
        ctx.beginPath();
        ctx.moveTo(-46, 0);
        ctx.lineTo(-82, -28);
        ctx.lineTo(-74, 0);
        ctx.lineTo(-82, 28);
        ctx.closePath();
        fillOrStroke(i % 2 === 0 ? palette.accent : palette.secondary);
        // Body
        ctx.beginPath();
        ctx.ellipse(0, 0, 56, 28, 0, 0, Math.PI * 2);
        fillOrStroke(i % 2 === 0 ? palette.primary : palette.accent);
        // Eye
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(28, -6, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(30, -6, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }

    case 'house': {
      const cx = w * 0.5;
      const cy = horizonY + 14;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      // Chimney
      ctx.fillStyle = palette.secondary;
      ctx.fillRect(46 * s, -158 * s, 24 * s, 56 * s);
      // Main cottage body
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(-94 * s, -96 * s, 188 * s, 108 * s);
      // Pitched roof
      ctx.beginPath();
      ctx.moveTo(-116 * s, -92 * s);
      ctx.lineTo(0, -176 * s);
      ctx.lineTo(116 * s, -92 * s);
      ctx.closePath();
      fillOrStroke(palette.primary);
      // Door & warm glowing windows
      ctx.fillStyle = '#78350F';
      ctx.fillRect(-20 * s, -48 * s, 40 * s, 60 * s);
      ctx.fillStyle = '#FDE047';
      ctx.fillRect(-72 * s, -68 * s, 34 * s, 34 * s);
      ctx.fillRect(38 * s, -68 * s, 34 * s, 34 * s);
      break;
    }

    case 'motorcycle': {
      const mx = ((w * 0.25 + t * w * 0.55) % (w + 200)) - 100;
      const my = horizonY + (h - horizonY) * 0.42;
      const s = Math.min(w, h) / 720;
      ctx.translate(mx, my);
      // Wheels
      for (const wx of [-62 * s, 64 * s]) {
        ctx.beginPath();
        ctx.arc(wx, 24 * s, 34 * s, 0, Math.PI * 2);
        ctx.lineWidth = 10 * s;
        ctx.strokeStyle = '#0F172A';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(wx, 24 * s, 16 * s, 0, Math.PI * 2);
        fillOrStroke(palette.accent);
      }
      // Fairing & frame
      ctx.beginPath();
      ctx.moveTo(-66 * s, 14 * s);
      ctx.lineTo(-10 * s, -22 * s);
      ctx.lineTo(44 * s, -36 * s);
      ctx.lineTo(74 * s, -8 * s);
      ctx.lineTo(18 * s, 20 * s);
      ctx.closePath();
      fillOrStroke(palette.primary);
      // Headlight beam
      const beam = ctx.createLinearGradient(74 * s, -18 * s, 230 * s, 8 * s);
      beam.addColorStop(0, hexToRgba('#FEF08A', 0.65));
      beam.addColorStop(1, 'rgba(254,240,138,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(74 * s, -20 * s);
      ctx.lineTo(230 * s, -44 * s);
      ctx.lineTo(230 * s, 24 * s);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'airplane': {
      const px = ((w * 0.15 + t * w * 0.78) % (w + 240)) - 120;
      const py = horizonY * 0.44 - Math.sin(t * Math.PI * 2) * 16;
      const s = Math.min(w, h) / 720;
      // Contrail
      const trail = ctx.createLinearGradient(px - 220 * s, py, px - 20 * s, py);
      trail.addColorStop(0, 'rgba(255,255,255,0)');
      trail.addColorStop(1, 'rgba(255,255,255,0.65)');
      ctx.strokeStyle = trail;
      ctx.lineWidth = 6 * s;
      ctx.beginPath();
      ctx.moveTo(px - 220 * s, py);
      ctx.lineTo(px - 20 * s, py);
      ctx.stroke();

      ctx.translate(px, py);
      // Fuselage
      ctx.beginPath();
      ctx.ellipse(0, 0, 74 * s, 14 * s, 0, 0, Math.PI * 2);
      fillOrStroke('#F8FAFC');
      // Wings & tailfin
      ctx.beginPath();
      ctx.moveTo(-16 * s, -4 * s);
      ctx.lineTo(-42 * s, -54 * s);
      ctx.lineTo(14 * s, -6 * s);
      ctx.closePath();
      fillOrStroke(palette.accent);
      ctx.beginPath();
      ctx.moveTo(-14 * s, 6 * s);
      ctx.lineTo(-34 * s, 46 * s);
      ctx.lineTo(18 * s, 6 * s);
      ctx.closePath();
      fillOrStroke(palette.primary);
      ctx.beginPath();
      ctx.moveTo(-58 * s, -4 * s);
      ctx.lineTo(-78 * s, -36 * s);
      ctx.lineTo(-44 * s, -4 * s);
      ctx.closePath();
      fillOrStroke(palette.primary);
      break;
    }

    case 'volcano': {
      const cx = w * 0.5;
      const cy = horizonY + 18;
      const s = Math.min(w, h) / 720;
      // Cone
      ctx.beginPath();
      ctx.moveTo(cx - 240 * s, cy);
      ctx.lineTo(cx - 56 * s, cy - 230 * s);
      ctx.lineTo(cx + 56 * s, cy - 230 * s);
      ctx.lineTo(cx + 240 * s, cy);
      ctx.closePath();
      fillOrStroke('#27272A');
      // Glowing lava streams
      ctx.strokeStyle = '#F97316';
      ctx.lineWidth = 10 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 12 * s, cy - 226 * s);
      ctx.quadraticCurveTo(cx - 46 * s, cy - 120 * s, cx - 84 * s, cy - 18 * s);
      ctx.moveTo(cx + 18 * s, cy - 226 * s);
      ctx.quadraticCurveTo(cx + 54 * s, cy - 130 * s, cx + 68 * s, cy - 26 * s);
      ctx.stroke();
      // Plume glow
      const plume = ctx.createRadialGradient(cx, cy - 250 * s, 10 * s, cx, cy - 250 * s, 130 * s);
      plume.addColorStop(0, 'rgba(254,240,138,0.85)');
      plume.addColorStop(0.5, 'rgba(239,68,68,0.45)');
      plume.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = plume;
      ctx.beginPath();
      ctx.arc(cx, cy - 250 * s, 130 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'rainbow': {
      const cx = w * 0.5;
      const cy = horizonY + 28;
      const maxR = Math.min(w * 0.44, horizonY * 0.92);
      const bands = ['#EF4444', '#F97316', '#FACC15', '#22C55E', '#3B82F6', '#8B5CF6'];
      for (let i = 0; i < bands.length; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, maxR - i * 14, Math.PI, 0);
        ctx.strokeStyle = hexToRgba(bands[i], 0.52);
        ctx.lineWidth = 14;
        ctx.stroke();
      }
      break;
    }

    case 'sword': {
      const cx = w * 0.5;
      const cy = h * 0.52;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      ctx.rotate(0.45);
      // Blade
      ctx.beginPath();
      ctx.moveTo(0, -230 * s);
      ctx.lineTo(22 * s, -170 * s);
      ctx.lineTo(18 * s, 84 * s);
      ctx.lineTo(-18 * s, 84 * s);
      ctx.lineTo(-22 * s, -170 * s);
      ctx.closePath();
      fillOrStroke('#E2E8F0');
      // Center sheen
      ctx.beginPath();
      ctx.moveTo(0, -228 * s);
      ctx.lineTo(4 * s, 84 * s);
      ctx.lineTo(-4 * s, 84 * s);
      ctx.closePath();
      fillOrStroke('#FFFFFF');
      // Crossguard & hilt
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.roundRect(-72 * s, 80 * s, 144 * s, 20 * s, 8 * s);
      ctx.fill();
      ctx.fillStyle = palette.primary;
      ctx.fillRect(-12 * s, 100 * s, 24 * s, 72 * s);
      ctx.beginPath();
      ctx.arc(0, 180 * s, 20 * s, 0, Math.PI * 2);
      fillOrStroke(palette.accent);
      break;
    }

    case 'book': {
      const cx = w * 0.5;
      const cy = h * 0.62;
      const s = Math.min(w, h) / 720;
      ctx.translate(cx, cy);
      // Book cover
      ctx.fillStyle = palette.primary;
      ctx.beginPath();
      ctx.roundRect(-156 * s, -48 * s, 312 * s, 118 * s, 12 * s);
      ctx.fill();
      // Left & right open pages
      ctx.fillStyle = '#FFFBEB';
      ctx.beginPath();
      ctx.moveTo(-4 * s, -42 * s);
      ctx.quadraticCurveTo(-76 * s, -72 * s, -142 * s, -36 * s);
      ctx.lineTo(-142 * s, 56 * s);
      ctx.quadraticCurveTo(-76 * s, 26 * s, -4 * s, 56 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(4 * s, -42 * s);
      ctx.quadraticCurveTo(76 * s, -72 * s, 142 * s, -36 * s);
      ctx.lineTo(142 * s, 56 * s);
      ctx.quadraticCurveTo(76 * s, 26 * s, 4 * s, 56 * s);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'abstract': {
      const cx = w * 0.5;
      const cy = h * 0.48;
      const r = Math.min(w, h) * 0.24;
      for (let i = 0; i < 4; i++) {
        const angle = t * Math.PI * 2 * (i % 2 === 0 ? 1 : -1) + i * 1.1;
        const ox = cx + Math.cos(angle) * r * 0.42;
        const oy = cy + Math.sin(angle) * r * 0.3;
        ctx.beginPath();
        ctx.arc(ox, oy, r * (0.45 + i * 0.12), 0, Math.PI * 2);
        if (strokeOnly) {
          ctx.stroke();
        } else {
          ctx.fillStyle = hexToRgba(
            i % 3 === 0 ? palette.accent : i % 2 === 0 ? palette.horizon : palette.primary,
            0.34
          );
          ctx.fill();
        }
      }
      break;
    }

    case 'person': {
      const lower = (blueprint.prompt || '').toLowerCase();
      const isRunning = /\b(running|run|runs|jogging|jog|sprinting)\b/.test(lower);
      const isWoman = /\b(woman|women|girl|lady)\b/.test(lower);
      const s = Math.min(w, h) / 560;
      const groundY = horizonY + (h - horizonY) * 0.56;

      // Smooth scrolling sidewalk curb & streetlamps so the viewer genuinely feels continuous forward motion
      ctx.save();
      ctx.fillStyle = style === 'blueprint' ? 'rgba(15, 42, 78, 0.55)' : hexToRgba(palette.secondary, 0.35);
      ctx.fillRect(0, groundY - 20 * s, w, 24 * s);
      ctx.fillStyle = style === 'blueprint' ? 'rgba(11, 37, 69, 0.72)' : hexToRgba(palette.ground, 0.78);
      ctx.fillRect(0, groundY + 4 * s, w, h - (groundY + 4 * s));

      const cycles = isRunning ? 3 : 2;
      const scrollPx = (t * w * (isRunning ? 1.4 : 0.8)) % 140;
      ctx.strokeStyle = strokeOnly ? hexToRgba(palette.primary, 0.45) : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2 * s;
      for (let sx = -140; sx < w + 140; sx += 140) {
        const px = sx - scrollPx;
        ctx.beginPath();
        ctx.moveTo(px, groundY - 18 * s);
        ctx.lineTo(px - 22 * s, groundY + 4 * s);
        ctx.stroke();
      }
      // Passing streetlamps
      const lampScroll = (t * w * (isRunning ? 0.9 : 0.5)) % 360;
      for (let lx = -360; lx < w + 360; lx += 360) {
        const px = lx - lampScroll;
        const poleTop = groundY - 190 * s;
        ctx.strokeStyle = strokeOnly ? hexToRgba(palette.primary, 0.5) : 'rgba(30,41,59,0.58)';
        ctx.lineWidth = 4 * s;
        ctx.beginPath();
        ctx.moveTo(px, groundY - 16 * s);
        ctx.lineTo(px, poleTop);
        ctx.lineTo(px + 20 * s, poleTop);
        ctx.stroke();
        const lampGlow = ctx.createRadialGradient(px + 20 * s, poleTop + 4 * s, 2 * s, px + 20 * s, poleTop + 4 * s, 32 * s);
        lampGlow.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
        lampGlow.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = lampGlow;
        ctx.beginPath();
        ctx.arc(px + 20 * s, poleTop + 4 * s, 32 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Articulated full-body walking cycle (phase-locked loop across [0, 1])
      const walkPhase = t * Math.PI * 2 * cycles;
      const strideX = w * 0.5 + Math.sin(t * Math.PI * 2) * (w * 0.08);
      const bob = Math.abs(Math.sin(walkPhase)) * (isRunning ? 14 : 7) * s;
      const lean = isRunning ? 0.19 : 0.06;
      const hipY = groundY - 96 * s - bob;

      // Ground contact shadow
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(strideX, groundY + 2 * s, (38 - bob * 0.7) * s, 9 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const coatColor = strokeOnly ? palette.primary : isWoman ? palette.accent : '#1E293B';
      const legBackColor = strokeOnly ? palette.secondary : '#0F172A';
      const legFrontColor = strokeOnly ? palette.primary : '#334155';
      const skinColor = strokeOnly ? palette.primary : '#E8C4A2';
      const hairColor = strokeOnly ? palette.primary : '#111827';
      const shoeColor = strokeOnly ? palette.accent : '#E2E8F0';

      const drawLeg = (angleOffset: number, color: string) => {
        const swing = Math.sin(walkPhase + angleOffset) * (isRunning ? 0.68 : 0.48);
        const kneeBend = Math.max(0.08, Math.sin(walkPhase + angleOffset + 0.9) * (isRunning ? 0.85 : 0.42) + 0.16);
        const thighLen = 48 * s;
        const calfLen = 46 * s;
        const kneeX = strideX + Math.sin(swing) * thighLen;
        const kneeY = hipY + Math.cos(swing) * thighLen;
        const shinAngle = swing - kneeBend;
        const footX = kneeX + Math.sin(shinAngle) * calfLen;
        const footY = Math.min(groundY, kneeY + Math.cos(shinAngle) * calfLen);

        ctx.strokeStyle = color;
        ctx.lineWidth = 17 * s;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(strideX, hipY);
        ctx.lineTo(kneeX, kneeY);
        ctx.lineTo(footX, footY);
        ctx.stroke();

        // Shoe
        ctx.fillStyle = shoeColor;
        ctx.beginPath();
        ctx.ellipse(footX + 7 * s, footY + 2 * s, 14 * s, 6.5 * s, 0.08, 0, Math.PI * 2);
        ctx.fill();
      };

      const drawArm = (angleOffset: number, color: string) => {
        const shoulderX = strideX + Math.sin(lean) * 62 * s;
        const shoulderY = hipY - 62 * s;
        const swing = Math.sin(walkPhase + angleOffset) * (isRunning ? 0.72 : 0.45);
        const upperLen = 36 * s;
        const foreLen = 32 * s;
        const elbowX = shoulderX + Math.sin(swing) * upperLen;
        const elbowY = shoulderY + Math.cos(swing) * upperLen;
        const foreAngle = swing + (isRunning ? 0.95 : 0.42);
        const handX = elbowX + Math.sin(foreAngle) * foreLen;
        const handY = elbowY + Math.cos(foreAngle) * foreLen;

        ctx.strokeStyle = color;
        ctx.lineWidth = 12 * s;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(shoulderX, shoulderY);
        ctx.lineTo(elbowX, elbowY);
        ctx.lineTo(handX, handY);
        ctx.stroke();

        ctx.fillStyle = skinColor;
        ctx.beginPath();
        ctx.arc(handX, handY, 6 * s, 0, Math.PI * 2);
        ctx.fill();
      };

      // Back arm & back leg
      drawArm(0, hexToRgba(coatColor, 0.85));
      drawLeg(Math.PI, legBackColor);

      // Torso jacket with subtle forward lean
      ctx.save();
      ctx.translate(strideX, hipY);
      ctx.rotate(lean);
      ctx.beginPath();
      ctx.roundRect(-19 * s, -72 * s, 38 * s, 78 * s, 12 * s);
      fillOrStroke(coatColor);
      // Scarf / collar accent
      if (!strokeOnly) {
        ctx.fillStyle = palette.accent;
        ctx.fillRect(-13 * s, -70 * s, 26 * s, 12 * s);
      }
      // Neck & head
      ctx.fillStyle = skinColor;
      ctx.fillRect(-6 * s, -84 * s, 12 * s, 16 * s);
      ctx.beginPath();
      ctx.arc(2 * s, -104 * s, 21 * s, 0, Math.PI * 2);
      fillOrStroke(skinColor);
      // Hair silhouette
      ctx.beginPath();
      ctx.arc(0, -111 * s, 22 * s, Math.PI * 0.92, Math.PI * 2.08);
      if (isWoman) {
        ctx.lineTo(-18 * s, -84 * s);
      }
      ctx.closePath();
      fillOrStroke(hairColor);
      // Simple eye
      if (!strokeOnly) {
        ctx.fillStyle = '#0F172A';
        ctx.beginPath();
        ctx.arc(13 * s, -106 * s, 2.6 * s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Front leg & front arm
      drawLeg(0, legFrontColor);
      drawArm(Math.PI, coatColor);
      break;
    }

    default:
      break;
  }

  ctx.restore();
}

function drawWeatherParticles(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  t: number
): void {
  const { weather, seed, palette } = blueprint;
  if (weather === 'none') return;
  const rand = createSeededRandom(seed + 909);

  ctx.save();
  if (weather === 'stars') {
    for (let i = 0; i < 65; i++) {
      const x = rand() * w;
      const y = rand() * horizonY * 0.92;
      const r = 0.8 + rand() * 1.8;
      const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 2 + rand() * 8));
      ctx.fillStyle = `rgba(255,255,255,${twinkle})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (weather === 'clouds') {
    for (let i = 0; i < 6; i++) {
      const baseX = rand() * w;
      const cx = ((baseX + t * w * (0.08 + (i % 3) * 0.04)) % (w + 180)) - 90;
      const cy = horizonY * (0.16 + rand() * 0.42);
      const cw = 65 + rand() * 85;
      ctx.fillStyle = hexToRgba('#FFFFFF', blueprint.style === 'blueprint' ? 0.16 : 0.42);
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.5, cw * 0.19, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - cw * 0.24, cy + 4, cw * 0.32, cw * 0.15, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + cw * 0.24, cy + 5, cw * 0.3, cw * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (weather === 'rain') {
    ctx.strokeStyle = hexToRgba('#BAE6FD', 0.55);
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 80; i++) {
      const sx = rand() * w;
      const sy = ((rand() * h + t * h * 2.2) % (h + 40)) - 20;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 6, sy + 18);
      ctx.stroke();
    }
  } else if (weather === 'snow') {
    for (let i = 0; i < 70; i++) {
      const sx = (rand() * w + Math.sin(t * Math.PI * 2 + i) * 26 + w) % w;
      const sy = ((rand() * h + t * h * 0.9) % (h + 20)) - 10;
      const r = 1.5 + rand() * 2.8;
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (weather === 'fireflies' || weather === 'sparkles' || weather === 'petals') {
    const color =
      weather === 'petals' ? '#F9A8D4' : weather === 'fireflies' ? '#FDE047' : palette.accent;
    for (let i = 0; i < 36; i++) {
      const px = (rand() * w + Math.sin(t * Math.PI * 2 + i * 0.9) * 34 + w) % w;
      const py =
        weather === 'petals'
          ? (rand() * h + t * h * 0.65) % h
          : horizonY * 0.4 + rand() * (h - horizonY * 0.45) + Math.cos(t * Math.PI * 2 + i) * 16;
      const alpha = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 2 + i));
      ctx.fillStyle = hexToRgba(color, alpha);
      ctx.beginPath();
      if (weather === 'petals') {
        ctx.ellipse(px, py, 5, 2.6, t * 4 + i, 0, Math.PI * 2);
      } else {
        ctx.arc(px, py, 2.2 + (i % 3), 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawStyleFinishingOverlay(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number
): void {
  const { style, palette } = blueprint;
  ctx.save();
  if (style === 'blueprint') {
    // Technical border & corner ticks
    ctx.strokeStyle = hexToRgba(palette.primary, 0.72);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.fillStyle = hexToRgba(palette.primary, 0.85);
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillText(
      `AXIOM // ${blueprint.aspectRatio} // SEED ${blueprint.seed}`,
      30,
      h - 28
    );
  } else if (style === 'editorial' || style === 'minimalist') {
    // Subtle studio vignette
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.max(w, h) * 0.74);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(9,13,22,0.18)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

function drawLayoutBackdrop(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  horizonY: number,
  t: number
): void {
  const layout = blueprint.layout ?? 'landscape';
  const p = blueprint.palette;

  if (layout === 'underwater') {
    const sea = ctx.createLinearGradient(0, 0, 0, h);
    sea.addColorStop(0, '#0EA5E9');
    sea.addColorStop(0.45, '#0369A1');
    sea.addColorStop(1, '#082F49');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, w, h);
    // Caustic light shafts
    for (let i = 0; i < 6; i++) {
      const rx = w * (0.1 + i * 0.17) + Math.sin(t * Math.PI * 2 + i) * 18;
      const rayGrad = ctx.createLinearGradient(rx, 0, rx - 60, h * 0.8);
      rayGrad.addColorStop(0, 'rgba(186,230,253,0.22)');
      rayGrad.addColorStop(1, 'rgba(186,230,253,0)');
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(rx - 22, 0);
      ctx.lineTo(rx + 28, 0);
      ctx.lineTo(rx - 30, h * 0.85);
      ctx.lineTo(rx - 95, h * 0.85);
      ctx.closePath();
      ctx.fill();
    }
    // Sandy seabed
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.82);
    ctx.quadraticCurveTo(w * 0.35, h * 0.76, w * 0.7, h * 0.84);
    ctx.quadraticCurveTo(w * 0.88, h * 0.88, w, h * 0.8);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    return;
  }

  if (layout === 'interior') {
    // Cozy studio wall
    const wall = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    wall.addColorStop(0, p.skyMid);
    wall.addColorStop(1, p.skyBottom);
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, w, h);
    // Soft sunlit window frame in background
    ctx.fillStyle = hexToRgba(p.horizon, 0.42);
    ctx.fillRect(w * 0.12, h * 0.12, w * 0.24, h * 0.36);
    ctx.strokeStyle = hexToRgba('#FFFFFF', 0.65);
    ctx.lineWidth = 6;
    ctx.strokeRect(w * 0.12, h * 0.12, w * 0.24, h * 0.36);
    // Warm wooden desk surface
    const desk = ctx.createLinearGradient(0, h * 0.68, 0, h);
    desk.addColorStop(0, '#92400E');
    desk.addColorStop(1, '#451A03');
    ctx.fillStyle = desk;
    ctx.fillRect(0, h * 0.68, w, h * 0.32);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, h * 0.68, w, 4);
    return;
  }

  if (layout === 'portrait' || layout === 'abstract') {
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.06, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bg.addColorStop(0, p.horizon);
    bg.addColorStop(0.55, p.skyMid);
    bg.addColorStop(1, p.skyTop);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  drawSkyAndAtmosphere(ctx, blueprint, w, h, horizonY, t);
}

const customSvgImageCache = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * Loads a sanitized custom SVG string into a browser HTMLImageElement (cached per artwork).
 */
export function loadCustomSvgImage(svgMarkup?: string): Promise<HTMLImageElement | null> {
  if (!svgMarkup || typeof window === 'undefined' || typeof Blob === 'undefined') {
    return Promise.resolve(null);
  }
  const cacheKey = `${svgMarkup.length}:${svgMarkup.slice(0, 96)}:${svgMarkup.slice(-64)}`;
  const existing = customSvgImageCache.get(cacheKey);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    try {
      const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });

  if (customSvgImageCache.size > 40) {
    const firstKey = customSvgImageCache.keys().next().value;
    if (firstKey) customSvgImageCache.delete(firstKey);
  }
  customSvgImageCache.set(cacheKey, promise);
  return promise;
}

/**
 * Preloads either a free neural diffusion `rasterImageDataUrl` (preferred) or a bespoke `customSvg`
 * into an HTMLImageElement ready for high-res PNG rendering or 30fps WebM video animation.
 */
export function loadBlueprintArtworkImage(
  blueprint: SceneBlueprint
): Promise<HTMLImageElement | null> {
  if (
    blueprint.rasterImageDataUrl &&
    blueprint.rasterImageDataUrl.startsWith('data:image/') &&
    typeof window !== 'undefined'
  ) {
    const src = blueprint.rasterImageDataUrl;
    const cacheKey = `raster:${src.length}:${src.slice(0, 64)}:${src.slice(-48)}`;
    const existing = customSvgImageCache.get(cacheKey);
    if (existing) return existing;

    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      try {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      } catch {
        resolve(null);
      }
    });

    if (customSvgImageCache.size > 40) {
      const firstKey = customSvgImageCache.keys().next().value;
      if (firstKey) customSvgImageCache.delete(firstKey);
    }
    customSvgImageCache.set(cacheKey, promise);
    return promise;
  }

  if (blueprint.customSvg) {
    return loadCustomSvgImage(blueprint.customSvg);
  }
  return Promise.resolve(null);
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): void {
  const natW = img.naturalWidth || img.width || targetW;
  const natH = img.naturalHeight || img.height || targetH;
  const srcRatio = natW / natH;
  const dstRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = natW;
  let sh = natH;

  if (Math.abs(srcRatio - dstRatio) > 0.01) {
    if (srcRatio > dstRatio) {
      sw = natH * dstRatio;
      sx = (natW - sw) / 2;
    } else {
      sh = natW / dstRatio;
      sy = (natH - sh) / 2;
    }
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

/**
 * Draws a preloaded neural diffusion raster image or bespoke custom SVG artwork onto a 2D Canvas
 * with optional smooth camera motion and atmospheric particles.
 */
export function drawCustomSvgSceneFrame(
  ctx: CanvasRenderingContext2D,
  artworkImage: HTMLImageElement,
  blueprint: SceneBlueprint,
  width: number,
  height: number,
  progress01 = 0,
  animateCamera = false
): void {
  const t = ((progress01 % 1) + 1) % 1;
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (animateCamera) {
    applyCameraTransform(ctx, blueprint, width, height, t);
  }
  drawImageCover(ctx, artworkImage, width, height);

  if (animateCamera) {
    drawWeatherParticles(ctx, blueprint, width, height, height * 0.62, t);
  }
  ctx.restore();

  if (blueprint.style === 'pixel' && !blueprint.rasterImageDataUrl) {
    const pixelScale = Math.max(4, Math.round(width / 160));
    const smallW = Math.max(48, Math.floor(width / pixelScale));
    const smallH = Math.max(48, Math.floor(height / pixelScale));
    const temp = document.createElement('canvas');
    temp.width = smallW;
    temp.height = smallH;
    const tctx = temp.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(ctx.canvas, 0, 0, smallW, smallH);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(temp, 0, 0, smallW, smallH, 0, 0, width, height);
      ctx.restore();
    }
  }
}

/**
 * Renders a single frame of a SceneBlueprint onto a 2D Canvas at normalized progress `t` in [0, 1].
 */
export function drawSceneFrame(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  width: number,
  height: number,
  progress01 = 0
): void {
  const t = ((progress01 % 1) + 1) % 1;
  const horizonY = height * 0.62;
  const layout = blueprint.layout ?? 'landscape';

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Camera motion transform
  applyCameraTransform(ctx, blueprint, width, height, t);

  // 1. Layout-specific backdrop
  drawLayoutBackdrop(ctx, blueprint, width, height, horizonY, t);

  const elements = new Set<SceneElementKind>(blueprint.elements);

  // 2. Sky / outdoor elements (only for landscape or space layouts)
  if (layout === 'landscape' || layout === 'space') {
    if (elements.has('aurora')) drawAurora(ctx, blueprint, width, horizonY, t);
    if (elements.has('rainbow')) drawHeroSubject(ctx, 'rainbow', blueprint, width, height, horizonY, t);
    if (elements.has('sun')) drawCelestialElement(ctx, 'sun', blueprint, width, height, horizonY, t);
    if (elements.has('moon')) drawCelestialElement(ctx, 'moon', blueprint, width, height, horizonY, t);
    if (elements.has('planet')) drawCelestialElement(ctx, 'planet', blueprint, width, height, horizonY, t);
  }

  // 3. Background landforms (only for landscape)
  if (layout === 'landscape') {
    if (elements.has('mountains')) drawMountains(ctx, blueprint, width, horizonY, t);
    if (elements.has('volcano')) drawHeroSubject(ctx, 'volcano', blueprint, width, height, horizonY, t);
    if (elements.has('city')) drawCity(ctx, blueprint, width, horizonY, t);
    if (elements.has('forest')) drawForest(ctx, blueprint, width, horizonY, t);

    // 4. Ocean or Ground plane
    drawOceanAndGround(ctx, blueprint, width, height, horizonY, elements.has('ocean'), t);
    if (elements.has('desert')) drawDesert(ctx, blueprint, width, height, horizonY);
  }

  // 5. Hero & midground subjects
  const heroKinds: SceneElementKind[] = [
    'castle',
    'house',
    'lighthouse',
    'sailboat',
    'rocket',
    'airplane',
    'astronaut',
    'dragon',
    'robot',
    'cat',
    'dog',
    'fish',
    'car',
    'motorcycle',
    'coffee',
    'pizza',
    'guitar',
    'sword',
    'book',
    'campfire',
    'flower',
    'crystal',
    'bird',
    'person',
    'abstract',
  ];
  const centeredHeroSet = new Set<SceneElementKind>([
    'astronaut',
    'dragon',
    'robot',
    'cat',
    'dog',
    'coffee',
    'pizza',
    'guitar',
    'sword',
    'book',
    'flower',
    'crystal',
  ]);
  const activeCenteredHeroes = heroKinds.filter((k) => elements.has(k) && centeredHeroSet.has(k));

  for (const kind of heroKinds) {
    if (!elements.has(kind)) continue;
    const centerIdx = activeCenteredHeroes.indexOf(kind);
    if (centerIdx !== -1 && activeCenteredHeroes.length > 1) {
      const count = activeCenteredHeroes.length;
      const spread = count === 2 ? 0.34 : 0.48;
      const norm = count === 1 ? 0 : centerIdx / (count - 1) - 0.5;
      const shiftX = norm * spread * width;
      const scale = centerIdx === 0 ? 1 : 0.78;
      ctx.save();
      ctx.translate(width * 0.5 + shiftX, height * 0.56);
      ctx.scale(scale, scale);
      ctx.translate(-width * 0.5, -height * 0.56);
      drawHeroSubject(ctx, kind, blueprint, width, height, horizonY, t);
      ctx.restore();
    } else {
      drawHeroSubject(ctx, kind, blueprint, width, height, horizonY, t);
    }
  }

  // 6. Weather & atmospheric particles
  drawWeatherParticles(ctx, blueprint, width, height, horizonY, t);

  ctx.restore();

  // 7. Pixel art crisp mosaic pass
  if (blueprint.style === 'pixel') {
    const pixelScale = Math.max(4, Math.round(width / 160));
    const smallW = Math.max(48, Math.floor(width / pixelScale));
    const smallH = Math.max(48, Math.floor(height / pixelScale));
    const temp = document.createElement('canvas');
    temp.width = smallW;
    temp.height = smallH;
    const tctx = temp.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(ctx.canvas, 0, 0, smallW, smallH);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(temp, 0, 0, smallW, smallH, 0, 0, width, height);
      ctx.restore();
    }
  }

  // 8. Style finishing overlay
  drawStyleFinishingOverlay(ctx, blueprint, width, height);
}

/**
 * Synchronous local PNG renderer (used for immediate local fallback previews).
 */
export function renderBlueprintToPngDataUrl(
  blueprint: SceneBlueprint,
  quality?: MediaQuality
): string {
  const effectiveQuality = quality ?? blueprint.quality ?? 'standard';
  const { width, height } = getDimensionsForAspectRatio(blueprint.aspectRatio, 'image', effectiveQuality);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return '';
  }
  drawSceneFrame(ctx, blueprint, width, height, 0.22);
  return canvas.toDataURL('image/png');
}

/**
 * Async full-resolution PNG renderer that renders bespoke Cloud customSvg artwork onto Canvas
 * at HD / Full HD / 2K Ultra resolution, or falls back cleanly to the upgraded local engine.
 */
export async function renderBlueprintToPngDataUrlAsync(
  blueprint: SceneBlueprint,
  quality?: MediaQuality
): Promise<string> {
  const effectiveQuality = quality ?? blueprint.quality ?? 'standard';
  const { width, height } = getDimensionsForAspectRatio(blueprint.aspectRatio, 'image', effectiveQuality);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const artworkImg = await loadBlueprintArtworkImage(blueprint);
  if (artworkImg) {
    drawCustomSvgSceneFrame(ctx, artworkImg, blueprint, width, height, 0.22, false);
    return canvas.toDataURL('image/png');
  }

  drawSceneFrame(ctx, blueprint, width, height, 0.22);
  return canvas.toDataURL('image/png');
}

/**
 * Renders a crisp lightweight JPEG thumbnail (max 720px) for fast SQLite library persistence.
 */
export function renderBlueprintToThumbnailDataUrl(blueprint: SceneBlueprint): string {
  const base = getDimensionsForAspectRatio(blueprint.aspectRatio, 'image', 'standard');
  const scale = Math.min(1, 720 / Math.max(base.width, base.height));
  const width = Math.max(240, Math.round((base.width * scale) / 2) * 2);
  const height = Math.max(240, Math.round((base.height * scale) / 2) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return '';
  }
  drawSceneFrame(ctx, blueprint, width, height, 0.22);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Async lightweight thumbnail renderer supporting neural diffusion images and bespoke customSvg artwork.
 */
export async function renderBlueprintToThumbnailDataUrlAsync(blueprint: SceneBlueprint): Promise<string> {
  const base = getDimensionsForAspectRatio(blueprint.aspectRatio, 'image', 'standard');
  const scale = Math.min(1, 720 / Math.max(base.width, base.height));
  const width = Math.max(240, Math.round((base.width * scale) / 2) * 2);
  const height = Math.max(240, Math.round((base.height * scale) / 2) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const artworkImg = await loadBlueprintArtworkImage(blueprint);
  if (artworkImg) {
    drawCustomSvgSceneFrame(ctx, artworkImg, blueprint, width, height, 0.22, false);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  drawSceneFrame(ctx, blueprint, width, height, 0.22);
  return canvas.toDataURL('image/jpeg', 0.88);
}

function pickSupportedWebmMimeType(): string | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return null;
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return null;
}

function createAmbientAudioTrack(durationSec: number): {
  stream: MediaStream | null;
  cleanup: () => void;
} {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return { stream: null, cleanup: () => {} };
    const audioCtx = new AudioCtx();
    const dest = audioCtx.createMediaStreamDestination();
    const master = audioCtx.createGain();
    master.gain.setValueAtTime(0.001, audioCtx.currentTime);
    master.gain.exponentialRampToValueAtTime(0.06, audioCtx.currentTime + 0.6);
    master.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + Math.max(1.2, durationSec - 0.2));
    master.connect(dest);

    const freqs = [220, 277.18, 329.63]; // Gentle A-major ambient pad
    const oscs = freqs.map((f) => {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, audioCtx.currentTime);
      osc.connect(master);
      osc.start();
      return osc;
    });

    return {
      stream: dest.stream,
      cleanup: () => {
        oscs.forEach((o) => {
          try {
            o.stop();
          } catch {
            // ignore
          }
        });
        audioCtx.close().catch(() => {});
      },
    };
  } catch {
    return { stream: null, cleanup: () => {} };
  }
}

/**
 * Records a smooth 30fps animated SceneBlueprint directly in the browser to a downloadable WebM clip.
 * Gracefully falls back with `blobUrl: null` if MediaRecorder is unavailable so the UI plays live Canvas animation.
 */
export async function recordBlueprintToWebmVideo(
  blueprint: SceneBlueprint,
  onProgress?: (percent: number) => void,
  options?: { quality?: MediaQuality; signal?: AbortSignal }
): Promise<EncodedWebmResult> {
  const durationSec = normalizeVideoDuration(blueprint.durationSec, 5);
  const effectiveQuality = options?.quality ?? blueprint.quality ?? 'standard';
  const { width, height } = getDimensionsForAspectRatio(blueprint.aspectRatio, 'video', effectiveQuality);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      blobUrl: null,
      blob: null,
      mimeType: null,
      posterDataUrl: '',
      durationSec,
      width,
      height,
    };
  }

  // Preload multi-shot storyboard frames (preferred) or single raster/SVG artwork
  const storyboardShots = await preloadStoryboardShots(blueprint.videoFrames);
  const artworkImg = storyboardShots.length === 0 ? await loadBlueprintArtworkImage(blueprint) : null;

  const drawVideoAt = (progress01: number) => {
    if (storyboardShots.length > 0) {
      drawMultiShotStoryboardFrame(ctx, storyboardShots, blueprint, width, height, progress01);
    } else if (artworkImg) {
      drawSingleImageKineticFrame(ctx, artworkImg, blueprint, width, height, progress01);
    } else {
      drawSceneFrame(ctx, blueprint, width, height, progress01);
    }
  };

  // Render poster frame first
  drawVideoAt(0.15);
  const posterDataUrl = canvas.toDataURL('image/png');

  const mimeType = pickSupportedWebmMimeType();
  const canCapture = typeof canvas.captureStream === 'function';
  if (!mimeType || !canCapture) {
    onProgress?.(100);
    return {
      blobUrl: null,
      blob: null,
      mimeType: null,
      posterDataUrl,
      durationSec,
      width,
      height,
    };
  }

  const videoStream = canvas.captureStream(30);
  const audioSetup = blueprint.ambientAudio
    ? createAmbientAudioTrack(durationSec)
    : { stream: null, cleanup: () => {} };

  const combinedStream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...(audioSetup.stream ? audioSetup.stream.getAudioTracks() : []),
  ]);

  return new Promise<EncodedWebmResult>((resolve) => {
    const chunks: BlobPart[] = [];
    let recorder: MediaRecorder;
    try {
      const videoBitsPerSecond =
        effectiveQuality === 'ultra' ? 6_000_000 : effectiveQuality === 'hd' ? 4_000_000 : 2_600_000;
      recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond,
      });
    } catch {
      audioSetup.cleanup();
      onProgress?.(100);
      resolve({
        blobUrl: null,
        blob: null,
        mimeType: null,
        posterDataUrl,
        durationSec,
        width,
        height,
      });
      return;
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const durationMs = durationSec * 1000;
    const startPerf = performance.now();
    let stopped = false;

    const finishRecording = () => {
      if (stopped) return;
      stopped = true;
      options?.signal?.removeEventListener('abort', finishRecording);
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
    };

    if (options?.signal) {
      if (options.signal.aborted) {
        finishRecording();
      } else {
        options.signal.addEventListener('abort', finishRecording, { once: true });
      }
    }

    recorder.onstop = () => {
      audioSetup.cleanup();
      videoStream.getTracks().forEach((tr) => tr.stop());
      onProgress?.(100);
      if (chunks.length === 0) {
        resolve({
          blobUrl: null,
          blob: null,
          mimeType: null,
          posterDataUrl,
          durationSec,
          width,
          height,
        });
        return;
      }
      const blob = new Blob(chunks, { type: mimeType.split(';')[0] || 'video/webm' });
      const blobUrl = URL.createObjectURL(blob);
      resolve({
        blobUrl,
        blob,
        mimeType: blob.type || 'video/webm',
        posterDataUrl,
        durationSec,
        width,
        height,
      });
    };

    recorder.onerror = () => {
      audioSetup.cleanup();
      videoStream.getTracks().forEach((tr) => tr.stop());
      onProgress?.(100);
      resolve({
        blobUrl: null,
        blob: null,
        mimeType: null,
        posterDataUrl,
        durationSec,
        width,
        height,
      });
    };

    recorder.start(250);

    const stepFrame = () => {
      if (stopped) return;
      const elapsed = performance.now() - startPerf;
      const progress = clamp(elapsed / durationMs, 0, 1);
      drawVideoAt(progress);
      onProgress?.(Math.min(99, Math.round(progress * 100)));

      if (elapsed >= durationMs) {
        finishRecording();
        return;
      }
      requestAnimationFrame(stepFrame);
    };

    requestAnimationFrame(stepFrame);
  });
}
