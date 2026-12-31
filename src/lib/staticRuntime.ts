import type {
  ApiAccessMode,
  ApiProtocol,
  ChatMessageMedia,
  ChatMessageRecord,
  ConversationDetail,
  ConversationSummary,
  CreatedGatewayApiKey,
  CustomModel,
  DocumentChunkRecord,
  EngineMode,
  GatewayApiKey,
  GatewaySettings,
  KnowledgeDocument,
  MediaAspectRatio,
  MediaGenerationRecord,
  MediaQuality,
  RequestLog,
  RetrievedChunk,
  SceneBlueprint,
  UsageAnalytics,
} from '../types';
import {
  normalizeArtStyle,
  normalizeAspectRatio,
  normalizeMediaQuality,
  normalizeVideoDuration,
  parsePromptToSceneBlueprint,
  renderBlueprintToSvg,
} from '../shared/mediaEngine';
import { generateLocalChatReply } from '../server/localChat';
import {
  BUILDER_SYSTEM_INSTRUCTION,
  buildLocalInteractiveApp,
  extractBuildSummary,
  extractRunnableHtml,
  extractTitleFromHtml,
} from '../server/appBuilder';
import { callFreeCloudText, parseStopSequences } from '../shared/freeCloudText';
import {
  FLAGSHIP_TIERS,
  formatClaudeResponse,
  formatGeminiRestResponse,
  formatOpenAiResponse,
} from '../server/protocols';
import { chunkText, computeLexicalScore } from '../server/rag';

const STORE_KEY = 'axiom_static_pages_db_v1';

interface StoredDoc extends KnowledgeDocument {
  chunks: DocumentChunkRecord[];
}

interface StoredConversation extends ConversationSummary {
  messages: ChatMessageRecord[];
}

interface StaticStore {
  settings: GatewaySettings;
  conversations: StoredConversation[];
  models: CustomModel[];
  documents: StoredDoc[];
  apiKeys: GatewayApiKey[];
  media: MediaGenerationRecord[];
  logs: RequestLog[];
}

export function shouldUseStaticRuntime(hostname?: string, envFlag?: string): boolean {
  if (envFlag === 'true') return true;
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).toLowerCase();
  return host.endsWith('.github.io');
}

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createDefaultStore(): StaticStore {
  const ts = nowIso();
  const sampleContent = [
    'Axiom is running in static GitHub Pages mode inside your browser.',
    'All conversations, custom models, knowledge documents, and media library items are saved in your browser localStorage.',
    'Chat, Playground, and Build Mode work offline with zero API keys, and Free Cloud Image generation uses Pollinations.AI directly over CORS.',
  ].join('\n\n');
  const rawChunks = chunkText(sampleContent, { chunkSize: 420, overlap: 60 });
  const docId = 'doc-axiom-pages-guide';
  const doc: StoredDoc = {
    id: docId,
    title: 'Axiom GitHub Pages Guide',
    sourceType: 'seed',
    filename: 'axiom-github-pages.md',
    collectionName: 'default',
    charCount: sampleContent.length,
    chunkCount: rawChunks.length,
    embeddingModel: null,
    attachedModelCount: 0,
    createdAt: ts,
    updatedAt: ts,
    chunks: rawChunks.map((chunk, idx) => ({
      id: `${docId}-c${idx}`,
      documentId: docId,
      documentTitle: 'Axiom GitHub Pages Guide',
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      charCount: chunk.charCount,
      hasEmbedding: false,
    })),
  };

  return {
    settings: {
      apiAccessMode: 'open',
      defaultEngineMode: 'cloud',
      updatedAt: ts,
    },
    conversations: [],
    models: [],
    documents: [doc],
    apiKeys: [],
    media: [],
    logs: [],
  };
}

function loadStore(): StaticStore {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) {
      const init = createDefaultStore();
      saveStore(init);
      return init;
    }
    const parsed = JSON.parse(raw) as Partial<StaticStore>;
    return {
      settings: parsed.settings ?? { apiAccessMode: 'open', defaultEngineMode: 'cloud', updatedAt: nowIso() },
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      models: Array.isArray(parsed.models) ? parsed.models : [],
      documents: Array.isArray(parsed.documents) ? parsed.documents : [],
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
      media: Array.isArray(parsed.media) ? parsed.media : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    };
  } catch {
    return createDefaultStore();
  }
}

