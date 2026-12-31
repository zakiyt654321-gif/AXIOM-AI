import type {
  CameraMotionKind,
  MediaArtStyle,
  MediaAspectRatio,
  MediaQuality,
  SceneBlueprint,
  SceneElementKind,
  SceneLayoutKind,
  SceneWeather,
} from '../types';

export const MIN_VIDEO_DURATION_SEC = 1;
export const MAX_VIDEO_DURATION_SEC = 120;

export function normalizeVideoDuration(raw?: number | string | null, fallback = 5): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(MIN_VIDEO_DURATION_SEC, Math.min(MAX_VIDEO_DURATION_SEC, Math.round(n)));
}

export function normalizeMediaQuality(raw?: string | null): MediaQuality {
  const q = (raw || '').toLowerCase().trim();
  if (q === 'ultra' || q === '2k' || q === '4k' || q === 'high') return 'ultra';
  if (q === 'hd' || q === '1080p' || q === 'fhd' || q === 'fullhd' || q === 'full-hd') return 'hd';
  return 'standard';
}

export const MEDIA_STYLE_LIST: Array<{
  id: MediaArtStyle;
  label: string;
  description: string;
}> = [
  { id: 'editorial', label: 'Editorial', description: 'Crisp layered poster illustration with rich shading' },
  { id: 'minimalist', label: 'Minimalist', description: 'Clean geometric shapes and calm balanced tones' },
  { id: 'watercolor', label: 'Watercolor', description: 'Soft translucent washes and organic paper texture' },
  { id: 'pixel', label: 'Pixel Art', description: 'Retro crisp-grid pixel scene with dithering highlights' },
  { id: 'synthwave', label: 'Synthwave', description: 'Retro-futuristic horizon grid with luminous dusk sky' },
  { id: 'blueprint', label: 'Blueprint', description: 'Precision architectural drafting lines on cobalt paper' },
];

export const MEDIA_ASPECT_RATIOS: MediaAspectRatio[] = ['16:9', '1:1', '4:3', '9:16'];

export function hashPromptSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 900_000) + 100_000;
}

export function createSeededRandom(seed: number): () => number {
  let a = (seed >>> 0) || 1337;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getDimensionsForAspectRatio(
  aspectRatio: MediaAspectRatio,
  mode: 'image' | 'video' = 'image',
  quality: MediaQuality = 'standard'
): { width: number; height: number } {
  if (mode === 'video') {
    const scale = quality === 'ultra' ? 2 : quality === 'hd' ? 4 / 3 : 1;
    const base =
      aspectRatio === '1:1'
        ? { width: 720, height: 720 }
        : aspectRatio === '4:3'
        ? { width: 800, height: 600 }
        : aspectRatio === '9:16'
        ? { width: 540, height: 960 }
        : { width: 960, height: 540 };
    return {
      width: Math.round((base.width * scale) / 2) * 2,
      height: Math.round((base.height * scale) / 2) * 2,
    };
  }

  const scale = quality === 'ultra' ? 2 : quality === 'hd' ? 1.5 : 1;
  const base =
    aspectRatio === '1:1'
      ? { width: 1024, height: 1024 }
      : aspectRatio === '4:3'
      ? { width: 1024, height: 768 }
      : aspectRatio === '9:16'
      ? { width: 720, height: 1280 }
      : { width: 1280, height: 720 };
  return {
    width: Math.round((base.width * scale) / 2) * 2,
    height: Math.round((base.height * scale) / 2) * 2,
  };
}

export function normalizeArtStyle(raw?: string | null): MediaArtStyle {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'minimalist' || s === 'minimal' || s === 'vector') return 'minimalist';
  if (s === 'watercolor' || s === 'painting' || s === 'wash') return 'watercolor';
  if (s === 'pixel' || s === 'pixel-art' || s === 'pixelart' || s === 'retro') return 'pixel';
  if (s === 'synthwave' || s === 'cyberpunk' || s === 'neon' || s === 'vaporwave') return 'synthwave';
  if (s === 'blueprint' || s === 'technical' || s === 'architectural' || s === 'schematic') return 'blueprint';
  return 'editorial';
}

export function normalizeAspectRatio(raw?: string | null): MediaAspectRatio {
  if (raw === '1:1' || raw === '4:3' || raw === '9:16' || raw === '16:9') return raw;
  return '16:9';
}

function inferStyleFromPrompt(lower: string, explicit?: MediaArtStyle): MediaArtStyle {
  if (explicit) return explicit;
  if (/\b(pixel|8-bit|8bit|16-bit|retro game)\b/.test(lower)) return 'pixel';
  if (/\b(watercolor|watercolour|pastel|gouache|brushstroke|ink wash)\b/.test(lower)) return 'watercolor';
  if (/\b(synthwave|cyberpunk|neon|vaporwave|outrun|futuristic grid)\b/.test(lower)) return 'synthwave';
  if (/\b(blueprint|schematic|technical drawing|architectural plan|wireframe)\b/.test(lower)) return 'blueprint';
  if (/\b(minimal|minimalist|flat vector|bauhaus|geometric)\b/.test(lower)) return 'minimalist';
  return 'editorial';
}

