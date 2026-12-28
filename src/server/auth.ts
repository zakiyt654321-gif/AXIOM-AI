import crypto from 'node:crypto';
import type { ApiAccessMode, GatewayApiKey } from '../types';

export interface GeneratedApiKey {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
}

const KEY_PREFIX_TAG = 'ax_live_';

export function generateGatewayApiKey(): GeneratedApiKey {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `${KEY_PREFIX_TAG}${randomPart}`;
  const keyPrefix = `${rawKey.slice(0, 14)}...`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function verifyApiKeyHash(rawKey: string, storedHash: string): boolean {
  if (!rawKey || !storedHash) {
    return false;
  }
  const candidateHash = hashApiKey(rawKey);
  const candidateBuf = Buffer.from(candidateHash, 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (candidateBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+(.+)$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Extracts an Axiom API key from OpenAI/DeepSeek (`Authorization: Bearer`),
 * Anthropic Claude (`x-api-key`), or Gemini (`x-goog-api-key`) headers.
 */
export function extractApiKeyFromHeaders(headers: {
  authorization?: string;
  'x-api-key'?: string;
  'x-goog-api-key'?: string;
}): string | null {
  const bearer = extractBearerToken(headers.authorization);
  if (bearer) return bearer;

  const anthropicKey = headers['x-api-key']?.trim();
  if (anthropicKey) return anthropicKey;

  const geminiKey = headers['x-goog-api-key']?.trim();
  if (geminiKey) return geminiKey;

  return null;
}

export function isModelAllowedByScope(
  allowedModelSlugs: string[] | null,
  targetSlug: string
): boolean {
  if (!allowedModelSlugs || allowedModelSlugs.length === 0) {
    return true;
  }
  return allowedModelSlugs.includes(targetSlug);
}

export interface GatewayAccessDecision {
  allowed: boolean;
  status?: 401 | 403;
  error?: string;
  authLabel: string;
  key: GatewayApiKey | null;
}

/**
 * Pure server-side access policy evaluation supporting three switchable modes:
 * - 'open': Keyless by default for all endpoints; optional valid keys still track usage.
 * - 'private-models-only': Keyless for built-in/public models & media; enforces key for private custom models.
 * - 'key-required': Requires a valid, scoped Axiom API key on every /v1/* endpoint.
 */
export function evaluateGatewayAccess(params: {
  accessMode: ApiAccessMode;
  modelRequiresKey: boolean;
  providedToken: string | null;
  authenticatedKey: GatewayApiKey | null;
  targetModelSlug?: string | null;
}): GatewayAccessDecision {
  const { accessMode, modelRequiresKey, providedToken, authenticatedKey, targetModelSlug } = params;

  const requiresKey =
    accessMode === 'key-required' || (accessMode === 'private-models-only' && modelRequiresKey);

  if (!requiresKey) {
    // Keyless access allowed; if caller supplied a valid key, verify scope and attribute usage.
    if (authenticatedKey) {
      if (targetModelSlug && !isModelAllowedByScope(authenticatedKey.allowedModelSlugs, targetModelSlug)) {
        return {
          allowed: false,
          status: 403,
          error: `API key "${authenticatedKey.name}" is not scoped to access model "${targetModelSlug}".`,
          authLabel: authenticatedKey.name,
          key: authenticatedKey,
        };
      }
      return {
        allowed: true,
        authLabel: authenticatedKey.name,
        key: authenticatedKey,
      };
    }
    return {
      allowed: true,
      authLabel: 'Open (Keyless)',
      key: null,
    };
  }

  // Key is required for this request
  if (!providedToken) {
    const reason =
      accessMode === 'private-models-only'
        ? `Model "${targetModelSlug || 'custom'}" is marked private and requires an Axiom API key.`
        : 'API key required (Strict Key Lock is enabled). Supply Authorization: Bearer <key>, x-api-key, or x-goog-api-key — or switch API Access to Open (No Key).';
    return {
      allowed: false,
      status: 401,
      error: reason,
      authLabel: 'Unauthenticated',
      key: null,
    };
  }

  if (!authenticatedKey) {
    return {
      allowed: false,
      status: 401,
      error: 'Invalid or revoked Axiom API key.',
      authLabel: 'Invalid Key',
      key: null,
    };
  }

  if (targetModelSlug && !isModelAllowedByScope(authenticatedKey.allowedModelSlugs, targetModelSlug)) {
    return {
      allowed: false,
      status: 403,
      error: `API key "${authenticatedKey.name}" is not scoped to access model "${targetModelSlug}".`,
      authLabel: authenticatedKey.name,
      key: authenticatedKey,
    };
  }

  return {
    allowed: true,
    authLabel: authenticatedKey.name,
    key: authenticatedKey,
  };
}
