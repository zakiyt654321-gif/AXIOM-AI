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
  maxOutputTokens: number;
  responseFormat: 'text' | 'json';
  turns: Array<{ role: 'user' | 'model'; content: string }>;
}

function toOpenAiMessages(opts: PlaygroundSnippetOptions): Array<{ role: string; content: string }> {
  const list: Array<{ role: string; content: string }> = [];
  if (opts.systemInstruction.trim()) {
    list.push({ role: 'system', content: opts.systemInstruction.trim() });
  }
  for (const t of opts.turns) {
    if (!t.content.trim()) continue;
    list.push({
      role: t.role === 'model' ? 'assistant' : 'user',
      content: t.content,
    });
  }
  if (list.length === 0 || list[list.length - 1].role === 'system') {
    list.push({ role: 'user', content: 'Hello from Axiom Playground!' });
  }
  return list;
}

export function buildPlaygroundCodeSnippet(
  lang: 'curl' | 'javascript' | 'python',
  opts: PlaygroundSnippetOptions
): string {
  const cleanUrl = `${opts.baseUrl.replace(/\/$/, '')}/v1/chat/completions`;
  const payload: Record<string, unknown> = {
    model: opts.modelSlug,
    messages: toOpenAiMessages(opts),
    temperature: Number(opts.temperature.toFixed(2)),
    max_tokens: Math.round(opts.maxOutputTokens),
  };
  if (opts.responseFormat === 'json') {
    payload.response_format = { type: 'json_object' };
  }

  const jsonBody = JSON.stringify(payload, null, 2);

  if (lang === 'curl') {
    const escaped = jsonBody.replace(/'/g, "'\\''");
    return [
      `curl -X POST "${cleanUrl}" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '${escaped}'`,
    ].join('\n');
  }

  if (lang === 'javascript') {
    return [
      `const response = await fetch(${JSON.stringify(cleanUrl)}, {`,
      `  method: "POST",`,
      `  headers: { "Content-Type": "application/json" },`,
      `  body: JSON.stringify(${jsonBody}),`,
      `});`,
      ``,
      `const data = await response.json();`,
      `console.log(data.choices[0].message.content);`,
    ].join('\n');
  }

  const pyPayload = jsonBody
    .replace(/: true\b/g, ': True')
    .replace(/: false\b/g, ': False')
    .replace(/: null\b/g, ': None');

  return [
    `import requests`,
    ``,
    `response = requests.post(`,
    `    ${JSON.stringify(cleanUrl)},`,
    `    json=${pyPayload},`,
    `)`,
    ``,
    `data = response.json()`,
    `print(data["choices"][0]["message"]["content"])`,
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