function inferTimeOfDay(lower: string, style: MediaArtStyle): SceneBlueprint['timeOfDay'] {
  if (style === 'synthwave') return 'neon';
  if (/\b(space|galaxy|nebula|cosmos|planet|orbit|astronaut|rocket|universe)\b/.test(lower)) return 'space';
  if (/\b(night|midnight|moon|moonlight|starry|stars|aurora|dark sky|campfire)\b/.test(lower)) return 'night';
  if (/\b(sunset|dusk|twilight|golden hour|evening|sundown)\b/.test(lower)) return 'sunset';
  if (/\b(sunrise|dawn|morning|misty morning)\b/.test(lower)) return 'dawn';
  if (/\b(neon|cyberpunk)\b/.test(lower)) return 'neon';
  return 'day';
}

function selectPalette(
  style: MediaArtStyle,
  timeOfDay: SceneBlueprint['timeOfDay'],
  lower: string
): SceneBlueprint['palette'] {
  if (style === 'blueprint') {
    return {
      skyTop: '#0B2545',
      skyMid: '#133C73',
      skyBottom: '#1B4F91',
      horizon: '#60A5FA',
      primary: '#E0F2FE',
      secondary: '#93C5FD',
      accent: '#F8FAFC',
      ground: '#0E2E57',
      ink: '#DBEAFE',
    };
  }
  if (style === 'synthwave' || timeOfDay === 'neon') {
    return {
      skyTop: '#0F0728',
      skyMid: '#3B0F5C',
      skyBottom: '#B5179E',
      horizon: '#FF6B9D',
      primary: '#F72585',
      secondary: '#4CC9F0',
      accent: '#FFD166',
      ground: '#160B35',
      ink: '#F8FAFC',
    };
  }
  if (timeOfDay === 'space') {
    return {
      skyTop: '#040714',
      skyMid: '#0D1B3E',
      skyBottom: '#1B2A59',
      horizon: '#6366F1',
      primary: '#38BDF8',
      secondary: '#A78BFA',
      accent: '#FDE047',
      ground: '#090F24',
      ink: '#F8FAFC',
    };
  }
  if (timeOfDay === 'night') {
    return {
      skyTop: '#091124',
      skyMid: '#132245',
      skyBottom: '#233B6E',
      horizon: '#476A9F',
      primary: '#1E293B',
      secondary: '#334155',
      accent: '#FDE68A',
      ground: '#0B1324',
      ink: '#F1F5F9',
    };
  }
  if (timeOfDay === 'sunset') {
    return {
      skyTop: '#1E2952',
      skyMid: '#B94E48',
      skyBottom: '#F59E56',
      horizon: '#FDE08D',
      primary: '#4A2545',
      secondary: '#7A3B54',
      accent: '#FDBA74',
      ground: '#24142C',
      ink: '#FFF7ED',
    };
  }
  if (timeOfDay === 'dawn') {
    return {
      skyTop: '#5B76A8',
      skyMid: '#C792A4',
      skyBottom: '#F8D4B4',
      horizon: '#FFF1E0',
      primary: '#475569',
      secondary: '#64748B',
      accent: '#FB923C',
      ground: '#334155',
      ink: '#0F172A',
    };
  }

  // Color keyword tuning for daytime / watercolor / minimalist / editorial
  if (/\b(emerald|jade|forest|jungle|botanical|green)\b/.test(lower)) {
    return {
      skyTop: '#CFE8F3',
      skyMid: '#E8F4F8',
      skyBottom: '#F7FAF5',
      horizon: '#A7F3D0',
      primary: '#14532D',
      secondary: '#166534',
      accent: '#D97706',
      ground: '#164E3B',
      ink: '#0F172A',
    };
  }
  if (/\b(desert|sahara|dunes|canyon|amber|gold)\b/.test(lower)) {
    return {
      skyTop: '#38BDF8',
      skyMid: '#BAE6FD',
      skyBottom: '#FEF3C7',
      horizon: '#FDE68A',
      primary: '#B45309',
      secondary: '#D97706',
      accent: '#EA580C',
      ground: '#92400E',
      ink: '#0F172A',
    };
  }
  if (/\b(sakura|cherry blossom|pink|rose|floral)\b/.test(lower)) {
    return {
      skyTop: '#DBEAFE',
      skyMid: '#FCE7F3',
      skyBottom: '#FFF1F2',
      horizon: '#FBCFE8',
      primary: '#9D174D',
      secondary: '#EC4899',
      accent: '#F43F5E',
      ground: '#3F2E46',
      ink: '#0F172A',
    };
  }
  if (style === 'watercolor') {
    return {
      skyTop: '#A8CBE8',
      skyMid: '#D8E8F2',
      skyBottom: '#F7EDE2',
      horizon: '#F3D5B5',
      primary: '#3B6E8C',
      secondary: '#6B9080',
      accent: '#E07A5F',
      ground: '#4A5D5E',
      ink: '#1E293B',
    };
  }
  return {
    skyTop: '#3B82F6',
    skyMid: '#93C5FD',
    skyBottom: '#E0F2FE',
    horizon: '#FEF9C3',
    primary: '#1E3A5F',
    secondary: '#3B6998',
    accent: '#F59E0B',
    ground: '#1E293B',
    ink: '#0F172A',
  };
}

