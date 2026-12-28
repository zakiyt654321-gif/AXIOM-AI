import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateGatewayAccess,
  extractApiKeyFromHeaders,
  extractBearerToken,
  generateGatewayApiKey,
  isModelAllowedByScope,
  verifyApiKeyHash,
} from './auth';
import type { GatewayApiKey } from '../types';

test('generateGatewayApiKey returns ax_live_ prefixed key and verifiable hash', () => {
  const generated = generateGatewayApiKey();
  assert.ok(generated.rawKey.startsWith('ax_live_'));
  assert.ok(generated.rawKey.length >= 32);
  assert.ok(generated.keyPrefix.startsWith('ax_live_'));
  assert.ok(generated.keyPrefix.endsWith('...'));
  assert.equal(verifyApiKeyHash(generated.rawKey, generated.keyHash), true);
  assert.equal(verifyApiKeyHash(`${generated.rawKey}x`, generated.keyHash), false);
});

test('extractBearerToken parses valid Authorization headers only', () => {
  assert.equal(extractBearerToken('Bearer ax_live_abc123'), 'ax_live_abc123');
  assert.equal(extractBearerToken('bearer   ax_live_abc123  '), 'ax_live_abc123');
  assert.equal(extractBearerToken('Basic dXNlcjpwYXNz'), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('extractApiKeyFromHeaders supports Bearer, Anthropic x-api-key, and Gemini x-goog-api-key', () => {
  assert.equal(extractApiKeyFromHeaders({ authorization: 'Bearer ax_live_1' }), 'ax_live_1');
  assert.equal(extractApiKeyFromHeaders({ 'x-api-key': 'ax_live_2' }), 'ax_live_2');
  assert.equal(extractApiKeyFromHeaders({ 'x-goog-api-key': 'ax_live_3' }), 'ax_live_3');
  assert.equal(extractApiKeyFromHeaders({}), null);
});

test('isModelAllowedByScope allows wildcard null and enforces explicit lists', () => {
  assert.equal(isModelAllowedByScope(null, 'axiom-1-pro'), true);
  assert.equal(isModelAllowedByScope([], 'axiom-1-pro'), true);
  assert.equal(isModelAllowedByScope(['axiom-1-pro', 'docs-concierge'], 'axiom-1-pro'), true);
  assert.equal(isModelAllowedByScope(['axiom-1-pro'], 'axiom-1-fast'), false);
});

test('evaluateGatewayAccess supports open keyless, private-models-only, and key-required modes', () => {
  const sampleKey: GatewayApiKey = {
    id: 'k1',
    name: 'Scoped Key',
    keyPrefix: 'ax_live_123...',
    allowedModelSlugs: ['private-bot'],
    revokedAt: null,
    lastUsedAt: null,
    requestCount: 0,
    totalTokens: 0,
    createdAt: new Date().toISOString(),
  };

  // Open mode allows keyless requests everywhere
  const openRes = evaluateGatewayAccess({
    accessMode: 'open',
    modelRequiresKey: true,
    providedToken: null,
    authenticatedKey: null,
    targetModelSlug: 'private-bot',
  });
  assert.equal(openRes.allowed, true);
  assert.equal(openRes.authLabel, 'Open (Keyless)');

  // Private-models-only allows built-in/public models without key, blocks private models without key
  const pubRes = evaluateGatewayAccess({
    accessMode: 'private-models-only',
    modelRequiresKey: false,
    providedToken: null,
    authenticatedKey: null,
    targetModelSlug: 'axiom-local',
  });
  assert.equal(pubRes.allowed, true);

  const privBlocked = evaluateGatewayAccess({
    accessMode: 'private-models-only',
    modelRequiresKey: true,
    providedToken: null,
    authenticatedKey: null,
    targetModelSlug: 'private-bot',
  });
  assert.equal(privBlocked.allowed, false);
  assert.equal(privBlocked.status, 401);

  const privAllowed = evaluateGatewayAccess({
    accessMode: 'private-models-only',
    modelRequiresKey: true,
    providedToken: 'ax_live_valid',
    authenticatedKey: sampleKey,
    targetModelSlug: 'private-bot',
  });
  assert.equal(privAllowed.allowed, true);

  // Key-required blocks keyless even for built-in models
  const strictBlocked = evaluateGatewayAccess({
    accessMode: 'key-required',
    modelRequiresKey: false,
    providedToken: null,
    authenticatedKey: null,
    targetModelSlug: 'axiom-1-pro',
  });
  assert.equal(strictBlocked.allowed, false);
  assert.equal(strictBlocked.status, 401);
});
