export type BaseEngineId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite' | 'axiom-local';

export type EngineMode = 'cloud' | 'local';

export type ApiAccessMode = 'open' | 'private-models-only' | 'key-required';

export type ReasoningLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export type ResponseFormat = 'text' | 'json';

export type ApiProtocol = 'chat' | 'openai' | 'claude' | 'gemini' | 'image' | 'video';

export type MediaArtStyle =
  | 'editorial'
  | 'minimalist'
  | 'watercolor'
  | 'pixel'
  | 'synthwave'
  | 'blueprint';

export type MediaAspectRatio = '16:9' | '1:1' | '4:3' | '9:16';

export type SceneElementKind =
  | 'sun'
  | 'moon'
  | 'planet'
  | 'mountains'
  | 'ocean'
  | 'city'
  | 'forest'
  | 'desert'
  | 'lighthouse'
  | 'castle'
  | 'sailboat'
  | 'cat'
  | 'bird'
  | 'robot'
  | 'rocket'
  | 'car'
  | 'campfire'
  | 'flower'
  | 'crystal'
  | 'aurora'
  | 'abstract'
  | 'dog'
  | 'dragon'
  | 'astronaut'
  | 'coffee'
  | 'pizza'
  | 'guitar'
  | 'fish'
  | 'house'
  | 'motorcycle'
  | 'airplane'
  | 'volcano'
  | 'rainbow'
  | 'sword'
  | 'book'
  | 'person';

export type SceneWeather =
  | 'none'
  | 'stars'
  | 'clouds'
  | 'rain'
  | 'snow'
  | 'fireflies'
  | 'petals'
  | 'sparkles';

export type CameraMotionKind = 'pan-right' | 'pan-left' | 'zoom-in' | 'zoom-out' | 'orbit';
export type StoryboardCameraMove =
  | 'pan-right'
  | 'pan-left'
  | 'dolly-in'
  | 'zoom-out'
  | 'tilt-up'
  | 'orbit';
export type StoryboardTransitionKind = 'crossfade' | 'whip-left' | 'whip-right' | 'light-flash';
export type VideoAnimationMode = 'storyboard' | 'scene';

export interface VideoStoryboardFrame {
  index: number;
  label: string;
  promptHint: string;
  cameraMotion: StoryboardCameraMove;
  transition: StoryboardTransitionKind;
  seed: number;
  start01: number;
  end01: number;
  imageDataUrl?: string;
  provider?: string;
}

export type MediaQuality = 'standard' | 'hd' | 'ultra';
export type SceneLayoutKind = 'landscape' | 'portrait' | 'interior' | 'space' | 'underwater' | 'abstract';

export interface SceneBlueprint {
  seed: number;
  prompt: string;
  title: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  quality?: MediaQuality;
  layout?: SceneLayoutKind;
  durationSec: number;
  timeOfDay: 'day' | 'sunset' | 'dawn' | 'night' | 'space' | 'neon';
  palette: {
    skyTop: string;
    skyMid: string;
    skyBottom: string;
    horizon: string;
    primary: string;
    secondary: string;
    accent: string;
    ground: string;
    ink: string;
  };
  elements: SceneElementKind[];
  weather: SceneWeather;
  cameraMotion: CameraMotionKind;
  caption: string;
  storyboardBeats: string[];
  ambientAudio: boolean;
  /** Strictly sanitized bespoke SVG artwork generated specifically for this prompt */
  customSvg?: string;
  /** Free neural diffusion image data URL (image/jpeg, image/webp, or image/png) */
  rasterImageDataUrl?: string;
  /** Identifier of the free neural engine that rendered rasterImageDataUrl */
  neuralProvider?: string;
  /** Free multi-shot storyboard keyframes for genuine multi-beat animated videos */
  videoFrames?: VideoStoryboardFrame[];
  /** Video mode: multi-frame AI storyboard film vs instant live animated procedural scene */
  videoMode?: VideoAnimationMode;
}

export interface ChatMessageMedia {
  kind: 'image' | 'video';
  generationId?: string;
  prompt: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  durationSec?: number;
  seed: number;
  engine: EngineMode;
  blueprint: SceneBlueprint;
  /** Persisted PNG data URL for image messages or video poster thumbnail */
  imageDataUrl?: string;
}