function inferElements(lower: string, timeOfDay: SceneBlueprint['timeOfDay']): SceneElementKind[] {
  const elements: SceneElementKind[] = [];
  const add = (el: SceneElementKind) => {
    if (!elements.includes(el)) elements.push(el);
  };

  if (/\b(aurora|northern lights)\b/.test(lower)) add('aurora');
  if (/\b(planets?|saturn|mars|earth|jupiter|cosmos|galaxy|nebula|space)\b/.test(lower)) add('planet');
  if (/\b(moons?|lunar|crescent|night|midnight)\b/.test(lower)) add('moon');
  if (/\b(sun|sunset|sunrise|dawn|sunny|golden hour|dusk)\b/.test(lower) || (!elements.includes('moon') && timeOfDay !== 'night' && timeOfDay !== 'space')) {
    add('sun');
  }

  if (/\b(mountains?|peaks?|alps?|volcano(?:es)?|ridges?|hills?|valleys?|canyons?)\b/.test(lower)) add('mountains');
  if (/\b(cit(?:y|ies)|skyline|tokyo|paris|cyberpunk|buildings?|towers?|metropolis|streets?|downtown)\b/.test(lower)) add('city');
  if (/\b(deserts?|dunes?|sahara|pyramids?|oasis)\b/.test(lower)) add('desert');
  if (/\b(forests?|trees?|pines?|woods|jungle|park|gardens?|blossoms?|sakura)\b/.test(lower)) add('forest');
  if (/\b(oceans?|seas?|water|lakes?|rivers?|beach(?:es)?|waves?|coast|harbor|bay|ponds?)\b/.test(lower)) add('ocean');

  if (/\b(lighthouses?|beacons?)\b/.test(lower)) {
    add('ocean');
    add('lighthouse');
  }
  if (/\b(castles?|palaces?|fortress(?:es)?|citadels?|kingdoms?)\b/.test(lower)) add('castle');
  if (/\b(boats?|ships?|sailboats?|yachts?|vessels?)\b/.test(lower)) {
    add('ocean');
    add('sailboat');
  }
  if (/\b(cats?|kittens?|felines?|fox(?:es)?|wol(?:f|ves)|dogs?|animals?)\b/.test(lower)) add('cat');
  if (/\b(birds?|eagles?|owls?|seagulls?|flock|doves?)\b/.test(lower)) add('bird');
  if (/\b(robots?|androids?|mechs?|cyborgs?|ai bot)\b/.test(lower)) add('robot');
  if (/\b(rockets?|spaceships?|launch|shuttles?|ufos?)\b/.test(lower)) add('rocket');
  if (/\b(cars?|sports cars?|roads?|highways?|drive|trains?)\b/.test(lower)) add('car');
  if (/\b(campfires?|fire|bonfires?|camp|tents?)\b/.test(lower)) add('campfire');
  if (/\b(flowers?|roses?|lotus|tulips?|blooms?|plants?|botanical)\b/.test(lower)) add('flower');
  if (/\b(crystals?|gems?|prisms?|diamonds?|abstract|geometric|patterns?)\b/.test(lower)) add('crystal');

  if (/\b(dogs?|pupp(?:y|ies)|corgi|golden retriever|hound|husky)\b/.test(lower)) add('dog');
  if (/\b(dragons?|wyvern|drake|mythical beast|phoenix)\b/.test(lower)) add('dragon');
  if (/\b(astronauts?|cosmonaut|spaceman|spacewalk)\b/.test(lower)) add('astronaut');
  if (/\b(coffee|espresso|latte|mug|tea cup|teacup|cafe|cappuccino)\b/.test(lower)) add('coffee');
  if (/\b(pizza|burger|ramen|food|meal|cake|donut|bakery|sushi)\b/.test(lower)) add('pizza');
  if (/\b(guitars?|music|instrument|violin|piano|rockstar|band)\b/.test(lower)) add('guitar');
  if (/\b(fish|shark|whale|dolphin|coral|reef|underwater|submarine|jellyfish|octopus|aquarium)\b/.test(lower)) add('fish');
  if (/\b(houses?|cabin|cottage|villa|home|treehouse|village|barn|hut)\b/.test(lower)) add('house');
  if (/\b(motorcycles?|motorbike|scooter|vespa|bike|bicycle|chopper)\b/.test(lower)) add('motorcycle');
  if (/\b(airplanes?|plane|jet|aircraft|helicopter|biplane|hot air balloon)\b/.test(lower)) add('airplane');
  if (/\b(volcano(?:es)?|lava|magma|eruption)\b/.test(lower)) add('volcano');
  if (/\b(rainbows?)\b/.test(lower)) add('rainbow');
  if (/\b(swords?|blade|katana|knight|samurai|shield|armor|warrior)\b/.test(lower)) add('sword');
  if (/\b(books?|library|notebook|journal|laptop|desk|study|office)\b/.test(lower)) add('book');
  if (
    /\b(man|men|woman|women|person|people|human|boy|girl|walker|walking|walk|runner|running|run|jogger|jogging|stroll|strolling|stride|striding|pedestrian|gentleman|lady|hiker|hiking|child|kid)\b/.test(
      lower
    ) &&
    !elements.includes('astronaut')
  ) {
    add('person');
    if (/\b(street|sidewalk|city|downtown|road|avenue|alley|crosswalk|urban)\b/.test(lower)) {
      add('city');
    } else if (/\b(park|forest|woods|garden|trail|path|nature|trees?)\b/.test(lower)) {
      add('forest');
    } else if (/\b(beach|shore|coast|sand|ocean|sea)\b/.test(lower)) {
      add('ocean');
    } else if (elements.every((e) => e === 'sun' || e === 'moon' || e === 'person')) {
      add('city');
    }
  }

  // Ensure every prompt has meaningful visual composition without defaulting everything to mountains+ocean
  if (elements.length === 0 || (elements.length === 1 && (elements[0] === 'sun' || elements[0] === 'moon'))) {
    if (timeOfDay === 'space') {
      add('planet');
      add('rocket');
    } else if (timeOfDay === 'neon') {
      add('city');
      add('car');
    } else if (/\b(abstract|geometric|pattern|minimal|poster|logo|emblem|mandala|wave|gradient|art)\b/.test(lower)) {
      add('crystal');
      add('abstract');
    } else {
      add('abstract');
      add('crystal');
    }
  }

  return elements.slice(0, 20);
}

