/**
 * Shared keyless Free Cloud text client & pure prompt-engineering utilities.
 * Works identically in Node.js (server.ts) and browser static mode (GitHub Pages).
 */

export interface FreeCloudChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface FreeCloudTextOptions {
  messages: FreeCloudChatMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stopSequences?: string[];
  responseFormat?: 'text' | 'json';
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface FreeCloudTextResult {
  text: string;
  modelUsed: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export function parseStopSequences(raw: string): string[] {
  return raw
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}

export function applyStopSequences(text: string, stopSequences: string[]): string {
  if (!text || stopSequences.length === 0) return text;
  let cutIndex = text.length;
  for (const seq of stopSequences) {
    if (!seq) continue;
    const idx = text.indexOf(seq);
    if (idx >= 0 && idx < cutIndex) {
      cutIndex = idx;
    }
  }
  return cutIndex < text.length ? text.slice(0, cutIndex) : text;
}

/**
 * Extracts unique `{{variable}}` names in order of first appearance.
 */
export function extractTemplateVariables(text: string): string[] {
  if (!text) return [];
  const matches = text.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]{0,39})\s*\}\}/g);
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const match of matches) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  return ordered;
}

export function interpolateTemplateVariables(
  text: string,
  values: Record<string, string>
): string {
  if (!text) return text;
  return text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_.-]{0,39})\s*\}\}/g, (full, name: string) => {
    const replacement = values[name];
    return typeof replacement === 'string' && replacement.length > 0 ? replacement : full;
  });
}

/**
 * Validates raw or fenced JSON output and returns pretty-printed / minified forms.
 */
export function validateJsonOutput(rawText: string): {
  valid: boolean;
  formatted?: string;
  minified?: string;
  error?: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { valid: false, error: 'Empty output' };

  let candidate = trimmed;
  const fence = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
  if (fence) {
    candidate = fence[1].trim();
  }

  try {
    const parsed: unknown = JSON.parse(candidate);
    return {
      valid: true,
      formatted: JSON.stringify(parsed, null, 2),
      minified: JSON.stringify(parsed),
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid JSON syntax',
    };
  }
}

/**
 * Lightweight, deterministic HTML source formatter for Build Mode's Code editor.
 * Leaves <script> and <style> block contents intact while neatly indenting tags.
 */
export function formatHtmlSource(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return '';

  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);

  // Collapse inter-tag whitespace outside style/script/pre blocks
  const protectedBlocks: string[] = [];
  const placeholdered = trimmed.replace(
    /<(script|style|pre|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (block) => {
      const idx = protectedBlocks.push(block) - 1;
      return `<!--__AXIOM_BLOCK_${idx}__-->`;
    }
  );

  const tokens = placeholdered
    .replace(/>\s+</g, '><')
    .split(/(<[^>]+>)/g)
    .map((t) => t.trim())
    .filter(Boolean);

  let indent = 0;
  const lines: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const blockMatch = token.match(/^<!--__AXIOM_BLOCK_(\d+)__-->$/);
    if (blockMatch) {
      const block = protectedBlocks[Number(blockMatch[1])];
      const pad = '  '.repeat(indent);
      lines.push(
        block
          .split('\n')
          .map((line, idx) => (idx === 0 ? `${pad}${line.trimEnd()}` : line))
          .join('\n')
      );
      continue;
    }

    if (/^<\//.test(token)) {
      indent = Math.max(0, indent - 1);
      lines.push(`${'  '.repeat(indent)}${token}`);
      continue;
    }

    // Keep short inline text elements (<title>Hi</title>, <p>Hello</p>) on one clean line
    const openMatch = token.match(/^<([a-zA-Z][\w-]*)\b[^>]*>$/);
    if (
      openMatch &&
      !/\/>$/.test(token) &&
      !voidTags.has(openMatch[1].toLowerCase()) &&
      i + 2 < tokens.length &&
      !/^</.test(tokens[i + 1]) &&
      tokens[i + 1].length <= 80 &&
      tokens[i + 2].toLowerCase() === `</${openMatch[1].toLowerCase()}>`
    ) {
      lines.push(`${'  '.repeat(indent)}${token}${tokens[i + 1]}${tokens[i + 2]}`);
      i += 2;
      continue;
    }

    lines.push(`${'  '.repeat(indent)}${token}`);

    if (openMatch && !/\/>$/.test(token) && !/^<!/.test(token)) {
      const tagName = openMatch[1].toLowerCase();
      if (tagName && !voidTags.has(tagName)) {
        indent += 1;
      }
    }
  }

  return lines.join('\n');
}

/**
 * Calls the keyless Pollinations OpenAI-compatible text endpoint.
 * Used as the free cloud backing for Build Mode and Playground when no Gemini API key is set.
 * Throws on timeout, network failure, or invalid response so callers can fall back cleanly.
 */
export async function callFreeCloudText(
  options: FreeCloudTextOptions
): Promise<FreeCloudTextResult> {
  const timeoutMs = options.timeoutMs ?? 25_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const body: Record<string, unknown> = {
      model: 'openai',
      messages: options.messages,
      temperature: typeof options.temperature === 'number' ? Math.max(0, Math.min(2, options.temperature)) : 0.7,
    };
    if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
      body.top_p = Math.max(0.05, Math.min(1, options.topP));
    }
    if (typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens)) {
      body.max_tokens = Math.max(64, Math.min(8192, Math.round(options.maxTokens)));
    }
    if (options.stopSequences && options.stopSequences.length > 0) {
      body.stop = options.stopSequences.slice(0, 4);
    }
    if (options.responseFormat === 'json') {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Free cloud endpoint returned HTTP ${res.status}`);
    }

    const raw = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    const rawContent = raw.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) {
      throw new Error('Free cloud endpoint returned an empty completion.');
    }

    const text = applyStopSequences(rawContent, options.stopSequences ?? []);
    const promptText = options.messages.map((m) => m.content).join('\n');
    const promptTokens = raw.usage?.prompt_tokens ?? estimateTokenCount(promptText);
    const completionTokens = raw.usage?.completion_tokens ?? estimateTokenCount(text);

    return {
      text,
      modelUsed: raw.model ? `free-cloud:${raw.model.split('/').pop()}` : 'free-cloud',
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: raw.usage?.total_tokens ?? promptTokens + completionTokens,
      },
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}
