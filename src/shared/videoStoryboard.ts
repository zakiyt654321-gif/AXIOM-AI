import type {
  MediaArtStyle,
  MediaAspectRatio,
  StoryboardCameraMove,
  StoryboardTransitionKind,
  VideoStoryboardFrame,
} from '../types';
import { hashPromptSeed, normalizeVideoDuration } from './mediaEngine';

export interface StoryboardShotTemplate {
  label: string;
  promptHint: string;
  cameraMotion: StoryboardCameraMove;
  transition: StoryboardTransitionKind;
}

const ACTION_PROMPT_REGEX =
  /\b(walking|walk|walks|strolling|stroll|striding|stride|running|run|runs|jogging|jog|sprinting|hiking|marching|dancing|jumping|leaping|climbing|cycling|biking|riding|swimming|flying|driving|skating|wandering|stepping|crossing)\b/i;

const HUMAN_PROMPT_REGEX =
  /\b(human|person|people|woman|women|man|men|girl|boy|gentleman|lady|walker|runner|hiker|pedestrian|child|kid|character|figure|hero|warrior|knight|samurai|astronaut|soldier|dancer)\b/i;

const HAS_CLOTHING_OR_GENRE_REGEX =
  /\b(suit|tuxedo|dress|gown|armor|armour|knight|samurai|wizard|witch|cyberpunk|futuristic|sci-?fi|space|astronaut|medieval|fantasy|pirate|ninja|hoodie|coat|jacket|shirt|jeans|shorts|uniform|kimono|robe|sari|kurta|cape|soldier|cowboy|detective|doctor|chef)\b/i;

const ACTION_SHOT_TEMPLATES: StoryboardShotTemplate[] = [
  {
    label: 'Start Stride',
    promptHint:
      'full-body wide side-profile tracking shot, entire body visible from head to shoes on the ground, beginning a natural stride across the scene',
    cameraMotion: 'pan-right',
    transition: 'crossfade',
  },
  {
    label: 'Mid-Stride',
    promptHint:
      'full-body three-quarter candid follow shot, entire figure head-to-toe actively in mid-stride motion, swinging arms and moving legs, consistent clothing and background',
    cameraMotion: 'dolly-in',
    transition: 'whip-left',
  },
  {
    label: 'Approaching',
    promptHint:
      'full-body low-angle forward cinematic shot, same person walking forward toward camera, complete legs and feet clearly visible, consistent clothing and lighting',
    cameraMotion: 'orbit',
    transition: 'crossfade',
  },
  {
    label: 'Moving Away',
    promptHint:
      'full-body rear three-quarter wide shot continuing forward down the path, consistent clothing, setting, and natural daylight',
    cameraMotion: 'zoom-out',
    transition: 'crossfade',
  },
];

export function isActionStoryboardPrompt(prompt: string): boolean {
  return ACTION_PROMPT_REGEX.test(prompt);
}

export function buildStoryboardConsistencyAnchor(prompt: string): string {
  const clean = prompt.trim();
  if (!HUMAN_PROMPT_REGEX.test(clean) && !ACTION_PROMPT_REGEX.test(clean)) {
    return 'consistent subject, palette, lighting, and environment across shots';
  }
  if (HAS_CLOTHING_OR_GENRE_REGEX.test(clean)) {
    return 'same subject, exact same outfit and appearance, consistent realistic setting and lighting across shots';
  }
  if (/\b(woman|women|girl|lady)\b/i.test(clean)) {
    return 'same woman wearing a simple modern casual jacket, dark pants, and walking shoes, consistent contemporary urban sidewalk and natural daylight';
  }
  if (/\b(man|men|boy|gentleman)\b/i.test(clean)) {
    return 'same man wearing a simple modern dark casual jacket, dark trousers, and sneakers, consistent contemporary city sidewalk and natural daylight';
  }
  return 'same person wearing modern casual jacket, dark pants, and walking shoes, consistent realistic setting and natural daylight';
}

const SHOT_TEMPLATES: StoryboardShotTemplate[] = [
  {
    label: 'Establishing',
    promptHint:
      'wide establishing cinematic shot, full environment visible, atmospheric depth, opening beat of the scene',
    cameraMotion: 'pan-right',
    transition: 'crossfade',
  },
  {
    label: 'Action',
    promptHint:
      'dynamic mid-shot capturing active movement and kinetic energy, shifted camera angle, dramatic side lighting',
    cameraMotion: 'dolly-in',
    transition: 'whip-left',
  },
  {
    label: 'Close-Up',
    promptHint:
      'expressive close-up focus on hero subject in motion, rich rim lighting, shallow depth of field, emotional climax moment',
    cameraMotion: 'orbit',
    transition: 'light-flash',
  },
  {
    label: 'Finale',
    promptHint:
      'sweeping elevated wide hero angle, radiant golden-hour or luminous atmospheric glow, resolved cinematic ending frame',
    cameraMotion: 'zoom-out',
    transition: 'crossfade',
  },
  {
    label: 'Side Track',
    promptHint:
      'low-angle lateral tracking perspective, crisp foreground silhouettes moving past, high contrast motion atmosphere',
    cameraMotion: 'pan-left',
    transition: 'whip-right',
  },
  {
    label: 'Rise Reveal',
    promptHint:
      'soaring crane tilt-up reveal looking toward the glowing sky and horizon, expansive cinematic vista',
    cameraMotion: 'tilt-up',
    transition: 'crossfade',
  },
];