function inferLayout(
  lower: string,
  elements: SceneElementKind[],
  timeOfDay: SceneBlueprint['timeOfDay']
): SceneLayoutKind {
  if (/\b(underwater|coral|reef|submarine|aquarium|deep sea|ocean floor|jellyfish|shark|whale)\b/.test(lower)) {
    return 'underwater';
  }
  if (timeOfDay === 'space' || /\b(space|galaxy|nebula|cosmos|orbit|astronaut|mars|saturn)\b/.test(lower)) {
    return 'space';
  }
  if (/\b(desk|table|room|cafe|coffee shop|kitchen|bedroom|studio|interior|library|cozy indoors|laptop|book|mug|coffee|pizza|ramen)\b/.test(lower)) {
    return 'interior';
  }
  if (/\b(abstract|geometric|logo|icon|emblem|pattern|mandala|typography|minimal poster)\b/.test(lower)) {
    return 'abstract';
  }
  const hasHeroSubject = elements.some((e) =>
    ['cat', 'dog', 'dragon', 'robot', 'guitar', 'sword', 'motorcycle', 'flower', 'crystal'].includes(e)
  );
  const hasLandscape = elements.some((e) =>
    ['mountains', 'ocean', 'city', 'desert', 'forest', 'lighthouse', 'castle', 'volcano', 'house'].includes(e)
  );
  if (hasHeroSubject && !hasLandscape) {
    return 'portrait';
  }
  return 'landscape';
}

function applyPromptColorHints(
  base: SceneBlueprint['palette'],
  lower: string,
  style: MediaArtStyle
): SceneBlueprint['palette'] {
  if (style === 'blueprint') return base;
  const p = { ...base };

  if (/\b(red|crimson|scarlet|ruby|fiery|lava)\b/.test(lower)) {
    p.primary = '#B91C1C';
    p.accent = '#F97316';
    p.secondary = '#EF4444';
  } else if (/\b(purple|violet|amethyst|lavender|magenta)\b/.test(lower)) {
    p.primary = '#6D28D9';
    p.secondary = '#9333EA';
    p.accent = '#EC4899';
  } else if (/\b(teal|cyan|turquoise|aqua)\b/.test(lower)) {
    p.primary = '#0F766E';
    p.secondary = '#06B6D4';
    p.accent = '#67E8F9';
  } else if (/\b(gold|golden|yellow|amber|honey)\b/.test(lower)) {
    p.accent = '#F59E0B';
    p.horizon = '#FDE68A';
  } else if (/\b(monochrome|black and white|noir|grayscale)\b/.test(lower)) {
    return {
      skyTop: '#111827',
      skyMid: '#374151',
      skyBottom: '#9CA3AF',
      horizon: '#E5E7EB',
      primary: '#1F2937',
      secondary: '#4B5563',
      accent: '#F9FAFB',
      ground: '#0F172A',
      ink: '#F9FAFB',
    };
  }
  return p;
}

function inferWeather(lower: string, timeOfDay: SceneBlueprint['timeOfDay']): SceneWeather {
  if (/\b(rain|storm|drizzle|rainy|monsoon)\b/.test(lower)) return 'rain';
  if (/\b(snow|winter|blizzard|frost|icy)\b/.test(lower)) return 'snow';
  if (/\b(firefl|glow|magic|enchanted|lantern)\b/.test(lower)) return 'fireflies';
  if (/\b(petal|sakura|cherry blossom|autumn|leaves)\b/.test(lower)) return 'petals';
  if (/\b(sparkle|glitter|prism|crystal|diamond|magic)\b/.test(lower)) return 'sparkles';
  if (timeOfDay === 'night' || timeOfDay === 'space' || timeOfDay === 'neon') return 'stars';
  if (/\b(cloud|mist|fog|sky|breeze)\b/.test(lower)) return 'clouds';
  return 'none';
}

function inferCameraMotion(lower: string): CameraMotionKind {
  if (/\b(zoom in|close up|approach|dive)\b/.test(lower)) return 'zoom-in';
  if (/\b(zoom out|pull back|reveal|wide)\b/.test(lower)) return 'zoom-out';
  if (/\b(pan left|left)\b/.test(lower)) return 'pan-left';
  if (/\b(orbit|spin|rotate|float|space)\b/.test(lower)) return 'orbit';
  return 'zoom-in';
}

function deriveShortTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Untitled Scene';
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 42).trim()}...`;
}

/**
 * Pure deterministic prompt-to-scene blueprint builder.
 * Works identically on server (for /v1/images/generations & /v1/videos/generations)
 * and client (for Media Studio & inline Chat PNG/WebM rendering).
 */
export function parsePromptToSceneBlueprint(params: {
  prompt: string;
  style?: MediaArtStyle;
  aspectRatio?: MediaAspectRatio;
  quality?: MediaQuality;
  durationSec?: number;
  seed?: number;
  ambientAudio?: boolean;
}): SceneBlueprint {
  const prompt = params.prompt.trim() || 'A serene mountain lake at golden hour';
  const lower = prompt.toLowerCase();
  const style = inferStyleFromPrompt(lower, params.style);
  const aspectRatio = normalizeAspectRatio(params.aspectRatio);
  const quality = normalizeMediaQuality(params.quality);
  const timeOfDay = inferTimeOfDay(lower, style);
  const basePalette = selectPalette(style, timeOfDay, lower);
  const palette = applyPromptColorHints(basePalette, lower, style);
  const elements = inferElements(lower, timeOfDay);
  const layout = inferLayout(lower, elements, timeOfDay);
  const weather = inferWeather(lower, timeOfDay);
  const cameraMotion = inferCameraMotion(lower);
  const seed =
    typeof params.seed === 'number' && Number.isFinite(params.seed) && params.seed > 0
      ? Math.round(params.seed)
      : hashPromptSeed(`${prompt}|${style}|${aspectRatio}`);
  const durationSec = normalizeVideoDuration(params.durationSec, 5);
  const title = deriveShortTitle(prompt);

  const storyboardBeats = [
    `0.0s — Establishing ${layout} ${timeOfDay} scene (${style})`,
    `${(durationSec * 0.45).toFixed(1)}s — ${cameraMotion.replace('-', ' ')} across ${elements.slice(0, 3).join(', ')}`,
    `${durationSec.toFixed(1)}s — Atmospheric ${weather === 'none' ? 'lighting' : weather} settling`,
  ];

  return {
    seed,
    prompt,
    title,
    style,
    aspectRatio,
    quality,
    layout,
    durationSec,
    timeOfDay,
    palette,
    elements,
    weather,
    cameraMotion,
    caption: title,
    storyboardBeats,
    ambientAudio: Boolean(params.ambientAudio),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

/**
 * Safely merges optional Free Cloud LLM scene JSON onto a deterministic fallback blueprint.
 */
export function sanitizeCloudBlueprintOverride(
  candidate: unknown,
  fallback: SceneBlueprint
): SceneBlueprint {
  if (!candidate || typeof candidate !== 'object') return fallback;
  const rec = candidate as Record<string, unknown>;
  const validElements = new Set<SceneElementKind>([
    'sun', 'moon', 'planet', 'mountains', 'ocean', 'city', 'forest', 'desert',
    'lighthouse', 'castle', 'sailboat', 'cat', 'bird', 'robot', 'rocket', 'car',
    'campfire', 'flower', 'crystal', 'aurora', 'abstract',
  ]);
  const validWeather = new Set<SceneWeather>([
    'none', 'stars', 'clouds', 'rain', 'snow', 'fireflies', 'petals', 'sparkles',
  ]);
  const validMotion = new Set<CameraMotionKind>([
    'pan-right', 'pan-left', 'zoom-in', 'zoom-out', 'orbit',
  ]);
  const validTimes = new Set<SceneBlueprint['timeOfDay']>([
    'day', 'sunset', 'dawn', 'night', 'space', 'neon',
  ]);

  const rawPalette = (rec.palette && typeof rec.palette === 'object'
    ? (rec.palette as Record<string, unknown>)
    : {}) as Record<string, unknown>;

  const mergedPalette: SceneBlueprint['palette'] = {
    skyTop: isSafeHexColor(rawPalette.skyTop) ? rawPalette.skyTop : fallback.palette.skyTop,
    skyMid: isSafeHexColor(rawPalette.skyMid) ? rawPalette.skyMid : fallback.palette.skyMid,
    skyBottom: isSafeHexColor(rawPalette.skyBottom) ? rawPalette.skyBottom : fallback.palette.skyBottom,
    horizon: isSafeHexColor(rawPalette.horizon) ? rawPalette.horizon : fallback.palette.horizon,
    primary: isSafeHexColor(rawPalette.primary) ? rawPalette.primary : fallback.palette.primary,
    secondary: isSafeHexColor(rawPalette.secondary) ? rawPalette.secondary : fallback.palette.secondary,
    accent: isSafeHexColor(rawPalette.accent) ? rawPalette.accent : fallback.palette.accent,
    ground: isSafeHexColor(rawPalette.ground) ? rawPalette.ground : fallback.palette.ground,
    ink: isSafeHexColor(rawPalette.ink) ? rawPalette.ink : fallback.palette.ink,
  };

  const mergedElements = Array.isArray(rec.elements)
    ? rec.elements.filter((e): e is SceneElementKind => typeof e === 'string' && validElements.has(e as SceneElementKind)).slice(0, 6)
    : [];

  return {
    ...fallback,
    title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim().slice(0, 60) : fallback.title,
    timeOfDay: typeof rec.timeOfDay === 'string' && validTimes.has(rec.timeOfDay as SceneBlueprint['timeOfDay'])
      ? (rec.timeOfDay as SceneBlueprint['timeOfDay'])
      : fallback.timeOfDay,
    palette: mergedPalette,
    elements: mergedElements.length > 0 ? mergedElements : fallback.elements,
    weather: typeof rec.weather === 'string' && validWeather.has(rec.weather as SceneWeather)
      ? (rec.weather as SceneWeather)
      : fallback.weather,
    cameraMotion: typeof rec.cameraMotion === 'string' && validMotion.has(rec.cameraMotion as CameraMotionKind)
      ? (rec.cameraMotion as CameraMotionKind)
      : fallback.cameraMotion,
    caption: typeof rec.caption === 'string' && rec.caption.trim()
      ? rec.caption.trim().slice(0, 80)
      : fallback.caption,
  };
}

/**
 * Strictly sanitizes bespoke SVG artwork generated by the free cloud artist.
 * Strips all scriptable tags, event handlers, foreignObjects, and external URLs
 * while normalizing xmlns & viewBox to match the requested aspect ratio.
 */
export function sanitizeGeneratedSvg(
  rawInput: string,
  aspectRatio: MediaAspectRatio
): string | null {
  if (!rawInput || typeof rawInput !== 'string') return null;

  // Extract <svg ...>...</svg> even if wrapped in markdown fences
  const match = rawInput.match(/<svg\b[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0].trim();

  // Enforce reasonable SVG size cap (180 KB)
  if (svg.length > 180_000) return null;

  // Remove dangerous elements completely
  svg = svg
    .replace(/<(script|foreignObject|iframe|object|embed|applet|audio|video|image|a|animate|set)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|applet|audio|video|image|a|animate|set)\b[^>]*\/?>/gi, '');

  // Strip <style> blocks with @import or external url(...)
  svg = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, css: string) => {
    if (/@import|url\s*\(\s*['"]?\s*(?:https?:|data:|javascript:)/i.test(css)) {
      return '';
    }
    return `<style>${css.replace(/expression\s*\(/gi, '')}</style>`;
  });

  // Strip event handler attributes (onclick, onload, etc.)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip external or scriptable href / xlink:href / src attributes (allow only local #id fragment refs)
  svg = svg.replace(
    /\s+(?:xlink:)?(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, attr: string, dVal?: string, sVal?: string) => {
      const val = (dVal ?? sVal ?? '').trim();
      if (/^#[a-zA-Z0-9_-]+$/.test(val)) {
        return ` ${attr}="${val}"`;
      }
      return '';
    }
  );

  // Reject any remaining javascript: / vbscript: / data:text/html / external http(s):// in url()
  svg = svg.replace(/url\s*\(\s*['"]?\s*(?:https?:|javascript:|vbscript:|data:)[^)]*\)/gi, 'none');
  if (/(?:javascript|vbscript):/i.test(svg)) return null;

  // Verify there are actual artwork primitives (at least 5 shapes)
  const primitiveMatches = svg.match(/<(path|circle|ellipse|rect|polygon|polyline|line)\b/gi);
  if (!primitiveMatches || primitiveMatches.length < 5) {
    return null;
  }

  // Normalize root <svg> tag to clean xmlns, viewBox, width, height
  const { width, height } = getDimensionsForAspectRatio(aspectRatio, 'image', 'standard');
  const openTagMatch = svg.match(/^<svg\b([^>]*)>/i);
  if (!openTagMatch) return null;
  const openAttrs = openTagMatch[1];
  const existingViewBox = openAttrs.match(/viewBox\s*=\s*["']([^"']+)["']/i)?.[1];
  const viewBox =
    existingViewBox && /^\s*-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s*$/.test(existingViewBox)
      ? existingViewBox.trim()
      : `0 0 ${width} ${height}`;

  svg = svg.replace(
    /^<svg\b[^>]*>/i,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice">`
  );

  return svg;
}

