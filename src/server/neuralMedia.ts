import type { MediaArtStyle, MediaAspectRatio, SceneBlueprint } from '../types';

export interface NeuralImageResult {
  imageDataUrl: string;
  provider: string;
  mimeType: string;
}

const STYLE_DIFFUSION_SUFFIX: Record<MediaArtStyle, string> = {
  editorial:
    'editorial digital art, rich cinematic lighting, intricate textures, tasteful stylish attire, SFW, ultra detailed, sharp focus, masterpiece',
  minimalist:
    'modern minimalist illustration, clean composition, elegant lighting, balanced negative space, SFW, crisp aesthetic, high quality',
  watercolor:
    'delicate watercolor painting on textured cotton paper, luminous pigment washes, expressive brushwork, soft ethereal light, SFW, fine art',
  pixel:
    'crisp 16-bit retro pixel art illustration, detailed sprite shading, vibrant harmonious palette, clean pixel edges, SFW, indie game art',
  synthwave:
    'retro-futuristic synthwave art, glowing neon cyan and magenta rim lighting, atmospheric dusk, sleek dramatic contrast, SFW, ultra detailed',
  blueprint:
    'intricate cyanotype architectural blueprint technical drawing, crisp white linework on deep cobalt blue grid paper, fine schematic precision',
};

const PORTRAIT_NEGATIVE_PROMPT =
  'nsfw, nude, naked, topless, explicit, cropped head, cut off head, blurry, low quality, deformed, mutated, ugly, stick figure, smiley face, crude doodle, bad anatomy, extra limbs, watermark, text overlay';

const ACTION_FULL_BODY_NEGATIVE_PROMPT =
  'nsfw, nude, naked, topless, explicit, close-up portrait, headshot, bust shot, cropped legs, cut off feet, medieval armor, fantasy costume, blurry, low quality, deformed, mutated, ugly, bad anatomy, extra limbs, watermark, text overlay';

const ACTION_FULL_BODY_REGEX =
  /\b(walking|walk|walks|strolling|stroll|striding|stride|running|run|runs|jogging|jog|sprinting|hiking|marching|dancing|jumping|leaping|climbing|cycling|biking|riding|swimming|flying|skating|wandering|stepping|crossing|full[\s-]?body|head[\s-]?to[\s-]?toe)\b/i;

const EXPLICIT_PORTRAIT_REGEX = /\b(portrait|headshot|close[\s-]?up|selfie|face|bust)\b/i;

const FANTASY_GENRE_REGEX =
  /\b(armor|armour|knight|samurai|sword|castle|dragon|wizard|witch|medieval|fantasy|magic|angel|goddess|god|demon|elf|warrior|sci-?fi|cyberpunk|space|astronaut|pirate|ninja)\b/i;

export function isFullBodyActionPrompt(text: string): boolean {
  return ACTION_FULL_BODY_REGEX.test(text) && !EXPLICIT_PORTRAIT_REGEX.test(text);
}

/**
 * Strips natural-language command prefixes like "Generate an image of ..."
 * so neural diffusion models focus purely on the visual subject.
 */
export function stripMediaCommandPrefix(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:please\s+)?(?:can\s+you\s+|could\s+you\s+|i\s+want\s+(?:you\s+to\s+)?)?(?:generate|create|make|draw|paint|render|design|produce|show\s+me)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:free\s+)?(?:\d+\s*(?:s|sec|second|seconds)\s+)?(?:high[\s-]?(?:res|quality)\s+)?(?:png\s+|webm\s+|animated\s+)?(?:image|picture|photo|photograph|portrait|illustration|artwork|art|drawing|painting|video|clip|animation|scene)\s+(?:of\s+|showing\s+|depicting\s+|featuring\s+|about\s+|with\s+)?/i,
      ''
    )
    .trim();

  return cleaned.length >= 2 ? cleaned : rawPrompt.trim();
}

/**
 * Composes a vivid diffusion prompt honoring the user's exact subject, chosen style, and optional variation direction.
 * Full-body action prompts (like "A man walking") get wide full-body tracking framing instead of a static headshot.
 */
