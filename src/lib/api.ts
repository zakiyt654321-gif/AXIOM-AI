import type {
  ApiAccessMode,
  ApiProtocol,
  ChatAttachment,
  ChatMessageMedia,
  ChatMessageRecord,
  ConversationDetail,
  ConversationSummary,
  CreatedGatewayApiKey,
  CustomModel,
  CustomModelInput,
  DocumentChunkRecord,
  EngineMode,
  FlagshipModelTier,
  GatewayApiKey,
  GatewaySettings,
  KnowledgeDocument,
  MediaArtStyle,
  MediaAspectRatio,
  MediaGenerationRecord,
  MediaQuality,
  RequestLog,
  RetrievedChunk,
  SceneBlueprint,
  UsageAnalytics,
  WebCitation,
} from '../types';

async function handleJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }
  if (!res.ok) {
    const errObj = parsed as { error?: string | { message?: string } };
    const message =
      typeof errObj.error === 'string'
        ? errObj.error
        : errObj.error?.message || `Request failed with HTTP ${res.status}`;
    throw new Error(message);
  }
  return parsed as T;
}

export async function fetchTiers(): Promise<FlagshipModelTier[]> {
  const data = await handleJsonResponse<{ tiers: FlagshipModelTier[] }>(await fetch('/api/tiers'));
  return data.tiers;
}

export async function fetchAnalytics(): Promise<UsageAnalytics> {
  const data = await handleJsonResponse<{ analytics: UsageAnalytics }>(await fetch('/api/analytics'));
  return data.analytics;
}

// --- Conversations & Chat ---

export async function fetchConversations(search?: string): Promise<ConversationSummary[]> {
  const qs = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  const data = await handleJsonResponse<{ conversations: ConversationSummary[] }>(
    await fetch(`/api/conversations${qs}`)
  );
  return data.conversations;
}

export async function fetchConversationDetail(id: string): Promise<ConversationDetail> {
  const data = await handleJsonResponse<{ conversation: ConversationDetail }>(
    await fetch(`/api/conversations/${encodeURIComponent(id)}`)
  );
  return data.conversation;
}

export async function createConversationApi(payload: {
  title?: string;
  modelSlug?: string;
}): Promise<ConversationSummary> {
  const data = await handleJsonResponse<{ conversation: ConversationSummary }>(
    await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
  return data.conversation;
}

export async function updateConversationApi(
  id: string,
  patch: { title?: string; pinned?: boolean; modelSlug?: string }
): Promise<ConversationSummary> {
  const data = await handleJsonResponse<{ conversation: ConversationSummary }>(
    await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  );
  return data.conversation;
}

export async function deleteConversationApi(id: string): Promise<void> {
  await handleJsonResponse(
    await fetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}

export interface StreamAxiomChatCallbacks {
  onMeta: (data: {
    conversationId: string;
    userMessageId: string;
    title: string;
    modelSlug: string;
    baseEngine: string;
    retrievedChunks: RetrievedChunk[];
  }) => void;
  onStatus?: (message: string) => void;
  onThought: (text: string) => void;
  onDelta: (text: string) => void;
  onDone: (data: {
    message: ChatMessageRecord;
    latencyMs: number;
    thinkingDurationMs: number | null;
    citations: WebCitation[];
    executedEngine?: string;
    fallbackNotice?: string | null;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  }) => void;
  onError: (message: string) => void;
}

export async function streamAxiomChat(
  payload: {
    conversationId?: string | null;
    modelSlug: string;
    prompt: string;
    attachments: ChatAttachment[];
    webSearch: boolean;
    deepThink: boolean;
    engineMode?: EngineMode;
    replaceMessageId?: string;
    skipUserAppend?: boolean;
    forcePrimary?: boolean;
  },
  callbacks: StreamAxiomChatCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const json = JSON.parse(text);
      msg = json.error || msg;
    } catch {
      if (text) msg = text;
    }
    callbacks.onError(msg);
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError('Streaming response body is unavailable.');
    return;
  }

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');

      const lines = frame.split('\n');
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join('\n'));
        if (eventName === 'meta') callbacks.onMeta(parsed);
        else if (eventName === 'status') callbacks.onStatus?.(parsed.message || '');
        else if (eventName === 'thought') callbacks.onThought(parsed.text || '');
        else if (eventName === 'delta') callbacks.onDelta(parsed.text || '');
        else if (eventName === 'done') callbacks.onDone(parsed);
        else if (eventName === 'error') callbacks.onError(parsed.message || 'Model invocation failed.');
      } catch {
        // Ignore malformed SSE frame
      }
    }
  }
}