function saveStore(store: StaticStore): void {
  try {
    // Keep logs and media compact inside browser localStorage quota
    const trimmed: StaticStore = {
      ...store,
      logs: store.logs.slice(0, 80),
      media: store.media.slice(0, 24),
    };
    window.localStorage.setItem(STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota overflow gracefully
  }
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function encodeSseFrames(events: Array<{ event: string; data: unknown }>): string {
  return events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
}

function sseRes(events: Array<{ event: string; data: unknown }>): Response {
  const text = encodeSseFrames(events);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}

function addLog(
  store: StaticStore,
  entry: Omit<RequestLog, 'id' | 'createdAt' | 'totalTokens' | 'requestPayload' | 'responsePayload' | 'errorMessage'> & {
    requestPayload?: unknown;
    responsePayload?: unknown;
    errorMessage?: string | null;
  }
): void {
  const totalTokens = entry.inputTokens + entry.outputTokens;
  store.logs.unshift({
    ...entry,
    errorMessage: entry.errorMessage ?? null,
    id: uid('log'),
    totalTokens,
    requestPayload: JSON.stringify(entry.requestPayload ?? {}),
    responsePayload: JSON.stringify(entry.responsePayload ?? {}),
    createdAt: nowIso(),
  });
  saveStore(store);
}

function computeAnalytics(store: StaticStore): UsageAnalytics {
  const totalRequests = store.logs.length;
  const successes = store.logs.filter((l) => l.statusCode >= 200 && l.statusCode < 400).length;
  const totalInputTokens = store.logs.reduce((s, l) => s + l.inputTokens, 0);
  const totalOutputTokens = store.logs.reduce((s, l) => s + l.outputTokens, 0);
  const avgLatencyMs = totalRequests
    ? Math.round(store.logs.reduce((s, l) => s + l.latencyMs, 0) / totalRequests)
    : 0;

  const byProtoMap = new Map<ApiProtocol, { requests: number; tokens: number }>();
  const byModelMap = new Map<string, { requests: number; tokens: number; latencySum: number }>();

  for (const log of store.logs) {
    const p = byProtoMap.get(log.protocol) ?? { requests: 0, tokens: 0 };
    p.requests += 1;
    p.tokens += log.totalTokens;
    byProtoMap.set(log.protocol, p);

    const m = byModelMap.get(log.modelSlug) ?? { requests: 0, tokens: 0, latencySum: 0 };
    m.requests += 1;
    m.tokens += log.totalTokens;
    m.latencySum += log.latencyMs;
    byModelMap.set(log.modelSlug, m);
  }

  return {
    totalRequests,
    successRate: totalRequests ? Math.round((successes / totalRequests) * 100) : 100,
    avgLatencyMs,
    totalInputTokens,
    totalOutputTokens,
    totalTokens: totalInputTokens + totalOutputTokens,
    byProtocol: Array.from(byProtoMap.entries()).map(([protocol, v]) => ({ protocol, ...v })),
    byModel: Array.from(byModelMap.entries()).map(([modelSlug, v]) => ({
      modelSlug,
      requests: v.requests,
      tokens: v.tokens,
      avgLatencyMs: Math.round(v.latencySum / v.requests),
    })),
  };
}

function searchLocalDocs(store: StaticStore, query: string, docIds?: string[], topK = 4): RetrievedChunk[] {
  const results: RetrievedChunk[] = [];
  for (const doc of store.documents) {
    if (docIds && docIds.length > 0 && !docIds.includes(doc.id)) continue;
    for (const chunk of doc.chunks) {
      const lexicalScore = computeLexicalScore(query, chunk.content);
      if (lexicalScore > 0.05) {
        results.push({
          chunkId: chunk.id,
          documentId: doc.id,
          documentTitle: doc.title,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          score: Number(lexicalScore.toFixed(3)),
          vectorScore: null,
          lexicalScore: Number(lexicalScore.toFixed(3)),
        });
      }
    }
  }
  return results.sort((a, b) => b.score - a.score).slice(0, topK);
}

function stripImageCommand(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:please\s+)?(?:can\s+you\s+|could\s+you\s+)?(?:generate|create|make|draw|paint|render|design|produce|show\s+me)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:free\s+)?(?:\d+\s*(?:s|sec|second|seconds)\s+)?(?:png\s+|webm\s+|animated\s+)?(?:image|picture|photo|photograph|portrait|illustration|artwork|art|drawing|painting|video|clip|animation|scene)\s+(?:of\s+|showing\s+|depicting\s+|featuring\s+|about\s+|with\s+)?/i,
      ''
    )
    .trim();
  return cleaned.length >= 2 ? cleaned : rawPrompt.trim();
}

