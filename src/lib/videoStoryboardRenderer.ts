import type {
  SceneBlueprint,
  StoryboardCameraMove,
  StoryboardTransitionKind,
  VideoStoryboardFrame,
} from '../types';
import { createSeededRandom } from '../shared/mediaEngine';
import { resolveStoryboardFrameState } from '../shared/videoStoryboard';

export interface LoadedStoryboardShot {
  frame: VideoStoryboardFrame;
  image: HTMLImageElement;
}

const imageLoadCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadDataUrlImage(dataUrl?: string): Promise<HTMLImageElement | null> {
  if (!dataUrl || typeof window === 'undefined' || !dataUrl.startsWith('data:image/')) {
    return Promise.resolve(null);
  }
  const key = `${dataUrl.length}:${dataUrl.slice(0, 64)}:${dataUrl.slice(-48)}`;
  const existing = imageLoadCache.get(key);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });

  if (imageLoadCache.size > 48) {
    const first = imageLoadCache.keys().next().value;
    if (first) imageLoadCache.delete(first);
  }
  imageLoadCache.set(key, promise);
  return promise;
}

export async function preloadStoryboardShots(
  frames?: VideoStoryboardFrame[]
): Promise<LoadedStoryboardShot[]> {
  if (!frames || frames.length === 0) return [];
  const results = await Promise.all(
    frames.map(async (frame) => {
      const image = await loadDataUrlImage(frame.imageDataUrl);
      if (!image) return null;
      return { frame, image } satisfies LoadedStoryboardShot;
    })
  );
  return results.filter((entry): entry is LoadedStoryboardShot => entry !== null);
}

