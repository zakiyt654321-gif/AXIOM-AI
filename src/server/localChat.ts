import type { MediaArtStyle, RetrievedChunk } from '../types';
import { normalizeArtStyle } from '../shared/mediaEngine';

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

  // Avoid false positives on explanations, coding how-tos, or pure capability questions
  const isPureInfoQuestion =
    /^(what|why|how|explain|describe|compare|define|difference between|write\s+(?:html|css|js|javascript|typescript|python|react|sql|code))\b/i.test(
      trimmed
    ) && !/\b(draw|paint|sketch|illustrate|generate|create|render|animate)\s+(?:me\s+)?(?:a|an)?\s*(?:image|img|pic|picture|photo|video|clip|animation|artwork|poster|wallpaper|scene)/i.test(
      trimmed
    );
  if (isPureInfoQuestion) return null;

  // Don't hijack "can you generate images?" (with no subject) — let the assistant explain & guide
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

function buildCodeSnippetReply(lower: string): string | null {
  if (!/\b(code|function|script|snippet|example|html|css|javascript|typescript|python|sql|curl|api)\b/.test(lower)) {
    return null;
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
      'You can also call `POST /v1/images/generations` and `POST /v1/videos/generations` directly without headers when Open mode is enabled.',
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

/**
 * 100% self-contained local chat engine running directly inside Axiom with zero external AI calls.
 * Combines Knowledge Base RAG grounding, safe math evaluation, media intent routing, and structured responses.
 */
export function generateLocalChatReply(params: {
  prompt: string;
  systemInstruction?: string;
  retrievedChunks?: RetrievedChunk[];
  responseFormat?: 'text' | 'json';
  historyCount?: number;
}): LocalChatResult {
  const prompt = params.prompt.trim();
  const lower = prompt.toLowerCase();
  const chunks = params.retrievedChunks ?? [];
  const inputTokens = estimateTokens(prompt);

  const thinkingSteps: string[] = [
    'Running on Axiom Local Engine (100% self-contained, zero external model calls).',
  ];

  // 1. Check media generation intent
  const mediaIntent = detectChatMediaIntent(prompt);
  if (mediaIntent) {
    thinkingSteps.push(`Detected ${mediaIntent.kind} generation request -> routing to built-in Axiom Media Engine.`);
    const text =
      mediaIntent.kind === 'video'
        ? `Generated a ${mediaIntent.durationSec ?? 5}s animated video scene locally for your prompt. You can play it below or click **Download WebM**.`
        : `Generated a multi-style image locally for your prompt. You can download it as a PNG or animate it into a WebM video below.`;
    return {
      text,
      thinkingText: thinkingSteps.join('\n'),
      inputTokens,
      outputTokens: estimateTokens(text),
      mediaIntent,
    };
  }

  // 2. Check math expression
  const mathResult = evaluateSafeMathExpression(prompt);
  if (mathResult) {
    thinkingSteps.push(`Evaluated mathematical expression "${mathResult.expression}" locally.`);
    const text =
      params.responseFormat === 'json'
        ? JSON.stringify({ expression: mathResult.expression, result: mathResult.value, engine: 'axiom-local' }, null, 2)
        : `**Result:** \`${mathResult.value}\`\n\nEvaluated expression: \`${mathResult.expression}\``;
    return {
      text,
      thinkingText: thinkingSteps.join('\n'),
      inputTokens,
      outputTokens: estimateTokens(text),
    };
  }

  // 3. Grounded Knowledge Base RAG answer
  if (chunks.length > 0) {
    thinkingSteps.push(`Matched ${chunks.length} relevant knowledge chunks via local lexical retrieval.`);
    const top = chunks.slice(0, 3);
    if (params.responseFormat === 'json') {
      const text = JSON.stringify(
        {
          answer: top[0].content.slice(0, 420),
          sources: top.map((c) => ({ document: c.documentTitle, chunkIndex: c.chunkIndex, score: c.score })),
          engine: 'axiom-local',
        },
        null,
        2
      );
      return { text, thinkingText: thinkingSteps.join('\n'), inputTokens, outputTokens: estimateTokens(text) };
    }
    const lines = [
      'Based on your local Axiom Knowledge Base:',
      '',
      ...top.map((c, idx) => `${idx + 1}. **${c.documentTitle}** — ${c.content.trim()}`),
    ];
    const text = lines.join('\n');
    return { text, thinkingText: thinkingSteps.join('\n'), inputTokens, outputTokens: estimateTokens(text) };
  }

  // 4. Greetings & capability overview
  if (/^(hi|hello|hey|yo|good\s+(morning|afternoon|evening)|who are you|what can you do)\b/.test(lower)) {
    thinkingSteps.push('Responding with Axiom Local Engine capability summary.');
    const text = [
      'Hello! You are chatting with **Axiom Local Engine** — completely free, instant, and running locally with zero external API keys or rate limits.',
      '',
      'Here is what you can do right now:',
      '- **Generate PNG Images**: Switch the composer to **Image** (or open **Media Studio**) to create multi-style downloadable PNG & SVG artwork.',
      '- **Generate WebM Videos**: Switch the composer to **Video** (or open **Media Studio**) to render playable 30fps animated WebM clips.',
      '- **Chat, Math & Knowledge Search**: Ask calculations, draft code snippets, or query documents in your Knowledge Base — or flip the engine switch to **Free Cloud** anytime for deeper general knowledge.',
      '- **Keyless API**: Call Axiom’s OpenAI, Claude, Gemini, Image, and Video endpoints with zero API keys in Open mode.',
    ].join('\n');
    return { text, thinkingText: thinkingSteps.join('\n'), inputTokens, outputTokens: estimateTokens(text) };
  }

  // 5. Code template responses
  const codeReply = buildCodeSnippetReply(lower);
  if (codeReply) {
    thinkingSteps.push('Synthesized runnable local code example matching prompt keywords.');
    return {
      text: codeReply,
      thinkingText: thinkingSteps.join('\n'),
      inputTokens,
      outputTokens: estimateTokens(codeReply),
    };
  }

  // 6. Structured JSON mode
  if (params.responseFormat === 'json') {
    const text = JSON.stringify(
      {
        engine: 'axiom-local',
        prompt,
        summary: `Processed locally without external cloud calls.`,
        keyPoints: prompt
          .split(/[.!?\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4),
      },
      null,
      2
    );
    return { text, thinkingText: thinkingSteps.join('\n'), inputTokens, outputTokens: estimateTokens(text) };
  }

  // 7. General structured local assistant synthesis
  thinkingSteps.push('Synthesizing structured local breakdown (no external cloud call needed).');
  const keywords = Array.from(
    new Set(
      lower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3 && !['what', 'when', 'where', 'which', 'with', 'that', 'this', 'from', 'have', 'about', 'would', 'could', 'should', 'please', 'explain', 'tell'].includes(w))
    )
  ).slice(0, 6);

  const topicLabel = keywords.length > 0 ? keywords.join(', ') : 'your request';
  const text = [
    `### Local Summary for: ${prompt.slice(0, 96)}${prompt.length > 96 ? '...' : ''}`,
    '',
    `I processed **${topicLabel}** directly on **Axiom Local Engine** (zero external AI calls, zero quotas):`,
    '',
    `- **Core focus**: ${prompt}`,
    `- **Suggested next action**: Break this down into concrete steps, attach a reference document to your Knowledge Base for grounded local answers, or switch the composer mode to **Image** / **Video** to visualize it.`,
    `- **Want broader world knowledge?**: Toggle the engine switch in the header to **Free Cloud** anytime to answer open-ended trivia and live web questions.`,
  ].join('\n');

  return {
    text,
    thinkingText: thinkingSteps.join('\n'),
    inputTokens,
    outputTokens: estimateTokens(text),
  };
}
