import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import type {
  BaseEngineId,
  ChatAttachment,
  ReasoningLevel,
  ResponseFormat,
  SceneBlueprint,
  WebCitation,
} from '../types';
import { sanitizeCloudBlueprintOverride } from '../shared/mediaEngine';
import { generateFreeNeuralImageForBlueprint } from './neuralMedia';
import { normalizeThinkingLevel } from './rag';
import {
  buildFailoverPlan,
  classifyUpstreamError,
  EngineCooldownTracker,
  formatFallbackNotice,
  trimConversationHistory,
  type FailureReason,
} from './failover';

let cachedClient: GoogleGenAI | null = null;
const engineCooldowns = new EngineCooldownTracker();

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your API key in Settings > Secrets to invoke live AI models.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

function toThinkingLevelEnum(level: ReasoningLevel): ThinkingLevel {
  switch (level) {
    case 'MINIMAL':
      return ThinkingLevel.MINIMAL;
    case 'LOW':
      return ThinkingLevel.LOW;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    case 'MEDIUM':
    default:
      return ThinkingLevel.MEDIUM;
  }
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}

export interface ModelInvocationParams {
  baseModel: BaseEngineId;
  systemInstruction: string;
  thinkingLevel: ReasoningLevel;
  includeThoughts?: boolean;
  responseFormat: ResponseFormat;
  enableSearchGrounding: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  messages: ChatTurnInput[];
  /** When true (e.g. user clicked Retry), try the primary engine first even during cooldown */
  forcePrimary?: boolean;
}

export interface ModelInvocationResult {
  text: string;
  thinkingText: string;
  citations: WebCitation[];
  executedEngine: BaseEngineId;
  fallbackUsed: boolean;
  fallbackNotice: string | null;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

function buildContents(messages: ChatTurnInput[]): Content[] {
  const budgeted = trimConversationHistory(messages, 16, 4000);
  return budgeted.map((msg) => {
    const parts: Part[] = [];
    let combinedText = msg.content;

    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if ((att.kind === 'image' || att.kind === 'pdf') && att.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        } else if (att.kind === 'text' && att.textContent) {
          combinedText = `${combinedText}\n\n[Attached File: ${att.name}]\n${att.textContent.slice(0, 40000)}`;
        }
      }
    }

    if (combinedText.trim().length > 0 || parts.length === 0) {
      parts.push({ text: combinedText || ' ' });
    }

    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

function buildConfig(params: {
  baseModel: BaseEngineId;
  systemInstruction: string;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  responseFormat: ResponseFormat;
  enableSearchGrounding: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}) {
  const safeLevel = normalizeThinkingLevel(params.baseModel, params.thinkingLevel);
  const thinkingConfig: Record<string, unknown> = {
    thinkingLevel: toThinkingLevelEnum(safeLevel),
  };
  if (params.includeThoughts && safeLevel !== 'MINIMAL') {
    thinkingConfig.includeThoughts = true;
  }

  const config: Record<string, unknown> = {
    systemInstruction: params.systemInstruction,
    thinkingConfig,
  };

  if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) {
    config.temperature = Math.max(0, Math.min(2, params.temperature));
  }

  if (typeof params.maxOutputTokens === 'number' && Number.isFinite(params.maxOutputTokens)) {
    config.maxOutputTokens = Math.max(64, Math.min(8192, Math.round(params.maxOutputTokens)));
  }

  if (params.responseFormat === 'json' && !params.enableSearchGrounding) {
    config.responseMimeType = 'application/json';
  }

  if (params.enableSearchGrounding) {
    config.tools = [{ googleSearch: {} }];
  }

  return config;
}

function extractDomain(uri: string): string | undefined {
  try {
    return new URL(uri).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

function extractCitations(response: GenerateContentResponse): WebCitation[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) {
    return [];
  }
  const seen = new Set<string>();
  const citations: WebCitation[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      citations.push({
        title: chunk.web?.title || extractDomain(uri) || uri,
        uri,
        domain: extractDomain(uri),
      });
    }
  }
  return citations;
}

function extractPartsFromResponse(response: GenerateContentResponse): {
  thoughtDelta: string;
  textDelta: string;
} {
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    return { thoughtDelta: '', textDelta: response.text ?? '' };
  }
  let thoughtDelta = '';
  let textDelta = '';
  for (const part of parts) {
    const textVal = typeof part.text === 'string' ? part.text : '';
    if (!textVal) continue;
    if ((part as { thought?: boolean }).thought === true) {
      thoughtDelta += textVal;
    } else {
      textDelta += textVal;
    }
  }
  return { thoughtDelta, textDelta };
}