export function buildDiffusionPrompt(
  rawPrompt: string,
  style: MediaArtStyle,
  variationHint?: string
): string {
  const subject = stripMediaCommandPrefix(rawPrompt);
  const styleSuffix = STYLE_DIFFUSION_SUFFIX[style] ?? STYLE_DIFFUSION_SUFFIX.editorial;
  const hasHuman =
    /\b(human|person|woman|man|girl|boy|portrait|character|warrior|angel|goddess|god|hero|queen|king|princess|prince|form|figure|walker|runner|hiker|pedestrian)\b/i.test(
      subject
    );
  const fullBodyAction = isFullBodyActionPrompt(subject);
  const variationRequestsWide = Boolean(variationHint && /\bfull[\s-]?body|wide|side-profile|low-angle\b/i.test(variationHint));

  const parts = [subject];
  if (fullBodyAction || variationRequestsWide) {
    parts.push(
      'full-body wide shot showing entire figure from head to shoes on the ground, natural candid motion, fully clothed, realistic background depth'
    );
  } else if (hasHuman) {
    parts.push('well-framed head-and-shoulders portrait with full face clearly visible, fully clothed, tasteful attire');
  }
  parts.push(styleSuffix);
  if (variationHint?.trim()) {
    parts.push(variationHint.trim());
  }
  return parts.join(', ').slice(0, 680);
}

/**
 * Returns optimal dimensions for Pollinations (up to 1024px) and AI Horde anonymous 0-kudos budget (multiples of 64).
 */
export function getNeuralDimensions(
  aspectRatio: MediaAspectRatio,
  provider: 'pollinations' | 'aihorde'
): { width: number; height: number } {
  if (provider === 'aihorde') {
    // Keep pixel area <= 512*512 (262,144 px) and multiples of 64 so anonymous 0-kudos requests always succeed
    switch (aspectRatio) {
      case '16:9':
        return { width: 576, height: 320 };
      case '4:3':
        return { width: 512, height: 384 };
      case '9:16':
        return { width: 320, height: 576 };
      case '1:1':
      default:
        return { width: 512, height: 512 };
    }
  }

  switch (aspectRatio) {
    case '16:9':
      return { width: 1024, height: 576 };
    case '4:3':
      return { width: 896, height: 672 };
    case '9:16':
      return { width: 576, height: 1024 };
    case '1:1':
    default:
      return { width: 768, height: 768 };
  }
}

/**
 * Parses "Retry after Ns" from Pollinations 402/429 JSON error bodies or Retry-After headers.
 */
export function parseRetryAfterSeconds(bodyText: string, headerVal: string | null): number {
  if (headerVal) {
    const parsedHeader = Number(headerVal);
    if (Number.isFinite(parsedHeader) && parsedHeader > 0) {
      return Math.min(60, Math.ceil(parsedHeader));
    }
  }
  const match = bodyText.match(/retry\s+after\s+(\d+(?:\.\d+)?)\s*s/i);
  if (match) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(60, Math.ceil(sec));
    }
  }
  return 45;
}

// Track Pollinations free-tier per-IP cooldown cleanly in memory
let pollinationsCooldownUntilMs = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Primary Free Neural Engine: Pollinations.AI (Sana neural diffusion, ~4-6s, zero API key required).
 */