export function clampStoryboardFrameCount(raw?: number | string | null, fallback = 3): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(2, Math.min(4, Math.round(n)));
}

/**
 * Generates an ordered list of distinct cinematic storyboard shots covering [0, 1] of the video timeline.
 * Each shot receives a deterministic unique seed, camera choreography, transition style, and pose/angle cue
 * so free neural image generators produce varied animated beats instead of a single zoomed frame.
 */
export function buildVideoStoryboardFrames(params: {
  prompt: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  seed?: number;
  durationSec?: number;
  frameCount?: number;
}): VideoStoryboardFrame[] {
  const baseSeed =
    typeof params.seed === 'number' && Number.isFinite(params.seed) && params.seed > 0
      ? Math.round(params.seed)
      : hashPromptSeed(`${params.prompt}|${params.style}|${params.aspectRatio}|video`);
  const durationSec = normalizeVideoDuration(params.durationSec, 5);
  const count = clampStoryboardFrameCount(params.frameCount, durationSec >= 10 ? 4 : 3);
  const isAction = isActionStoryboardPrompt(params.prompt);
  const consistencyAnchor = buildStoryboardConsistencyAnchor(params.prompt);
  const pool = isAction ? ACTION_SHOT_TEMPLATES : SHOT_TEMPLATES;

  const selectedTemplates =
    count === 2
      ? [pool[0], pool[1]]
      : count === 3
      ? [pool[0], pool[1], pool[isAction ? 2 : 3]]
      : [pool[0], pool[1], pool[2], pool[3]];

  const span = 1 / count;
  return selectedTemplates.map((tpl, index) => ({
    index,
    label: tpl.label,
    promptHint: `${tpl.promptHint}, ${consistencyAnchor}`,
    cameraMotion: tpl.cameraMotion,
    transition: tpl.transition,
    seed: ((baseSeed + index * (isAction ? 17 : 104729)) % 900_000) + 100_000,
    start01: Number((index * span).toFixed(4)),
    end01: Number(((index + 1) * span).toFixed(4)),
  }));
}

export interface ResolvedStoryboardFrameState {
  activeIndex: number;
  previousIndex: number | null;
  localProgress: number;
  previousLocalProgress: number;
  /** 0 = fully previous shot, 1 = fully active shot */
  transitionAlpha: number;
  transitionType: StoryboardTransitionKind;
  activeLabel: string;
}

function easeInOutSine(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * clamped) - 1) / 2;
}

/**
 * Resolves which storyboard frame(s) and transition blend should render at normalized timeline progress [0, 1].
 */
export function resolveStoryboardFrameState(
  frames: VideoStoryboardFrame[],
  progress01: number,
  transitionFraction = 0.24
): ResolvedStoryboardFrameState {
  const count = frames.length;
  if (count === 0) {
    return {
      activeIndex: 0,
      previousIndex: null,
      localProgress: 0,
      previousLocalProgress: 0,
      transitionAlpha: 1,
      transitionType: 'crossfade',
      activeLabel: 'Scene',
    };
  }
  if (count === 1) {
    const t = ((progress01 % 1) + 1) % 1;
    return {
      activeIndex: 0,
      previousIndex: null,
      localProgress: t,
      previousLocalProgress: t,
      transitionAlpha: 1,
      transitionType: frames[0].transition,
      activeLabel: frames[0].label,
    };
  }

  const t = Math.max(0, Math.min(0.999999, ((progress01 % 1) + 1) % 1));
  const shotSpan = 1 / count;
  const activeIndex = Math.min(count - 1, Math.floor(t * count));
  const localProgress = Math.max(0, Math.min(1, (t - activeIndex * shotSpan) / shotSpan));
  const safeTransitionFrac = Math.max(0.05, Math.min(0.45, transitionFraction));

  if (localProgress < safeTransitionFrac) {
    const previousIndex = activeIndex === 0 ? count - 1 : activeIndex - 1;
    const rawBlend = localProgress / safeTransitionFrac;
    return {
      activeIndex,
      previousIndex,
      localProgress,
      previousLocalProgress: Math.min(1, 0.85 + rawBlend * 0.15),
      transitionAlpha: easeInOutSine(rawBlend),
      transitionType: frames[activeIndex].transition,
      activeLabel: frames[activeIndex].label,
    };
  }

  return {
    activeIndex,
    previousIndex: null,
    localProgress,
    previousLocalProgress: 1,
    transitionAlpha: 1,
    transitionType: frames[activeIndex].transition,
    activeLabel: frames[activeIndex].label,
  };
}