function extractUsage(response: GenerateContentResponse | null): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} {
  const meta = response?.usageMetadata;
  const promptTokens = meta?.promptTokenCount ?? 0;
  const completionTokens = meta?.candidatesTokenCount ?? 0;
  const totalTokens = meta?.totalTokenCount ?? promptTokens + completionTokens;
  return { promptTokens, completionTokens, totalTokens };
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitteredDelay(baseMs: number): number {
  return baseMs + Math.floor(Math.random() * 250);
}

export async function generateModelReply(
  params: ModelInvocationParams
): Promise<ModelInvocationResult> {
  const ai = getAiClient();
  const contents = buildContents(params.messages);
  const plan = buildFailoverPlan({
    primaryModel: params.baseModel,
    thinkingLevel: params.thinkingLevel,
    includeThoughts: Boolean(params.includeThoughts),
    enableSearchGrounding: params.enableSearchGrounding,
    forcePrimary: params.forcePrimary,
    cooldowns: engineCooldowns,
  });

  let lastErr: unknown = null;
  let lastFailureReason: FailureReason | null = null;

  for (let idx = 0; idx < plan.length; idx += 1) {
    const candidate = plan[idx];
    const maxAttempts = idx === 0 ? 2 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.baseModel,
          contents,
          config: buildConfig({
            baseModel: candidate.baseModel,
            systemInstruction: params.systemInstruction,
            thinkingLevel: candidate.thinkingLevel,
            includeThoughts: candidate.includeThoughts,
            responseFormat: params.responseFormat,
            enableSearchGrounding: candidate.enableSearchGrounding,
            temperature: params.temperature,
            maxOutputTokens: params.maxOutputTokens,
          }),
        });

        engineCooldowns.markHealthy(candidate.baseModel);
        const { thoughtDelta, textDelta } = extractPartsFromResponse(response);
        const effectiveReason = lastFailureReason ?? candidate.initialSkippedReason;
        const fallbackNotice = formatFallbackNotice({
          primaryModel: params.baseModel,
          executedModel: candidate.baseModel,
          reason: effectiveReason,
          searchDropped: candidate.searchDropped,
        });

        return {
          text: textDelta || response.text || '',
          thinkingText: thoughtDelta,
          citations: extractCitations(response),
          executedEngine: candidate.baseModel,
          fallbackUsed: Boolean(fallbackNotice),
          fallbackNotice,
          usage: extractUsage(response),
        };
      } catch (err) {
        lastErr = err;
        const classified = classifyUpstreamError(err);
        if (!classified.retryable) {
          throw err;
        }
        lastFailureReason = classified.reason;

        // Retry same engine once briefly on transient glitch before failing over to alternate engine
        if (attempt + 1 < maxAttempts) {
          const waitMs = Math.min(classified.retryAfterMs ?? 600, 1500);
          await sleep(jitteredDelay(waitMs));
          continue;
        }

        if (classified.reason !== 'fatal') {
          engineCooldowns.markDegraded(candidate.baseModel, classified.reason);
        }
        if (idx + 1 < plan.length) {
          await sleep(jitteredDelay(250));
        }
      }
    }
  }

  throw lastErr ?? new Error('All free-tier AI engines are temporarily busy.');
}