function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function drawCoverWithCameraMove(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  move: StoryboardCameraMove,
  localT: number,
  alpha = 1,
  extraOffsetX = 0
): void {
  const e = easeInOutSine(localT);
  let scale = 1.12;
  let tx = 0;
  let ty = 0;
  let rot = 0;

  switch (move) {
    case 'pan-right':
      scale = 1.16;
      tx = -w * 0.055 * (1 - 2 * e);
      ty = -h * 0.01 * Math.sin(e * Math.PI);
      break;
    case 'pan-left':
      scale = 1.16;
      tx = w * 0.055 * (1 - 2 * e);
      ty = h * 0.01 * Math.sin(e * Math.PI);
      break;
    case 'dolly-in':
      scale = 1.04 + 0.16 * e;
      ty = -h * 0.025 * e;
      break;
    case 'zoom-out':
      scale = 1.2 - 0.15 * e;
      ty = h * 0.02 * (1 - e);
      break;
    case 'tilt-up':
      scale = 1.17;
      ty = h * 0.055 * (1 - 2 * e);
      break;
    case 'orbit':
    default:
      scale = 1.14 + 0.04 * Math.sin(e * Math.PI);
      tx = Math.sin(e * Math.PI * 2) * w * 0.028;
      ty = Math.cos(e * Math.PI * 2) * h * 0.018;
      rot = Math.sin(e * Math.PI * 2) * 0.014;
      break;
  }

  const natW = img.naturalWidth || img.width || w;
  const natH = img.naturalHeight || img.height || h;
  const srcRatio = natW / natH;
  const dstRatio = w / h;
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

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(w / 2 + tx + extraOffsetX, h / 2 + ty);
  if (rot !== 0) ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function drawAtmosphericLightingAndBokeh(
  ctx: CanvasRenderingContext2D,
  blueprint: SceneBlueprint,
  w: number,
  h: number,
  t: number
): void {
  const rand = createSeededRandom(blueprint.seed + 901);

  // Moving volumetric light beam sweep
  ctx.save();
  const beamX = w * (0.1 + 0.8 * ((t * 1.1) % 1));
  const beamGrad = ctx.createLinearGradient(beamX - w * 0.25, 0, beamX + w * 0.25, h);
  beamGrad.addColorStop(0, 'rgba(255, 248, 220, 0)');
  beamGrad.addColorStop(0.5, blueprint.timeOfDay === 'neon' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(255, 244, 214, 0.13)');
  beamGrad.addColorStop(1, 'rgba(255, 248, 220, 0)');
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = beamGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft depth bokeh orbs drifting independently for Parallax feel
  const orbCount = 14;
  for (let i = 0; i < orbCount; i++) {
    const baseX = rand();
    const baseY = rand();
    const speed = 0.2 + rand() * 0.55;
    const radius = Math.max(8, Math.min(w, h) * (0.015 + rand() * 0.04));
    const x = ((baseX + t * speed * (i % 2 === 0 ? 0.18 : -0.14) + 1) % 1) * w;
    const y = ((baseY - t * speed * 0.12 + 1) % 1) * h;
    const pulse = 0.55 + 0.45 * Math.sin(t * Math.PI * 2 * (1 + (i % 3)) + i * 1.7);
    const orb = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const col = i % 3 === 0 ? '255, 241, 198' : i % 3 === 1 ? '186, 230, 253' : '255, 255, 255';
    orb.addColorStop(0, `rgba(${col}, ${(0.16 * pulse).toFixed(3)})`);
    orb.addColorStop(1, `rgba(${col}, 0)`);
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Gentle vignette & cinema contrast arc
  ctx.save();
  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(7,10,18,0.28)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawTransitionOverlay(
  ctx: CanvasRenderingContext2D,
  kind: StoryboardTransitionKind,
  blend01: number,
  w: number,
  h: number
): void {
  const peak = Math.sin(blend01 * Math.PI);
  if (peak < 0.02) return;

  ctx.save();
  if (kind === 'light-flash') {
    const grad = ctx.createRadialGradient(w * (0.2 + 0.6 * blend01), h * 0.45, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
    grad.addColorStop(0, `rgba(255, 247, 214, ${(peak * 0.58).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(251, 191, 36, ${(peak * 0.24).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else if (kind === 'whip-left' || kind === 'whip-right') {
    ctx.strokeStyle = `rgba(255, 255, 255, ${(peak * 0.22).toFixed(3)})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const y = (h / 18) * i + ((i * 37) % 19);
      const len = w * (0.18 + 0.25 * peak);
      const x = ((i * 0.17 + blend01 * 1.4) % 1.2) * w - len * 0.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Renders a genuine multi-shot animated storyboard film onto a 2D Canvas.
 * Cycles through distinct generated AI keyframes with independent camera choreography,
 * whip-pan/light-flash/crossfade transitions, volumetric light sweeps, and depth bokeh.
 */
export function drawMultiShotStoryboardFrame(
  ctx: CanvasRenderingContext2D,
  shots: LoadedStoryboardShot[],
  blueprint: SceneBlueprint,
  width: number,
  height: number,
  progress01: number
): void {
  if (shots.length === 0) return;

  const t = ((progress01 % 1) + 1) % 1;
  ctx.clearRect(0, 0, width, height);

  if (shots.length === 1) {
    drawSingleImageKineticFrame(ctx, shots[0].image, blueprint, width, height, t);
    return;
  }

  const frames = shots.map((s) => s.frame);
  const state = resolveStoryboardFrameState(frames, t, 0.24);
  const activeShot = shots[state.activeIndex];
  const prevShot = state.previousIndex !== null ? shots[state.previousIndex] : null;

  if (prevShot && state.transitionAlpha < 1) {
    const b = state.transitionAlpha;
    if (state.transitionType === 'whip-left') {
      drawCoverWithCameraMove(ctx, prevShot.image, width, height, prevShot.frame.cameraMotion, state.previousLocalProgress, 1, -width * 0.65 * b);
      drawCoverWithCameraMove(ctx, activeShot.image, width, height, activeShot.frame.cameraMotion, state.localProgress, 1, width * 0.65 * (1 - b));
    } else if (state.transitionType === 'whip-right') {
      drawCoverWithCameraMove(ctx, prevShot.image, width, height, prevShot.frame.cameraMotion, state.previousLocalProgress, 1, width * 0.65 * b);
      drawCoverWithCameraMove(ctx, activeShot.image, width, height, activeShot.frame.cameraMotion, state.localProgress, 1, -width * 0.65 * (1 - b));
    } else {
      drawCoverWithCameraMove(ctx, prevShot.image, width, height, prevShot.frame.cameraMotion, state.previousLocalProgress, 1);
      drawCoverWithCameraMove(ctx, activeShot.image, width, height, activeShot.frame.cameraMotion, state.localProgress, b);
    }
    drawTransitionOverlay(ctx, state.transitionType, b, width, height);
  } else {
    drawCoverWithCameraMove(ctx, activeShot.image, width, height, activeShot.frame.cameraMotion, state.localProgress, 1);
  }

  drawAtmosphericLightingAndBokeh(ctx, blueprint, width, height, t);
}

/**
 * Virtual 3-beat cinematic cut renderer when only 1 raster image is available (e.g. "Animate to Video" on a single image).
 * Uses distinct crop windows, directional camera moves, light-flash transitions, and depth bokeh instead of a flat single zoom.
 */
export function drawSingleImageKineticFrame(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  blueprint: SceneBlueprint,
  width: number,
  height: number,
  progress01: number
): void {
  const t = ((progress01 % 1) + 1) % 1;
  ctx.clearRect(0, 0, width, height);

  const virtualShots: VideoStoryboardFrame[] = [
    { index: 0, label: 'Wide', promptHint: '', cameraMotion: 'pan-right', transition: 'crossfade', seed: blueprint.seed, start01: 0, end01: 0.333 },
    { index: 1, label: 'Detail', promptHint: '', cameraMotion: 'dolly-in', transition: 'light-flash', seed: blueprint.seed + 1, start01: 0.333, end01: 0.666 },
    { index: 2, label: 'Reveal', promptHint: '', cameraMotion: 'orbit', transition: 'crossfade', seed: blueprint.seed + 2, start01: 0.666, end01: 1 },
  ];

  const state = resolveStoryboardFrameState(virtualShots, t, 0.22);
  const activeMove = virtualShots[state.activeIndex].cameraMotion;
  const prevMove = state.previousIndex !== null ? virtualShots[state.previousIndex].cameraMotion : null;

  if (prevMove && state.transitionAlpha < 1) {
    drawCoverWithCameraMove(ctx, img, width, height, prevMove, state.previousLocalProgress, 1);
    drawCoverWithCameraMove(ctx, img, width, height, activeMove, state.localProgress, state.transitionAlpha);
    drawTransitionOverlay(ctx, state.transitionType, state.transitionAlpha, width, height);
  } else {
    drawCoverWithCameraMove(ctx, img, width, height, activeMove, state.localProgress, 1);
  }

  drawAtmosphericLightingAndBokeh(ctx, blueprint, width, height, t);
}
