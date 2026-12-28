import type {
  BaseEngineId,
  CustomModel,
  FlagshipModelTier,
  ReasoningLevel,
  ResponseFormat,
  RetrievedChunk,
  WebCitation,
} from '../types';

export const FLAGSHIP_TIERS: FlagshipModelTier[] = [
  {
    id: 'tier-axiom-1-pro',
    slug: 'axiom-1-pro',
    name: 'Axiom 1 Pro',
    tagline: 'Balanced flagship intelligence for research, writing, coding, and multimodal analysis.',
    baseModel: 'gemini-4-hydrogen',
    thinkingLevel: 'MEDIUM',
    includeThoughts: true,
    defaultSearchGrounding: false,
    systemInstruction:
      'You are Axiom 1 Pro, a clear, rigorous, and helpful AI assistant. Give well-structured answers using Markdown when helpful. When asked to build visual UI components, diagrams, or interactive widgets, provide a complete self-contained ```html or ```svg code block so the user can preview it live.',
    isBuiltIn: true,
  },
  {
    id: 'tier-axiom-1-reasoner',
    slug: 'axiom-1-reasoner',
    name: 'Axiom 1 Reasoner',
    tagline: 'Deep step-by-step analytical reasoning for architecture, math, proofs, and debugging.',
    baseModel: 'gemini-4-hydrogen',
    thinkingLevel: 'HIGH',
    includeThoughts: true,
    defaultSearchGrounding: false,
    systemInstruction:
      'You are Axiom 1 Reasoner, an advanced analytical AI model. Think systematically through constraints, edge cases, and trade-offs before presenting a clear, structured, verifiable conclusion.',
    isBuiltIn: true,
  },
  {
    id: 'tier-axiom-1-fast',
    slug: 'axiom-1-fast',
    name: 'Axiom 1 Fast',
    tagline: 'Low-latency everyday assistant for quick answers, drafts, and high-throughput API calls.',
    baseModel: 'gemini-3.1-flash-lite',
    thinkingLevel: 'MINIMAL',
    includeThoughts: false,
    defaultSearchGrounding: false,
    systemInstruction:
      'You are Axiom 1 Fast, a concise, responsive AI assistant optimized for speed and clarity. Answer directly and accurately.',
    isBuiltIn: true,
  },
  {
    id: 'tier-axiom-local',
    slug: 'axiom-local',
    name: 'Axiom Local',
    tagline: '100% self-contained local engine — zero external AI models, zero rate limits, instant replies.',
    baseModel: 'axiom-local',
    thinkingLevel: 'MINIMAL',
    includeThoughts: false,
    defaultSearchGrounding: false,
    systemInstruction:
      'You are Axiom Local, a self-contained on-server engine with built-in math, RAG retrieval, code templates, and free media synthesis.',
    isBuiltIn: true,
  },
];

export interface ResolvedExecutionModel {
  slug: string;
  name: string;
  isBuiltIn: boolean;
  requireApiKey: boolean;
  baseModel: BaseEngineId;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  responseFormat: ResponseFormat;
  enableSearchGrounding: boolean;
  systemInstruction: string;
  documentIds: string[];
  ragTopK: number;
  ragMinScore: number;
}

export function getBuiltInTier(slug: string): FlagshipModelTier | null {
  return FLAGSHIP_TIERS.find((t) => t.slug === slug) ?? null;
}

export function resolveModelForExecution(
  requestedSlug: string,
  lookupCustomModel: (slug: string) => CustomModel | null
): ResolvedExecutionModel | null {
  const builtIn = getBuiltInTier(requestedSlug);
  if (builtIn) {
    return {
      slug: builtIn.slug,
      name: builtIn.name,
      isBuiltIn: true,
      requireApiKey: false,
      baseModel: builtIn.baseModel,
      thinkingLevel: builtIn.thinkingLevel,
      includeThoughts: builtIn.includeThoughts,
      responseFormat: 'text',
      enableSearchGrounding: builtIn.defaultSearchGrounding,
      systemInstruction: builtIn.systemInstruction,
      documentIds: [],
      ragTopK: 3,
      ragMinScore: 0.12,
    };
  }

  const custom = lookupCustomModel(requestedSlug);
  if (!custom) {
    return null;
  }

  return {
    slug: custom.slug,
    name: custom.name,
    isBuiltIn: false,
    requireApiKey: Boolean(custom.requireApiKey),
    baseModel: custom.baseModel,
    thinkingLevel: custom.thinkingLevel,
    includeThoughts: true,
    responseFormat: custom.responseFormat,
    enableSearchGrounding: custom.enableSearchGrounding,
    systemInstruction: custom.systemInstruction,
    documentIds: custom.documentIds,
    ragTopK: custom.ragTopK,
    ragMinScore: custom.ragMinScore,
  };
}

export interface NormalizedMessageTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Parses Anthropic Claude `/v1/messages` request body into system prompt + normalized turns.
 */