export async function streamModelReply(
  params: ModelInvocationParams,
  callbacks: {
    onStatus?: (message: string) => void;
    onThought?: (delta: string) => void;
    onChunk: (delta: string) => void;
  }
): Promise<ModelInvocationResult> {
  const ai = getAiClient();
  const contents = buildContents(params.messages);
  const plan = buildFailoverPlan({
    primaryModel: params.baseModel,
    thinkingLevel: params.thinkingLevel,
    includeThoughts: Boolean(params.includeThoughts),
    enableSearchGrounding: params.enableSearchGrounding,
    forcePrimary: params.forcePrimary,
    cooldowns: engineCooldowns,
  });

  let lastErr: unknown = null;
  let lastFailureReason: FailureReason | null = null;

  for (let idx = 0; idx < plan.length; idx += 1) {
    const candidate = plan[idx];

    if (idx > 0 && candidate.isFallback) {
      callbacks.onStatus?.('Switching to backup engine...');
    }

    let emittedAny = false;
    try {
      const stream = await ai.models.generateContentStream({
        model: candidate.baseModel,
        contents,
        config: buildConfig({
          baseModel: candidate.baseModel,
          systemInstruction: params.systemInstruction,
          thinkingLevel: candidate.thinkingLevel,
          includeThoughts: candidate.includeThoughts,
          responseFormat: params.responseFormat,
          enableSearchGrounding: candidate.enableSearchGrounding,
          temperature: params.temperature,
          maxOutputTokens: params.maxOutputTokens,
        }),
      });

      let fullText = '';
      let fullThought = '';
      let lastResponse: GenerateContentResponse | null = null;
      const citationMap = new Map<string, WebCitation>();

      for await (const chunk of stream) {
        lastResponse = chunk;
        const { thoughtDelta, textDelta } = extractPartsFromResponse(chunk);

        if (thoughtDelta) {
          emittedAny = true;
          fullThought += thoughtDelta;
          callbacks.onThought?.(thoughtDelta);
        }
        if (textDelta) {
          emittedAny = true;
          fullText += textDelta;
          callbacks.onChunk(textDelta);
        }
        for (const cit of extractCitations(chunk)) {
          if (!citationMap.has(cit.uri)) {
            citationMap.set(cit.uri, cit);
          }
        }
      }

      engineCooldowns.markHealthy(candidate.baseModel);
      const effectiveReason = lastFailureReason ?? candidate.initialSkippedReason;
      const fallbackNotice = formatFallbackNotice({
        primaryModel: params.baseModel,
        executedModel: candidate.baseModel,
        reason: effectiveReason,
        searchDropped: candidate.searchDropped,
      });

      return {
        text: fullText,
        thinkingText: fullThought,
        citations: Array.from(citationMap.values()),
        executedEngine: candidate.baseModel,
        fallbackUsed: Boolean(fallbackNotice),
        fallbackNotice,
        usage: extractUsage(lastResponse),
      };
    } catch (err) {
      lastErr = err;
      const classified = classifyUpstreamError(err);

      // If output already started streaming, propagate error without mixing two replies
      if (emittedAny || !classified.retryable) {
        throw err;
      }

      lastFailureReason = classified.reason;
      if (classified.reason !== 'fatal') {
        engineCooldowns.markDegraded(candidate.baseModel, classified.reason);
      }

      if (idx + 1 < plan.length) {
        await sleep(jitteredDelay(300));
        continue;
      }
    }
  }

  // Final non-streaming unary safety net on lightweight engine if streaming handshakes failed
  try {
    callbacks.onStatus?.('Retrying with backup connection...');
    await sleep(jitteredDelay(600));
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents,
      config: buildConfig({
        baseModel: 'gemini-3.1-flash-lite',
        systemInstruction: params.systemInstruction,
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
        responseFormat: params.responseFormat,
        enableSearchGrounding: false,
      }),
    });

    engineCooldowns.markHealthy('gemini-3.1-flash-lite');
    const { thoughtDelta, textDelta } = extractPartsFromResponse(response);
    const finalText = textDelta || response.text || '';
    if (thoughtDelta) callbacks.onThought?.(thoughtDelta);
    if (finalText) callbacks.onChunk(finalText);

    const fallbackNotice = formatFallbackNotice({
      primaryModel: params.baseModel,
      executedModel: 'gemini-3.1-flash-lite',
      reason: lastFailureReason ?? 'busy',
      searchDropped: params.enableSearchGrounding,
    });

    return {
      text: finalText,
      thinkingText: thoughtDelta,
      citations: extractCitations(response),
      executedEngine: 'gemini-3.1-flash-lite',
      fallbackUsed: Boolean(fallbackNotice),
      fallbackNotice,
      usage: extractUsage(response),
    };
  } catch (finalErr) {
    throw finalErr ?? lastErr;
  }
}

