import type { BaseEngineId, ReasoningLevel } from '../types';
import { normalizeThinkingLevel } from './rag';

export type FailureReason = 'busy' | 'quota' | 'timeout' | 'network' | 'fatal';

export interface ClassifiedError {
  retryable: boolean;
  reason: FailureReason;
  status: number;
  retryAfterMs: number | null;
}

export function classifyUpstreamError(err: unknown): ClassifiedError {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  // Fatal configuration / auth / bad-request errors should never retry or fail over
  if (
    raw.includes('GEMINI_API_KEY') ||
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    lower.includes('invalid argument') ||
    lower.includes('400 bad request') ||
    raw.includes('403')
  ) {
    return {
      retryable: false,
      reason: 'fatal',
      status: raw.includes('GEMINI_API_KEY') ? 503 : 502,
      retryAfterMs: null,
    };
  }

  // Extract optional retry delay hint if present (e.g. "retry in 12s" or "retryDelay": "5s")
  let retryAfterMs: number | null = null;
  const secMatch = raw.match(/retry[^\d]{0,20}(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0 && secs <= 120) {
      retryAfterMs = Math.round(secs * 1000);
    }
  }

  if (
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return { retryable: true, reason: 'quota', status: 429, retryAfterMs };
  }

  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('service unavailable')
  ) {
    return { retryable: true, reason: 'busy', status: 503, retryAfterMs };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('stream_stall') ||
    raw.includes('504')
  ) {
    return { retryable: true, reason: 'timeout', status: 504, retryAfterMs };
  }

  if (
    raw.includes('500') ||
    raw.includes('502') ||
    raw.includes('INTERNAL') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('socket hang up')
  ) {
    return { retryable: true, reason: 'network', status: 502, retryAfterMs };
  }

  return { retryable: false, reason: 'fatal', status: 502, retryAfterMs: null };
}

interface CooldownEntry {
  untilMs: number;
  reason: Exclude<FailureReason, 'fatal'>;
}

export class EngineCooldownTracker {
  private readonly entries = new Map<BaseEngineId, CooldownEntry>();

  markDegraded(
    engine: BaseEngineId,
    reason: Exclude<FailureReason, 'fatal'>,
    nowMs = Date.now(),
    durationMs?: number
  ): void {
    const defaultDuration = reason === 'quota' ? 60_000 : 45_000;
    const ttl = durationMs ?? defaultDuration;
    this.entries.set(engine, {
      untilMs: nowMs + Math.max(5_000, ttl),
      reason,
    });
  }

  markHealthy(engine: BaseEngineId): void {
    this.entries.delete(engine);
  }

  getActiveCooldown(engine: BaseEngineId, nowMs = Date.now()): CooldownEntry | null {
    const entry = this.entries.get(engine);
    if (!entry) return null;
    if (nowMs >= entry.untilMs) {
      this.entries.delete(engine);
      return null;
    }
    return entry;
  }

  isInCooldown(engine: BaseEngineId, nowMs = Date.now()): boolean {
    return this.getActiveCooldown(engine, nowMs) !== null;
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface FailoverCandidate {
  baseModel: BaseEngineId;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  enableSearchGrounding: boolean;
  isFallback: boolean;
  searchDropped: boolean;
  initialSkippedReason: Exclude<FailureReason, 'fatal'> | null;
}

export function getAlternateEngine(primary: BaseEngineId): BaseEngineId {
  return primary === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
}

export function buildFailoverPlan(params: {
  primaryModel: BaseEngineId;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  enableSearchGrounding: boolean;
  forcePrimary?: boolean;
  cooldowns?: EngineCooldownTracker;
  nowMs?: number;
}): FailoverCandidate[] {
  const nowMs = params.nowMs ?? Date.now();
  const primaryCooldown =
    !params.forcePrimary && params.cooldowns
      ? params.cooldowns.getActiveCooldown(params.primaryModel, nowMs)
      : null;

  const normalizedPrimaryThinking = normalizeThinkingLevel(
    params.primaryModel,
    params.thinkingLevel
  );

  const primaryCandidate: FailoverCandidate = {
    baseModel: params.primaryModel,
    thinkingLevel: normalizedPrimaryThinking,
    includeThoughts: params.includeThoughts && normalizedPrimaryThinking !== 'MINIMAL',
    enableSearchGrounding: params.enableSearchGrounding,
    isFallback: false,
    searchDropped: false,
    initialSkippedReason: null,
  };

  const alternate = getAlternateEngine(params.primaryModel);
  const altThinking: ReasoningLevel = alternate === 'gemini-3.1-flash-lite' ? 'MINIMAL' : 'LOW';

  const alternateCandidate: FailoverCandidate = {
    baseModel: alternate,
    thinkingLevel: altThinking,
    includeThoughts: false,
    enableSearchGrounding: params.enableSearchGrounding,
    isFallback: true,
    searchDropped: false,
    initialSkippedReason: primaryCooldown?.reason ?? null,
  };

  const quotaLightCandidate: FailoverCandidate = {
    baseModel: 'gemini-3.1-flash-lite',
    thinkingLevel: 'MINIMAL',
    includeThoughts: false,
    enableSearchGrounding: false,
    isFallback: true,
    searchDropped: params.enableSearchGrounding,
    initialSkippedReason: primaryCooldown?.reason ?? null,
  };

  const rawList: FailoverCandidate[] = primaryCooldown
    ? [alternateCandidate, quotaLightCandidate, { ...primaryCandidate, isFallback: false }]
    : [primaryCandidate, alternateCandidate, quotaLightCandidate];

  // Deduplicate identical (baseModel, thinkingLevel, enableSearchGrounding) configs while preserving order
  const seen = new Set<string>();
  const plan: FailoverCandidate[] = [];
  for (const item of rawList) {
    const key = `${item.baseModel}|${item.thinkingLevel}|${item.enableSearchGrounding ? '1' : '0'}`;
    if (!seen.has(key)) {
      seen.add(key);
      plan.push(item);
    }
  }

  return plan;
}

export function formatFallbackNotice(params: {
  primaryModel: BaseEngineId;
  executedModel: BaseEngineId;
  reason: FailureReason | null;
  searchDropped: boolean;
}): string | null {
  const switchedEngine = params.primaryModel !== params.executedModel;
  if (!switchedEngine && !params.searchDropped) {
    return null;
  }

  const reasonPhrase =
    params.reason === 'quota'
      ? 'Primary hit a temporary free-tier rate limit'
      : params.reason === 'timeout'
        ? 'Primary timed out'
        : 'Primary was temporarily busy';

  if (params.searchDropped && switchedEngine) {
    return `Answered via backup engine without web search · ${reasonPhrase}`;
  }
  if (params.searchDropped) {
    return `Answered without live web search · ${reasonPhrase}`;
  }
  return `Answered via backup engine · ${reasonPhrase}`;
}

export function trimConversationHistory<
  T extends { role: 'user' | 'assistant'; content: string },
>(messages: T[], maxTurns = 16, maxCharsPerOldTurn = 4000): T[] {
  if (messages.length === 0) return [];
  const sliced = messages.length > maxTurns ? messages.slice(messages.length - maxTurns) : messages;
  const lastIdx = sliced.length - 1;

  return sliced.map((msg, idx) => {
    if (idx === lastIdx || msg.content.length <= maxCharsPerOldTurn) {
      return msg;
    }
    return {
      ...msg,
      content: `${msg.content.slice(0, maxCharsPerOldTurn)}\n...[earlier context trimmed for speed]`,
    };
  });
}