function getPollinationsSize(aspectRatio: MediaAspectRatio): { width: number; height: number } {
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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

function isBrowserFullBodyAction(text: string): boolean {
  return (
    /\b(walking|walk|walks|strolling|stroll|striding|stride|running|run|runs|jogging|jog|sprinting|hiking|marching|dancing|jumping|leaping|climbing|cycling|biking|riding|swimming|flying|skating|wandering|stepping|crossing|full[\s-]?body|head[\s-]?to[\s-]?toe)\b/i.test(
      text
    ) && !/\b(portrait|headshot|close[\s-]?up|selfie|face|bust)\b/i.test(text)
  );
}

async function generateBrowserAiHordeImage(
  originalFetch: typeof window.fetch,
  promptText: string,
  aspectRatio: MediaAspectRatio,
  seed: number,
  options?: { fullBodyAction?: boolean; style?: string; rawPrompt?: string }
): Promise<{ dataUrl: string; provider: string } | null> {
  const dims =
    aspectRatio === '16:9'
      ? { width: 576, height: 320 }
      : aspectRatio === '4:3'
      ? { width: 512, height: 384 }
      : aspectRatio === '9:16'
      ? { width: 320, height: 576 }
      : { width: 512, height: 512 };
  const isFantasy =
    /\b(armor|armour|knight|samurai|sword|castle|dragon|wizard|witch|medieval|fantasy|magic|angel|goddess|god|demon|elf|warrior|sci-?fi|cyberpunk|space|astronaut|pirate|ninja)\b/i.test(
      options?.rawPrompt || promptText
    );
  const negativePrompt =
    options?.fullBodyAction && !isFantasy
      ? 'nsfw, nude, close-up portrait, headshot, bust shot, cropped legs, cut off feet, medieval armor, fantasy costume, blurry, low quality, deformed, watermark'
      : 'nsfw, nude, blurry, low quality, deformed, mutated, bad anatomy, extra limbs, watermark';
  const preferredModels =
    options?.style === 'pixel' || options?.style === 'watercolor'
      ? ['RevAnimated', 'Anything v5', 'Dreamshaper', 'Deliberate']
      : isFantasy
      ? ['Dreamshaper', 'RevAnimated', 'Deliberate', 'AbsoluteReality']
      : ['AbsoluteReality', 'EpicRealism', 'CyberRealistic', 'Deliberate'];

  const runOnce = async (models?: string[]) => {
    try {
      const payload: Record<string, unknown> = {
        prompt: `${promptText} ### ${negativePrompt}`,
        params: {
          width: dims.width,
          height: dims.height,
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
      if (models && models.length > 0) payload.models = models;
      const submitRes = await originalFetch('https://aihorde.net/api/v2/generate/async', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: '0000000000',
          'Client-Agent': 'AxiomAI:1.0:browser',
        },
        body: JSON.stringify(payload),
      });
      if (!submitRes.ok) return null;
      const submitJson = (await submitRes.json()) as { id?: string };
      if (!submitJson.id) return null;

      for (let attempt = 0; attempt < 26; attempt += 1) {
        await new Promise((r) => window.setTimeout(r, 2_000));
        const checkRes = await originalFetch(
          `https://aihorde.net/api/v2/generate/check/${encodeURIComponent(submitJson.id)}`,
          { headers: { 'Client-Agent': 'AxiomAI:1.0:browser' } }
        );
        if (!checkRes.ok) continue;
        const checkJson = (await checkRes.json()) as { done?: boolean; faulted?: boolean; is_possible?: boolean };
        if (checkJson.faulted || checkJson.is_possible === false) return null;
        if (checkJson.done) {
          const statusRes = await originalFetch(
            `https://aihorde.net/api/v2/generate/status/${encodeURIComponent(submitJson.id)}`,
            { headers: { 'Client-Agent': 'AxiomAI:1.0:browser' } }
          );
          if (!statusRes.ok) return null;
          const statusJson = (await statusRes.json()) as {
            generations?: Array<{ img?: string; model?: string; censored?: boolean }>;
          };
          const gen = statusJson.generations?.[0];
          if (!gen?.img || gen.censored) return null;
          if (gen.img.startsWith('http://') || gen.img.startsWith('https://')) {
            const imgRes = await originalFetch(gen.img);
            if (!imgRes.ok) return null;
            const blob = await imgRes.blob();
            if (blob.size < 2_500) return null;
            return { dataUrl: await blobToDataUrl(blob), provider: `aihorde-${gen.model || 'sd'}` };
          }
          return { dataUrl: `data:image/webp;base64,${gen.img}`, provider: `aihorde-${gen.model || 'sd'}` };
        }
      }
    } catch {
      // Ignore CORS/network failures gracefully
    }
    return null;
  };

  return (await runOnce(preferredModels)) ?? (await runOnce());
}

async function generateBrowserNeuralImage(
  originalFetch: typeof window.fetch,
  blueprint: SceneBlueprint,
  variationHint?: string,
  preferProvider: 'auto' | 'pollinations' | 'aihorde' = 'auto'
): Promise<SceneBlueprint> {
  const subject = stripImageCommand(blueprint.prompt);
  const { width, height } = getPollinationsSize(blueprint.aspectRatio);
  const fullBodyAction = isBrowserFullBodyAction(subject);
  const variationRequestsWide = Boolean(variationHint && /\bfull[\s-]?body|wide|side-profile|low-angle\b/i.test(variationHint));
  const parts = [subject];
  if (fullBodyAction || variationRequestsWide) {
    parts.push('full-body wide shot showing entire figure from head to shoes on the ground, natural candid motion, fully clothed, realistic background depth');
  } else if (/\b(human|person|woman|man|girl|boy|portrait|character|hero|form|figure)\b/i.test(subject)) {
    parts.push('well-framed head-and-shoulders portrait with full face clearly visible, fully clothed, tasteful attire');
  }
  parts.push(`${blueprint.style} style, SFW, high detail, clean composition`);
  if (variationHint?.trim()) parts.push(variationHint.trim());
  const fullPrompt = parts.join(', ').slice(0, 650);

  if (preferProvider === 'aihorde') {
    const horde = await generateBrowserAiHordeImage(originalFetch, fullPrompt, blueprint.aspectRatio, blueprint.seed, {
      fullBodyAction: fullBodyAction || variationRequestsWide,
      style: blueprint.style,
      rawPrompt: blueprint.prompt,
    });
    if (horde) {
      return {
        ...blueprint,
        customSvg: undefined,
        rasterImageDataUrl: horde.dataUrl,
        neuralProvider: horde.provider,
      };
    }
  }

  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(fullPrompt)}?width=${width}&height=${height}&seed=${blueprint.seed}&nologo=true&safe=true&enhance=false`;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 22_000);
    const res = await originalFetch(url, { signal: controller.signal });
    window.clearTimeout(timer);
    if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) {
      const blob = await res.blob();
      if (blob.size > 2_500) {
        const dataUrl = await blobToDataUrl(blob);
        return {
          ...blueprint,
          customSvg: undefined,
          rasterImageDataUrl: dataUrl,
          neuralProvider: 'pollinations-browser',
        };
      }
    }
  } catch {
    // Fall back to AI Horde
  }

  if (preferProvider !== 'aihorde') {
    const horde = await generateBrowserAiHordeImage(originalFetch, fullPrompt, blueprint.aspectRatio, blueprint.seed);
    if (horde) {
      return {
        ...blueprint,
        customSvg: undefined,
        rasterImageDataUrl: horde.dataUrl,
        neuralProvider: horde.provider,
      };
    }
  }
  return blueprint;
}

function summarizeConversation(c: StoredConversation): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    modelSlug: c.modelSlug,
    pinned: c.pinned,
    messageCount: c.messages.length,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function deriveTitle(prompt: string): string {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  return clean.length > 42 ? `${clean.slice(0, 42).trim()}…` : clean || 'New Chat';
}

async function readJsonBody(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {};
  if (typeof init.body === 'string') {
    try {
      return JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

async function handleStaticRequest(
  originalFetch: typeof window.fetch,
  url: URL,
  method: string,
  init?: RequestInit
): Promise<Response | null> {
  const p = url.pathname;
  if (!p.startsWith('/api/') && !p.startsWith('/v1/')) {
    return null;
  }

  const store = loadStore();
  const body = method === 'GET' || method === 'DELETE' ? {} : await readJsonBody(init);
  const started = Date.now();

  // --- Core Config & Analytics ---
  if (p === '/api/tiers' && method === 'GET') {
    return jsonRes({ tiers: FLAGSHIP_TIERS });
  }
  if (p === '/api/analytics' && method === 'GET') {
    return jsonRes({ analytics: computeAnalytics(store) });
  }
  if (p === '/api/settings/gateway') {
    if (method === 'GET') return jsonRes({ settings: store.settings });
    if (method === 'PATCH') {
      if (body.apiAccessMode === 'open' || body.apiAccessMode === 'private-models-only' || body.apiAccessMode === 'key-required') {
        store.settings.apiAccessMode = body.apiAccessMode as ApiAccessMode;
      }
      if (body.defaultEngineMode === 'cloud' || body.defaultEngineMode === 'local') {
        store.settings.defaultEngineMode = body.defaultEngineMode as EngineMode;
      }
      store.settings.updatedAt = nowIso();
      saveStore(store);
      return jsonRes({ settings: store.settings });
    }
  }

  // --- Conversations ---
  if (p === '/api/conversations' && method === 'GET') {
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const list = store.conversations
      .filter((c) => !search || c.title.toLowerCase().includes(search))
      .map(summarizeConversation);
    return jsonRes({ conversations: list });
  }
  if (p === '/api/conversations' && method === 'POST') {
    const ts = nowIso();
    const conv: StoredConversation = {
      id: uid('conv'),
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'New Chat',
      modelSlug: typeof body.modelSlug === 'string' ? body.modelSlug : 'axiom-1-pro',
      pinned: false,
      messageCount: 0,
      createdAt: ts,
      updatedAt: ts,
      messages: [],
    };
    store.conversations.unshift(conv);
    saveStore(store);
    return jsonRes({ conversation: summarizeConversation(conv) }, 201);
  }
  const convMatch = p.match(/^\/api\/conversations\/([^/]+)$/);
  if (convMatch) {
    const id = decodeURIComponent(convMatch[1]);
    const idx = store.conversations.findIndex((c) => c.id === id);
    if (idx === -1) return jsonRes({ error: 'Conversation not found.' }, 404);
    const conv = store.conversations[idx];
    if (method === 'GET') {
      const detail: ConversationDetail = { ...summarizeConversation(conv), messages: conv.messages };
      return jsonRes({ conversation: detail });
    }
    if (method === 'PATCH') {
      if (typeof body.title === 'string') conv.title = body.title;
      if (typeof body.pinned === 'boolean') conv.pinned = body.pinned;
      if (typeof body.modelSlug === 'string') conv.modelSlug = body.modelSlug;
      conv.updatedAt = nowIso();
      saveStore(store);
      return jsonRes({ conversation: summarizeConversation(conv) });
    }
    if (method === 'DELETE') {
      store.conversations.splice(idx, 1);
      saveStore(store);
      return jsonRes({ ok: true });
    }
  }

  // --- Media Generation ---
  if (p === '/api/media' && method === 'GET') {
    const kind = url.searchParams.get('kind');
    const items = store.media.filter((m) => !kind || kind === 'all' || m.kind === kind);
    return jsonRes({ items });
  }
  if (p === '/api/media' && method === 'POST') {
    const item: MediaGenerationRecord = {
      id: uid('media'),
      kind: body.kind === 'video' ? 'video' : 'image',
      prompt: String(body.prompt || ''),
      style: normalizeArtStyle(String(body.style || 'editorial')),
      aspectRatio: normalizeAspectRatio(String(body.aspectRatio || '16:9')),
      durationSec: normalizeVideoDuration(Number(body.durationSec || 5)),
      seed: Number(body.seed || 1),
      engine: body.engine === 'local' ? 'local' : 'cloud',
      blueprint: body.blueprint as SceneBlueprint,
      imageDataUrl: typeof body.imageDataUrl === 'string' ? body.imageDataUrl : null,
      createdAt: nowIso(),
    };
    store.media.unshift(item);
    saveStore(store);
    return jsonRes({ item }, 201);
  }
  const mediaDel = p.match(/^\/api\/media\/([^/]+)$/);
  if (mediaDel && method === 'DELETE') {
    const id = decodeURIComponent(mediaDel[1]);
    store.media = store.media.filter((m) => m.id !== id);
    saveStore(store);
    return jsonRes({ ok: true });
  }
  if (p === '/api/media/generate' && method === 'POST') {
    const kind: 'image' | 'video' = body.kind === 'video' ? 'video' : 'image';
    const prompt = String(body.prompt || 'Editorial sunrise over mountains').trim();
    const style = normalizeArtStyle(body.style ? String(body.style) : undefined);
    const aspectRatio = normalizeAspectRatio(body.aspectRatio ? String(body.aspectRatio) : undefined);
    const quality: MediaQuality = normalizeMediaQuality(body.quality ? String(body.quality) : undefined);
    const durationSec = normalizeVideoDuration(body.durationSec ? Number(body.durationSec) : 5);
    const seed = typeof body.seed === 'number' && Number.isFinite(body.seed) ? Math.abs(Math.round(body.seed)) : Math.floor(Math.random() * 999_999);
    const engine: EngineMode = body.engine === 'local' ? 'local' : 'cloud';
    const variationHint = typeof body.variationHint === 'string' ? body.variationHint : undefined;
    const preferProvider: 'auto' | 'pollinations' | 'aihorde' =
      body.preferProvider === 'aihorde' || body.preferProvider === 'pollinations'
        ? body.preferProvider
        : 'auto';

    let blueprint = parsePromptToSceneBlueprint({
      prompt,
      style,
      aspectRatio,
      quality,
      durationSec,
      seed,
      ambientAudio: Boolean(body.ambientAudio),
    });

    if (engine === 'cloud') {
      blueprint = await generateBrowserNeuralImage(originalFetch, blueprint, variationHint, preferProvider);
    }

    const svg = renderBlueprintToSvg(blueprint);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const latencyMs = Date.now() - started;

    addLog(store, {
      source: 'media',
      protocol: kind,
      endpoint: '/api/media/generate',
      modelSlug: kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      apiKeyName: null,
      statusCode: 200,
      latencyMs,
      inputTokens: Math.max(4, Math.ceil(prompt.length / 4)),
      outputTokens: 64,
      promptPreview: prompt.slice(0, 120),
      retrievedChunks: [],
    });

    return jsonRes({
      kind,
      blueprint,
      svg,
      svgDataUrl: blueprint.rasterImageDataUrl || svgDataUrl,
      engineUsed: blueprint.rasterImageDataUrl ? 'cloud' : 'local',
      latencyMs,
    });
  }

  // --- Chat Media Turn Persistence ---
  if (p === '/api/chat/media' && method === 'POST') {
    const prompt = String(body.prompt || '');
    const modelSlug = String(body.modelSlug || 'axiom-1-pro');
    const media = body.media as ChatMessageMedia;
    let conv = store.conversations.find((c) => c.id === body.conversationId);
    const ts = nowIso();
    if (!conv) {
      conv = {
        id: uid('conv'),
        title: deriveTitle(prompt),
        modelSlug,
        pinned: false,
        messageCount: 0,
        createdAt: ts,
        updatedAt: ts,
        messages: [],
      };
      store.conversations.unshift(conv);
    }
    const userMessage: ChatMessageRecord = {
      id: uid('msg'),
      conversationId: conv.id,
      role: 'user',
      content: prompt,
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      modelSlug,
      inputTokens: Math.ceil(prompt.length / 4),
      outputTokens: 0,
      latencyMs: null,
      createdAt: ts,
    };
    const assistantMessage: ChatMessageRecord = {
      id: uid('msg'),
      conversationId: conv.id,
      role: 'assistant',
      content:
        media.kind === 'video'
          ? `Generated a ${media.durationSec ?? 5}s animated WebM scene (${media.style}, ${media.aspectRatio}). Play it below or click **Download WebM**.`
          : `Generated a ${media.style} PNG image (${media.aspectRatio}) right in your browser. Download it or click **Animate to Video** below.`,
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      media,
      modelSlug: media.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      executedEngine: 'axiom-local',
      inputTokens: Math.ceil(prompt.length / 4),
      outputTokens: 32,
      latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : 120,
      createdAt: nowIso(),
    };
    conv.messages.push(userMessage, assistantMessage);
    conv.updatedAt = nowIso();
    saveStore(store);
    return jsonRes({ conversationId: conv.id, title: conv.title, userMessage, assistantMessage }, 201);
  }

  // --- Chat Stream (Browser Local Engine + Inline Free Neural Media) ---
  if (p === '/api/chat/stream' && method === 'POST') {
    const prompt = String(body.prompt || '');
    const modelSlug = String(body.modelSlug || 'axiom-1-pro');
    const engineMode: EngineMode = body.engineMode === 'local' ? 'local' : 'cloud';
    const ts = nowIso();

    let conv = store.conversations.find((c) => c.id === body.conversationId);
    if (!conv) {
      conv = {
        id: uid('conv'),
        title: deriveTitle(prompt),
        modelSlug,
        pinned: false,
        messageCount: 0,
        createdAt: ts,
        updatedAt: ts,
        messages: [],
      };
      store.conversations.unshift(conv);
    }

    const userMsg: ChatMessageRecord = {
      id: uid('msg'),
      conversationId: conv.id,
      role: 'user',
      content: prompt,
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      modelSlug,
      inputTokens: Math.ceil(prompt.length / 4),
      outputTokens: 0,
      latencyMs: null,
      createdAt: ts,
    };
    if (!body.skipUserAppend) conv.messages.push(userMsg);

    const retrievedChunks = searchLocalDocs(store, prompt, undefined, 3);
    const localReply = generateLocalChatReply({ prompt, retrievedChunks });
    let media: ChatMessageMedia | null = null;
    let assistantText = localReply.text;

    if (localReply.mediaIntent) {
      let bp = parsePromptToSceneBlueprint({
        prompt: localReply.mediaIntent.prompt,
        style: localReply.mediaIntent.style,
        aspectRatio: localReply.mediaIntent.aspectRatio,
        durationSec: localReply.mediaIntent.durationSec,
        seed: Math.floor(Math.random() * 999_999),
      });
      if (engineMode === 'cloud') {
        bp = await generateBrowserNeuralImage(originalFetch, bp);
      }
      media = {
        kind: localReply.mediaIntent.kind,
        prompt: bp.prompt,
        style: bp.style,
        aspectRatio: bp.aspectRatio,
        durationSec: bp.durationSec,
        seed: bp.seed,
        engine: bp.rasterImageDataUrl ? 'cloud' : 'local',
        blueprint: bp,
        imageDataUrl: bp.rasterImageDataUrl,
      };
      assistantText =
        media.kind === 'video'
          ? `Generated a ${media.durationSec ?? 5}s animated WebM scene (${media.style}, ${media.aspectRatio}). Play it below or click **Download WebM**.`
          : `Generated a ${media.style} PNG image (${media.aspectRatio}). Download it below or click **Animate to Video**.`;
    }

    const latencyMs = Date.now() - started;
    const assistantMsg: ChatMessageRecord = {
      id: typeof body.replaceMessageId === 'string' ? body.replaceMessageId : uid('msg'),
      conversationId: conv.id,
      role: 'assistant',
      content: assistantText,
      thinkingText: localReply.thinkingText,
      thinkingDurationMs: latencyMs,
      citations: [],
      attachments: [],
      retrievedChunks,
      media,
      modelSlug: media ? (media.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free') : modelSlug,
      executedEngine: 'axiom-local',
      fallbackNotice:
        engineMode === 'cloud' && !media
          ? 'Running in browser-local GitHub Pages mode (no server key required).'
          : null,
      inputTokens: localReply.inputTokens,
      outputTokens: localReply.outputTokens,
      latencyMs,
      createdAt: nowIso(),
    };
    const replaceIdx = body.replaceMessageId ? conv.messages.findIndex((m) => m.id === body.replaceMessageId) : -1;
    if (replaceIdx >= 0) conv.messages[replaceIdx] = assistantMsg;
    else conv.messages.push(assistantMsg);
    conv.updatedAt = nowIso();
    addLog(store, {
      source: 'chat',
      protocol: 'chat',
      endpoint: '/api/chat/stream',
      modelSlug: assistantMsg.modelSlug || modelSlug,
      apiKeyName: null,
      statusCode: 200,
      latencyMs,
      inputTokens: localReply.inputTokens,
      outputTokens: localReply.outputTokens,
      promptPreview: prompt.slice(0, 120),
      retrievedChunks,
    });

    return sseRes([
      {
        event: 'meta',
        data: {
          conversationId: conv.id,
          userMessageId: userMsg.id,
          title: conv.title,
          modelSlug,
          baseEngine: 'axiom-local',
          retrievedChunks,
        },
      },
      { event: 'thought', data: { text: localReply.thinkingText } },
      { event: 'delta', data: { text: assistantText } },
      {
        event: 'done',
        data: {
          message: assistantMsg,
          latencyMs,
          thinkingDurationMs: latencyMs,
          citations: [],
          executedEngine: 'axiom-local',
          usage: {
            promptTokens: localReply.inputTokens,
            completionTokens: localReply.outputTokens,
            totalTokens: localReply.inputTokens + localReply.outputTokens,
          },
        },
      },
    ]);
  }

  // --- Build Mode (/api/build/generate) ---
  if (p === '/api/build/generate' && method === 'POST') {
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return jsonRes({ error: 'Prompt is required.' }, 400);
    const currentCode = typeof body.currentCode === 'string' ? body.currentCode : undefined;
    const requestedEngine = body.engineMode === 'cloud' ? 'cloud' : 'local';

    if (requestedEngine === 'cloud') {
      try {
        const userTurn = currentCode?.trim()
          ? `Here is the current working HTML app code:\n\`\`\`html\n${currentCode.slice(0, 40_000)}\n\`\`\`\n\nUser request to modify or expand the app: ${prompt}\nReturn a brief 1-2 sentence summary followed by the complete updated \`\`\`html ... \`\`\` file.`
          : `Build this interactive web app: ${prompt}\nReturn a brief 1-2 sentence summary followed by a complete, runnable, self-contained \`\`\`html ... \`\`\` file.`;
        const cloud = await callFreeCloudText({
          messages: [
            { role: 'system', content: BUILDER_SYSTEM_INSTRUCTION },
            { role: 'user', content: userTurn },
          ],
          temperature: 0.45,
          maxTokens: 4096,
          timeoutMs: 45_000,
        });
        const html = extractRunnableHtml(cloud.text);
        if (html) {
          const title = extractTitleFromHtml(html, prompt);
          const summary = extractBuildSummary(cloud.text, title);
          const latencyMs = Date.now() - started;
          addLog(store, {
            source: 'playground',
            protocol: 'chat',
            endpoint: '/api/build/generate',
            modelSlug: 'axiom-build-cloud',
            apiKeyName: null,
            statusCode: 200,
            latencyMs,
            inputTokens: cloud.usage.promptTokens,
            outputTokens: cloud.usage.completionTokens,
            promptPreview: prompt.slice(0, 120),
            retrievedChunks: [],
          });
          return jsonRes({ title, summary, html, engineUsed: 'cloud', latencyMs });
        }
      } catch {
        // Fall back seamlessly to local builder
      }
    }

    const built = buildLocalInteractiveApp(prompt, currentCode);
    const latencyMs = Date.now() - started;
    addLog(store, {
      source: 'playground',
      protocol: 'chat',
      endpoint: '/api/build/generate',
      modelSlug: 'axiom-build-local',
      apiKeyName: null,
      statusCode: 200,
      latencyMs,
      inputTokens: Math.ceil(prompt.length / 4),
      outputTokens: Math.ceil(built.html.length / 4),
      promptPreview: prompt.slice(0, 120),
      retrievedChunks: [],
    });
    return jsonRes({ ...built, latencyMs });
  }

  // --- Playground (/api/playground/run) ---
  if (p === '/api/playground/run' && method === 'POST') {
    const rawTurns = Array.isArray(body.turns) ? (body.turns as Array<{ role?: string; content?: string }>) : [];
    const cleanTurns = rawTurns
      .filter((t) => typeof t.content === 'string' && t.content.trim().length > 0)
      .map((t) => ({
        role: (t.role === 'model' || t.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: String(t.content),
      }));
    const lastPrompt = cleanTurns[cleanTurns.length - 1]?.content.trim() ?? '';
    if (!lastPrompt) return jsonRes({ error: 'Add at least one prompt message.' }, 400);

    const systemInstruction = String(body.systemInstruction || '');
    const responseFormat = body.responseFormat === 'json' ? 'json' : 'text';
    const temperature = typeof body.temperature === 'number' ? body.temperature : 0.7;
    const topP = typeof body.topP === 'number' ? body.topP : undefined;
    const maxOutputTokens = typeof body.maxOutputTokens === 'number' ? body.maxOutputTokens : 2048;
    const thinkingLevel =
      body.thinkingLevel === 'MINIMAL' || body.thinkingLevel === 'LOW' || body.thinkingLevel === 'MEDIUM' || body.thinkingLevel === 'HIGH'
        ? body.thinkingLevel
        : 'LOW';
    const stopSequences = Array.isArray(body.stopSequences)
      ? body.stopSequences.map(String).filter(Boolean)
      : typeof body.stopSequences === 'string'
      ? parseStopSequences(body.stopSequences)
      : [];

    if (body.engineMode === 'cloud') {
      try {
        const cloud = await callFreeCloudText({
          messages: [
            ...(systemInstruction.trim() ? [{ role: 'system' as const, content: systemInstruction.trim() }] : []),
            ...cleanTurns,
          ],
          temperature,
          topP,
          maxTokens: maxOutputTokens,
          stopSequences,
          responseFormat,
          timeoutMs: 28_000,
        });
        const latencyMs = Date.now() - started;
        addLog(store, {
          source: 'playground',
          protocol: 'chat',
          endpoint: '/api/playground/run',
          modelSlug: cloud.modelUsed,
          apiKeyName: null,
          statusCode: 200,
          latencyMs,
          inputTokens: cloud.usage.promptTokens,
          outputTokens: cloud.usage.completionTokens,
          promptPreview: lastPrompt.slice(0, 120),
          retrievedChunks: [],
        });
        const events: Array<{ event: string; data: unknown }> = [];
        if (body.includeThoughts) {
          events.push({ event: 'thought', data: { text: `Executed on ${cloud.modelUsed} (keyless Free Cloud · temp=${temperature.toFixed(2)}).` } });
        }
        events.push({ event: 'delta', data: { text: cloud.text } });
        events.push({
          event: 'done',
          data: {
            latencyMs,
            executedEngine: cloud.modelUsed,
            citations: [],
            usage: cloud.usage,
          },
        });
        return sseRes(events);
      } catch {
        // Fall back smoothly to local engine
      }
    }

    const localReply = generateLocalChatReply({
      prompt: lastPrompt,
      systemInstruction,
      responseFormat,
      historyCount: Math.max(0, cleanTurns.length - 1),
      history: cleanTurns.slice(0, -1),
      thinkingLevel,
      temperature,
      maxOutputTokens,
      stopSequences,
    });
    const latencyMs = Date.now() - started;
    addLog(store, {
      source: 'playground',
      protocol: 'chat',
      endpoint: '/api/playground/run',
      modelSlug: String(body.modelSlug || 'axiom-local'),
      apiKeyName: null,
      statusCode: 200,
      latencyMs,
      inputTokens: localReply.inputTokens,
      outputTokens: localReply.outputTokens,
      promptPreview: lastPrompt.slice(0, 120),
      retrievedChunks: [],
    });
    const events: Array<{ event: string; data: unknown }> = [];
    if (body.includeThoughts && localReply.thinkingText) {
      events.push({ event: 'thought', data: { text: localReply.thinkingText } });
    }
    events.push({ event: 'delta', data: { text: localReply.text } });
    events.push({
      event: 'done',
      data: {
        latencyMs,
        executedEngine: 'axiom-local',
        citations: [],
        fallbackNotice: body.engineMode === 'cloud' ? 'Free Cloud was busy — answered instantaneously locally.' : null,
        usage: {
          promptTokens: localReply.inputTokens,
          completionTokens: localReply.outputTokens,
          totalTokens: localReply.inputTokens + localReply.outputTokens,
        },
      },
    });
    return sseRes(events);
  }

  // --- Custom Models ---
  if (p === '/api/models' && method === 'GET') {
    return jsonRes({ models: store.models });
  }
  if (p === '/api/models' && method === 'POST') {
    const ts = nowIso();
    const model: CustomModel = {
      id: uid('mod'),
      slug: String(body.slug || uid('model')).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      name: String(body.name || 'Custom Model'),
      description: String(body.description || ''),
      baseModel: 'axiom-local',
      systemInstruction: String(body.systemInstruction || ''),
      thinkingLevel: 'MINIMAL',
      responseFormat: body.responseFormat === 'json' ? 'json' : 'text',
      enableSearchGrounding: Boolean(body.enableSearchGrounding),
      requireApiKey: Boolean(body.requireApiKey),
      ragTopK: Number(body.ragTopK || 3),
      ragMinScore: Number(body.ragMinScore || 0.1),
      documentIds: Array.isArray(body.documentIds) ? (body.documentIds as string[]) : [],
      createdAt: ts,
      updatedAt: ts,
    };
    store.models.unshift(model);
    saveStore(store);
    return jsonRes({ model }, 201);
  }
  const modMatch = p.match(/^\/api\/models\/([^/]+)$/);
  if (modMatch) {
    const id = decodeURIComponent(modMatch[1]);
    const idx = store.models.findIndex((m) => m.id === id);
    if (idx === -1) return jsonRes({ error: 'Model not found.' }, 404);
    if (method === 'PUT') {
      store.models[idx] = { ...store.models[idx], ...(body as Partial<CustomModel>), updatedAt: nowIso() };
      saveStore(store);
      return jsonRes({ model: store.models[idx] });
    }
    if (method === 'DELETE') {
      store.models.splice(idx, 1);
      saveStore(store);
      return jsonRes({ ok: true });
    }
  }

  // --- Knowledge Base Docs ---
  if (p === '/api/documents' && method === 'GET') {
    const documents: KnowledgeDocument[] = store.documents.map(({ chunks: _c, ...rest }) => rest);
    return jsonRes({ documents });
  }
  if (p === '/api/documents' && method === 'POST') {
    const ts = nowIso();
    const content = String(body.content || '');
    const id = uid('doc');
    const pieces = chunkText(content, {
      chunkSize: Number(body.chunkSize || 600),
      overlap: Number(body.overlap || 80),
    });
    const title = String(body.title || 'Untitled Document');
    const doc: StoredDoc = {
      id,
      title,
      sourceType: body.sourceType === 'upload' ? 'upload' : 'paste',
      filename: String(body.filename || `${title.toLowerCase().replace(/\s+/g, '-')}.txt`),
      collectionName: String(body.collectionName || 'default'),
      charCount: content.length,
      chunkCount: pieces.length,
      embeddingModel: null,
      attachedModelCount: 0,
      createdAt: ts,
      updatedAt: ts,
      chunks: pieces.map((c, i) => ({
        id: `${id}-c${i}`,
        documentId: id,
        documentTitle: title,
        chunkIndex: c.chunkIndex,
        content: c.content,
        charCount: c.charCount,
        hasEmbedding: false,
      })),
    };
    store.documents.unshift(doc);
    saveStore(store);
    const { chunks: _c, ...meta } = doc;
    return jsonRes({ document: meta }, 201);
  }
  if (p === '/api/documents/search' && method === 'POST') {
    const results = searchLocalDocs(
      store,
      String(body.query || ''),
      Array.isArray(body.documentIds) ? (body.documentIds as string[]) : undefined,
      Number(body.topK || 4)
    );
    return jsonRes({ results, mode: 'lexical' });
  }
  const chunksMatch = p.match(/^\/api\/documents\/([^/]+)\/chunks$/);
  if (chunksMatch && method === 'GET') {
    const doc = store.documents.find((d) => d.id === decodeURIComponent(chunksMatch[1]));
    return jsonRes({ chunks: doc?.chunks ?? [] });
  }
  const docDel = p.match(/^\/api\/documents\/([^/]+)$/);
  if (docDel && method === 'DELETE') {
    const id = decodeURIComponent(docDel[1]);
    store.documents = store.documents.filter((d) => d.id !== id);
    saveStore(store);
    return jsonRes({ ok: true });
  }

  // --- API Keys ---
  if (p === '/api/keys' && method === 'GET') {
    return jsonRes({ keys: store.apiKeys });
  }
  if (p === '/api/keys' && method === 'POST') {
    const rand = Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
    const rawKey = `ax_live_${rand}`;
    const key: GatewayApiKey = {
      id: uid('key'),
      name: String(body.name || 'Browser Key'),
      keyPrefix: rawKey.slice(0, 14),
      allowedModelSlugs: Array.isArray(body.allowedModelSlugs) ? (body.allowedModelSlugs as string[]) : null,
      revokedAt: null,
      lastUsedAt: null,
      requestCount: 0,
      totalTokens: 0,
      createdAt: nowIso(),
    };
    store.apiKeys.unshift(key);
    saveStore(store);
    const created: CreatedGatewayApiKey = { ...key, rawKey };
    return jsonRes({ key: created }, 201);
  }
  const revMatch = p.match(/^\/api\/keys\/([^/]+)\/revoke$/);
  if (revMatch && method === 'POST') {
    const k = store.apiKeys.find((item) => item.id === decodeURIComponent(revMatch[1]));
    if (!k) return jsonRes({ error: 'Key not found.' }, 404);
    k.revokedAt = nowIso();
    saveStore(store);
    return jsonRes({ key: k });
  }
  const keyDel = p.match(/^\/api\/keys\/([^/]+)$/);
  if (keyDel && method === 'DELETE') {
    const id = decodeURIComponent(keyDel[1]);
    store.apiKeys = store.apiKeys.filter((item) => item.id !== id);
    saveStore(store);
    return jsonRes({ ok: true });
  }

  // --- Logs ---
  if (p === '/api/logs' && method === 'GET') {
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const protocol = url.searchParams.get('protocol');
    const status = url.searchParams.get('status');
    const logs = store.logs.filter((l) => {
      if (search && !l.promptPreview.toLowerCase().includes(search) && !l.modelSlug.toLowerCase().includes(search)) return false;
      if (protocol && protocol !== 'all' && l.protocol !== protocol) return false;
      if (status === 'success' && l.statusCode >= 400) return false;
      if (status === 'error' && l.statusCode < 400) return false;
      return true;
    });
    return jsonRes({ logs });
  }
  if (p === '/api/logs' && method === 'DELETE') {
    store.logs = [];
    saveStore(store);
    return jsonRes({ ok: true });
  }

  // --- OpenAI / Claude / Gemini / Media Gateway Endpoints (in-browser tester) ---
  if (p === '/v1/models' && method === 'GET') {
    return jsonRes({
      object: 'list',
      data: [
        ...FLAGSHIP_TIERS.map((t) => ({ id: t.slug, object: 'model', owned_by: 'axiom' })),
        ...store.models.map((m) => ({ id: m.slug, object: 'model', owned_by: 'axiom-custom' })),
      ],
    });
  }
  if (p === '/v1/chat/completions' || p === '/v1/messages' || p.startsWith('/v1/models/')) {
    const prompt = String(
      (body.messages as Array<{ content?: string }> | undefined)?.slice(-1)[0]?.content ||
      body.prompt ||
      'Hello Axiom'
    );
    const modelSlug = String(body.model || 'axiom-local');
    const reply = generateLocalChatReply({ prompt });
    const latencyMs = Date.now() - started;
    const totalTokens = reply.inputTokens + reply.outputTokens;
    const reqId = uid('resp');
    if (p === '/v1/messages') {
      return jsonRes(
        formatClaudeResponse({
          id: reqId,
          modelSlug,
          text: reply.text,
          thinkingText: reply.thinkingText,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
        })
      );
    }
    if (p.startsWith('/v1/models/')) {
      return jsonRes(
        formatGeminiRestResponse({
          modelSlug,
          text: reply.text,
          thinkingText: reply.thinkingText,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
          totalTokens,
          citations: [],
        })
      );
    }
    return jsonRes(
      formatOpenAiResponse({
        id: reqId,
        createdUnix: Math.floor(Date.now() / 1000),
        modelSlug,
        baseEngine: 'axiom-local',
        text: reply.text,
        thinkingText: reply.thinkingText,
        latencyMs,
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
        totalTokens,
        retrievedChunks: [],
        citations: [],
      })
    );
  }
  if (p === '/v1/images/generations' || p === '/v1/videos/generations') {
    const isVideo = p.includes('videos');
    const prompt = String(body.prompt || 'Editorial mountain sunrise');
    let bp = parsePromptToSceneBlueprint({
      prompt,
      style: normalizeArtStyle(body.style ? String(body.style) : undefined),
      aspectRatio: normalizeAspectRatio(body.aspect_ratio ? String(body.aspect_ratio) : undefined),
      durationSec: normalizeVideoDuration(body.duration_sec ? Number(body.duration_sec) : 5),
      seed: Math.floor(Math.random() * 999_999),
    });
    bp = await generateBrowserNeuralImage(originalFetch, bp);
    const svg = renderBlueprintToSvg(bp);
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return jsonRes(
      isVideo
        ? { id: uid('vid'), model: 'axiom-video-free', poster_data_url: bp.rasterImageDataUrl || svgUrl, blueprint: bp }
        : { created: Math.floor(Date.now() / 1000), data: [{ url: bp.rasterImageDataUrl || svgUrl }], blueprint: bp }
    );
  }

  return jsonRes({ error: `Static GitHub Pages route not found: ${p}` }, 404);
}

let installed = false;

export function installStaticRuntimeIfNeeded(): void {
  if (installed || typeof window === 'undefined') return;
  if (!shouldUseStaticRuntime(window.location.hostname, import.meta.env.VITE_STATIC_MODE)) return;

  installed = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, window.location.origin);
    if (url.origin !== window.location.origin) {
      return originalFetch(input, init);
    }
    const method = (init?.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
    const handled = await handleStaticRequest(originalFetch, url, method, init);
    return handled ?? originalFetch(input, init);
  };
}
