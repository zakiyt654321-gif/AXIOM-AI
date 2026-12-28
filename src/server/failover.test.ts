import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFailoverPlan,
  classifyUpstreamError,
  EngineCooldownTracker,
  formatFallbackNotice,
  trimConversationHistory,
} from './failover';

test('classifyUpstreamError separates retryable 503/429/timeout from fatal auth errors', () => {
  const busy = classifyUpstreamError(new Error('503 UNAVAILABLE: model experiencing high demand'));
  assert.equal(busy.retryable, true);
  assert.equal(busy.reason, 'busy');
  assert.equal(busy.status, 503);

  const quota = classifyUpstreamError(new Error('429 RESOURCE_EXHAUSTED. Please retry in 12s.'));
  assert.equal(quota.retryable, true);
  assert.equal(quota.reason, 'quota');
  assert.equal(quota.status, 429);
  assert.equal(quota.retryAfterMs, 12000);

  const timeout = classifyUpstreamError(new Error('stream_stall timeout after 12000ms'));
  assert.equal(timeout.retryable, true);
  assert.equal(timeout.reason, 'timeout');

  const authErr = classifyUpstreamError(new Error('403 PERMISSION_DENIED: API_KEY_INVALID'));
  assert.equal(authErr.retryable, false);
  assert.equal(authErr.reason, 'fatal');
});

test('EngineCooldownTracker skips degraded primary engine during cooldown and expires cleanly', () => {
  const tracker = new EngineCooldownTracker();
  const t0 = 1_000_000;
  tracker.markDegraded('gemini-4-hydrogen', 'busy', t0, 45_000);

  assert.equal(tracker.isInCooldown('gemini-4-hydrogen', t0 + 10_000), true);
  assert.equal(tracker.isInCooldown('gemini-3.1-flash-lite', t0 + 10_000), false);
  assert.equal(tracker.isInCooldown('gemini-4-hydrogen', t0 + 46_000), false);
});

test('buildFailoverPlan orders primary -> backup -> quota-light, and skips cooled-down primary unless forced', () => {
  const tracker = new EngineCooldownTracker();
  const now = 2_000_000;

  // Healthy primary: gemini-4-hydrogen -> gemini-3.1-flash-lite (search on) -> gemini-3.1-flash-lite (search off)
  const healthyPlan = buildFailoverPlan({
    primaryModel: 'gemini-4-hydrogen',
    thinkingLevel: 'MEDIUM',
    includeThoughts: true,
    enableSearchGrounding: true,
    cooldowns: tracker,
    nowMs: now,
  });
  assert.equal(healthyPlan.length, 3);
  assert.equal(healthyPlan[0].baseModel, 'gemini-4-hydrogen');
  assert.equal(healthyPlan[0].isFallback, false);
  assert.equal(healthyPlan[1].baseModel, 'gemini-3.1-flash-lite');
  assert.equal(healthyPlan[1].thinkingLevel, 'MINIMAL');
  assert.equal(healthyPlan[1].isFallback, true);
  assert.equal(healthyPlan[2].enableSearchGrounding, false);
  assert.equal(healthyPlan[2].searchDropped, true);

  // Degraded primary: starts directly with backup engine so user avoids repeated stalls
  tracker.markDegraded('gemini-4-hydrogen', 'quota', now, 60_000);
  const degradedPlan = buildFailoverPlan({
    primaryModel: 'gemini-4-hydrogen',
    thinkingLevel: 'MEDIUM',
    includeThoughts: true,
    enableSearchGrounding: false,
    cooldowns: tracker,
    nowMs: now + 5_000,
  });
  assert.equal(degradedPlan[0].baseModel, 'gemini-3.1-flash-lite');
  assert.equal(degradedPlan[0].isFallback, true);
  assert.equal(degradedPlan[0].initialSkippedReason, 'quota');
  assert.equal(degradedPlan[1].baseModel, 'gemini-4-hydrogen');

  // Explicit user Retry forces primary first even during cooldown
  const forcedPlan = buildFailoverPlan({
    primaryModel: 'gemini-4-hydrogen',
    thinkingLevel: 'MEDIUM',
    includeThoughts: true,
    enableSearchGrounding: false,
    forcePrimary: true,
    cooldowns: tracker,
    nowMs: now + 5_000,
  });
  assert.equal(forcedPlan[0].baseModel, 'gemini-4-hydrogen');
});

test('formatFallbackNotice returns null when primary succeeded and readable copy on failover', () => {
  assert.equal(
    formatFallbackNotice({
      primaryModel: 'gemini-4-hydrogen',
      executedModel: 'gemini-4-hydrogen',
      reason: null,
      searchDropped: false,
    }),
    null
  );

  const busyMsg = formatFallbackNotice({
    primaryModel: 'gemini-4-hydrogen',
    executedModel: 'gemini-3.1-flash-lite',
    reason: 'busy',
    searchDropped: false,
  });
  assert.match(busyMsg ?? '', /backup engine/i);
  assert.match(busyMsg ?? '', /busy/i);

  const droppedSearchMsg = formatFallbackNotice({
    primaryModel: 'gemini-4-hydrogen',
    executedModel: 'gemini-3.1-flash-lite',
    reason: 'quota',
    searchDropped: true,
  });
  assert.match(droppedSearchMsg ?? '', /without web search/i);
  assert.match(droppedSearchMsg ?? '', /rate limit/i);
});

test('trimConversationHistory keeps recent turns and preserves latest prompt untruncated', () => {
  const longHistory = Array.from({ length: 24 }, (_, idx) => ({
    role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: idx === 23 ? 'X'.repeat(6000) : `turn-${idx}-${'A'.repeat(5000)}`,
  }));

  const trimmed = trimConversationHistory(longHistory, 16, 1000);
  assert.equal(trimmed.length, 16);
  // Older turn truncated
  assert.ok(trimmed[0].content.length < 1100);
  assert.match(trimmed[0].content, /trimmed/);
  // Latest turn preserved completely
  assert.equal(trimmed[trimmed.length - 1].content.length, 6000);
});
