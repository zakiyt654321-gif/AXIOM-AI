import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  addApiKeyTokens,
  appendConversationMessage,
  authenticateGatewayKey,
  clearRequestLogs,
  createApiKey,
  createConversation,
  createDocumentWithChunks,
  createMediaGeneration,
  createModel,
  deleteApiKey,
  deleteConversation,
  deleteDocument,
  deleteMediaGeneration,
  deleteModel,
  getCandidateChunks,
  getConversationById,
  getDocumentChunks,
  getGatewaySettings,
  getModelById,
  getModelBySlug,
  getUsageAnalytics,
  listApiKeys,
  listConversations,
  listDocuments,
  listMediaGenerations,
  listModels,
  queryRequestLogs,
  recordRequestLog,
  revokeApiKey,
  updateAssistantMessage,
  updateConversation,
  updateGatewaySettings,
  updateModel,
} from './src/server/db';
import {
  evaluateGatewayAccess,
  extractApiKeyFromHeaders,
  isModelAllowedByScope,
} from './src/server/auth';
import {
  embedQuery,
  embedTexts,
  enhanceSceneBlueprintWithCloud,
  formatGeminiError,
  generateModelReply,
  streamModelReply,
  type ChatTurnInput,
} from './src/server/gemini';
import { detectChatMediaIntent, generateLocalChatReply } from './src/server/localChat';
import {
  BUILDER_SYSTEM_INSTRUCTION,
  buildLocalInteractiveApp,
  extractBuildSummary,
  extractRunnableHtml,
  extractTitleFromHtml,
} from './src/server/appBuilder';
import { normalizePlaygroundTurns } from './src/shared/playgroundSnippets';
import { callFreeCloudText, parseStopSequences } from './src/shared/freeCloudText';
import {
  FLAGSHIP_TIERS,
  formatClaudeResponse,
  formatGeminiRestResponse,
  formatOpenAiResponse,
  getBuiltInTier,
  parseClaudeMessagesRequest,
  parseGeminiRestRequest,
  resolveModelForExecution,
  type ResolvedExecutionModel,
} from './src/server/protocols';
import {
  buildAugmentedSystemInstruction,
  chunkText,
  isValidModelSlug,
  normalizeThinkingLevel,
  rankChunksHybrid,
  sanitizeModelSlug,
} from './src/server/rag';
import {
  normalizeArtStyle,
  normalizeAspectRatio,
  normalizeMediaQuality,
  normalizeVideoDuration,
  parsePromptToSceneBlueprint,
  renderBlueprintToSvg,
} from './src/shared/mediaEngine';
import type {
  ApiAccessMode,
  ApiProtocol,
  BaseEngineId,
  ChatAttachment,
  ChatMessageMedia,
  CustomModelInput,
  EngineMode,
  ReasoningLevel,
  ResponseFormat,
  RetrievedChunk,
  SceneBlueprint,
} from './src/types';

const PORT = Number(process.env.PORT) || 3000;
const MAX_DOC_BYTES = 500_000; // 500 KB max RAG document
const MAX_ATTACHMENT_BYTES = 4_500_000; // 4.5 MB max image/PDF attachment
const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'text/javascript',
  'text/typescript',
  'text/x-python',
]);

function parseModelInput(body: Record<string, unknown>): { data?: CustomModelInput; error?: string } {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 100) {
    return { error: 'Model name is required and must be under 100 characters.' };
  }

  const rawSlug = typeof body.slug === 'string' && body.slug.trim() ? body.slug : name;
  const slug = sanitizeModelSlug(rawSlug);
  if (!isValidModelSlug(slug)) {
    return {
      error: 'Model slug must be 2–64 lowercase letters, numbers, and hyphens (e.g., support-concierge).',
    };
  }
  if (getBuiltInTier(slug)) {
    return { error: `Slug "${slug}" is reserved for a built-in Axiom flagship tier.` };
  }

  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '';
  const baseModel: BaseEngineId =
    body.baseModel === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : body.baseModel === 'axiom-local'
        ? 'axiom-local'
        : 'gemini-4-hydrogen';
  const systemInstruction =
    typeof body.systemInstruction === 'string' ? body.systemInstruction.slice(0, 16000) : '';
  const thinkingLevel: ReasoningLevel = normalizeThinkingLevel(
    baseModel,
    typeof body.thinkingLevel === 'string' ? body.thinkingLevel : 'MEDIUM'
  );
  const responseFormat: ResponseFormat = body.responseFormat === 'json' ? 'json' : 'text';
  const enableSearchGrounding = baseModel === 'axiom-local' ? false : Boolean(body.enableSearchGrounding);
  const requireApiKey = Boolean(body.requireApiKey);

  const ragTopKNum = Number(body.ragTopK);
  const ragTopK = Number.isFinite(ragTopKNum) ? Math.max(1, Math.min(8, Math.round(ragTopKNum))) : 3;

  const ragMinScoreNum = Number(body.ragMinScore);
  const ragMinScore = Number.isFinite(ragMinScoreNum)
    ? Math.max(0, Math.min(0.95, Number(ragMinScoreNum.toFixed(2))))
    : 0.12;

  const documentIds = Array.isArray(body.documentIds)
    ? body.documentIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];

  return {
    data: {
      slug,
      name,
      description,
      baseModel,
      systemInstruction,
      thinkingLevel,
      responseFormat,
      enableSearchGrounding,
      requireApiKey,
      ragTopK,
      ragMinScore,
      documentIds,
    },
  };
}

function sanitizeAttachments(raw: unknown): { attachments: ChatAttachment[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { attachments: [] };
  }
  if (raw.length > 4) {
    return { attachments: [], error: 'Attach at most 4 files per message.' };
  }
  const clean: ChatAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : 'attachment';
    const mimeType = typeof rec.mimeType === 'string' ? rec.mimeType.trim() : 'text/plain';
    const sizeBytes = Number(rec.sizeBytes) || 0;
    const kind = rec.kind === 'image' ? 'image' : rec.kind === 'pdf' ? 'pdf' : 'text';

    if (sizeBytes > MAX_ATTACHMENT_BYTES) {
      return { attachments: [], error: `Attachment "${name}" exceeds the 4.5 MB limit.` };
    }
    if (kind !== 'text' && !ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
      return { attachments: [], error: `Unsupported file type "${mimeType}" for "${name}".` };
    }

    clean.push({
      id: typeof rec.id === 'string' ? rec.id : `att-${crypto.randomUUID().slice(0, 8)}`,
      name,
      mimeType,
      sizeBytes,
      kind,
      dataBase64: typeof rec.dataBase64 === 'string' ? rec.dataBase64 : undefined,
      textContent: typeof rec.textContent === 'string' ? rec.textContent.slice(0, 40000) : undefined,
    });
  }
  return { attachments: clean };
}

async function retrieveContextForModel(
  model: Pick<ResolvedExecutionModel, 'documentIds' | 'ragTopK' | 'ragMinScore'>,
  queryText: string
): Promise<RetrievedChunk[]> {
  if (!model.documentIds.length || !queryText.trim()) {
    return [];
  }
  const candidates = getCandidateChunks(model.documentIds);
  if (candidates.length === 0) {
    return [];
  }
  const hasAnyEmbeddings = candidates.some((c) => c.embedding !== null);
  const queryEmbedding = hasAnyEmbeddings ? await embedQuery(queryText) : null;

  return rankChunksHybrid({
    query: queryText,
    queryEmbedding,
    candidates,
    topK: model.ragTopK,
    minScore: model.ragMinScore,
  });
}

function normalizeOpenAiMessages(rawMessages: unknown): ChatTurnInput[] | null {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return null;
  }
  const turns: ChatTurnInput[] = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const roleRaw = rec.role;
    if (roleRaw !== 'user' && roleRaw !== 'assistant') continue;

    let text = '';
    if (typeof rec.content === 'string') {
      text = rec.content;
    } else if (Array.isArray(rec.content)) {
      text = rec.content
        .map((p) =>
          p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string'
            ? (p as { text: string }).text
            : ''
        )
        .filter(Boolean)
        .join('\n');
    }
    if (text.trim()) {
      turns.push({ role: roleRaw, content: text });
    }
  }
  return turns.length > 0 ? turns : null;
}