// --- Custom Models ---

export async function fetchModels(): Promise<CustomModel[]> {
  const data = await handleJsonResponse<{ models: CustomModel[] }>(await fetch('/api/models'));
  return data.models;
}

export async function createModelApi(input: CustomModelInput): Promise<CustomModel> {
  const data = await handleJsonResponse<{ model: CustomModel }>(
    await fetch('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  );
  return data.model;
}

export async function updateModelApi(id: string, input: CustomModelInput): Promise<CustomModel> {
  const data = await handleJsonResponse<{ model: CustomModel }>(
    await fetch(`/api/models/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  );
  return data.model;
}

export async function deleteModelApi(id: string): Promise<void> {
  await handleJsonResponse(
    await fetch(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}

// --- Knowledge Documents ---

export async function fetchDocuments(): Promise<KnowledgeDocument[]> {
  const data = await handleJsonResponse<{ documents: KnowledgeDocument[] }>(
    await fetch('/api/documents')
  );
  return data.documents;
}

export async function fetchDocumentChunks(documentId: string): Promise<DocumentChunkRecord[]> {
  const data = await handleJsonResponse<{ chunks: DocumentChunkRecord[] }>(
    await fetch(`/api/documents/${encodeURIComponent(documentId)}/chunks`)
  );
  return data.chunks;
}

export async function createDocumentApi(payload: {
  title: string;
  content: string;
  sourceType: 'upload' | 'paste';
  filename?: string;
  collectionName?: string;
  chunkSize?: number;
  overlap?: number;
}): Promise<KnowledgeDocument> {
  const data = await handleJsonResponse<{ document: KnowledgeDocument }>(
    await fetch('/api/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
  return data.document;
}

export async function deleteDocumentApi(id: string): Promise<void> {
  await handleJsonResponse(
    await fetch(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}

export async function searchDocumentsApi(payload: {
  query: string;
  documentIds?: string[];
  topK?: number;
  minScore?: number;
}): Promise<{ results: RetrievedChunk[]; mode: 'hybrid' | 'lexical' }> {
  return handleJsonResponse(
    await fetch('/api/documents/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

// --- API Keys ---

export async function fetchApiKeys(): Promise<GatewayApiKey[]> {
  const data = await handleJsonResponse<{ keys: GatewayApiKey[] }>(await fetch('/api/keys'));
  return data.keys;
}

export async function createApiKeyApi(payload: {
  name: string;
  allowedModelSlugs: string[] | null;
}): Promise<CreatedGatewayApiKey> {
  const data = await handleJsonResponse<{ key: CreatedGatewayApiKey }>(
    await fetch('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
  return data.key;
}

export async function revokeApiKeyApi(id: string): Promise<GatewayApiKey> {
  const data = await handleJsonResponse<{ key: GatewayApiKey }>(
    await fetch(`/api/keys/${encodeURIComponent(id)}/revoke`, { method: 'POST' })
  );
  return data.key;
}

export async function deleteApiKeyApi(id: string): Promise<void> {
  await handleJsonResponse(
    await fetch(`/api/keys/${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}

// --- Request Logs ---

export async function fetchRequestLogs(filters: {
  search?: string;
  protocol?: 'all' | ApiProtocol;
  status?: 'all' | 'success' | 'error';
}): Promise<RequestLog[]> {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.protocol && filters.protocol !== 'all') params.set('protocol', filters.protocol);
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  const qs = params.toString();
  const data = await handleJsonResponse<{ logs: RequestLog[] }>(
    await fetch(`/api/logs${qs ? `?${qs}` : ''}`)
  );
  return data.logs;
}

export async function clearRequestLogsApi(): Promise<void> {
  await handleJsonResponse(await fetch('/api/logs', { method: 'DELETE' }));
}

// --- Gateway Settings (Keyless-First API Policy & Default Engine) ---

export async function fetchGatewaySettings(): Promise<GatewaySettings> {
  const data = await handleJsonResponse<{ settings: GatewaySettings }>(
    await fetch('/api/settings/gateway')
  );
  return data.settings;
}

export async function updateGatewaySettingsApi(patch: {
  apiAccessMode?: ApiAccessMode;
  defaultEngineMode?: EngineMode;
}): Promise<GatewaySettings> {
  const data = await handleJsonResponse<{ settings: GatewaySettings }>(
    await fetch('/api/settings/gateway', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  );
  return data.settings;
}

// --- Free Built-In Image & Video Media Studio ---

export async function fetchMediaGenerations(
  kind: 'all' | 'image' | 'video' = 'all'
): Promise<MediaGenerationRecord[]> {
  const qs = kind !== 'all' ? `?kind=${encodeURIComponent(kind)}` : '';
  const data = await handleJsonResponse<{ items: MediaGenerationRecord[] }>(
    await fetch(`/api/media${qs}`)
  );
  return data.items;
}

export async function generateMediaBlueprintApi(payload: {
  kind: 'image' | 'video';
  prompt: string;
  style?: MediaArtStyle;
  aspectRatio?: MediaAspectRatio;
  quality?: MediaQuality;
  durationSec?: number;
  seed?: number;
  engine?: EngineMode;
  ambientAudio?: boolean;
  variationHint?: string;
  preferProvider?: 'auto' | 'pollinations' | 'aihorde';
}): Promise<{
  kind: 'image' | 'video';
  blueprint: SceneBlueprint;
  svg: string;
  svgDataUrl: string;
  engineUsed: EngineMode;
  latencyMs: number;
}> {
  return handleJsonResponse(
    await fetch('/api/media/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

export async function saveMediaGenerationApi(payload: {
  kind: 'image' | 'video';
  prompt: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  durationSec: number;
  seed: number;
  engine: EngineMode;
  blueprint: SceneBlueprint;
  imageDataUrl: string | null;
}): Promise<MediaGenerationRecord> {
  const data = await handleJsonResponse<{ item: MediaGenerationRecord }>(
    await fetch('/api/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
  return data.item;
}

export async function deleteMediaGenerationApi(id: string): Promise<void> {
  await handleJsonResponse(
    await fetch(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' })
  );
}

export async function saveChatMediaTurnApi(payload: {
  conversationId?: string | null;
  modelSlug: string;
  prompt: string;
  media: ChatMessageMedia;
  latencyMs?: number;
}): Promise<{
  conversationId: string;
  title: string;
  userMessage: ChatMessageRecord;
  assistantMessage: ChatMessageRecord;
}> {
  return handleJsonResponse(
    await fetch('/api/chat/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

// --- Axiom Build Mode ---

export async function generateBuildAppApi(payload: {
  prompt: string;
  currentCode?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  engineMode?: EngineMode;
}): Promise<{
  title: string;
  summary: string;
  html: string;
  engineUsed: EngineMode;
  latencyMs: number;
}> {
  return handleJsonResponse(
    await fetch('/api/build/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

// --- Google AI Studio-style Prompt Playground ---

export async function streamPlaygroundRun(
  payload: {
    modelSlug: string;
    systemInstruction: string;
    turns: Array<{ role: 'user' | 'model'; content: string }>;
    temperature: number;
    topP?: number;
    maxOutputTokens: number;
    stopSequences?: string[];
    thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
    includeThoughts: boolean;
    responseFormat: 'text' | 'json';
    webSearch: boolean;
    engineMode: EngineMode;
  },
  callbacks: {
    onThought?: (text: string) => void;
    onDelta: (text: string) => void;
    onDone: (data: {
      latencyMs: number;
      executedEngine: string;
      citations: WebCitation[];
      fallbackNotice?: string | null;
      usage: { promptTokens: number; completionTokens: number; totalTokens: number };
    }) => void;
    onError: (message: string) => void;
  },
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/playground/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const json = JSON.parse(text) as { error?: string };
      msg = json.error || msg;
    } catch {
      if (text) msg = text;
    }
    callbacks.onError(msg);
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError('Streaming response body is unavailable.');
    return;
  }

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');

      const lines = frame.split('\n');
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join('\n'));
        if (eventName === 'thought') callbacks.onThought?.(parsed.text || '');
        else if (eventName === 'delta') callbacks.onDelta(parsed.text || '');
        else if (eventName === 'done') callbacks.onDone(parsed);
        else if (eventName === 'error') callbacks.onError(parsed.message || 'Run failed.');
      } catch {
        // Ignore malformed SSE frame
      }
    }
  }
}