export interface MediaGenerationRecord {
  id: string;
  kind: 'image' | 'video';
  prompt: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  durationSec: number;
  seed: number;
  engine: EngineMode;
  blueprint: SceneBlueprint;
  imageDataUrl: string | null;
  createdAt: string;
}

export interface GatewaySettings {
  apiAccessMode: ApiAccessMode;
  defaultEngineMode: EngineMode;
  updatedAt: string;
}

export interface FlagshipModelTier {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  baseModel: BaseEngineId;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  defaultSearchGrounding: boolean;
  systemInstruction: string;
  isBuiltIn: true;
}

export interface CustomModel {
  id: string;
  slug: string;
  name: string;
  description: string;
  baseModel: BaseEngineId;
  systemInstruction: string;
  thinkingLevel: ReasoningLevel;
  responseFormat: ResponseFormat;
  enableSearchGrounding: boolean;
  requireApiKey: boolean;
  ragTopK: number;
  ragMinScore: number;
  documentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomModelInput {
  slug: string;
  name: string;
  description: string;
  baseModel: BaseEngineId;
  systemInstruction: string;
  thinkingLevel: ReasoningLevel;
  responseFormat: ResponseFormat;
  enableSearchGrounding: boolean;
  requireApiKey?: boolean;
  ragTopK: number;
  ragMinScore: number;
  documentIds: string[];
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  sourceType: 'upload' | 'paste' | 'seed';
  filename: string;
  collectionName: string;
  charCount: number;
  chunkCount: number;
  embeddingModel: string | null;
  attachedModelCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunkRecord {
  id: string;
  documentId: string;
  documentTitle?: string;
  chunkIndex: number;
  content: string;
  charCount: number;
  hasEmbedding: boolean;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  score: number;
  vectorScore: number | null;
  lexicalScore: number;
}

export interface WebCitation {
  title: string;
  uri: string;
  domain?: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'text' | 'pdf';
  /** Base64 data for images/PDFs when sending, or inline text for code/text files */
  dataBase64?: string;
  textContent?: string;
  /** Preview data URL (only kept in client session for newly uploaded images) */
  previewUrl?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  modelSlug: string;
  pinned: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  thinkingText: string;
  thinkingDurationMs: number | null;
  citations: WebCitation[];
  attachments: Array<Pick<ChatAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'kind' | 'previewUrl'>>;
  retrievedChunks: RetrievedChunk[];
  media?: ChatMessageMedia | null;
  modelSlug: string | null;
  executedEngine?: BaseEngineId | null;
  fallbackNotice?: string | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number | null;
  error?: string;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: ChatMessageRecord[];
}

export interface ArtifactPayload {
  id: string;
  title: string;
  language: 'html' | 'svg';
  code: string;
}

export interface GatewayApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  allowedModelSlugs: string[] | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  requestCount: number;
  totalTokens: number;
  createdAt: string;
}

export interface CreatedGatewayApiKey extends GatewayApiKey {
  rawKey: string;
}

export interface RequestLog {
  id: string;
  source: 'chat' | 'playground' | 'gateway' | 'media';
  protocol: ApiProtocol;
  endpoint: string;
  modelSlug: string;
  apiKeyName: string | null;
  statusCode: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  promptPreview: string;
  requestPayload: string;
  responsePayload: string;
  retrievedChunks: RetrievedChunk[];
  errorMessage: string | null;
  createdAt: string;
}

export interface UsageAnalytics {
  totalRequests: number;
  successRate: number;
  avgLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  byProtocol: Array<{
    protocol: ApiProtocol;
    requests: number;
    tokens: number;
  }>;
  byModel: Array<{
    modelSlug: string;
    requests: number;
    tokens: number;
    avgLatencyMs: number;
  }>;
}

export type AppSurface = 'chat' | 'playground' | 'build' | 'media' | 'developer';

export type DeveloperTab =
  | 'overview'
  | 'api-docs'
  | 'models'
  | 'knowledge'
  | 'keys'
  | 'logs';