/**
 * Generates a crisp, self-contained SVG artwork directly from a SceneBlueprint.
 * Returns the bespoke sanitized custom SVG when present, or synthesizes a rich local SVG.
 */
export function renderBlueprintToSvg(blueprint: SceneBlueprint): string {
  if (blueprint.customSvg) {
    const safe = sanitizeGeneratedSvg(blueprint.customSvg, blueprint.aspectRatio);
    if (safe) return safe;
  }
  const { width, height } = getDimensionsForAspectRatio(blueprint.aspectRatio, 'image');
  const rand = createSeededRandom(blueprint.seed);
  const p = blueprint.palette;
  const horizonY = Math.round(height * 0.62);
  const layers: string[] = [];

  // Background sky gradient
  layers.push(`<rect width="${width}" height="${height}" fill="url(#skyGrad)" />`);

  // Blueprint drafting grid
  if (blueprint.style === 'blueprint') {
    const step = 48;
    const gridLines: string[] = [];
    for (let x = 0; x <= width; x += step) {
      gridLines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#93C5FD" stroke-opacity="0.16" stroke-width="1" />`);
    }
    for (let y = 0; y <= height; y += step) {
      gridLines.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#93C5FD" stroke-opacity="0.16" stroke-width="1" />`);
    }
    layers.push(`<g>${gridLines.join('')}</g>`);
  }

  // Stars / atmospheric backdrop
  if (blueprint.weather === 'stars' || blueprint.timeOfDay === 'night' || blueprint.timeOfDay === 'space') {
    const stars: string[] = [];
    for (let i = 0; i < 65; i++) {
      const sx = Math.round(rand() * width);
      const sy = Math.round(rand() * horizonY);
      const sr = (0.8 + rand() * 2.2).toFixed(1);
      const op = (0.35 + rand() * 0.65).toFixed(2);
      stars.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="#FFFFFF" fill-opacity="${op}" />`);
    }
    layers.push(`<g>${stars.join('')}</g>`);
  }

  // Aurora ribbons
  if (blueprint.elements.includes('aurora')) {
    layers.push(
      `<path d="M 0 ${Math.round(height * 0.24)} Q ${Math.round(width * 0.35)} ${Math.round(height * 0.08)} ${Math.round(width * 0.68)} ${Math.round(height * 0.28)} T ${width} ${Math.round(height * 0.18)} L ${width} ${Math.round(height * 0.38)} Q ${Math.round(width * 0.55)} ${Math.round(height * 0.44)} 0 ${Math.round(height * 0.35)} Z" fill="#34D399" fill-opacity="0.28" />`
    );
  }

  // Celestial orb (Sun / Moon / Planet)
  const orbX = Math.round(width * (0.28 + rand() * 0.44));
  const orbY = Math.round(height * (0.22 + rand() * 0.18));
  const orbR = Math.round(Math.min(width, height) * 0.11);
  if (blueprint.elements.includes('planet')) {
    layers.push(`<circle cx="${orbX}" cy="${orbY}" r="${Math.round(orbR * 1.25)}" fill="${p.secondary}" />`);
    layers.push(`<ellipse cx="${orbX}" cy="${orbY}" rx="${Math.round(orbR * 2.1)}" ry="${Math.round(orbR * 0.42)}" fill="none" stroke="${p.accent}" stroke-width="6" transform="rotate(-14 ${orbX} ${orbY})" opacity="0.85" />`);
  } else if (blueprint.elements.includes('moon')) {
    layers.push(`<circle cx="${orbX}" cy="${orbY}" r="${orbR}" fill="${p.accent}" opacity="0.95" />`);
    layers.push(`<circle cx="${orbX + Math.round(orbR * 0.34)}" cy="${orbY - Math.round(orbR * 0.14)}" r="${Math.round(orbR * 0.85)}" fill="${p.skyMid}" />`);
  } else if (blueprint.elements.includes('sun')) {
    layers.push(`<circle cx="${orbX}" cy="${orbY}" r="${Math.round(orbR * 1.6)}" fill="${p.horizon}" opacity="0.25" />`);
    layers.push(`<circle cx="${orbX}" cy="${orbY}" r="${orbR}" fill="${p.horizon}" />`);
  }

  // Clouds
  if (blueprint.weather === 'clouds') {
    const clouds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const cx = Math.round(width * (0.12 + i * 0.24 + rand() * 0.08));
      const cy = Math.round(height * (0.14 + rand() * 0.2));
      const cw = Math.round(70 + rand() * 80);
      clouds.push(`<ellipse cx="${cx}" cy="${cy}" rx="${cw}" ry="${Math.round(cw * 0.28)}" fill="#FFFFFF" fill-opacity="0.34" />`);
    }
    layers.push(`<g>${clouds.join('')}</g>`);
  }

  // Mountains
  if (blueprint.elements.includes('mountains')) {
    const pts1 = [`0,${horizonY}`];
    for (let i = 1; i <= 6; i++) {
      const x = Math.round((width / 6) * i);
      const y = i % 2 === 1 ? Math.round(horizonY - height * (0.16 + rand() * 0.16)) : Math.round(horizonY - height * (0.04 + rand() * 0.08));
      pts1.push(`${x},${y}`);
    }
    pts1.push(`${width},${horizonY}`);
    layers.push(`<polygon points="${pts1.join(' ')}" fill="${p.secondary}" opacity="0.82" />`);

    const pts2 = [`0,${horizonY + 24}`];
    for (let i = 1; i <= 5; i++) {
      const x = Math.round((width / 5) * i);
      const y = i % 2 === 0 ? Math.round(horizonY - height * (0.1 + rand() * 0.11)) : Math.round(horizonY - height * 0.02);
      pts2.push(`${x},${y}`);
    }
    pts2.push(`${width},${horizonY + 24}`);
    layers.push(`<polygon points="${pts2.join(' ')}" fill="${p.primary}" />`);
  }

  // City skyline
  if (blueprint.elements.includes('city')) {
    const bldgs: string[] = [];
    let x = 20;
    while (x < width - 30) {
      const bw = Math.round(44 + rand() * 58);
      const bh = Math.round(height * (0.12 + rand() * 0.28));
      const by = horizonY - bh + 18;
      bldgs.push(`<rect x="${x}" y="${by}" width="${bw}" height="${bh}" fill="${p.primary}" stroke="${p.secondary}" stroke-width="1.5" />`);
      for (let wy = by + 12; wy < horizonY; wy += 18) {
        for (let wx = x + 8; wx < x + bw - 12; wx += 14) {
          if (rand() > 0.35) {
            bldgs.push(`<rect x="${wx}" y="${wy}" width="6" height="8" fill="${p.accent}" opacity="0.85" />`);
          }
        }
      }
      x += bw + Math.round(6 + rand() * 14);
    }
    layers.push(`<g>${bldgs.join('')}</g>`);
  }

  // Ground / Ocean / Desert / Synthwave grid
  layers.push(`<rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="${p.ground}" />`);

  if (blueprint.elements.includes('ocean')) {
    const waves: string[] = [];
    for (let i = 0; i < 8; i++) {
      const wy = horizonY + 18 + i * Math.round((height - horizonY) / 8);
      waves.push(`<line x1="${Math.round(width * 0.1)}" y1="${wy}" x2="${Math.round(width * 0.9)}" y2="${wy}" stroke="${p.horizon}" stroke-opacity="${(0.45 - i * 0.04).toFixed(2)}" stroke-width="3" stroke-linecap="round" />`);
    }
    layers.push(`<g>${waves.join('')}</g>`);
  }

  if (blueprint.style === 'synthwave') {
    const grid: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const gy = horizonY + Math.round(Math.pow(i / 7, 1.6) * (height - horizonY));
      grid.push(`<line x1="0" y1="${gy}" x2="${width}" y2="${gy}" stroke="${p.secondary}" stroke-opacity="0.55" stroke-width="2" />`);
    }
    for (let i = -6; i <= 6; i++) {
      const gxTop = width / 2 + i * 36;
      const gxBot = width / 2 + i * 190;
      grid.push(`<line x1="${Math.round(gxTop)}" y1="${horizonY}" x2="${Math.round(gxBot)}" y2="${height}" stroke="${p.primary}" stroke-opacity="0.55" stroke-width="2" />`);
    }
    layers.push(`<g>${grid.join('')}</g>`);
  }

  // Hero foreground accents: lighthouse / forest / sailboat / rocket
  if (blueprint.elements.includes('forest')) {
    const trees: string[] = [];
    for (let i = 0; i < 12; i++) {
      const tx = Math.round(30 + (width / 12) * i + rand() * 24);
      const th = Math.round(54 + rand() * 68);
      const ty = horizonY + 12;
      trees.push(`<polygon points="${tx},${ty - th} ${tx - Math.round(th * 0.34)},${ty} ${tx + Math.round(th * 0.34)},${ty}" fill="${p.primary}" />`);
    }
    layers.push(`<g>${trees.join('')}</g>`);
  }

  if (blueprint.elements.includes('lighthouse')) {
    const lx = Math.round(width * 0.72);
    const ly = horizonY + 10;
    layers.push(`<polygon points="${lx - 20},${ly} ${lx - 11},${ly - 130} ${lx + 11},${ly - 130} ${lx + 20},${ly}" fill="#F8FAFC" stroke="${p.primary}" stroke-width="2" />`);
    layers.push(`<rect x="${lx - 13}" y="${ly - 148}" width="26" height="18" fill="${p.accent}" />`);
    layers.push(`<polygon points="${lx + 13},${ly - 139} ${width},${ly - 195} ${width},${ly - 95}" fill="${p.accent}" opacity="0.28" />`);
  }

  if (blueprint.elements.includes('sailboat')) {
    const bx = Math.round(width * 0.44);
    const by = Math.round(horizonY + (height - horizonY) * 0.42);
    layers.push(`<polygon points="${bx - 42},${by} ${bx + 42},${by} ${bx + 26},${by + 16} ${bx - 26},${by + 16}" fill="${p.primary}" />`);
    layers.push(`<polygon points="${bx},${by - 78} ${bx},${by - 4} ${bx + 36},${by - 4}" fill="#FFFFFF" opacity="0.92" />`);
    layers.push(`<polygon points="${bx - 4},${by - 62} ${bx - 4},${by - 4} ${bx - 28},${by - 4}" fill="${p.accent}" opacity="0.88" />`);
  }

  if (blueprint.elements.includes('rocket')) {
    const rx = Math.round(width * 0.52);
    const ry = Math.round(height * 0.42);
    layers.push(`<path d="M ${rx} ${ry - 56} C ${rx + 22} ${ry - 20} ${rx + 22} ${ry + 24} ${rx + 14} ${ry + 42} L ${rx - 14} ${ry + 42} C ${rx - 22} ${ry + 24} ${rx - 22} ${ry - 20} ${rx} ${ry - 56} Z" fill="#F8FAFC" />`);
    layers.push(`<circle cx="${rx}" cy="${ry - 6}" r="9" fill="${p.secondary}" />`);
    layers.push(`<polygon points="${rx - 10},${ry + 42} ${rx + 10},${ry + 42} ${rx},${ry + 84}" fill="${p.accent}" />`);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(blueprint.title)}">`,
    '<defs>',
    `  <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">`,
    `    <stop offset="0%" stop-color="${p.skyTop}" />`,
    `    <stop offset="55%" stop-color="${p.skyMid}" />`,
    `    <stop offset="100%" stop-color="${p.skyBottom}" />`,
    '  </linearGradient>',
    '</defs>',
    ...layers,
    '</svg>',
  ].join('\n');
}