function deriveThreadTitle(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (!singleLine) return 'New Chat';
  if (singleLine.length <= 54) return singleLine;
  return `${singleLine.slice(0, 52).trim()}…`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '32mb' }));

  // --- Built-In Tiers & Usage Analytics (/api/*) ---

  app.get('/api/tiers', (_req: Request, res: Response) => {
    res.json({ tiers: FLAGSHIP_TIERS });
  });

  app.get('/api/analytics', (_req: Request, res: Response) => {
    res.json({ analytics: getUsageAnalytics() });
  });

  app.get('/api/settings/gateway', (_req: Request, res: Response) => {
    res.json({ settings: getGatewaySettings() });
  });

  app.patch('/api/settings/gateway', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const apiAccessMode: ApiAccessMode | undefined =
      body.apiAccessMode === 'open' ||
      body.apiAccessMode === 'private-models-only' ||
      body.apiAccessMode === 'key-required'
        ? body.apiAccessMode
        : undefined;
    const defaultEngineMode: EngineMode | undefined =
      body.defaultEngineMode === 'local' || body.defaultEngineMode === 'cloud'
        ? body.defaultEngineMode
        : undefined;

    if (!apiAccessMode && !defaultEngineMode) {
      res.status(400).json({ error: 'Provide apiAccessMode or defaultEngineMode to update.' });
      return;
    }

    const updated = updateGatewaySettings({ apiAccessMode, defaultEngineMode });
    res.json({ settings: updated });
  });

  // --- Free Built-In Image & Video Media Studio (/api/media) ---

  app.get('/api/media', (req: Request, res: Response) => {
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind : 'all';
    const kind = kindRaw === 'image' || kindRaw === 'video' ? kindRaw : 'all';
    res.json({ items: listMediaGenerations(kind) });
  });

  app.post('/api/media/generate', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const kind: 'image' | 'video' = body.kind === 'video' ? 'video' : 'image';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 10_000) : '';
    if (!prompt) {
      res.status(400).json({ error: 'Enter a prompt describing the image or video scene to generate.' });
      return;
    }

    const style = body.style ? normalizeArtStyle(String(body.style)) : undefined;
    const aspectRatio = normalizeAspectRatio(typeof body.aspectRatio === 'string' ? body.aspectRatio : '16:9');
    const quality = normalizeMediaQuality(typeof body.quality === 'string' ? body.quality : 'standard');
    const durationSec = normalizeVideoDuration(body.durationSec, 5);
    const seed =
      typeof body.seed === 'number' && Number.isFinite(body.seed) && body.seed > 0
        ? Math.round(body.seed)
        : undefined;
    const requestedEngine: EngineMode = body.engine === 'cloud' ? 'cloud' : 'local';
    const ambientAudio = Boolean(body.ambientAudio);
    const variationHint =
      typeof body.variationHint === 'string' && body.variationHint.trim()
        ? body.variationHint.trim().slice(0, 200)
        : undefined;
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
      ambientAudio,
    });

    let engineUsed: EngineMode = 'local';
    if (requestedEngine === 'cloud') {
      const enhanced = await enhanceSceneBlueprintWithCloud(blueprint, variationHint, preferProvider);
      blueprint = enhanced.blueprint;
      engineUsed = enhanced.enhanced ? 'cloud' : 'local';
    }

    const svg = renderBlueprintToSvg(blueprint);
    const svgDataUrl =
      blueprint.rasterImageDataUrl ??
      `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    const latencyMs = Date.now() - startedAt;

    recordRequestLog({
      source: 'media',
      protocol: kind,
      endpoint: '/api/media/generate',
      modelSlug: kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      apiKeyName: null,
      statusCode: 200,
      latencyMs,
      promptPreview: prompt,
      requestPayload: { kind, style: blueprint.style, aspectRatio, quality, durationSec, engine: requestedEngine },
      responsePayload: { seed: blueprint.seed, engineUsed, elements: blueprint.elements },
      retrievedChunks: [],
    });

    res.json({
      kind,
      blueprint,
      svg,
      svgDataUrl,
      engineUsed,
      latencyMs,
    });
  });

  app.post('/api/media', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const kind: 'image' | 'video' = body.kind === 'video' ? 'video' : 'image';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 10_000) : '';
    if (!prompt || !body.blueprint || typeof body.blueprint !== 'object') {
      res.status(400).json({ error: 'Prompt and scene blueprint are required to save a creation.' });
      return;
    }

    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl : null;
    if (imageDataUrl) {
      if (
        !imageDataUrl.startsWith('data:image/png;base64,') &&
        !imageDataUrl.startsWith('data:image/jpeg;base64,') &&
        !imageDataUrl.startsWith('data:image/svg+xml;base64,')
      ) {
        res.status(400).json({ error: 'Unsupported image data format.' });
        return;
      }
      if (imageDataUrl.length > 16_000_000) {
        res.status(413).json({ error: 'Generated image data exceeds 16 MB storage limit.' });
        return;
      }
    }

    const saved = createMediaGeneration({
      kind,
      prompt,
      style: normalizeArtStyle(typeof body.style === 'string' ? body.style : body.blueprint.style),
      aspectRatio: normalizeAspectRatio(
        typeof body.aspectRatio === 'string' ? body.aspectRatio : body.blueprint.aspectRatio
      ),
      durationSec: normalizeVideoDuration(body.durationSec ?? body.blueprint.durationSec, 5),
      seed: Number(body.seed) || Number(body.blueprint.seed) || 100001,
      engine: body.engine === 'cloud' ? 'cloud' : 'local',
      blueprint: body.blueprint as SceneBlueprint,
      imageDataUrl,
    });

    res.status(201).json({ item: saved });
  });

  app.delete('/api/media/:id', (req: Request, res: Response) => {
    const deleted = deleteMediaGeneration(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // Persist inline chat image/video turns cleanly inside conversation history
  app.post('/api/chat/media', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 10_000) : '';
    const modelSlug = typeof body.modelSlug === 'string' && body.modelSlug.trim()
      ? body.modelSlug.trim()
      : 'axiom-local';
    const media = body.media as ChatMessageMedia | undefined;

    if (!prompt || !media || (media.kind !== 'image' && media.kind !== 'video') || !media.blueprint) {
      res.status(400).json({ error: 'Prompt and media payload are required.' });
      return;
    }

    if (
      media.imageDataUrl &&
      !media.imageDataUrl.startsWith('data:image/png;base64,') &&
      !media.imageDataUrl.startsWith('data:image/jpeg;base64,') &&
      !media.imageDataUrl.startsWith('data:image/svg+xml;base64,')
    ) {
      res.status(400).json({ error: 'Invalid inline media data URL.' });
      return;
    }

    let conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    let existingConv = conversationId ? getConversationById(conversationId) : null;
    if (!existingConv) {
      const created = createConversation({
        title: deriveThreadTitle(prompt),
        modelSlug,
      });
      conversationId = created.id;
      existingConv = getConversationById(conversationId)!;
    } else if (existingConv.messages.length === 0 && existingConv.title === 'New Chat') {
      updateConversation(conversationId, { title: deriveThreadTitle(prompt), modelSlug });
    }

    const userMessage = appendConversationMessage({
      conversationId,
      role: 'user',
      content: prompt,
      modelSlug,
    });

    const assistantText =
      media.kind === 'video'
        ? `Generated a ${media.durationSec ?? media.blueprint.durationSec ?? 5}s animated video scene (${media.style}, ${media.aspectRatio}). Play it below or click **Download WebM**.`
        : `Generated a ${media.style} PNG image (${media.aspectRatio}) directly in Axiom. Download it or click **Animate to Video** below.`;

    const assistantMessage = appendConversationMessage({
      conversationId,
      role: 'assistant',
      content: assistantText,
      media,
      modelSlug: media.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      executedEngine: media.engine === 'cloud' ? 'gemini-3.1-flash-lite' : 'axiom-local',
      latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : 120,
    });

    res.status(201).json({
      conversationId,
      title: existingConv.title === 'New Chat' ? deriveThreadTitle(prompt) : existingConv.title,
      userMessage,
      assistantMessage,
    });
  });

  // --- Axiom Build Mode App Builder (/api/build/generate) ---

  app.post('/api/build/generate', async (req: Request, res: Response) => {
    const started = Date.now();
    const body = req.body ?? {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const currentCode = typeof body.currentCode === 'string' ? body.currentCode.slice(0, 60_000) : '';
    const requestedEngine: EngineMode =
      body.engineMode === 'local'
        ? 'local'
        : body.engineMode === 'cloud'
        ? 'cloud'
        : getGatewaySettings().defaultEngineMode;

    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required to build an app.' });
      return;
    }

    const historyRaw = Array.isArray(body.history) ? body.history : [];
    const recentHistory: ChatTurnInput[] = historyRaw
      .slice(-6)
      .filter(
        (m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
          Boolean(
            m &&
              typeof m === 'object' &&
              ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'assistant') &&
              typeof (m as { content?: unknown }).content === 'string'
          )
      )
      .map((m: { role: 'user' | 'assistant'; content: string }) => ({
        role: m.role,
        content: m.content.slice(0, 600),
      }));

    // 1. Local Engine path (instant, 100% self-contained)
    if (requestedEngine === 'local') {
      const built = buildLocalInteractiveApp(prompt, currentCode || undefined);
      const latencyMs = Date.now() - started;
      recordRequestLog({
        source: 'playground',
        protocol: 'chat',
        endpoint: '/api/build/generate',
        modelSlug: 'axiom-build-local',
        apiKeyName: null,
        statusCode: 200,
        latencyMs,
        inputTokens: Math.ceil(prompt.length / 4),
        outputTokens: Math.ceil(built.html.length / 4),
        promptPreview: prompt,
        requestPayload: { prompt, engineMode: 'local', hasCurrentCode: Boolean(currentCode) },
        responsePayload: { title: built.title, summary: built.summary, engineUsed: 'local' },
        retrievedChunks: [],
      });
      res.json({ ...built, latencyMs });
      return;
    }

    // 2. Free Cloud path (keyless live AI HTML5 builder when GEMINI_API_KEY is absent, or Gemini if configured)
    const userTurnContent = currentCode.trim()
      ? [
          'Here is the current working HTML app code:',
          '```html',
          currentCode,
          '```',
          '',
          `User request to modify or expand the app: ${prompt}`,
          'Return a brief 1-2 sentence summary followed by the complete updated ```html ... ``` file.',
        ].join('\n')
      : [
          `Build this interactive web app: ${prompt}`,
          'Return a brief 1-2 sentence summary followed by a complete, runnable, self-contained ```html ... ``` file.',
        ].join('\n');

    try {
      let rawText = '';
      let promptTokens = Math.ceil(userTurnContent.length / 4);
      let completionTokens = 0;

      if (process.env.GEMINI_API_KEY?.trim()) {
        const result = await generateModelReply({
          baseModel: 'gemini-3.1-flash-lite',
          systemInstruction: BUILDER_SYSTEM_INSTRUCTION,
          thinkingLevel: 'MINIMAL',
          includeThoughts: false,
          responseFormat: 'text',
          enableSearchGrounding: false,
          messages: [...recentHistory, { role: 'user', content: userTurnContent }],
        });
        rawText = result.text;
        promptTokens = result.usage.promptTokens;
        completionTokens = result.usage.completionTokens;
      } else {
        const cloud = await callFreeCloudText({
          messages: [
            { role: 'system', content: BUILDER_SYSTEM_INSTRUCTION },
            ...recentHistory.map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: userTurnContent },
          ],
          temperature: 0.45,
          maxTokens: 4096,
          timeoutMs: 45_000,
        });
        rawText = cloud.text;
        promptTokens = cloud.usage.promptTokens;
        completionTokens = cloud.usage.completionTokens;
      }

      const html = extractRunnableHtml(rawText);
      if (html) {
        const title = extractTitleFromHtml(html, prompt);
        const summary = extractBuildSummary(rawText, title);
        const latencyMs = Date.now() - started;

        recordRequestLog({
          source: 'playground',
          protocol: 'chat',
          endpoint: '/api/build/generate',
          modelSlug: 'axiom-build-cloud',
          apiKeyName: null,
          statusCode: 200,
          latencyMs,
          inputTokens: promptTokens,
          outputTokens: completionTokens || Math.ceil(html.length / 4),
          promptPreview: prompt,
          requestPayload: { prompt, engineMode: 'cloud', hasCurrentCode: Boolean(currentCode) },
          responsePayload: { title, summary, engineUsed: 'cloud' },
          retrievedChunks: [],
        });

        res.json({
          title,
          summary,
          html,
          engineUsed: 'cloud',
          latencyMs,
        });
        return;
      }
    } catch {
      // Gracefully fall back to upgraded Local Engine so Build Mode never breaks
    }

    const fallback = buildLocalInteractiveApp(prompt, currentCode || undefined);
    const latencyMs = Date.now() - started;
    res.json({ ...fallback, latencyMs });
  });

  // --- Google AI Studio-style Prompt Playground (/api/playground/run) ---

  app.post('/api/playground/run', async (req: Request, res: Response) => {
    const started = Date.now();
    const body = req.body ?? {};
    const turns = normalizePlaygroundTurns(body.turns);
    if (turns.length === 0) {
      res.status(400).json({ error: 'Add at least one prompt message before running.' });
      return;
    }

    const modelSlug = typeof body.modelSlug === 'string' && body.modelSlug.trim()
      ? body.modelSlug.trim()
      : 'axiom-1-pro';
    const systemInstruction = typeof body.systemInstruction === 'string'
      ? body.systemInstruction.slice(0, 8_000)
      : 'You are Axiom, a helpful, clear, and accurate AI assistant.';
    const temperature = typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.max(0, Math.min(2, body.temperature))
      : 0.7;
    const maxOutputTokens = typeof body.maxOutputTokens === 'number' && Number.isFinite(body.maxOutputTokens)
      ? Math.max(64, Math.min(8192, Math.round(body.maxOutputTokens)))
      : 2048;
    const rawLevel = String(body.thinkingLevel ?? 'LOW').toUpperCase();
    const thinkingLevel =
      rawLevel === 'MINIMAL' || rawLevel === 'LOW' || rawLevel === 'MEDIUM' || rawLevel === 'HIGH'
        ? rawLevel
        : 'LOW';
    const includeThoughts = Boolean(body.includeThoughts);
    const responseFormat = body.responseFormat === 'json' ? 'json' : 'text';
    const webSearch = Boolean(body.webSearch);
    const engineMode: EngineMode =
      body.engineMode === 'local'
        ? 'local'
        : body.engineMode === 'cloud'
        ? 'cloud'
        : getGatewaySettings().defaultEngineMode;

    const topP = typeof body.topP === 'number' && Number.isFinite(body.topP)
      ? Math.max(0.05, Math.min(1, body.topP))
      : undefined;
    const stopSequences = Array.isArray(body.stopSequences)
      ? body.stopSequences.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 8)
      : typeof body.stopSequences === 'string'
      ? parseStopSequences(body.stopSequences)
      : [];

    const latestPrompt = turns[turns.length - 1].content;
    const priorHistory = turns.slice(0, -1);

    // Set up SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const runLocalFallback = (notice?: string) => {
      const localResult = generateLocalChatReply({
        prompt: latestPrompt,
        systemInstruction,
        responseFormat,
        historyCount: priorHistory.length,
        history: priorHistory,
        thinkingLevel,
        temperature,
        maxOutputTokens,
        stopSequences,
      });
      if (includeThoughts && localResult.thinkingText) {
        sendEvent('thought', { text: localResult.thinkingText });
      }
      sendEvent('delta', { text: localResult.text });
      const latencyMs = Date.now() - started;
      recordRequestLog({
        source: 'playground',
        protocol: 'chat',
        endpoint: '/api/playground/run',
        modelSlug: 'axiom-local',
        apiKeyName: null,
        statusCode: 200,
        latencyMs,
        inputTokens: localResult.inputTokens,
        outputTokens: localResult.outputTokens,
        promptPreview: latestPrompt.slice(0, 120),
        requestPayload: { modelSlug, temperature, topP, maxOutputTokens, responseFormat, engineMode: 'local' },
        responsePayload: { preview: localResult.text.slice(0, 400) },
        retrievedChunks: [],
      });
      sendEvent('done', {
        latencyMs,
        executedEngine: 'axiom-local',
        citations: [],
        fallbackNotice: notice ?? null,
        usage: {
          promptTokens: localResult.inputTokens,
          completionTokens: localResult.outputTokens,
          totalTokens: localResult.inputTokens + localResult.outputTokens,
        },
      });
      res.end();
    };

    // 1. Local Engine path
    if (engineMode === 'local') {
      runLocalFallback();
      return;
    }

    // 2. Keyless Free Cloud path (when GEMINI_API_KEY is not configured)
    if (!process.env.GEMINI_API_KEY?.trim()) {
      try {
        const messages = [
          ...(systemInstruction.trim()
            ? [{ role: 'system' as const, content: systemInstruction.trim() }]
            : []),
          ...turns.map((t) => ({ role: t.role, content: t.content })),
        ];
        const cloud = await callFreeCloudText({
          messages,
          temperature,
          topP,
          maxTokens: maxOutputTokens,
          stopSequences,
          responseFormat,
          timeoutMs: 28_000,
        });
        if (includeThoughts) {
          sendEvent('thought', {
            text: `Executed on ${cloud.modelUsed} (keyless Free Cloud · temp=${temperature.toFixed(2)}, thinking=${thinkingLevel}).`,
          });
        }
        sendEvent('delta', { text: cloud.text });
        const latencyMs = Date.now() - started;
        recordRequestLog({
          source: 'playground',
          protocol: 'chat',
          endpoint: '/api/playground/run',
          modelSlug: cloud.modelUsed,
          apiKeyName: null,
          statusCode: 200,
          latencyMs,
          inputTokens: cloud.usage.promptTokens,
          outputTokens: cloud.usage.completionTokens,
          promptPreview: latestPrompt.slice(0, 120),
          requestPayload: { modelSlug, temperature, topP, maxOutputTokens, responseFormat, engineMode: 'cloud' },
          responsePayload: { preview: cloud.text.slice(0, 400) },
          retrievedChunks: [],
        });
        sendEvent('done', {
          latencyMs,
          executedEngine: cloud.modelUsed,
          citations: [],
          usage: cloud.usage,
        });
        res.end();
        return;
      } catch {
        runLocalFallback('Free Cloud was busy — answered instantaneously with Axiom Local Engine.');
        return;
      }
    }

    // 2. Free Cloud path (gemini-4-hydrogen / gemini-3.1-flash-lite with automatic failover)
    const resolved = resolveModelForExecution(modelSlug, getModelBySlug);
    const baseModel =
      resolved?.baseModel === 'gemini-3.1-flash-lite'
        ? 'gemini-3.1-flash-lite'
        : 'gemini-4-hydrogen';

    try {
      const result = await streamModelReply(
        {
          baseModel,
          systemInstruction: systemInstruction || resolved?.systemInstruction || 'You are Axiom, a helpful AI assistant.',
          thinkingLevel,
          includeThoughts,
          responseFormat,
          enableSearchGrounding: webSearch,
          temperature,
          maxOutputTokens,
          messages: turns,
        },
        {
          onThought: (text) => sendEvent('thought', { text }),
          onChunk: (text) => sendEvent('delta', { text }),
        }
      );

      const latencyMs = Date.now() - started;
      recordRequestLog({
        source: 'playground',
        protocol: 'chat',
        endpoint: '/api/playground/run',
        modelSlug,
        apiKeyName: null,
        statusCode: 200,
        latencyMs,
        inputTokens: result.usage.promptTokens,
        outputTokens: result.usage.completionTokens,
        promptPreview: latestPrompt.slice(0, 120),
        requestPayload: { modelSlug, temperature, maxOutputTokens, thinkingLevel, responseFormat, webSearch },
        responsePayload: { preview: result.text.slice(0, 400) },
        retrievedChunks: [],
      });

      sendEvent('done', {
        latencyMs,
        executedEngine: result.executedEngine,
        citations: result.citations,
        fallbackNotice: result.fallbackNotice,
        usage: result.usage,
      });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent('error', { message: formatted.message });
      res.end();
    }
  });

  // --- Conversations & Flagship Chat (/api/conversations, /api/chat/stream) ---

  app.get('/api/conversations', (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json({ conversations: listConversations(search) });
  });

  app.post('/api/conversations', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const conv = createConversation({
      title: typeof body.title === 'string' ? body.title : 'New Chat',
      modelSlug: typeof body.modelSlug === 'string' ? body.modelSlug : 'axiom-1-pro',
    });
    res.status(201).json({ conversation: conv });
  });

  app.get('/api/conversations/:id', (req: Request, res: Response) => {
    const detail = getConversationById(req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: detail });
  });

  app.patch('/api/conversations/:id', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const updated = updateConversation(req.params.id, {
      title: typeof body.title === 'string' ? body.title : undefined,
      pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
      modelSlug: typeof body.modelSlug === 'string' ? body.modelSlug : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: updated });
  });

  app.delete('/api/conversations/:id', (req: Request, res: Response) => {
    const deleted = deleteConversation(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/chat/stream', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const requestedSlug = typeof body.modelSlug === 'string' ? body.modelSlug.trim() : 'axiom-1-pro';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const webSearch = Boolean(body.webSearch);
    const deepThink = Boolean(body.deepThink);
    const engineMode: EngineMode = body.engineMode === 'local' ? 'local' : 'cloud';
    const skipUserAppend = Boolean(body.skipUserAppend);
    const forcePrimary = Boolean(body.forcePrimary);
    const replaceMessageId =
      typeof body.replaceMessageId === 'string' && body.replaceMessageId.trim()
        ? body.replaceMessageId.trim()
        : null;

    const { attachments, error: attError } = sanitizeAttachments(body.attachments);
    if (attError) {
      res.status(400).json({ error: attError });
      return;
    }
    if (!prompt && attachments.length === 0) {
      res.status(400).json({ error: 'Enter a message or attach a file to send.' });
      return;
    }

    const resolvedModel = resolveModelForExecution(requestedSlug, getModelBySlug);
    if (!resolvedModel) {
      res.status(404).json({ error: `Model "${requestedSlug}" was not found.` });
      return;
    }

    // Create or load conversation
    let conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    let existingConv = conversationId ? getConversationById(conversationId) : null;
    let autoTitled = false;

    if (!existingConv) {
      const created = createConversation({
        title: deriveThreadTitle(prompt || attachments[0]?.name || 'New Chat'),
        modelSlug: resolvedModel.slug,
      });
      conversationId = created.id;
      existingConv = getConversationById(conversationId)!;
      autoTitled = true;
    } else if (existingConv.messages.length === 0 && existingConv.title === 'New Chat') {
      updateConversation(conversationId, {
        title: deriveThreadTitle(prompt || attachments[0]?.name || 'New Chat'),
        modelSlug: resolvedModel.slug,
      });
      autoTitled = true;
    } else if (existingConv.modelSlug !== resolvedModel.slug) {
      updateConversation(conversationId, { modelSlug: resolvedModel.slug });
    }

    // Persist user message unless retrying an existing assistant turn in place
    let userMessageId = '';
    let historyTurns: ChatTurnInput[] = [];

    if (skipUserAppend && existingConv.messages.length > 0) {
      const replaceIdx = replaceMessageId
        ? existingConv.messages.findIndex((m) => m.id === replaceMessageId)
        : -1;
      const priorMessages =
        replaceIdx >= 0 ? existingConv.messages.slice(0, replaceIdx) : existingConv.messages;
      const lastPrior = priorMessages[priorMessages.length - 1];
      userMessageId = lastPrior?.role === 'user' ? lastPrior.id : '';
      historyTurns = priorMessages.map((m) => ({ role: m.role, content: m.content }));
      if (!lastPrior || lastPrior.role !== 'user') {
        historyTurns.push({
          role: 'user',
          content: prompt || 'Please analyze the attached file(s).',
          attachments,
        });
      }
    } else {
      const savedUserMsg = appendConversationMessage({
        conversationId,
        role: 'user',
        content: prompt || `Analyzed ${attachments.map((a) => a.name).join(', ')}`,
        attachments: attachments.map(({ id, name, mimeType, sizeBytes, kind }) => ({
          id,
          name,
          mimeType,
          sizeBytes,
          kind,
        })),
        modelSlug: resolvedModel.slug,
      });
      userMessageId = savedUserMsg.id;

      historyTurns = [
        ...existingConv.messages.map((m) => ({ role: m.role, content: m.content })),
        {
          role: 'user',
          content: prompt || 'Please analyze the attached file(s).',
          attachments,
        },
      ];
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const writeEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let retrievedChunks: RetrievedChunk[] = [];
    const runLocally = resolvedModel.baseModel === 'axiom-local' || engineMode === 'local';
    const effectiveSearch = !runLocally && (webSearch || resolvedModel.enableSearchGrounding);
    const effectiveThinking: ReasoningLevel = deepThink
      ? 'HIGH'
      : resolvedModel.thinkingLevel;
    const effectiveIncludeThoughts = deepThink || resolvedModel.includeThoughts;

    try {
      if (runLocally) {
        // Search attached docs or all local docs lexically with zero cloud embedding calls
        const candidates = getCandidateChunks(
          resolvedModel.documentIds.length > 0 ? resolvedModel.documentIds : undefined
        );
        if (candidates.length > 0 && prompt) {
          retrievedChunks = rankChunksHybrid({
            query: prompt,
            queryEmbedding: null,
            candidates,
            topK: resolvedModel.ragTopK,
            minScore: 0.14,
          });
        }
      } else {
        retrievedChunks = await retrieveContextForModel(resolvedModel, prompt);
      }

      writeEvent('meta', {
        conversationId,
        userMessageId,
        title: autoTitled ? deriveThreadTitle(prompt || attachments[0]?.name || 'New Chat') : existingConv.title,
        modelSlug: runLocally && resolvedModel.isBuiltIn ? 'axiom-local' : resolvedModel.slug,
        baseEngine: runLocally ? 'axiom-local' : resolvedModel.baseModel,
        retrievedChunks,
      });

      // Route image/video generation prompts directly to Axiom's built-in free media engine
      // in BOTH Free Cloud and Local modes so users never get "I can't generate images".
      const chatMediaIntent =
        attachments.length === 0 && prompt ? detectChatMediaIntent(prompt) : null;

      if (chatMediaIntent) {
        writeEvent('status', {
          message:
            chatMediaIntent.kind === 'video'
              ? 'Composing animated WebM video scene...'
              : 'Rendering free PNG image...',
        });

        let bp = parsePromptToSceneBlueprint({
          prompt: chatMediaIntent.prompt,
          style: chatMediaIntent.style,
          aspectRatio: chatMediaIntent.aspectRatio ?? '16:9',
          durationSec: chatMediaIntent.durationSec ?? 5,
        });

        let mediaEngineUsed: EngineMode = 'local';
        if (!runLocally) {
          const enhanced = await enhanceSceneBlueprintWithCloud(bp);
          bp = enhanced.blueprint;
          mediaEngineUsed = enhanced.enhanced ? 'cloud' : 'local';
        }

        const svg = renderBlueprintToSvg(bp);
        const primaryImageDataUrl =
          bp.rasterImageDataUrl ??
          `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
        const generatedMedia: ChatMessageMedia = {
          kind: chatMediaIntent.kind,
          prompt: bp.prompt,
          style: bp.style,
          aspectRatio: bp.aspectRatio,
          durationSec: bp.durationSec,
          seed: bp.seed,
          engine: mediaEngineUsed,
          blueprint: bp,
          imageDataUrl: primaryImageDataUrl,
        };

        // Also save to persistent Media Library
        try {
          const savedMedia = createMediaGeneration({
            kind: generatedMedia.kind,
            prompt: bp.prompt,
            style: bp.style,
            aspectRatio: bp.aspectRatio,
            durationSec: bp.durationSec,
            seed: bp.seed,
            engine: mediaEngineUsed,
            blueprint: bp,
            imageDataUrl: primaryImageDataUrl,
          });
          generatedMedia.generationId = savedMedia.id;
        } catch {
          // Non-fatal if library persistence fails
        }

        const replyText =
          chatMediaIntent.kind === 'video'
            ? `Generated a **${bp.durationSec}s** animated **${bp.style}** video scene (${bp.aspectRatio}) directly in Axiom. Play it below or click **Download WebM**.`
            : `Generated a **${bp.style}** PNG image (${bp.aspectRatio}) directly in Axiom. Download it below, click **Animate to Video**, or open it in **Media Studio**.`;

        writeEvent('delta', { text: replyText });

        const latencyMs = Date.now() - startedAt;
        const mediaModelSlug = chatMediaIntent.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free';
        const executedEngineId = mediaEngineUsed === 'cloud' ? 'gemini-3.1-flash-lite' : 'axiom-local';
        const inputTokens = Math.max(8, Math.ceil(prompt.length / 4));
        const outputTokens = Math.max(18, Math.ceil(replyText.length / 4));

        const savedAssistantMsg =
          (replaceMessageId
            ? updateAssistantMessage(replaceMessageId, {
                conversationId,
                content: replyText,
                thinkingText: '',
                thinkingDurationMs: null,
                citations: [],
                retrievedChunks: [],
                media: generatedMedia,
                modelSlug: mediaModelSlug,
                executedEngine: executedEngineId,
                fallbackNotice: null,
                inputTokens,
                outputTokens,
                latencyMs,
              })
            : null) ??
          appendConversationMessage({
            conversationId,
            role: 'assistant',
            content: replyText,
            thinkingText: '',
            thinkingDurationMs: null,
            citations: [],
            retrievedChunks: [],
            media: generatedMedia,
            modelSlug: mediaModelSlug,
            executedEngine: executedEngineId,
            fallbackNotice: null,
            inputTokens,
            outputTokens,
            latencyMs,
          });

        const usage = {
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          totalTokens: inputTokens + outputTokens,
        };

        recordRequestLog({
          source: 'chat',
          protocol: chatMediaIntent.kind,
          endpoint: '/api/chat/stream',
          modelSlug: mediaModelSlug,
          apiKeyName: null,
          statusCode: 200,
          latencyMs,
          inputTokens,
          outputTokens,
          totalTokens: usage.totalTokens,
          promptPreview: prompt,
          requestPayload: {
            conversationId,
            modelSlug: mediaModelSlug,
            engineMode: mediaEngineUsed,
            prompt,
          },
          responsePayload: {
            kind: generatedMedia.kind,
            style: bp.style,
            aspectRatio: bp.aspectRatio,
            seed: bp.seed,
            engineUsed: mediaEngineUsed,
          },
          retrievedChunks: [],
        });

        writeEvent('done', {
          message: savedAssistantMsg,
          latencyMs,
          thinkingDurationMs: null,
          citations: [],
          executedEngine: executedEngineId,
          fallbackNotice: null,
          usage,
        });
        res.end();
        return;
      }

      if (runLocally) {
        const localReply = generateLocalChatReply({
          prompt: prompt || 'Analyze attached files',
          systemInstruction: resolvedModel.systemInstruction,
          retrievedChunks,
          responseFormat: resolvedModel.responseFormat,
          historyCount: historyTurns.length,
        });

        let generatedMedia: ChatMessageMedia | null = null;
        if (localReply.mediaIntent) {
          const bp = parsePromptToSceneBlueprint({
            prompt: localReply.mediaIntent.prompt,
            style: localReply.mediaIntent.style,
            aspectRatio: '16:9',
            durationSec: localReply.mediaIntent.durationSec ?? 5,
          });
          const svg = renderBlueprintToSvg(bp);
          const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
          generatedMedia = {
            kind: localReply.mediaIntent.kind,
            prompt: bp.prompt,
            style: bp.style,
            aspectRatio: bp.aspectRatio,
            durationSec: bp.durationSec,
            seed: bp.seed,
            engine: 'local',
            blueprint: bp,
            imageDataUrl: svgDataUrl,
          };
        }

        if (localReply.thinkingText && deepThink) {
          writeEvent('thought', { text: localReply.thinkingText });
        }
        writeEvent('delta', { text: localReply.text });

        const latencyMs = Date.now() - startedAt;
        const modelSlugUsed = resolvedModel.isBuiltIn ? 'axiom-local' : resolvedModel.slug;
        const savedAssistantMsg =
          (replaceMessageId
            ? updateAssistantMessage(replaceMessageId, {
                conversationId,
                content: localReply.text,
                thinkingText: deepThink ? localReply.thinkingText : '',
                thinkingDurationMs: deepThink ? Math.max(15, latencyMs) : null,
                citations: [],
                retrievedChunks,
                media: generatedMedia,
                modelSlug: modelSlugUsed,
                executedEngine: 'axiom-local',
                fallbackNotice: null,
                inputTokens: localReply.inputTokens,
                outputTokens: localReply.outputTokens,
                latencyMs,
              })
            : null) ??
          appendConversationMessage({
            conversationId,
            role: 'assistant',
            content: localReply.text,
            thinkingText: deepThink ? localReply.thinkingText : '',
            thinkingDurationMs: deepThink ? Math.max(15, latencyMs) : null,
            citations: [],
            retrievedChunks,
            media: generatedMedia,
            modelSlug: modelSlugUsed,
            executedEngine: 'axiom-local',
            fallbackNotice: null,
            inputTokens: localReply.inputTokens,
            outputTokens: localReply.outputTokens,
            latencyMs,
          });

        const usage = {
          promptTokens: localReply.inputTokens,
          completionTokens: localReply.outputTokens,
          totalTokens: localReply.inputTokens + localReply.outputTokens,
        };

        recordRequestLog({
          source: 'chat',
          protocol: 'chat',
          endpoint: '/api/chat/stream',
          modelSlug: modelSlugUsed,
          apiKeyName: null,
          statusCode: 200,
          latencyMs,
          inputTokens: usage.promptTokens,
          outputTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          promptPreview: prompt,
          requestPayload: { conversationId, modelSlug: modelSlugUsed, engineMode: 'local', prompt },
          responsePayload: { text: localReply.text, executedEngine: 'axiom-local', hasMedia: Boolean(generatedMedia) },
          retrievedChunks,
        });

        writeEvent('done', {
          message: savedAssistantMsg,
          latencyMs,
          thinkingDurationMs: deepThink ? Math.max(15, latencyMs) : null,
          citations: [],
          executedEngine: 'axiom-local',
          fallbackNotice: null,
          usage,
        });
        res.end();
        return;
      }

      const baseAugmentedSystem = buildAugmentedSystemInstruction(
        resolvedModel.systemInstruction,
        retrievedChunks,
        resolvedModel.responseFormat
      );
      const augmentedSystem =
        resolvedModel.responseFormat === 'json'
          ? baseAugmentedSystem
          : `${baseAugmentedSystem}\n\nPlatform Capability Note: You are Axiom, which includes a built-in 100% free PNG image generator and animated WebM video generator directly in Chat (via the Image/Video composer buttons or natural prompts like "draw..." / "generate an image of..." / "create a video of...") and in Media Studio. Never claim that Axiom cannot generate images or videos.`;

      let firstThoughtAt: number | null = null;
      let lastThoughtAt: number | null = null;

      const result = await streamModelReply(
        {
          baseModel: resolvedModel.baseModel,
          systemInstruction: augmentedSystem,
          thinkingLevel: effectiveThinking,
          includeThoughts: effectiveIncludeThoughts,
          responseFormat: resolvedModel.responseFormat,
          enableSearchGrounding: effectiveSearch,
          messages: historyTurns,
          forcePrimary,
        },
        {
          onStatus: (statusMessage) => {
            writeEvent('status', { message: statusMessage });
          },
          onThought: (thoughtDelta) => {
            const nowTs = Date.now();
            if (firstThoughtAt === null) firstThoughtAt = nowTs;
            lastThoughtAt = nowTs;
            writeEvent('thought', { text: thoughtDelta });
          },
          onChunk: (delta) => {
            writeEvent('delta', { text: delta });
          },
        }
      );

      const latencyMs = Date.now() - startedAt;
      const thinkingDurationMs =
        firstThoughtAt !== null && lastThoughtAt !== null
          ? Math.max(250, lastThoughtAt - firstThoughtAt)
          : result.thinkingText
            ? Math.min(latencyMs, 1200)
            : null;

      const savedAssistantMsg =
        (replaceMessageId
          ? updateAssistantMessage(replaceMessageId, {
              conversationId,
              content: result.text,
              thinkingText: result.thinkingText,
              thinkingDurationMs,
              citations: result.citations,
              retrievedChunks,
              modelSlug: resolvedModel.slug,
              executedEngine: result.executedEngine,
              fallbackNotice: result.fallbackNotice,
              inputTokens: result.usage.promptTokens,
              outputTokens: result.usage.completionTokens,
              latencyMs,
            })
          : null) ??
        appendConversationMessage({
          conversationId,
          role: 'assistant',
          content: result.text,
          thinkingText: result.thinkingText,
          thinkingDurationMs,
          citations: result.citations,
          retrievedChunks,
          modelSlug: resolvedModel.slug,
          executedEngine: result.executedEngine,
          fallbackNotice: result.fallbackNotice,
          inputTokens: result.usage.promptTokens,
          outputTokens: result.usage.completionTokens,
          latencyMs,
        });

      recordRequestLog({
        source: 'chat',
        protocol: 'chat',
        endpoint: '/api/chat/stream',
        modelSlug: resolvedModel.slug,
        apiKeyName: null,
        statusCode: 200,
        latencyMs,
        inputTokens: result.usage.promptTokens,
        outputTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        promptPreview: prompt || attachments.map((a) => a.name).join(', '),
        requestPayload: {
          conversationId,
          modelSlug: resolvedModel.slug,
          webSearch: effectiveSearch,
          deepThink,
          attachmentCount: attachments.length,
          prompt,
        },
        responsePayload: {
          text: result.text,
          executedEngine: result.executedEngine,
          fallbackUsed: result.fallbackUsed,
          fallbackNotice: result.fallbackNotice,
          thinkingLength: result.thinkingText.length,
          citations: result.citations,
          usage: result.usage,
        },
        retrievedChunks,
      });

      writeEvent('done', {
        message: savedAssistantMsg,
        latencyMs,
        thinkingDurationMs,
        citations: result.citations,
        executedEngine: result.executedEngine,
        fallbackNotice: result.fallbackNotice,
        usage: result.usage,
      });
      res.end();
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      const latencyMs = Date.now() - startedAt;
      recordRequestLog({
        source: 'chat',
        protocol: 'chat',
        endpoint: '/api/chat/stream',
        modelSlug: resolvedModel.slug,
        apiKeyName: null,
        statusCode: status,
        latencyMs,
        promptPreview: prompt,
        requestPayload: { conversationId, modelSlug: resolvedModel.slug, prompt },
        responsePayload: { error: message },
        retrievedChunks,
        errorMessage: message,
      });
      writeEvent('error', { status, message });
      res.end();
    }
  });

  // --- Studio Custom Models (/api/models) ---

  app.get('/api/models', (_req: Request, res: Response) => {
    res.json({ models: listModels() });
  });

  app.post('/api/models', (req: Request, res: Response) => {
    const parsed = parseModelInput(req.body ?? {});
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Invalid model payload.' });
      return;
    }
    if (getModelBySlug(parsed.data.slug)) {
      res.status(409).json({
        error: `A model with slug "${parsed.data.slug}" already exists. Choose a unique slug.`,
      });
      return;
    }
    const created = createModel(parsed.data);
    res.status(201).json({ model: created });
  });

  app.put('/api/models/:id', (req: Request, res: Response) => {
    const existing = getModelById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Custom model not found.' });
      return;
    }
    const parsed = parseModelInput(req.body ?? {});
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Invalid model payload.' });
      return;
    }
    const slugOwner = getModelBySlug(parsed.data.slug);
    if (slugOwner && slugOwner.id !== existing.id) {
      res.status(409).json({
        error: `Slug "${parsed.data.slug}" is already used by "${slugOwner.name}".`,
      });
      return;
    }
    const updated = updateModel(existing.id, parsed.data);
    res.json({ model: updated });
  });

  app.delete('/api/models/:id', (req: Request, res: Response) => {
    const deleted = deleteModel(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Custom model not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Knowledge Base (/api/documents) ---

  app.get('/api/documents', (_req: Request, res: Response) => {
    res.json({ documents: listDocuments() });
  });

  app.get('/api/documents/:id/chunks', (req: Request, res: Response) => {
    res.json({ chunks: getDocumentChunks(req.params.id) });
  });

  app.post('/api/documents', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';
    const sourceType = body.sourceType === 'upload' ? 'upload' : 'paste';
    const filename =
      typeof body.filename === 'string' && body.filename.trim()
        ? body.filename.trim().slice(0, 120)
        : `${sanitizeModelSlug(title || 'document') || 'document'}.txt`;
    const collectionName =
      typeof body.collectionName === 'string' && body.collectionName.trim()
        ? body.collectionName.trim().slice(0, 60)
        : 'General';

    if (!title || title.length > 120) {
      res.status(400).json({ error: 'Document title is required (max 120 characters).' });
      return;
    }
    if (!content.trim()) {
      res.status(400).json({ error: 'Document content cannot be empty.' });
      return;
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_DOC_BYTES) {
      res.status(413).json({ error: 'Document exceeds the 500 KB text limit.' });
      return;
    }

    const chunkSize = Number.isFinite(Number(body.chunkSize)) ? Number(body.chunkSize) : 650;
    const overlap = Number.isFinite(Number(body.overlap)) ? Number(body.overlap) : 100;
    const rawChunks = chunkText(content, { chunkSize, overlap });
    if (rawChunks.length === 0) {
      res.status(400).json({ error: 'No indexable text chunks could be extracted.' });
      return;
    }

    const embeddings = await embedTexts(rawChunks.map((c) => c.content));
    const hasEmbeddings = embeddings.some((vec) => vec !== null);

    const created = createDocumentWithChunks({
      title,
      sourceType,
      filename,
      collectionName,
      charCount: content.length,
      embeddingModel: hasEmbeddings ? 'gemini-embedding-2' : null,
      chunks: rawChunks.map((chunk, i) => ({
        ...chunk,
        embedding: embeddings[i] ?? null,
      })),
    });

    res.status(201).json({ document: created });
  });

  app.delete('/api/documents/:id', (req: Request, res: Response) => {
    const deleted = deleteDocument(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/documents/search', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const documentIds = Array.isArray(body.documentIds)
      ? body.documentIds.filter((id: unknown): id is string => typeof id === 'string')
      : undefined;
    const topK = Number.isFinite(Number(body.topK))
      ? Math.max(1, Math.min(10, Math.round(Number(body.topK))))
      : 5;
    const minScore = Number.isFinite(Number(body.minScore)) ? Number(body.minScore) : 0.05;

    if (!query) {
      res.status(400).json({ error: 'Enter a search query to preview chunk retrieval.' });
      return;
    }

    const candidates = getCandidateChunks(documentIds);
    const hasAnyEmbeddings = candidates.some((c) => c.embedding !== null);
    const queryEmbedding = hasAnyEmbeddings ? await embedQuery(query) : null;
    const results = rankChunksHybrid({
      query,
      queryEmbedding,
      candidates,
      topK,
      minScore,
    });

    res.json({
      results,
      mode: queryEmbedding ? 'hybrid' : 'lexical',
    });
  });

  // --- Gateway API Keys (/api/keys) ---

  app.get('/api/keys', (_req: Request, res: Response) => {
    res.json({ keys: listApiKeys() });
  });

  app.post('/api/keys', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Key label is required (max 80 characters).' });
      return;
    }
    const allowedModelSlugs = Array.isArray(body.allowedModelSlugs)
      ? body.allowedModelSlugs.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
      : null;

    const created = createApiKey({
      name,
      allowedModelSlugs: allowedModelSlugs && allowedModelSlugs.length > 0 ? allowedModelSlugs : null,
    });

    res.status(201).json({ key: created });
  });

  app.post('/api/keys/:id/revoke', (req: Request, res: Response) => {
    const revoked = revokeApiKey(req.params.id);
    if (!revoked) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    res.json({ key: revoked });
  });

  app.delete('/api/keys/:id', (req: Request, res: Response) => {
    const deleted = deleteApiKey(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Request Logs (/api/logs) ---

  app.get('/api/logs', (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const protocolRaw = typeof req.query.protocol === 'string' ? req.query.protocol : 'all';
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'all';
    const protocol: 'all' | ApiProtocol =
      protocolRaw === 'chat' ||
      protocolRaw === 'openai' ||
      protocolRaw === 'claude' ||
      protocolRaw === 'gemini' ||
      protocolRaw === 'image' ||
      protocolRaw === 'video'
        ? protocolRaw
        : 'all';
    const status = statusRaw === 'success' || statusRaw === 'error' ? statusRaw : 'all';

    const logs = queryRequestLogs({ search, protocol, status, limit: 150 });
    res.json({ logs });
  });

  app.delete('/api/logs', (_req: Request, res: Response) => {
    clearRequestLogs();
    res.json({ cleared: true });
  });

  // --- Public Multi-Protocol Developer API Gateway (/v1/*) ---

  function checkGatewayAccess(
    req: Request,
    opts: { modelRequiresKey: boolean; targetModelSlug?: string | null }
  ) {
    const settings = getGatewaySettings();
    const providedToken = extractApiKeyFromHeaders({
      authorization: req.header('authorization'),
      'x-api-key': req.header('x-api-key'),
      'x-goog-api-key': req.header('x-goog-api-key'),
    });
    const authenticatedKey = providedToken ? authenticateGatewayKey(providedToken) : null;
    return evaluateGatewayAccess({
      accessMode: settings.apiAccessMode,
      modelRequiresKey: opts.modelRequiresKey,
      providedToken,
      authenticatedKey,
      targetModelSlug: opts.targetModelSlug ?? null,
    });
  }

  function resolveAspectFromOpenAiSize(size: unknown, aspectRatio: unknown) {
    if (typeof aspectRatio === 'string' && aspectRatio.trim()) {
      return normalizeAspectRatio(aspectRatio);
    }
    if (typeof size === 'string') {
      const s = size.trim().toLowerCase();
      if (s === '1024x1024' || s === '512x512') return '1:1' as const;
      if (s === '1024x1792' || s === '720x1280') return '9:16' as const;
      if (s === '1024x768' || s === '800x600') return '4:3' as const;
      if (s === '1792x1024' || s === '1280x720') return '16:9' as const;
    }
    return '16:9' as const;
  }

  async function retrieveLocalLexicalChunks(
    model: ResolvedExecutionModel,
    query: string
  ): Promise<RetrievedChunk[]> {
    const candidates = getCandidateChunks(
      model.documentIds.length > 0 ? model.documentIds : undefined
    );
    if (candidates.length === 0 || !query.trim()) {
      return [];
    }
    return rankChunksHybrid({
      query,
      queryEmbedding: null,
      candidates,
      topK: model.ragTopK,
      minScore: 0.14,
    });
  }

  // 1. List Models (OpenAI / DeepSeek compatible, keyless by default)
  app.get('/v1/models', (req: Request, res: Response) => {
    const settings = getGatewaySettings();
    const access = checkGatewayAccess(req, { modelRequiresKey: false });
    if (!access.allowed) {
      res.status(access.status ?? 401).json({
        error: { message: access.error ?? 'Unauthorized', type: 'authentication_error' },
      });
      return;
    }

    const scopeFilter = (slug: string) =>
      access.key ? isModelAllowedByScope(access.key.allowedModelSlugs, slug) : true;

    const builtInData = FLAGSHIP_TIERS.filter((t) => scopeFilter(t.slug)).map((t) => ({
      id: t.slug,
      object: 'model',
      created: Math.floor(Date.now() / 1000),
      owned_by: 'axiom',
      metadata: {
        name: t.name,
        tier: 'flagship',
        baseEngine: t.baseModel,
        requireApiKey: settings.apiAccessMode === 'key-required',
      },
    }));

    const mediaModels = [
      {
        id: 'axiom-image-free',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'axiom',
        metadata: {
          name: 'Axiom Image Studio (Free)',
          tier: 'media-image',
          baseEngine: 'axiom-local',
          endpoint: '/v1/images/generations',
          requireApiKey: settings.apiAccessMode === 'key-required',
        },
      },
      {
        id: 'axiom-video-free',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'axiom',
        metadata: {
          name: 'Axiom Video Studio (Free)',
          tier: 'media-video',
          baseEngine: 'axiom-local',
          endpoint: '/v1/videos/generations',
          requireApiKey: settings.apiAccessMode === 'key-required',
        },
      },
    ].filter((m) => scopeFilter(m.id));

    const customData = listModels()
      .filter((m) => scopeFilter(m.slug))
      .map((m) => ({
        id: m.slug,
        object: 'model',
        created: Math.floor(new Date(m.createdAt).getTime() / 1000),
        owned_by: 'axiom-custom',
        metadata: {
          name: m.name,
          tier: 'custom',
          baseEngine: m.baseModel,
          responseFormat: m.responseFormat,
          ragDocumentCount: m.documentIds.length,
          requireApiKey:
            settings.apiAccessMode === 'key-required' ||
            (settings.apiAccessMode === 'private-models-only' && m.requireApiKey),
        },
      }));

    res.json({
      object: 'list',
      api_access_mode: settings.apiAccessMode,
      data: [...builtInData, ...mediaModels, ...customData],
    });
  });

  // 2. OpenAI & DeepSeek Compatible Chat Completions (`POST /v1/chat/completions`)
  app.post('/v1/chat/completions', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const requestedSlug = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'axiom-local';
    const requestedEngine: EngineMode | null =
      body.engine === 'local' ? 'local' : body.engine === 'cloud' ? 'cloud' : null;

    const model = resolveModelForExecution(requestedSlug, getModelBySlug);
    if (!model) {
      const access = checkGatewayAccess(req, { modelRequiresKey: false });
      if (!access.allowed) {
        res.status(access.status ?? 401).json({
          error: { message: access.error ?? 'Unauthorized', type: 'authentication_error' },
        });
        return;
      }
      const msg = `Model "${requestedSlug}" does not exist. List available models via GET /v1/models.`;
      recordRequestLog({
        source: 'gateway',
        protocol: 'openai',
        endpoint: '/v1/chat/completions',
        modelSlug: requestedSlug || '(missing)',
        apiKeyName: access.authLabel,
        statusCode: 404,
        latencyMs: Date.now() - startedAt,
        promptPreview: msg,
        requestPayload: body,
        responsePayload: { error: msg },
        retrievedChunks: [],
        errorMessage: msg,
      });
      res.status(404).json({ error: { message: msg, type: 'invalid_request_error' } });
      return;
    }

    const access = checkGatewayAccess(req, {
      modelRequiresKey: model.requireApiKey,
      targetModelSlug: model.slug,
    });
    if (!access.allowed) {
      recordRequestLog({
        source: 'gateway',
        protocol: 'openai',
        endpoint: '/v1/chat/completions',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: access.status ?? 401,
        latencyMs: Date.now() - startedAt,
        promptPreview: 'Gateway access blocked by API policy',
        requestPayload: body,
        responsePayload: { error: access.error },
        retrievedChunks: [],
        errorMessage: access.error,
      });
      res.status(access.status ?? 401).json({
        error: {
          message: access.error ?? 'Unauthorized',
          type: access.status === 403 ? 'permission_error' : 'authentication_error',
        },
      });
      return;
    }

    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const extraSystemParts = rawMessages
      .filter(
        (m: unknown): m is { role: string; content: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          (m as Record<string, unknown>).role === 'system' &&
          typeof (m as Record<string, unknown>).content === 'string'
      )
      .map((m: { content: string }) => m.content);

    const messages = normalizeOpenAiMessages(rawMessages);
    if (!messages) {
      res.status(400).json({
        error: { message: 'Field "messages" must be a non-empty array of messages.', type: 'invalid_request_error' },
      });
      return;
    }

    const latestUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const streamRequested = Boolean(body.stream);
    const completionId = `chatcmpl-${crypto.randomUUID().slice(0, 12)}`;
    const createdUnix = Math.floor(Date.now() / 1000);
    const runLocally = model.baseModel === 'axiom-local' || requestedEngine === 'local';

    let retrievedChunks: RetrievedChunk[] = [];
    try {
      retrievedChunks = runLocally
        ? await retrieveLocalLexicalChunks(model, latestUserMessage)
        : await retrieveContextForModel(model, latestUserMessage);

      const baseSystem = [model.systemInstruction, ...extraSystemParts]
        .filter((s) => s.trim().length > 0)
        .join('\n\n');
      const augmentedSystem = buildAugmentedSystemInstruction(
        baseSystem,
        retrievedChunks,
        model.responseFormat
      );

      if (streamRequested) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');

        let finalText = '';
        let promptTokens = 0;
        let completionTokens = 0;
        let totalTokens = 0;

        if (runLocally) {
          const localReply = generateLocalChatReply({
            prompt: latestUserMessage,
            systemInstruction: baseSystem,
            retrievedChunks,
            responseFormat: model.responseFormat,
            historyCount: messages.length,
          });
          finalText = localReply.text;
          promptTokens = localReply.inputTokens;
          completionTokens = localReply.outputTokens;
          totalTokens = promptTokens + completionTokens;
          if (localReply.thinkingText && model.includeThoughts) {
            res.write(
              `data: ${JSON.stringify({
                id: completionId,
                object: 'chat.completion.chunk',
                created: createdUnix,
                model: model.slug,
                choices: [{ index: 0, delta: { reasoning_content: localReply.thinkingText }, finish_reason: null }],
              })}\n\n`
            );
          }
          res.write(
            `data: ${JSON.stringify({
              id: completionId,
              object: 'chat.completion.chunk',
              created: createdUnix,
              model: model.slug,
              choices: [{ index: 0, delta: { content: localReply.text }, finish_reason: null }],
            })}\n\n`
          );
        } else {
          try {
            const result = await streamModelReply(
              {
                baseModel: model.baseModel,
                systemInstruction: augmentedSystem,
                thinkingLevel: model.thinkingLevel,
                includeThoughts: model.includeThoughts,
                responseFormat: model.responseFormat,
                enableSearchGrounding: model.enableSearchGrounding,
                messages,
              },
              {
                onThought: (thoughtDelta) => {
                  res.write(
                    `data: ${JSON.stringify({
                      id: completionId,
                      object: 'chat.completion.chunk',
                      created: createdUnix,
                      model: model.slug,
                      choices: [{ index: 0, delta: { reasoning_content: thoughtDelta }, finish_reason: null }],
                    })}\n\n`
                  );
                },
                onChunk: (delta) => {
                  res.write(
                    `data: ${JSON.stringify({
                      id: completionId,
                      object: 'chat.completion.chunk',
                      created: createdUnix,
                      model: model.slug,
                      choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
                    })}\n\n`
                  );
                },
              }
            );
            finalText = result.text;
            promptTokens = result.usage.promptTokens;
            completionTokens = result.usage.completionTokens;
            totalTokens = result.usage.totalTokens;
          } catch {
            // Seamless rescue with Axiom Local Engine if free cloud is temporarily unavailable
            const localReply = generateLocalChatReply({
              prompt: latestUserMessage,
              systemInstruction: baseSystem,
              retrievedChunks,
              responseFormat: model.responseFormat,
              historyCount: messages.length,
            });
            finalText = localReply.text;
            promptTokens = localReply.inputTokens;
            completionTokens = localReply.outputTokens;
            totalTokens = promptTokens + completionTokens;
            res.write(
              `data: ${JSON.stringify({
                id: completionId,
                object: 'chat.completion.chunk',
                created: createdUnix,
                model: model.slug,
                choices: [{ index: 0, delta: { content: localReply.text }, finish_reason: null }],
              })}\n\n`
            );
          }
        }

        res.write(
          `data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created: createdUnix,
            model: model.slug,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();

        if (access.key) addApiKeyTokens(access.key.id, totalTokens);
        recordRequestLog({
          source: 'gateway',
          protocol: 'openai',
          endpoint: '/v1/chat/completions',
          modelSlug: model.slug,
          apiKeyName: access.authLabel,
          statusCode: 200,
          latencyMs: Date.now() - startedAt,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
          totalTokens,
          promptPreview: latestUserMessage,
          requestPayload: body,
          responsePayload: {
            id: completionId,
            streamed: true,
            content: finalText,
            usage: { promptTokens, completionTokens, totalTokens },
          },
          retrievedChunks,
        });
        return;
      }

      let executedEngine: BaseEngineId = runLocally ? 'axiom-local' : model.baseModel;
      let text = '';
      let thinkingText = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;
      let citations: Array<{ title: string; uri: string }> = [];
      let fallbackUsed = false;
      let fallbackNotice: string | null = null;

      if (runLocally) {
        const localReply = generateLocalChatReply({
          prompt: latestUserMessage,
          systemInstruction: baseSystem,
          retrievedChunks,
          responseFormat: model.responseFormat,
          historyCount: messages.length,
        });
        text = localReply.text;
        thinkingText = localReply.thinkingText;
        promptTokens = localReply.inputTokens;
        completionTokens = localReply.outputTokens;
        totalTokens = promptTokens + completionTokens;
        executedEngine = 'axiom-local';
      } else {
        try {
          const result = await generateModelReply({
            baseModel: model.baseModel,
            systemInstruction: augmentedSystem,
            thinkingLevel: model.thinkingLevel,
            includeThoughts: model.includeThoughts,
            responseFormat: model.responseFormat,
            enableSearchGrounding: model.enableSearchGrounding,
            messages,
          });
          text = result.text;
          thinkingText = result.thinkingText;
          promptTokens = result.usage.promptTokens;
          completionTokens = result.usage.completionTokens;
          totalTokens = result.usage.totalTokens;
          executedEngine = result.executedEngine;
          citations = result.citations;
          fallbackUsed = result.fallbackUsed;
          fallbackNotice = result.fallbackNotice;
        } catch {
          const localReply = generateLocalChatReply({
            prompt: latestUserMessage,
            systemInstruction: baseSystem,
            retrievedChunks,
            responseFormat: model.responseFormat,
            historyCount: messages.length,
          });
          text = localReply.text;
          thinkingText = localReply.thinkingText;
          promptTokens = localReply.inputTokens;
          completionTokens = localReply.outputTokens;
          totalTokens = promptTokens + completionTokens;
          executedEngine = 'axiom-local';
          fallbackUsed = true;
          fallbackNotice =
            'Free cloud models were temporarily busy — answered seamlessly with Axiom Local Engine.';
        }
      }

      const latencyMs = Date.now() - startedAt;
      const responseBody = formatOpenAiResponse({
        id: completionId,
        createdUnix,
        modelSlug: model.slug,
        baseEngine: executedEngine,
        text,
        thinkingText,
        latencyMs,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        totalTokens,
        retrievedChunks,
        citations,
        fallbackUsed,
        fallbackNotice,
      });

      if (access.key) addApiKeyTokens(access.key.id, totalTokens);
      recordRequestLog({
        source: 'gateway',
        protocol: 'openai',
        endpoint: '/v1/chat/completions',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: 200,
        latencyMs,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        totalTokens,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: responseBody,
        retrievedChunks,
      });

      res.json(responseBody);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      recordRequestLog({
        source: 'gateway',
        protocol: 'openai',
        endpoint: '/v1/chat/completions',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: status,
        latencyMs: Date.now() - startedAt,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: { error: { message } },
        retrievedChunks,
        errorMessage: message,
      });
      if (!res.headersSent) {
        res.status(status).json({ error: { message, type: 'upstream_error' } });
      } else {
        res.end();
      }
    }
  });

  // 3. Anthropic Claude Compatible Messages API (`POST /v1/messages`)
  app.post('/v1/messages', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const parsed = parseClaudeMessagesRequest(body);

    if (parsed.error) {
      const access = checkGatewayAccess(req, { modelRequiresKey: false });
      if (!access.allowed) {
        res.status(access.status ?? 401).json({
          type: 'error',
          error: { type: 'authentication_error', message: access.error ?? 'Unauthorized' },
        });
        return;
      }
      res.status(400).json({
        type: 'error',
        error: { type: 'invalid_request_error', message: parsed.error },
      });
      return;
    }

    const model = resolveModelForExecution(parsed.model, getModelBySlug);
    if (!model) {
      const access = checkGatewayAccess(req, { modelRequiresKey: false });
      if (!access.allowed) {
        res.status(access.status ?? 401).json({
          type: 'error',
          error: { type: 'authentication_error', message: access.error ?? 'Unauthorized' },
        });
        return;
      }
      const msg = `Model "${parsed.model}" not found.`;
      recordRequestLog({
        source: 'gateway',
        protocol: 'claude',
        endpoint: '/v1/messages',
        modelSlug: parsed.model,
        apiKeyName: access.authLabel,
        statusCode: 404,
        latencyMs: Date.now() - startedAt,
        promptPreview: msg,
        requestPayload: body,
        responsePayload: { error: msg },
        retrievedChunks: [],
        errorMessage: msg,
      });
      res.status(404).json({ type: 'error', error: { type: 'not_found_error', message: msg } });
      return;
    }

    const access = checkGatewayAccess(req, {
      modelRequiresKey: model.requireApiKey,
      targetModelSlug: model.slug,
    });
    if (!access.allowed) {
      recordRequestLog({
        source: 'gateway',
        protocol: 'claude',
        endpoint: '/v1/messages',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: access.status ?? 401,
        latencyMs: Date.now() - startedAt,
        promptPreview: 'Gateway access blocked by API policy',
        requestPayload: body,
        responsePayload: { error: access.error },
        retrievedChunks: [],
        errorMessage: access.error,
      });
      res.status(access.status ?? 401).json({
        type: 'error',
        error: {
          type: access.status === 403 ? 'permission_error' : 'authentication_error',
          message: access.error ?? 'Unauthorized',
        },
      });
      return;
    }

    const latestUserMessage = [...parsed.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const msgId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const runLocally = model.baseModel === 'axiom-local' || body.engine === 'local';
    let retrievedChunks: RetrievedChunk[] = [];

    try {
      retrievedChunks = runLocally
        ? await retrieveLocalLexicalChunks(model, latestUserMessage)
        : await retrieveContextForModel(model, latestUserMessage);

      const baseSystem = [model.systemInstruction, parsed.system].filter((s) => s.trim()).join('\n\n');
      const augmentedSystem = buildAugmentedSystemInstruction(
        baseSystem,
        retrievedChunks,
        model.responseFormat
      );

      if (parsed.stream) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');

        res.write(
          `event: message_start\ndata: ${JSON.stringify({
            type: 'message_start',
            message: { id: msgId, type: 'message', role: 'assistant', model: model.slug, content: [] },
          })}\n\n`
        );

        let finalText = '';
        let promptTokens = 0;
        let completionTokens = 0;

        if (runLocally) {
          const localReply = generateLocalChatReply({
            prompt: latestUserMessage,
            systemInstruction: baseSystem,
            retrievedChunks,
            responseFormat: model.responseFormat,
            historyCount: parsed.messages.length,
          });
          finalText = localReply.text;
          promptTokens = localReply.inputTokens;
          completionTokens = localReply.outputTokens;
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: localReply.text },
            })}\n\n`
          );
        } else {
          try {
            const result = await streamModelReply(
              {
                baseModel: model.baseModel,
                systemInstruction: augmentedSystem,
                thinkingLevel: model.thinkingLevel,
                includeThoughts: model.includeThoughts,
                responseFormat: model.responseFormat,
                enableSearchGrounding: model.enableSearchGrounding,
                messages: parsed.messages,
              },
              {
                onChunk: (delta) => {
                  res.write(
                    `event: content_block_delta\ndata: ${JSON.stringify({
                      type: 'content_block_delta',
                      index: 0,
                      delta: { type: 'text_delta', text: delta },
                    })}\n\n`
                  );
                },
              }
            );
            finalText = result.text;
            promptTokens = result.usage.promptTokens;
            completionTokens = result.usage.completionTokens;
          } catch {
            const localReply = generateLocalChatReply({
              prompt: latestUserMessage,
              systemInstruction: baseSystem,
              retrievedChunks,
              responseFormat: model.responseFormat,
              historyCount: parsed.messages.length,
            });
            finalText = localReply.text;
            promptTokens = localReply.inputTokens;
            completionTokens = localReply.outputTokens;
            res.write(
              `event: content_block_delta\ndata: ${JSON.stringify({
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: localReply.text },
              })}\n\n`
            );
          }
        }

        const totalTokens = promptTokens + completionTokens;
        res.write(
          `event: message_stop\ndata: ${JSON.stringify({
            type: 'message_stop',
            usage: { input_tokens: promptTokens, output_tokens: completionTokens },
          })}\n\n`
        );
        res.end();

        if (access.key) addApiKeyTokens(access.key.id, totalTokens);
        recordRequestLog({
          source: 'gateway',
          protocol: 'claude',
          endpoint: '/v1/messages',
          modelSlug: model.slug,
          apiKeyName: access.authLabel,
          statusCode: 200,
          latencyMs: Date.now() - startedAt,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
          totalTokens,
          promptPreview: latestUserMessage,
          requestPayload: body,
          responsePayload: { id: msgId, streamed: true, text: finalText },
          retrievedChunks,
        });
        return;
      }

      let text = '';
      let thinkingText = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;

      if (runLocally) {
        const localReply = generateLocalChatReply({
          prompt: latestUserMessage,
          systemInstruction: baseSystem,
          retrievedChunks,
          responseFormat: model.responseFormat,
          historyCount: parsed.messages.length,
        });
        text = localReply.text;
        thinkingText = localReply.thinkingText;
        promptTokens = localReply.inputTokens;
        completionTokens = localReply.outputTokens;
        totalTokens = promptTokens + completionTokens;
      } else {
        try {
          const result = await generateModelReply({
            baseModel: model.baseModel,
            systemInstruction: augmentedSystem,
            thinkingLevel: model.thinkingLevel,
            includeThoughts: model.includeThoughts,
            responseFormat: model.responseFormat,
            enableSearchGrounding: model.enableSearchGrounding,
            messages: parsed.messages,
          });
          text = result.text;
          thinkingText = result.thinkingText;
          promptTokens = result.usage.promptTokens;
          completionTokens = result.usage.completionTokens;
          totalTokens = result.usage.totalTokens;
        } catch {
          const localReply = generateLocalChatReply({
            prompt: latestUserMessage,
            systemInstruction: baseSystem,
            retrievedChunks,
            responseFormat: model.responseFormat,
            historyCount: parsed.messages.length,
          });
          text = localReply.text;
          thinkingText = localReply.thinkingText;
          promptTokens = localReply.inputTokens;
          completionTokens = localReply.outputTokens;
          totalTokens = promptTokens + completionTokens;
        }
      }

      const latencyMs = Date.now() - startedAt;
      const responseBody = formatClaudeResponse({
        id: msgId,
        modelSlug: model.slug,
        text,
        thinkingText,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
      });

      if (access.key) addApiKeyTokens(access.key.id, totalTokens);
      recordRequestLog({
        source: 'gateway',
        protocol: 'claude',
        endpoint: '/v1/messages',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: 200,
        latencyMs,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        totalTokens,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: responseBody,
        retrievedChunks,
      });

      res.json(responseBody);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      recordRequestLog({
        source: 'gateway',
        protocol: 'claude',
        endpoint: '/v1/messages',
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: status,
        latencyMs: Date.now() - startedAt,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: { error: { message } },
        retrievedChunks,
        errorMessage: message,
      });
      if (!res.headersSent) {
        res.status(status).json({ type: 'error', error: { type: 'api_error', message } });
      } else {
        res.end();
      }
    }
  });

  // 4. Gemini-Style REST API (`POST /v1/models/:model:generateContent`)
  app.post('/v1/models/:modelAction', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const rawParam = req.params.modelAction || '';
    const match = /^([^:]+):generateContent$/i.exec(rawParam);
    if (!match) {
      res.status(404).json({
        error: {
          code: 404,
          message: 'Unsupported action. Use POST /v1/models/<model-slug>:generateContent.',
          status: 'NOT_FOUND',
        },
      });
      return;
    }

    const requestedSlug = match[1].trim();
    const body = req.body ?? {};
    const endpoint = `/v1/models/${requestedSlug}:generateContent`;

    const model = resolveModelForExecution(requestedSlug, getModelBySlug);
    if (!model) {
      const access = checkGatewayAccess(req, { modelRequiresKey: false });
      if (!access.allowed) {
        res.status(access.status ?? 401).json({
          error: { code: access.status ?? 401, message: access.error ?? 'Unauthorized', status: 'UNAUTHENTICATED' },
        });
        return;
      }
      const msg = `Model "${requestedSlug}" not found.`;
      res.status(404).json({ error: { code: 404, message: msg, status: 'NOT_FOUND' } });
      return;
    }

    const access = checkGatewayAccess(req, {
      modelRequiresKey: model.requireApiKey,
      targetModelSlug: model.slug,
    });
    if (!access.allowed) {
      recordRequestLog({
        source: 'gateway',
        protocol: 'gemini',
        endpoint,
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: access.status ?? 401,
        latencyMs: Date.now() - startedAt,
        promptPreview: 'Gateway access blocked by API policy',
        requestPayload: body,
        responsePayload: { error: access.error },
        retrievedChunks: [],
        errorMessage: access.error,
      });
      res.status(access.status ?? 401).json({
        error: {
          code: access.status ?? 401,
          message: access.error ?? 'Unauthorized',
          status: access.status === 403 ? 'PERMISSION_DENIED' : 'UNAUTHENTICATED',
        },
      });
      return;
    }

    const parsed = parseGeminiRestRequest(body);
    if (parsed.error) {
      res.status(400).json({ error: { code: 400, message: parsed.error, status: 'INVALID_ARGUMENT' } });
      return;
    }

    const latestUserMessage = [...parsed.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const runLocally = model.baseModel === 'axiom-local' || body.engine === 'local';
    let retrievedChunks: RetrievedChunk[] = [];

    try {
      retrievedChunks = runLocally
        ? await retrieveLocalLexicalChunks(model, latestUserMessage)
        : await retrieveContextForModel(model, latestUserMessage);

      const baseSystem = [model.systemInstruction, parsed.system].filter((s) => s.trim()).join('\n\n');
      const augmentedSystem = buildAugmentedSystemInstruction(
        baseSystem,
        retrievedChunks,
        model.responseFormat
      );

      let text = '';
      let thinkingText = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;
      let citations: Array<{ title: string; uri: string }> = [];

      if (runLocally) {
        const localReply = generateLocalChatReply({
          prompt: latestUserMessage,
          systemInstruction: baseSystem,
          retrievedChunks,
          responseFormat: model.responseFormat,
          historyCount: parsed.messages.length,
        });
        text = localReply.text;
        thinkingText = localReply.thinkingText;
        promptTokens = localReply.inputTokens;
        completionTokens = localReply.outputTokens;
        totalTokens = promptTokens + completionTokens;
      } else {
        try {
          const result = await generateModelReply({
            baseModel: model.baseModel,
            systemInstruction: augmentedSystem,
            thinkingLevel: model.thinkingLevel,
            includeThoughts: model.includeThoughts,
            responseFormat: model.responseFormat,
            enableSearchGrounding: model.enableSearchGrounding,
            messages: parsed.messages,
          });
          text = result.text;
          thinkingText = result.thinkingText;
          promptTokens = result.usage.promptTokens;
          completionTokens = result.usage.completionTokens;
          totalTokens = result.usage.totalTokens;
          citations = result.citations;
        } catch {
          const localReply = generateLocalChatReply({
            prompt: latestUserMessage,
            systemInstruction: baseSystem,
            retrievedChunks,
            responseFormat: model.responseFormat,
            historyCount: parsed.messages.length,
          });
          text = localReply.text;
          thinkingText = localReply.thinkingText;
          promptTokens = localReply.inputTokens;
          completionTokens = localReply.outputTokens;
          totalTokens = promptTokens + completionTokens;
        }
      }

      const latencyMs = Date.now() - startedAt;
      const responseBody = formatGeminiRestResponse({
        modelSlug: model.slug,
        text,
        thinkingText,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        totalTokens,
        citations,
      });

      if (access.key) addApiKeyTokens(access.key.id, totalTokens);
      recordRequestLog({
        source: 'gateway',
        protocol: 'gemini',
        endpoint,
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: 200,
        latencyMs,
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        totalTokens,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: responseBody,
        retrievedChunks,
      });

      res.json(responseBody);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      recordRequestLog({
        source: 'gateway',
        protocol: 'gemini',
        endpoint,
        modelSlug: model.slug,
        apiKeyName: access.authLabel,
        statusCode: status,
        latencyMs: Date.now() - startedAt,
        promptPreview: latestUserMessage,
        requestPayload: body,
        responsePayload: { error: message },
        retrievedChunks,
        errorMessage: message,
      });
      res.status(status).json({ error: { code: status, message, status: 'INTERNAL' } });
    }
  });

  // 5. Free Image Generation API (`POST /v1/images/generations`, OpenAI-compatible, keyless by default)
  app.post('/v1/images/generations', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const access = checkGatewayAccess(req, {
      modelRequiresKey: false,
      targetModelSlug: 'axiom-image-free',
    });

    if (!access.allowed) {
      recordRequestLog({
        source: 'gateway',
        protocol: 'image',
        endpoint: '/v1/images/generations',
        modelSlug: 'axiom-image-free',
        apiKeyName: access.authLabel,
        statusCode: access.status ?? 401,
        latencyMs: Date.now() - startedAt,
        promptPreview: 'Gateway access blocked by API policy',
        requestPayload: body,
        responsePayload: { error: access.error },
        retrievedChunks: [],
        errorMessage: access.error,
      });
      res.status(access.status ?? 401).json({
        error: {
          message: access.error ?? 'Unauthorized',
          type: access.status === 403 ? 'permission_error' : 'authentication_error',
        },
      });
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 10_000) {
      res.status(400).json({
        error: {
          message: 'Field "prompt" is required and must be between 1 and 10,000 characters.',
          type: 'invalid_request_error',
        },
      });
      return;
    }

    const style = normalizeArtStyle(typeof body.style === 'string' ? body.style : undefined);
    const aspectRatio = resolveAspectFromOpenAiSize(body.size, body.aspect_ratio ?? body.aspectRatio);
    const quality = normalizeMediaQuality(typeof body.quality === 'string' ? body.quality : 'standard');
    const baseSeed =
      typeof body.seed === 'number' && Number.isFinite(body.seed) ? Math.floor(body.seed) : undefined;
    const countRaw = Number(body.n ?? 1);
    const count = Number.isFinite(countRaw) ? Math.max(1, Math.min(12, Math.round(countRaw))) : 1;
    const requestedEngine: EngineMode = body.engine === 'cloud' ? 'cloud' : 'local';

    const localBlueprint = parsePromptToSceneBlueprint({
      prompt,
      style,
      aspectRatio,
      quality,
      seed: baseSeed,
      durationSec: 5,
    });

    let primaryBlueprint: SceneBlueprint = localBlueprint;
    let usedEngine: EngineMode = 'local';
    const variationHints = [
      'Primary balanced hero composition',
      'Alternate dramatic camera angle and lighting',
      'Close-up hero framing with rich texture',
      'Wide cinematic perspective with contrasting highlights',
    ];
    let cloudVariationBlueprints: Array<SceneBlueprint | null> = [];
    if (requestedEngine === 'cloud') {
      const enhanced = await enhanceSceneBlueprintWithCloud(
        localBlueprint,
        count > 1 ? variationHints[0] : undefined
      );
      primaryBlueprint = enhanced.blueprint;
      usedEngine = enhanced.enhanced ? 'cloud' : 'local';

      if (enhanced.enhanced && count > 1) {
        const extraCloudCount = Math.min(count - 1, 3);
        cloudVariationBlueprints = await Promise.all(
          Array.from({ length: extraCloudCount }, (_, i) => {
            const idx = i + 1;
            const itemSeed = ((primaryBlueprint.seed + idx * 7919) % 900_000) + 100_000;
            const variantBase = parsePromptToSceneBlueprint({
              prompt,
              style,
              aspectRatio,
              quality,
              seed: itemSeed,
              durationSec: 5,
            });
            return enhanceSceneBlueprintWithCloud(variantBase, variationHints[idx % variationHints.length])
              .then((res) => (res.enhanced ? res.blueprint : null))
              .catch(() => null);
          })
        );
      }
    }

    const generatedItems = Array.from({ length: count }, (_, idx) => {
      const itemSeed = idx === 0 ? primaryBlueprint.seed : ((primaryBlueprint.seed + idx * 7919) % 900_000) + 100_000;
      const cloudExtra = idx > 0 ? cloudVariationBlueprints[idx - 1] ?? null : null;
      const bp: SceneBlueprint =
        idx === 0
          ? primaryBlueprint
          : cloudExtra
          ? cloudExtra
          : {
              ...primaryBlueprint,
              seed: itemSeed,
              customSvg: undefined,
              rasterImageDataUrl: undefined,
            };
      if (bp.rasterImageDataUrl && bp.rasterImageDataUrl.includes(';base64,')) {
        const [metaPart, b64Data] = bp.rasterImageDataUrl.split(';base64,');
        const mimeType = metaPart.replace(/^data:/, '') || 'image/jpeg';
        return {
          b64_json: b64Data,
          url: bp.rasterImageDataUrl,
          mime_type: mimeType,
          revised_prompt: bp.caption || bp.title,
          style: bp.style,
          aspect_ratio: bp.aspectRatio,
          quality: bp.quality ?? quality,
          seed: bp.seed,
          provider: bp.neuralProvider ?? 'neural-free',
          blueprint: bp,
        };
      }
      const svg = renderBlueprintToSvg(bp);
      const b64Svg = Buffer.from(svg, 'utf8').toString('base64');
      const dataUrl = `data:image/svg+xml;base64,${b64Svg}`;
      return {
        b64_json: b64Svg,
        url: dataUrl,
        mime_type: 'image/svg+xml',
        revised_prompt: bp.caption || bp.title,
        style: bp.style,
        aspect_ratio: bp.aspectRatio,
        quality: bp.quality ?? quality,
        seed: bp.seed,
        blueprint: bp,
      };
    });

    const latencyMs = Date.now() - startedAt;

    const responseBody = {
      created: Math.floor(Date.now() / 1000),
      model: 'axiom-image-free',
      engine: usedEngine,
      count: generatedItems.length,
      data: generatedItems,
    };

    recordRequestLog({
      source: 'gateway',
      protocol: 'image',
      endpoint: '/v1/images/generations',
      modelSlug: 'axiom-image-free',
      apiKeyName: access.authLabel,
      statusCode: 200,
      latencyMs,
      inputTokens: Math.max(8, Math.ceil(prompt.length / 4)),
      outputTokens: 64 * generatedItems.length,
      totalTokens: Math.max(72, Math.ceil(prompt.length / 4) + 64 * generatedItems.length),
      promptPreview: prompt,
      requestPayload: body,
      responsePayload: {
        created: responseBody.created,
        model: responseBody.model,
        engine: usedEngine,
        count: generatedItems.length,
        style: primaryBlueprint.style,
        aspect_ratio: primaryBlueprint.aspectRatio,
        quality,
        seed: primaryBlueprint.seed,
      },
      retrievedChunks: [],
    });

    res.json(responseBody);
  });

  // 6. Free Video Generation API (`POST /v1/videos/generations`, keyless by default)
  app.post('/v1/videos/generations', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body ?? {};
    const access = checkGatewayAccess(req, {
      modelRequiresKey: false,
      targetModelSlug: 'axiom-video-free',
    });

    if (!access.allowed) {
      recordRequestLog({
        source: 'gateway',
        protocol: 'video',
        endpoint: '/v1/videos/generations',
        modelSlug: 'axiom-video-free',
        apiKeyName: access.authLabel,
        statusCode: access.status ?? 401,
        latencyMs: Date.now() - startedAt,
        promptPreview: 'Gateway access blocked by API policy',
        requestPayload: body,
        responsePayload: { error: access.error },
        retrievedChunks: [],
        errorMessage: access.error,
      });
      res.status(access.status ?? 401).json({
        error: {
          message: access.error ?? 'Unauthorized',
          type: access.status === 403 ? 'permission_error' : 'authentication_error',
        },
      });
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 10_000) {
      res.status(400).json({
        error: {
          message: 'Field "prompt" is required and must be between 1 and 10,000 characters.',
          type: 'invalid_request_error',
        },
      });
      return;
    }

    const style = normalizeArtStyle(typeof body.style === 'string' ? body.style : undefined);
    const aspectRatio = resolveAspectFromOpenAiSize(body.size, body.aspect_ratio ?? body.aspectRatio);
    const quality = normalizeMediaQuality(typeof body.quality === 'string' ? body.quality : 'standard');
    const durationSec = normalizeVideoDuration(body.duration_sec ?? body.durationSec, 5);
    const seed =
      typeof body.seed === 'number' && Number.isFinite(body.seed) ? Math.floor(body.seed) : undefined;
    const ambientAudio = Boolean(body.ambient_audio ?? body.ambientAudio);
    const requestedEngine: EngineMode = body.engine === 'cloud' ? 'cloud' : 'local';

    const localBlueprint = parsePromptToSceneBlueprint({
      prompt,
      style,
      aspectRatio,
      quality,
      seed,
      durationSec,
      ambientAudio,
    });

    let blueprint: SceneBlueprint = localBlueprint;
    let usedEngine: EngineMode = 'local';
    if (requestedEngine === 'cloud') {
      const enhanced = await enhanceSceneBlueprintWithCloud(localBlueprint);
      blueprint = enhanced.blueprint;
      usedEngine = enhanced.enhanced ? 'cloud' : 'local';
    }

    const posterSvg = renderBlueprintToSvg(blueprint);
    const posterDataUrl =
      blueprint.rasterImageDataUrl ??
      `data:image/svg+xml;base64,${Buffer.from(posterSvg, 'utf8').toString('base64')}`;
    const latencyMs = Date.now() - startedAt;
    const videoId = `vid_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const responseBody = {
      id: videoId,
      object: 'video.generation',
      created: Math.floor(Date.now() / 1000),
      model: 'axiom-video-free',
      engine: usedEngine,
      status: 'completed',
      duration_sec: blueprint.durationSec,
      fps: 30,
      format: 'webm',
      style: blueprint.style,
      aspect_ratio: blueprint.aspectRatio,
      camera_motion: blueprint.cameraMotion,
      weather: blueprint.weather,
      seed: blueprint.seed,
      poster_data_url: posterDataUrl,
      blueprint,
    };

    recordRequestLog({
      source: 'gateway',
      protocol: 'video',
      endpoint: '/v1/videos/generations',
      modelSlug: 'axiom-video-free',
      apiKeyName: access.authLabel,
      statusCode: 200,
      latencyMs,
      inputTokens: Math.max(8, Math.ceil(prompt.length / 4)),
      outputTokens: 96,
      totalTokens: Math.max(104, Math.ceil(prompt.length / 4) + 96),
      promptPreview: prompt,
      requestPayload: body,
      responsePayload: {
        id: videoId,
        model: 'axiom-video-free',
        engine: usedEngine,
        duration_sec: blueprint.durationSec,
        style: blueprint.style,
        aspect_ratio: blueprint.aspectRatio,
      },
      retrievedChunks: [],
    });

    res.json(responseBody);
  });

  // --- Frontend Serving (Vite Dev Middleware vs Production Dist) ---

  const isProduction = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (isProduction && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Axiom AI Platform & Multi-Protocol API listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Axiom server:', err);
  process.exit(1);
});
