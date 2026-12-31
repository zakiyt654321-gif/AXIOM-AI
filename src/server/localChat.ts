import type { MediaArtStyle, RetrievedChunk } from '../types';
import { normalizeArtStyle } from '../shared/mediaEngine';
import { applyStopSequences } from '../shared/freeCloudText';

export interface LocalChatResult {
  text: string;
  thinkingText: string;
  inputTokens: number;
  outputTokens: number;
  mediaIntent?: {
    kind: 'image' | 'video';
    prompt: string;
    style?: MediaArtStyle;
    aspectRatio?: '16:9' | '1:1' | '4:3' | '9:16';
    durationSec?: number;
  };
}

/**
 * Detects whether the user is asking the chatbot to generate an image or video.
 * Handles natural phrasing ("generate an image of...", "draw a cat", "make a video of...",
 * "animate a rocket", "image of a sunset") while ignoring informational/coding questions.
 */
export function detectChatMediaIntent(prompt: string): LocalChatResult['mediaIntent'] | null {
  const trimmed = prompt.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  const isPureInfoQuestion =
    /^(what|why|how|explain|describe|compare|define|difference between|write\s+(?:html|css|js|javascript|typescript|python|react|sql|code))\b/i.test(
      trimmed
    ) && !/\b(draw|paint|sketch|illustrate|generate|create|render|animate)\s+(?:me\s+)?(?:a|an)?\s*(?:image|img|pic|picture|photo|video|clip|animation|artwork|poster|wallpaper|scene)/i.test(
      trimmed
    );
  if (isPureInfoQuestion) return null;

  if (/^(can|do|are|will)\s+you\s+(generate|create|make|draw)\s+(images?|pictures?|photos?|videos?|art)\??$/i.test(trimmed)) {
    return null;
  }

  const styleMatch = lower.match(/\b(editorial|minimalist|watercolor|pixel(?:\s*art)?|synthwave|cyberpunk|blueprint)\b/);
  const style = styleMatch ? normalizeArtStyle(styleMatch[1]) : undefined;

  let aspectRatio: '16:9' | '1:1' | '4:3' | '9:16' | undefined;
  if (/\b(9:16|vertical|portrait|story|reel|tiktok|shorts)\b/.test(lower)) aspectRatio = '9:16';
  else if (/\b(1:1|square|avatar|icon|logo)\b/.test(lower)) aspectRatio = '1:1';
  else if (/\b(4:3|classic)\b/.test(lower)) aspectRatio = '4:3';
  else if (/\b(16:9|widescreen|landscape|wallpaper|banner)\b/.test(lower)) aspectRatio = '16:9';

  const videoActionRegex =
    /\b(generate|create|make|render|produce|show|give|build|animate)\s+(?:(?:me|us)\s+)?(?:(?:a|an|some)\s+)?(?:\S+\s+){0,5}?(videos?|clips?|animations?|movies?|motion\s+scenes?|reels?)\b/i;
  const videoDirectRegex =
    /^(?:please\s+|can you\s+|could you\s+)?(?:animate\s+\S+|(?:a\s+)?(?:short\s+)?(?:video|clip|animation)\s+(?:of|about|showing|with)\s+\S+)/i;

  if (videoActionRegex.test(trimmed) || videoDirectRegex.test(trimmed)) {
    const durMatch = lower.match(/\b(\d+)\s*(?:s|sec|second|seconds)\b/);
    const durationSec = durMatch ? Math.max(1, Math.min(120, Number(durMatch[1]))) : 5;
    return { kind: 'video', prompt: trimmed, style, aspectRatio, durationSec };
  }

  const imageActionRegex =
    /\b(generate|create|make|draw|paint|sketch|render|illustrate|design|show|give|produce)\s+(?:(?:me|us)\s+)?(?:(?:a|an|some)\s+)?(?:\S+\s+){0,5}?(images?|imgs?|pics?|pictures?|photos?|photographs?|illustrations?|artworks?|drawings?|posters?|wallpapers?|paintings?|portraits?|landscapes?|logos?|banners?|avatars?|scenes?|art)\b/i;
  const imageVerbOnlyRegex =
    /^(?:please\s+|can you\s+|could you\s+|just\s+)?(draw|paint|sketch|illustrate)\s+(?:me\s+)?\S+/i;
  const imageNounLeadRegex =
    /^(?:a\s+|an\s+)?(image|img|pic|picture|photo|photograph|drawing|painting|illustration|artwork|wallpaper|poster)\s+(?:of|showing|with|depicting)\s+\S+/i;

  if (
    imageActionRegex.test(trimmed) ||
    imageVerbOnlyRegex.test(trimmed) ||
    imageNounLeadRegex.test(trimmed)
  ) {
    return { kind: 'image', prompt: trimmed, style, aspectRatio };
  }

  return null;
}