async function generateWithPollinations(
  diffusionPrompt: string,
  aspectRatio: MediaAspectRatio,
  seed: number
): Promise<NeuralImageResult | null> {
  const now = Date.now();
  const remainingMs = pollinationsCooldownUntilMs - now;

  // If cooldown is almost over (<= 12s), wait briefly so we get the highest-resolution neural image
  if (remainingMs > 0 && remainingMs <= 12_000) {
    await sleep(remainingMs + 400);
  } else if (remainingMs > 12_000) {
    return null;
  }

  const { width, height } = getNeuralDimensions(aspectRatio, 'pollinations');
  const encodedPrompt = encodeURIComponent(diffusionPrompt);
  const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&seed=${seed}&nologo=true&safe=true&enhance=false`;

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'image/*',
          'User-Agent': 'AxiomAI/1.0',
        },
      },
      22_000
    );

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.startsWith('image/')) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length >= 2_500) {
        // Pollinations free unauthenticated tier enforces 1 request per 45s per IP
        pollinationsCooldownUntilMs = Date.now() + 45_000;
        const mime = contentType.split(';')[0].trim() || 'image/jpeg';
        const modelUsed = res.headers.get('x-model-used') || 'sana';
        return {
          imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
          provider: `pollinations-${modelUsed}`,
          mimeType: mime,
        };
      }
      return null;
    }

    const errText = await res.text().catch(() => '');
    if (res.status === 402 || res.status === 429) {
      const retrySec = parseRetryAfterSeconds(errText, res.headers.get('retry-after'));
      pollinationsCooldownUntilMs = Date.now() + retrySec * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

function pickAiHordeModels(style: MediaArtStyle, rawPrompt: string): string[] {
  if (style === 'pixel' || style === 'watercolor') {
    return ['RevAnimated', 'Anything v5', 'Dreamshaper', 'Deliberate'];
  }
  if (FANTASY_GENRE_REGEX.test(rawPrompt)) {
    return ['Dreamshaper', 'RevAnimated', 'Deliberate', 'AbsoluteReality'];
  }
  // Keep realistic everyday subjects (e.g. "a man walking") on photorealistic models so they never morph into fantasy armor
  return [
    'AbsoluteReality',
    'EpicRealism',
    'CyberRealistic',
    'Deliberate',
    "ICBINP - I Can't Believe It's Not Photography",
  ];
}

async function submitAndPollAiHorde(
  diffusionPrompt: string,
  negativePrompt: string,
  aspectRatio: MediaAspectRatio,
  seed: number,
  models?: string[]
): Promise<NeuralImageResult | null> {
  const { width, height } = getNeuralDimensions(aspectRatio, 'aihorde');

  try {
    const bodyPayload: Record<string, unknown> = {
      prompt: `${diffusionPrompt} ### ${negativePrompt}`,
      params: {
        width,
        height,
        steps: 16,
        cfg_scale: 7,
        sampler_name: 'k_euler_a',
        seed: String(seed),
        n: 1,
      },
      nsfw: false,
      censor_nsfw: true,
      r2: true,
    };
    if (models && models.length > 0) {
      bodyPayload.models = models;
    }

    const submitRes = await fetchWithTimeout(
      'https://aihorde.net/api/v2/generate/async',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: '0000000000',
          'Client-Agent': 'AxiomAI:1.0:free',
        },
        body: JSON.stringify(bodyPayload),
      },
      10_000
    );

    if (!submitRes.ok) {
      return null;
    }

    const submitJson = (await submitRes.json()) as { id?: string };
    const jobId = submitJson.id;
    if (!jobId) return null;

    // Poll cleanly up to ~52 seconds so community GPU queues finish reliably
    for (let attempt = 0; attempt < 26; attempt++) {
      await sleep(2_000);
      const checkRes = await fetchWithTimeout(
        `https://aihorde.net/api/v2/generate/check/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers: { 'Client-Agent': 'AxiomAI:1.0:free' } },
        6_000
      );
      if (!checkRes.ok) continue;
      const checkJson = (await checkRes.json()) as {
        done?: boolean;
        faulted?: boolean;
        is_possible?: boolean;
      };
      if (checkJson.faulted || checkJson.is_possible === false) {
        return null;
      }
      if (checkJson.done) {
        const statusRes = await fetchWithTimeout(
          `https://aihorde.net/api/v2/generate/status/${encodeURIComponent(jobId)}`,
          { method: 'GET', headers: { 'Client-Agent': 'AxiomAI:1.0:free' } },
          8_000
        );
        if (!statusRes.ok) return null;
        const statusJson = (await statusRes.json()) as {
          generations?: Array<{ img?: string; model?: string; censored?: boolean }>;
        };
        const gen = statusJson.generations?.[0];
        if (!gen?.img || gen.censored) return null;

        if (gen.img.startsWith('http://') || gen.img.startsWith('https://')) {
          const imgRes = await fetchWithTimeout(gen.img, { method: 'GET' }, 12_000);
          if (!imgRes.ok) return null;
          const mime = (imgRes.headers.get('content-type') || 'image/webp').split(';')[0].trim();
          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.length < 2_500) return null;
          return {
            imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
            provider: `aihorde-${gen.model || 'sd'}`,
            mimeType: mime,
          };
        }

        // Base64 fallback if r2 was not used
        if (gen.img.length > 2_000) {
          return {
            imageDataUrl: `data:image/webp;base64,${gen.img}`,
            provider: `aihorde-${gen.model || 'sd'}`,
            mimeType: 'image/webp',
          };
        }
        return null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Backup Free Neural Engine: AI Horde (community GPU Stable Diffusion cluster, anonymous free tier, zero API key).
 */