export async function embedTexts(texts: string[]): Promise<(number[] | null)[]> {
  if (texts.length === 0) {
    return [];
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return texts.map(() => null);
  }
  try {
    const ai = getAiClient();
    const results: (number[] | null)[] = [];
    const batchSize = 16;
    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      const response = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: slice,
      });
      const embeddings = response.embeddings ?? [];
      for (let j = 0; j < slice.length; j += 1) {
        const values = embeddings[j]?.values;
        results.push(Array.isArray(values) && values.length > 0 ? values : null);
      }
    }
    return results;
  } catch (err) {
    console.warn(
      '[Axiom RAG] Embedding call unavailable, falling back to lexical retrieval:',
      (err as Error).message
    );
    return texts.map(() => null);
  }
}

export async function embedQuery(query: string): Promise<number[] | null> {
  const [embedding] = await embedTexts([query]);
  return embedding ?? null;
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 503, message: raw };
  }
  const classified = classifyUpstreamError(err);
  if (classified.reason === 'quota') {
    return {
      status: 429,
      message:
        'Both free-tier AI engines reached their temporary per-minute rate limit. Wait a few seconds and click Retry.',
    };
  }
  if (classified.reason === 'busy' || classified.reason === 'timeout') {
    return {
      status: 503,
      message:
        'Google’s shared free-tier AI servers are momentarily overloaded on both engines. Click Retry in a few seconds.',
    };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 502,
      message: 'Upstream API credentials were rejected. Check your API key in Settings > Secrets.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: 'Requested model was not found. Select an active Axiom tier or custom model.',
    };
  }
  return { status: 502, message: `Model generation failed: ${raw}` };
}

/**
 * Generates real, high-quality neural diffusion artwork tailored specifically to ANY user prompt
 * using 100% free, zero-API-key open neural models (Pollinations.AI Sana -> AI Horde Stable Diffusion failover).
 * Zero paid Gemini models are ever invoked.
 * If external free neural services are unreachable, optionally enriches palette metadata via free-tier
 * text models or cleanly falls back to Axiom's upgraded local procedural engine.
 */
export async function enhanceSceneBlueprintWithCloud(
  fallback: SceneBlueprint,
  variationHint?: string,
  preferProvider: 'auto' | 'pollinations' | 'aihorde' = 'auto'
): Promise<{ blueprint: SceneBlueprint; enhanced: boolean }> {
  // 1. Primary path: Real free neural diffusion (Pollinations.AI -> AI Horde failover, zero API key)
  const neural = await generateFreeNeuralImageForBlueprint(fallback, variationHint, preferProvider);
  if (neural.enhanced && neural.blueprint.rasterImageDataUrl) {
    return {
      blueprint: neural.blueprint,
      enhanced: true,
    };
  }

  // 2. Offline/unreachable fallback: enrich palette/mood metadata if free Gemini text key is present
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return { blueprint: fallback, enhanced: false };
  }

  try {
    const ai = getAiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: [
        'Return ONLY compact JSON describing palette & mood for this visual prompt.',
        'Allowed timeOfDay: "day"|"sunset"|"dawn"|"night"|"space"|"neon".',
        'Palette MUST be 6-digit hex codes: skyTop, skyMid, skyBottom, horizon, primary, secondary, accent, ground, ink.',
        `Prompt: ${fallback.prompt}`,
      ].join('\n'),
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
      },
    });
    const rawText = (response.text ?? '').trim();
    if (rawText) {
      const parsed = JSON.parse(rawText) as unknown;
      return {
        blueprint: sanitizeCloudBlueprintOverride(parsed, fallback),
        enhanced: true,
      };
    }
  } catch {
    // Silent fallback to upgraded local engine
  }

  return { blueprint: fallback, enhanced: false };
}