export function parseClaudeMessagesRequest(body: Record<string, unknown>): {
  model: string;
  system: string;
  messages: NormalizedMessageTurn[];
  stream: boolean;
  error?: string;
} {
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  if (!model) {
    return { model: '', system: '', messages: [], stream: false, error: 'Field "model" is required.' };
  }

  let system = '';
  if (typeof body.system === 'string') {
    system = body.system;
  } else if (Array.isArray(body.system)) {
    system = body.system
      .map((blk) =>
        blk && typeof blk === 'object' && typeof (blk as Record<string, unknown>).text === 'string'
          ? (blk as { text: string }).text
          : ''
      )
      .filter(Boolean)
      .join('\n\n');
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: NormalizedMessageTurn[] = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    if (!role) continue;

    let text = '';
    if (typeof rec.content === 'string') {
      text = rec.content;
    } else if (Array.isArray(rec.content)) {
      text = rec.content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
            return (part as { text: string }).text;
          }
          return '';
        })
        .filter(Boolean)
        .join('\n');
    }
    if (text.trim()) {
      messages.push({ role, content: text });
    }
  }

  if (messages.length === 0) {
    return {
      model,
      system,
      messages: [],
      stream: Boolean(body.stream),
      error: 'Field "messages" must contain at least one message with text content.',
    };
  }

  return { model, system, messages, stream: Boolean(body.stream) };
}

/**
 * Parses Gemini REST `/v1/models/:model:generateContent` request body into system + normalized turns.
 */
export function parseGeminiRestRequest(body: Record<string, unknown>): {
  system: string;
  messages: NormalizedMessageTurn[];
  error?: string;
} {
  let system = '';
  const sysInst = body.systemInstruction ?? body.system_instruction;
  if (typeof sysInst === 'string') {
    system = sysInst;
  } else if (sysInst && typeof sysInst === 'object') {
    const parts = (sysInst as { parts?: unknown[] }).parts;
    if (Array.isArray(parts)) {
      system = parts
        .map((p) =>
          p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string'
            ? (p as { text: string }).text
            : ''
        )
        .filter(Boolean)
        .join('\n');
    }
  }

  const rawContents = body.contents;
  const messages: NormalizedMessageTurn[] = [];

  if (typeof rawContents === 'string' && rawContents.trim()) {
    messages.push({ role: 'user', content: rawContents });
  } else if (Array.isArray(rawContents)) {
    for (const item of rawContents) {
      if (typeof item === 'string' && item.trim()) {
        messages.push({ role: 'user', content: item });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const role = rec.role === 'model' || rec.role === 'assistant' ? 'assistant' : 'user';
      const parts = Array.isArray(rec.parts) ? rec.parts : [];
      const text = parts
        .map((p) =>
          p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string'
            ? (p as { text: string }).text
            : ''
        )
        .filter(Boolean)
        .join('\n');
      if (text.trim()) {
        messages.push({ role, content: text });
      }
    }
  }

  if (messages.length === 0) {
    return {
      system,
      messages: [],
      error: 'Field "contents" must be a string or an array of { role, parts: [{ text }] } entries.',
    };
  }

  return { system, messages };
}

/**
 * Formats response in OpenAI + DeepSeek wire format (`reasoning_content` + `content`).
 */
export function formatOpenAiResponse(params: {
  id: string;
  createdUnix: number;
  modelSlug: string;
  baseEngine: string;
  text: string;
  thinkingText: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  retrievedChunks: RetrievedChunk[];
  citations: WebCitation[];
  fallbackUsed?: boolean;
  fallbackNotice?: string | null;
}) {
  return {
    id: params.id,
    object: 'chat.completion',
    created: params.createdUnix,
    model: params.modelSlug,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: params.text,
          ...(params.thinkingText ? { reasoning_content: params.thinkingText } : {}),
        },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: params.inputTokens,
      completion_tokens: params.outputTokens,
      total_tokens: params.totalTokens,
    },
    axiom: {
      base_engine: params.baseEngine,
      latency_ms: params.latencyMs,
      ...(params.fallbackUsed ? { fallback_used: true, fallback_notice: params.fallbackNotice } : {}),
      retrieved_chunks: params.retrievedChunks.map((c) => ({
        documentTitle: c.documentTitle,
        chunkIndex: c.chunkIndex,
        score: c.score,
      })),
      citations: params.citations,
    },
  };
}

/**
 * Formats response in Anthropic Claude `/v1/messages` wire format.
 */
export function formatClaudeResponse(params: {
  id: string;
  modelSlug: string;
  text: string;
  thinkingText: string;
  inputTokens: number;
  outputTokens: number;
}) {
  const content: Array<Record<string, string>> = [];
  if (params.thinkingText) {
    content.push({ type: 'thinking', thinking: params.thinkingText });
  }
  content.push({ type: 'text', text: params.text });

  return {
    id: params.id,
    type: 'message',
    role: 'assistant',
    model: params.modelSlug,
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: params.inputTokens,
      output_tokens: params.outputTokens,
    },
  };
}

/**
 * Formats response in Gemini REST `:generateContent` wire format.
 */
export function formatGeminiRestResponse(params: {
  modelSlug: string;
  text: string;
  thinkingText: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  citations: WebCitation[];
}) {
  const parts: Array<Record<string, unknown>> = [];
  if (params.thinkingText) {
    parts.push({ text: params.thinkingText, thought: true });
  }
  parts.push({ text: params.text });

  return {
    candidates: [
      {
        content: {
          role: 'model',
          parts,
        },
        finishReason: 'STOP',
        index: 0,
        ...(params.citations.length > 0
          ? {
              groundingMetadata: {
                groundingChunks: params.citations.map((c) => ({
                  web: { uri: c.uri, title: c.title },
                })),
              },
            }
          : {}),
      },
    ],
    usageMetadata: {
      promptTokenCount: params.inputTokens,
      candidatesTokenCount: params.outputTokens,
      totalTokenCount: params.totalTokens,
    },
    modelVersion: params.modelSlug,
  };
}