async function generateWithAiHorde(
  diffusionPrompt: string,
  aspectRatio: MediaAspectRatio,
  seed: number,
  style: MediaArtStyle,
  rawPrompt: string
): Promise<NeuralImageResult | null> {
  const negativePrompt =
    isFullBodyActionPrompt(rawPrompt) && !FANTASY_GENRE_REGEX.test(rawPrompt)
      ? ACTION_FULL_BODY_NEGATIVE_PROMPT
      : PORTRAIT_NEGATIVE_PROMPT;
  const preferredModels = pickAiHordeModels(style, rawPrompt);

  const primaryAttempt = await submitAndPollAiHorde(
    diffusionPrompt,
    negativePrompt,
    aspectRatio,
    seed,
    preferredModels
  );
  if (primaryAttempt) return primaryAttempt;

  // If the preferred model list had no available workers, retry once on the open worker pool
  return submitAndPollAiHorde(diffusionPrompt, negativePrompt, aspectRatio, seed);
}

/**
 * Generates a real, high-quality neural diffusion image for ANY user prompt
 * using 100% free, zero-API-key open neural engines (Pollinations.AI -> AI Horde failover).
 * Attaches `rasterImageDataUrl` and `neuralProvider` onto the returned SceneBlueprint.
 */
export async function generateFreeNeuralImageForBlueprint(
  fallback: SceneBlueprint,
  variationHint?: string,
  preferProvider: 'auto' | 'pollinations' | 'aihorde' = 'auto'
): Promise<{ blueprint: SceneBlueprint; enhanced: boolean; provider?: string }> {
  const diffusionPrompt = buildDiffusionPrompt(fallback.prompt, fallback.style, variationHint);

  // If caller requests AI Horde directly (used for coherent multi-shot storyboard keyframes), skip Pollinations cooldown sleep
  if (preferProvider === 'aihorde') {
    const hordeFirst = await generateWithAiHorde(
      diffusionPrompt,
      fallback.aspectRatio,
      fallback.seed,
      fallback.style,
      fallback.prompt
    );
    if (hordeFirst) {
      return {
        blueprint: {
          ...fallback,
          customSvg: undefined,
          rasterImageDataUrl: hordeFirst.imageDataUrl,
          neuralProvider: hordeFirst.provider,
        },
        enhanced: true,
        provider: hordeFirst.provider,
      };
    }
    // Fall back to Pollinations only if AI Horde failed and cooldown isn't blocking
    if (Date.now() >= pollinationsCooldownUntilMs) {
      const pollBackup = await generateWithPollinations(
        diffusionPrompt,
        fallback.aspectRatio,
        fallback.seed
      );
      if (pollBackup) {
        return {
          blueprint: {
            ...fallback,
            customSvg: undefined,
            rasterImageDataUrl: pollBackup.imageDataUrl,
            neuralProvider: pollBackup.provider,
          },
          enhanced: true,
          provider: pollBackup.provider,
        };
      }
    }
    return { blueprint: fallback, enhanced: false };
  }

  // 1. Primary: Pollinations.AI (Sana diffusion, ~5s, up to 1024px)
  const pollinationsResult = await generateWithPollinations(
    diffusionPrompt,
    fallback.aspectRatio,
    fallback.seed
  );
  if (pollinationsResult) {
    return {
      blueprint: {
        ...fallback,
        customSvg: undefined,
        rasterImageDataUrl: pollinationsResult.imageDataUrl,
        neuralProvider: pollinationsResult.provider,
      },
      enhanced: true,
      provider: pollinationsResult.provider,
    };
  }

  // 2. Automatic Failover: AI Horde community GPU Stable Diffusion cluster (0 kudos, zero API key)
  const hordeResult = await generateWithAiHorde(
    diffusionPrompt,
    fallback.aspectRatio,
    fallback.seed,
    fallback.style,
    fallback.prompt
  );
  if (hordeResult) {
    return {
      blueprint: {
        ...fallback,
        customSvg: undefined,
        rasterImageDataUrl: hordeResult.imageDataUrl,
        neuralProvider: hordeResult.provider,
      },
      enhanced: true,
      provider: hordeResult.provider,
    };
  }

  // 3. If Pollinations cooldown expired while waiting on backup, try Pollinations once more
  if (Date.now() >= pollinationsCooldownUntilMs - 4_000) {
    const retryPoll = await generateWithPollinations(
      diffusionPrompt,
      fallback.aspectRatio,
      fallback.seed
    );
    if (retryPoll) {
      return {
        blueprint: {
          ...fallback,
          customSvg: undefined,
          rasterImageDataUrl: retryPoll.imageDataUrl,
          neuralProvider: retryPoll.provider,
        },
        enhanced: true,
        provider: retryPoll.provider,
      };
    }
  }

  // 4. Offline / All external free engines unreachable: fall back to deterministic local canvas engine
  return { blueprint: fallback, enhanced: false };
}
