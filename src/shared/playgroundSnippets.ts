export type SnippetProtocol = 'openai' | 'claude' | 'gemini';
export type SnippetLanguage = 'curl' | 'javascript' | 'python';

export interface PlaygroundTurn {
  id: string;
  role: 'user' | 'model';
  content: string;
  thinkingText?: string;
  latencyMs?: number | null;
  inputTokens?: number;
  outputTokens?: number;
  executedEngine?: string | null;
}

export interface PlaygroundSnippetOptions {
  baseUrl: string;
  modelSlug: string;
  systemInstruction: string;
  temperature: number;
  topP?: number;
  maxOutputTokens: number;
  stopSequences?: string[];
  responseFormat: 'text' | 'json';
  protocol?: SnippetProtocol;
  turns: Array<{ role: 'user' | 'model'; content: string }>;
}

function normalizedConversationTurns(
  turns: Array<{ role: 'user' | 'model'; content: string }>
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const list = turns
    .filter((t) => t.content.trim().length > 0)
    .map((t) => ({
      role: (t.role === 'model' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: t.content,
    }));
  if (list.length === 0) {
    list.push({ role: 'user', content: 'Hello from Axiom Playground!' });
  }
  return list;
}

function toPyLiteral(jsonBody: string): string {
  return jsonBody
    .replace(/: true\b/g, ': True')
    .replace(/: false\b/g, ': False')
    .replace(/: null\b/g, ': None');
}

function buildProtocolRequest(opts: PlaygroundSnippetOptions): {
  url: string;
  payload: Record<string, unknown>;
  jsExtract: string;
  pyExtract: string;
} {
  const protocol = opts.protocol ?? 'openai';
  const base = opts.baseUrl.replace(/\/$/, '');
  const turns = normalizedConversationTurns(opts.turns);
  const sys = opts.systemInstruction.trim();
  const stopList = (opts.stopSequences ?? []).map((s) => s.trim()).filter(Boolean);

  if (protocol === 'claude') {
    const payload: Record<string, unknown> = {
      model: opts.modelSlug,
      max_tokens: Math.round(opts.maxOutputTokens),
      temperature: Number(opts.temperature.toFixed(2)),
      messages: turns,
    };
    if (sys) payload.system = sys;
    if (typeof opts.topP === 'number') payload.top_p = Number(opts.topP.toFixed(2));
    if (stopList.length > 0) payload.stop_sequences = stopList;

    return {
      url: `${base}/v1/messages`,
      payload,
      jsExtract: 'console.log(data.content[0].text);',
      pyExtract: 'print(data["content"][0]["text"])',
    };
  }

  if (protocol === 'gemini') {
    const generationConfig: Record<string, unknown> = {
      temperature: Number(opts.temperature.toFixed(2)),
      maxOutputTokens: Math.round(opts.maxOutputTokens),
    };
    if (typeof opts.topP === 'number') generationConfig.topP = Number(opts.topP.toFixed(2));
    if (stopList.length > 0) generationConfig.stopSequences = stopList;
    if (opts.responseFormat === 'json') generationConfig.responseMimeType = 'application/json';

    const payload: Record<string, unknown> = {
      contents: turns.map((t) => ({
        role: t.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: t.content }],
      })),
      generationConfig,
    };
    if (sys) {
      payload.systemInstruction = { parts: [{ text: sys }] };
    }

    return {
      url: `${base}/v1beta/models/${encodeURIComponent(opts.modelSlug)}:generateContent`,
      payload,
      jsExtract: 'console.log(data.candidates[0].content.parts[0].text);',
      pyExtract: 'print(data["candidates"][0]["content"]["parts"][0]["text"])',
    };
  }

  // Default: OpenAI Chat Completions format
  const messages: Array<{ role: string; content: string }> = [];
  if (sys) messages.push({ role: 'system', content: sys });
  messages.push(...turns);

  const payload: Record<string, unknown> = {
    model: opts.modelSlug,
    messages,
    temperature: Number(opts.temperature.toFixed(2)),
    max_tokens: Math.round(opts.maxOutputTokens),
  };
  if (typeof opts.topP === 'number') payload.top_p = Number(opts.topP.toFixed(2));
  if (stopList.length > 0) payload.stop = stopList;
  if (opts.responseFormat === 'json') {
    payload.response_format = { type: 'json_object' };
  }

  return {
    url: `${base}/v1/chat/completions`,
    payload,
    jsExtract: 'console.log(data.choices[0].message.content);',
    pyExtract: 'print(data["choices"][0]["message"]["content"])',
  };
}

export function buildPlaygroundCodeSnippet(
  lang: SnippetLanguage,
  opts: PlaygroundSnippetOptions
): string {
  const { url, payload, jsExtract, pyExtract } = buildProtocolRequest(opts);
  const jsonBody = JSON.stringify(payload, null, 2);

  if (lang === 'curl') {
    const escaped = jsonBody.replace(/'/g, "'\\''");
    return [
      `curl -X POST "${url}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '${escaped}'`,
    ].join('\n');
  }

  if (lang === 'javascript') {
    return [
      `const response = await fetch(${JSON.stringify(url)}, {`,
      `  method: "POST",`,
      `  headers: { "Content-Type": "application/json" },`,
      `  body: JSON.stringify(${jsonBody}),`,
      `});`,
      ``,
      `const data = await response.json();`,
      jsExtract,
    ].join('\n');
  }

  return [
    `import requests`,
    ``,
    `response = requests.post(`,
    `    ${JSON.stringify(url)},`,
    `    json=${toPyLiteral(jsonBody)},`,
    `)`,
    ``,
    `data = response.json()`,
    pyExtract,
  ].join('\n');
}

export function normalizePlaygroundTurns(
  rawTurns: unknown
): Array<{ role: 'user' | 'assistant'; content: string }> {
  if (!Array.isArray(rawTurns)) return [];
  return rawTurns
    .filter(
      (item): item is { role?: unknown; content?: unknown } =>
        Boolean(item && typeof item === 'object')
    )
    .map((item) => ({
      role: (item.role === 'model' || item.role === 'assistant' ? 'assistant' : 'user') as
        | 'user'
        | 'assistant',
      content: typeof item.content === 'string' ? item.content.slice(0, 12_000) : '',
    }))
    .filter((item) => item.content.trim().length > 0)
    .slice(-24);
}