/**
 * Safe recursive-descent arithmetic evaluator (no eval / no Function).
 * Supports +, -, *, /, %, ^, parentheses, and constants/functions: pi, e, sqrt, abs, round.
 */
export function evaluateSafeMathExpression(rawInput: string): { value: number; expression: string } | null {
  const cleaned = rawInput
    .replace(/^(what is|calculate|compute|solve|eval(?:uate)?)\s+/i, '')
    .replace(/[?=]+$/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .trim();

  if (!cleaned || cleaned.length > 120) return null;
  if (!/^[\d\s+\-*/%^().,a-zA-Z]+$/.test(cleaned)) return null;
  if (!/\d/.test(cleaned)) return null;

  type Token = { type: 'num'; val: number } | { type: 'op'; val: string } | { type: 'fn'; val: string };
  const tokens: Token[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      while (i < cleaned.length && /[0-9.]/.test(cleaned[i])) {
        numStr += cleaned[i++];
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) return null;
      tokens.push({ type: 'num', val: parsed });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < cleaned.length && /[a-zA-Z]/.test(cleaned[i])) {
        ident += cleaned[i++];
      }
      const lower = ident.toLowerCase();
      if (lower === 'pi') {
        tokens.push({ type: 'num', val: Math.PI });
      } else if (lower === 'e') {
        tokens.push({ type: 'num', val: Math.E });
      } else if (['sqrt', 'abs', 'round', 'floor', 'ceil', 'sin', 'cos'].includes(lower)) {
        tokens.push({ type: 'fn', val: lower });
      } else {
        return null;
      }
      continue;
    }
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = consume().val;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek()!.val === '*' || peek()!.val === '/' || peek()!.val === '%')) {
      const op = consume().val;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else left %= right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek()?.type === 'op' && peek()!.val === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = consume().val;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end');
    if (tok.type === 'num') {
      consume();
      return tok.val;
    }
    if (tok.type === 'fn') {
      const fn = consume().val as string;
      if (peek()?.type !== 'op' || peek()!.val !== '(') throw new Error('Expected (');
      consume();
      const arg = parseExpression();
      if (peek()?.type !== 'op' || peek()!.val !== ')') throw new Error('Expected )');
      consume();
      switch (fn) {
        case 'sqrt': return Math.sqrt(arg);
        case 'abs': return Math.abs(arg);
        case 'round': return Math.round(arg);
        case 'floor': return Math.floor(arg);
        case 'ceil': return Math.ceil(arg);
        case 'sin': return Math.sin(arg);
        case 'cos': return Math.cos(arg);
        default: throw new Error('Unknown fn');
      }
    }
    if (tok.type === 'op' && tok.val === '(') {
      consume();
      const inner = parseExpression();
      if (peek()?.type !== 'op' || peek()!.val !== ')') throw new Error('Expected )');
      consume();
      return inner;
    }
    throw new Error('Unexpected token');
  }

  try {
    const val = parseExpression();
    if (pos !== tokens.length || !Number.isFinite(val)) return null;
    return { value: Number(val.toFixed(8)), expression: cleaned };
  } catch {
    return null;
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

function tryConvertUnits(prompt: string): string | null {
  const m = prompt.match(/(-?\d+(?:\.\d+)?)\s*(°?\s*c|celsius|°?\s*f|fahrenheit|km|kilometers?|mi|miles?|kg|kilograms?|lb|lbs|pounds?|cm|centimeters?|in|inch|inches|ft|feet|mb|gb|tb)\s+(?:to|in|into)\s+(°?\s*c|celsius|°?\s*f|fahrenheit|km|kilometers?|mi|miles?|kg|kilograms?|lb|lbs|pounds?|cm|centimeters?|in|inch|inches|ft|feet|mb|gb|tb)\b/i);
  if (!m) return null;
  const val = Number(m[1]);
  const from = m[2].replace(/[°\s]/g, '').toLowerCase();
  const to = m[3].replace(/[°\s]/g, '').toLowerCase();

  const norm = (u: string) => {
    if (u === 'c' || u === 'celsius') return 'c';
    if (u === 'f' || u === 'fahrenheit') return 'f';
    if (u === 'km' || u.startsWith('kilometer')) return 'km';
    if (u === 'mi' || u.startsWith('mile')) return 'mi';
    if (u === 'kg' || u.startsWith('kilogram')) return 'kg';
    if (u === 'lb' || u === 'lbs' || u.startsWith('pound')) return 'lb';
    if (u === 'cm' || u.startsWith('centimeter')) return 'cm';
    if (u === 'in' || u.startsWith('inch')) return 'in';
    if (u === 'ft' || u === 'feet') return 'ft';
    return u;
  };
  const f = norm(from);
  const t = norm(to);

  let out: number | null = null;
  if (f === 'c' && t === 'f') out = val * 1.8 + 32;
  else if (f === 'f' && t === 'c') out = (val - 32) / 1.8;
  else if (f === 'km' && t === 'mi') out = val * 0.621371;
  else if (f === 'mi' && t === 'km') out = val * 1.60934;
  else if (f === 'kg' && t === 'lb') out = val * 2.20462;
  else if (f === 'lb' && t === 'kg') out = val / 2.20462;
  else if (f === 'cm' && t === 'in') out = val / 2.54;
  else if (f === 'in' && t === 'cm') out = val * 2.54;
  else if (f === 'ft' && t === 'cm') out = val * 30.48;
  else if (f === 'cm' && t === 'ft') out = val / 30.48;
  else if (f === 'gb' && t === 'mb') out = val * 1024;
  else if (f === 'mb' && t === 'gb') out = val / 1024;
  else if (f === 'tb' && t === 'gb') out = val * 1024;
  else if (f === 'gb' && t === 'tb') out = val / 1024;

  if (out === null) return null;
  return `**${val} ${f.toUpperCase()}** = **${Number(out.toFixed(4))} ${t.toUpperCase()}**`;
}

function tryCompoundInterestReply(prompt: string): string | null {
  const monthlyMatch = prompt.match(/\$\s*([\d,]+(?:\.\d+)?)\s*\/?\s*(?:mo|month)/i);
  const rateMatch = prompt.match(/(\d+(?:\.\d+)?)\s*%/);
  const yearsMatch = prompt.match(/(\d+)\s*(?:yr|yrs|year|years)/i);
  if (!monthlyMatch || !rateMatch || !yearsMatch) return null;

  const pmt = Number(monthlyMatch[1].replace(/,/g, ''));
  const annualRate = Number(rateMatch[1]) / 100;
  const years = Number(yearsMatch[1]);
  const r = annualRate / 12;
  const n = years * 12;
  const contributed = pmt * n;
  const futureValue = r > 0 ? pmt * ((Math.pow(1 + r, n) - 1) / r) : contributed;
  const growth = futureValue - contributed;

  return [
    `### Step-by-Step Compound Growth Estimate`,
    '',
    `- **Monthly contribution:** $${pmt.toLocaleString()}`,
    `- **Annual return:** ${(annualRate * 100).toFixed(2)}% (monthly rate \`${(r * 100).toFixed(3)}%\`)`,
    `- **Time horizon:** ${years} years (${n} monthly deposits)`,
    '',
    `1. **Total contributed:** $${pmt.toLocaleString()} × ${n} = **$${contributed.toLocaleString(undefined, { maximumFractionDigits: 0 })}**`,
    `2. **Formula:** \`FV = PMT × [((1 + r)^n - 1) / r]\``,
    `3. **Compound growth earned:** **+$${growth.toLocaleString(undefined, { maximumFractionDigits: 0 })}**`,
    `4. **Estimated final balance:** **$${futureValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}**`,
    '',
    `_Assumes monthly compounding at a steady rate with no fees or taxes._`,
  ].join('\n');
}

function buildStructuredJsonReply(prompt: string, systemInstruction: string): string {
  const combined = `${systemInstruction}\n${prompt}`;
  const quotedMatch = prompt.match(/["“]([^"”]{6,})["”]/);
  const sourceText = quotedMatch ? quotedMatch[1] : prompt;

  // Detect explicitly requested keys like "keys: name, priceUsd, category, highlights"
  const keysLine = combined.match(/(?:keys?|fields?)\s*[:=]\s*([a-zA-Z0-9_,\s]+)/i);
  const requestedKeys = keysLine
    ? keysLine[1]
        .split(/[,\s]+/)
        .map((k) => k.trim().replace(/[^a-zA-Z0-9_]/g, ''))
        .filter((k) => k.length > 0 && !['and', 'or', 'the', 'as', 'with', 'json'].includes(k.toLowerCase()))
        .slice(0, 10)
    : [];

  const priceMatch = sourceText.match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  const emailMatch = sourceText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const urlMatch = sourceText.match(/https?:\/\/[^\s)]+/i);
  const nameLead = sourceText.split(/\(|—|-|:|,/)[0]?.trim() || 'Untitled item';
  const highlights = sourceText
    .replace(/\([^)]*\)/g, '')
    .split(/[—,;•\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3 && s !== nameLead)
    .slice(0, 5);

  if (requestedKeys.length > 0) {
    const obj: Record<string, unknown> = {};
    for (const key of requestedKeys) {
      const k = key.toLowerCase();
      if (k.includes('price') || k.includes('cost') || k.includes('amount')) {
        obj[key] = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0;
      } else if (k.includes('email')) {
        obj[key] = emailMatch ? emailMatch[0] : null;
      } else if (k.includes('url') || k.includes('link')) {
        obj[key] = urlMatch ? urlMatch[0] : null;
      } else if (k.includes('highlight') || k.includes('feature') || k.includes('tag') || k.includes('item') || k.includes('list')) {
        obj[key] = highlights.length > 0 ? highlights : [sourceText.slice(0, 60)];
      } else if (k.includes('name') || k.includes('title')) {
        obj[key] = nameLead;
      } else if (k.includes('category') || k.includes('type')) {
        if (/desk|chair|office|lamp/i.test(sourceText)) obj[key] = 'Office Furniture';
        else if (/app|software|api|tool/i.test(sourceText)) obj[key] = 'Software';
        else if (/food|coffee|tea|drink/i.test(sourceText)) obj[key] = 'Food & Beverage';
        else obj[key] = 'General';
      } else {
        obj[key] = sourceText.slice(0, 120);
      }
    }
    return JSON.stringify(obj, null, 2);
  }

  return JSON.stringify(
    {
      name: nameLead,
      ...(priceMatch ? { priceUsd: Number(priceMatch[1].replace(/,/g, '')) } : {}),
      ...(emailMatch ? { email: emailMatch[0] } : {}),
      ...(urlMatch ? { url: urlMatch[0] } : {}),
      summary: sourceText.slice(0, 180),
      keyPoints: highlights.length > 0 ? highlights : [sourceText.slice(0, 120)],
      engine: 'axiom-local',
    },
    null,
    2
  );
}

function buildCodeSnippetReply(lower: string): string | null {
  if (!/\b(code|function|script|snippet|example|html|css|javascript|typescript|python|sql|regex|react|curl|api)\b/.test(lower)) {
    return null;
  }
  if (/\bregex\b/.test(lower)) {
    return [
      'Here are practical, well-tested regular expressions:',
      '',
      '```text',
      'Email:   ^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
      'URL:     https?:\\/\\/[^\\s/$.?#].[^\\s]*',
      'Hex:     ^#(?:[0-9a-fA-F]{3}){1,2}$',
      'Slug:    ^[a-z0-9]+(?:-[a-z0-9]+)*$',
      '```',
      '',
      'Tip: In JavaScript, always test untrusted strings against anchored expressions without nested quantifiers to avoid backtracking stalls.',
    ].join('\n');
  }
  if (/\bsql\b/.test(lower)) {
    return [
      'Here is a clean, parameterized SQL query pattern:',
      '',
      '```sql',
      'SELECT u.id, u.email, COUNT(o.id) AS order_count, COALESCE(SUM(o.total_cents), 0) AS lifetime_cents',
      'FROM users u',
      'LEFT JOIN orders o ON o.user_id = u.id AND o.created_at >= $1',
      'GROUP BY u.id, u.email',
      'ORDER BY lifetime_cents DESC',
      'LIMIT 25;',
      '```',
    ].join('\n');
  }
  if (/\b(curl|fetch|api|endpoint|request)\b/.test(lower)) {
    return [
      'Here is a ready-to-run keyless call to Axiom’s local API (no API key required in Open mode):',
      '',
      '```bash',
      'curl -X POST http://localhost:3000/v1/chat/completions \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"model":"axiom-local","messages":[{"role":"user","content":"Hello Axiom"}]}\'',
      '```',
      '',
      'You can also call `POST /v1/messages` (Claude format), `POST /v1beta/models/axiom-local:generateContent` (Gemini format), `POST /v1/images/generations`, and `POST /v1/videos/generations`.',
    ].join('\n');
  }
  if (/\b(typescript|javascript|react)\b/.test(lower)) {
    return [
      'Here is a clean TypeScript helper with full type safety:',
      '',
      '```ts',
      'export function debounce<T extends (...args: unknown[]) => void>(',
      '  fn: T,',
      '  delayMs: number',
      '): (...args: Parameters<T>) => void {',
      '  let timer: ReturnType<typeof setTimeout> | undefined;',
      '  return (...args: Parameters<T>) => {',
      '    clearTimeout(timer);',
      '    timer = setTimeout(() => fn(...args), delayMs);',
      '  };',
      '}',
      '```',
    ].join('\n');
  }
  if (/\bpython\b/.test(lower)) {
    return [
      'Here is a clean Python template you can adapt right away:',
      '',
      '```python',
      'def process_items(items: list[str]) -> list[str]:',
      '    """Normalize and deduplicate items while preserving order."""',
      '    seen: set[str] = set()',
      '    result: list[str] = []',
      '    for item in items:',
      '        cleaned = item.strip()',
      '        if cleaned and cleaned.lower() not in seen:',
      '            seen.add(cleaned.lower())',
      '            result.append(cleaned)',
      '    return result',
      '```',
    ].join('\n');
  }
  if (/\b(html|widget|button|card|landing)\b/.test(lower)) {
    return [
      'Here is a self-contained HTML component you can preview live using **Preview Artifact**:',
      '',
      '```html',
      '<!doctype html>',
      '<html lang="en"><head><meta charset="utf-8" /><style>',
      '  body { font-family: system-ui, sans-serif; margin: 0; padding: 28px; background: #FAFAFB; color: #0F172A; }',
      '  .card { max-width: 420px; margin: 0 auto; background: #fff; border: 1px solid #E4E7EC; border-radius: 10px; padding: 20px; }',
      '  button { background: #1D4ED8; color: #fff; border: 0; padding: 9px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }',
      '</style></head><body>',
      '  <div class="card"><h3>Interactive Counter</h3><p id="out">Count: 0</p><button onclick="inc()">Increment</button></div>',
      '  <script>let n = 0; function inc(){ n++; document.getElementById("out").textContent = "Count: " + n; }</script>',
      '</body></html>',
      '```',
    ].join('\n');
  }
  return null;
}

function buildComparisonOrCopyReply(prompt: string, lower: string): string | null {
  if (/\brest\b/.test(lower) && /\bgraphql\b/.test(lower)) {
    return [
      '### REST vs GraphQL vs tRPC',
      '',
      '| Factor | REST | GraphQL | tRPC |',
      '| :--- | :--- | :--- | :--- |',
      '| **Best for** | Public APIs, caching, webhooks | Complex nested client queries | Full-stack TypeScript monorepos |',
      '| **Type safety** | Via OpenAPI codegen | Via schema codegen | Native end-to-end TS inference |',
      '| **Caching** | Built-in HTTP/CDN caching | Requires persisted queries/client cache | Uses TanStack Query caching |',
      '| **Complexity** | Low | Medium–High | Very Low (TS only) |',
      '',
      '**Recommendation:** Use **tRPC** if web + mobile share TypeScript, or **REST + OpenAPI** if you need public clients and effortless CDN caching.',
    ].join('\n');
  }

  if (/\b(headline|tagline|slogan|subhead|copy)\b/.test(lower)) {
    const cleanTopic = prompt
      .replace(/^.*?\bfor\s+(?:a|an|the)?\s*/i, '')
      .replace(/[.?!]+$/, '')
      .trim() || 'your product';
    return [
      `Here are 3 crisp headline options for **${cleanTopic}**:`,
      '',
      '1. **Your thoughts, only on your device.**  \n   Fast, distraction-free writing that works offline with zero cloud lock-in.',
      '2. **Private by default. Instant everywhere.**  \n   Capture ideas in plain text that stays strictly yours — no accounts, no tracking.',
      '3. **Write freely without the internet.**  \n   Lightweight, keyboard-first notes engineered for focus, speed, and ownership.',
    ].join('\n');
  }

  return null;
}

/**
 * 100% self-contained local chat engine running directly inside Axiom with zero external AI calls.
 * Supports RAG grounding, safe math, unit conversions, compound interest, structured JSON extraction,
 * multi-turn follow-ups, code snippets, and thinking trace scaling.
 */
export function generateLocalChatReply(params: {
  prompt: string;
  systemInstruction?: string;
  retrievedChunks?: RetrievedChunk[];
  responseFormat?: 'text' | 'json';
  historyCount?: number;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
  temperature?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
}): LocalChatResult {
  const prompt = params.prompt.trim();
  const lower = prompt.toLowerCase();
  const chunks = params.retrievedChunks ?? [];
  const systemInstruction = params.systemInstruction?.trim() ?? '';
  const inputTokens = estimateTokens(`${systemInstruction}\n${prompt}`);
  const level = params.thinkingLevel ?? 'LOW';
  const prevTurn = params.history?.length
    ? params.history[params.history.length - 1]
    : null;

  const thinkingSteps: string[] = [
    `Running on Axiom Local Engine (thinking=${level}, temp=${(params.temperature ?? 0.7).toFixed(2)}).`,
  ];
  if (systemInstruction) {
    thinkingSteps.push(`Applying system instruction (${systemInstruction.length} chars).`);
  }
  if ((params.historyCount ?? 0) > 0 || (params.history?.length ?? 0) > 0) {
    thinkingSteps.push(`Context carries ${params.history?.length ?? params.historyCount} prior turn(s).`);
  }
  if (level === 'MEDIUM' || level === 'HIGH') {
    thinkingSteps.push('Checking intent: media -> math/units/finance -> RAG -> structured JSON -> domain templates -> general synthesis.');
  }

  const finalize = (rawText: string, mediaIntent?: LocalChatResult['mediaIntent']): LocalChatResult => {
    let text = rawText;
    if (params.stopSequences && params.stopSequences.length > 0) {
      text = applyStopSequences(text, params.stopSequences);
    }
    if (typeof params.maxOutputTokens === 'number' && params.maxOutputTokens > 0) {
      const charBudget = Math.max(80, Math.round(params.maxOutputTokens * 4));
      if (text.length > charBudget) {
        text = text.slice(0, charBudget).trimEnd();
      }
    }
    return {
      text,
      thinkingText: thinkingSteps.join('\n'),
      inputTokens,
      outputTokens: estimateTokens(text),
      ...(mediaIntent ? { mediaIntent } : {}),
    };
  };

  // 1. Check media generation intent
  const mediaIntent = detectChatMediaIntent(prompt);
  if (mediaIntent) {
    thinkingSteps.push(`Detected ${mediaIntent.kind} generation request -> routing to built-in Axiom Media Engine.`);
    const text =
      mediaIntent.kind === 'video'
        ? `Generated a ${mediaIntent.durationSec ?? 5}s animated video scene locally for your prompt. You can play it below or click **Download WebM**.`
        : `Generated a multi-style image locally for your prompt. You can download it as a PNG or animate it into a WebM video below.`;
    return finalize(text, mediaIntent);
  }

  // 2. Follow-up transformation on previous assistant message
  if (prevTurn && prevTurn.role === 'assistant' && /\b(shorter|concise|summarize|bullet|bullets|tldr|tl;dr|as json)\b/i.test(lower)) {
    thinkingSteps.push('Transforming previous turn according to follow-up instruction.');
    if (params.responseFormat === 'json' || /\bas json\b/i.test(lower)) {
      return finalize(
        JSON.stringify(
          {
            previousSummary: prevTurn.content.replace(/[#*_`]/g, '').slice(0, 260),
            points: prevTurn.content
              .split('\n')
              .map((l) => l.replace(/^[-*•\d.]+\s*/, '').trim())
              .filter((l) => l.length > 8)
              .slice(0, 5),
            engine: 'axiom-local',
          },
          null,
          2
        )
      );
    }
    const bullets = prevTurn.content
      .split(/\n+/)
      .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '').trim())
      .filter((l) => l.length > 8)
      .slice(0, 4);
    return finalize(['**Concise summary:**', '', ...bullets.map((b) => `- ${b}`)].join('\n'));
  }

  // 3. Compound interest / financial quick math
  const compoundReply = tryCompoundInterestReply(prompt);
  if (compoundReply && params.responseFormat !== 'json') {
    thinkingSteps.push('Solved compound growth schedule locally.');
    return finalize(compoundReply);
  }

  // 4. Unit conversion
  const unitReply = tryConvertUnits(prompt);
  if (unitReply) {
    thinkingSteps.push('Performed local unit conversion.');
    return finalize(
      params.responseFormat === 'json'
        ? JSON.stringify({ query: prompt, conversion: unitReply.replace(/\*\*/g, ''), engine: 'axiom-local' }, null, 2)
        : unitReply
    );
  }

  // 5. Math expression
  const mathResult = evaluateSafeMathExpression(prompt);
  if (mathResult) {
    thinkingSteps.push(`Evaluated mathematical expression "${mathResult.expression}" locally.`);
    const text =
      params.responseFormat === 'json'
        ? JSON.stringify({ expression: mathResult.expression, result: mathResult.value, engine: 'axiom-local' }, null, 2)
        : `**Result:** \`${mathResult.value}\`\n\nEvaluated expression: \`${mathResult.expression}\``;
    return finalize(text);
  }

  // 6. Grounded Knowledge Base RAG answer
  if (chunks.length > 0) {
    thinkingSteps.push(`Matched ${chunks.length} relevant knowledge chunks via local lexical retrieval.`);
    const top = chunks.slice(0, 3);
    if (params.responseFormat === 'json') {
      return finalize(
        JSON.stringify(
          {
            answer: top[0].content.slice(0, 420),
            sources: top.map((c) => ({ document: c.documentTitle, chunkIndex: c.chunkIndex, score: c.score })),
            engine: 'axiom-local',
          },
          null,
          2
        )
      );
    }
    const lines = [
      'Based on your local Axiom Knowledge Base:',
      '',
      ...top.map((c, idx) => `${idx + 1}. **${c.documentTitle}** — ${c.content.trim()}`),
    ];
    return finalize(lines.join('\n'));
  }

  // 7. Structured JSON mode (extracts real values & requested keys)
  if (params.responseFormat === 'json') {
    thinkingSteps.push('Extracting structured fields into strict JSON output.');
    return finalize(buildStructuredJsonReply(prompt, systemInstruction));
  }

  // 8. Greetings & capability overview
  if (/^(hi|hello|hey|yo|good\s+(morning|afternoon|evening)|who are you|what can you do)\b/.test(lower)) {
    thinkingSteps.push('Responding with Axiom Local Engine capability summary.');
    const text = [
      'Hello! You are chatting with **Axiom Local Engine** — completely free, instant, and running locally with zero external API keys or rate limits.',
      '',
      'Here is what you can do right now:',
      '- **Generate PNG Images & WebM Videos**: Use the Media Studio or switch the composer to Image/Video.',
      '- **Math, Unit Conversions & Code**: Solve expressions, compound interest, conversions, SQL, Regex, Python, and TypeScript.',
      '- **Structured JSON Extraction**: Switch Playground Response format to **JSON Mode** to extract typed fields.',
      '- **Switch to Free Cloud**: Flip the engine switch to **Free Cloud** anytime for live keyless LLM answers.',
    ].join('\n');
    return finalize(text);
  }

  // 9. Comparison tables & copywriting templates
  const specialReply = buildComparisonOrCopyReply(prompt, lower);
  if (specialReply) {
    thinkingSteps.push('Generated structured comparison/copy response locally.');
    return finalize(specialReply);
  }

  // 10. Code template responses
  const codeReply = buildCodeSnippetReply(lower);
  if (codeReply) {
    thinkingSteps.push('Synthesized runnable local code example matching prompt keywords.');
    return finalize(codeReply);
  }

  // 11. General structured local assistant synthesis honoring system instructions
  thinkingSteps.push('Synthesizing structured local breakdown.');
  const keywords = Array.from(
    new Set(
      lower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3 && !['what', 'when', 'where', 'which', 'with', 'that', 'this', 'from', 'have', 'about', 'would', 'could', 'should', 'please', 'explain', 'tell'].includes(w))
    )
  ).slice(0, 6);

  const topicLabel = keywords.length > 0 ? keywords.join(', ') : 'your request';
  const wantsConcise = /concise|brief|short|bullet/i.test(systemInstruction);
  const text = wantsConcise
    ? [
        `- **Focus:** ${prompt.slice(0, 140)}`,
        `- **Key terms:** ${topicLabel}`,
        `- **Next step:** Toggle **Free Cloud** for live open-domain LLM reasoning, or add documents to your Knowledge Base for local RAG answers.`,
      ].join('\n')
    : [
        `### Local Summary for: ${prompt.slice(0, 96)}${prompt.length > 96 ? '...' : ''}`,
        '',
        `Processed **${topicLabel}** directly on **Axiom Local Engine** (zero external calls, zero quotas):`,
        '',
        `- **Core request**: ${prompt}`,
        ...(systemInstruction ? [`- **Active instruction**: ${systemInstruction.slice(0, 140)}`] : []),
        `- **Suggested next step**: Switch the engine toggle to **Free Cloud** for live open-ended AI responses, attach docs to the Knowledge Base for grounded RAG, or click **Open prompt in Build** to turn this into an interactive app.`,
      ].join('\n');

  return finalize(text);
}
