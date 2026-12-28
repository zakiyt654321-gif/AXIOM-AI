export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  if (Number.isNaN(diffMs)) return 'Unknown';
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 45) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatCharCount(chars: number): string {
  if (chars < 1000) return `${chars} chars`;
  return `${(chars / 1000).toFixed(1)}k chars`;
}

export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

export type ProtocolEndpointMode = 'openai' | 'claude' | 'gemini' | 'image' | 'video' | 'list-models';

export function buildProtocolSnippets(params: {
  origin: string;
  mode: ProtocolEndpointMode;
  modelSlug: string;
  apiKey: string;
  payloadJson: string;
  keyRequired?: boolean;
}): { curl: string; javascript: string; python: string } {
  const { origin, mode, modelSlug, apiKey, payloadJson, keyRequired = false } = params;
  const trimmedKey = apiKey.trim();
  const includeAuth = keyRequired || trimmedKey.length > 0;
  const keyDisplay = trimmedKey || 'YOUR_AXIOM_API_KEY';

  if (mode === 'list-models') {
    const url = `${origin}/v1/models`;
    if (!includeAuth) {
      return {
        curl: `curl ${url}`,
        javascript: `const response = await fetch("${url}");\nconst data = await response.json();\nconsole.log(data);`,
        python: `import requests\n\nres = requests.get("${url}")\nprint(res.json())`,
      };
    }
    return {
      curl: `curl ${url} \\\n  -H "Authorization: Bearer ${keyDisplay}"`,
      javascript: `const response = await fetch("${url}", {\n  headers: {\n    "Authorization": "Bearer ${keyDisplay}"\n  }\n});\nconst data = await response.json();\nconsole.log(data);`,
      python: `import requests\n\nres = requests.get(\n    "${url}",\n    headers={"Authorization": "Bearer ${keyDisplay}"}\n)\nprint(res.json())`,
    };
  }

  const singleLineBody = (() => {
    try {
      return JSON.stringify(JSON.parse(payloadJson));
    } catch {
      return payloadJson.replace(/\n/g, ' ');
    }
  })();

  const prettyIndented = payloadJson
    .split('\n')
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join('\n');

  const pythonPayload = payloadJson
    .replace(/\btrue\b/g, 'True')
    .replace(/\bfalse\b/g, 'False')
    .replace(/\bnull\b/g, 'None');

  if (mode === 'claude') {
    const url = `${origin}/v1/messages`;
    const authCurl = includeAuth ? ` \\\n  -H "x-api-key: ${keyDisplay}"` : '';
    const authJs = includeAuth ? `,\n    "x-api-key": "${keyDisplay}"` : '';
    const authPy = includeAuth ? `,\n        "x-api-key": "${keyDisplay}"` : '';
    return {
      curl: `curl -X POST ${url} \\\n  -H "Content-Type: application/json"${authCurl} \\\n  -H "anthropic-version: 2023-06-01" \\\n  -d '${singleLineBody.replace(/'/g, "'\\''")}'`,
      javascript: `const response = await fetch("${url}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json"${authJs},\n    "anthropic-version": "2023-06-01"\n  },\n  body: JSON.stringify(${prettyIndented})\n});\n\nconst data = await response.json();\nconsole.log(data);`,
      python: `import requests\n\npayload = ${pythonPayload}\n\nres = requests.post(\n    "${url}",\n    headers={\n        "Content-Type": "application/json"${authPy},\n        "anthropic-version": "2023-06-01"\n    },\n    json=payload\n)\nprint(res.json())`,
    };
  }

  if (mode === 'gemini') {
    const url = `${origin}/v1/models/${modelSlug}:generateContent`;
    const authCurl = includeAuth ? ` \\\n  -H "x-goog-api-key: ${keyDisplay}"` : '';
    const authJs = includeAuth ? `,\n    "x-goog-api-key": "${keyDisplay}"` : '';
    const authPy = includeAuth ? `,\n        "x-goog-api-key": "${keyDisplay}"` : '';
    return {
      curl: `curl -X POST "${url}" \\\n  -H "Content-Type: application/json"${authCurl} \\\n  -d '${singleLineBody.replace(/'/g, "'\\''")}'`,
      javascript: `const response = await fetch("${url}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json"${authJs}\n  },\n  body: JSON.stringify(${prettyIndented})\n});\n\nconst data = await response.json();\nconsole.log(data);`,
      python: `import requests\n\npayload = ${pythonPayload}\n\nres = requests.post(\n    "${url}",\n    headers={\n        "Content-Type": "application/json"${authPy}\n    },\n    json=payload\n)\nprint(res.json())`,
    };
  }

  const url =
    mode === 'image'
      ? `${origin}/v1/images/generations`
      : mode === 'video'
      ? `${origin}/v1/videos/generations`
      : `${origin}/v1/chat/completions`;

  const authCurl = includeAuth ? ` \\\n  -H "Authorization: Bearer ${keyDisplay}"` : '';
  const authJs = includeAuth ? `,\n    "Authorization": "Bearer ${keyDisplay}"` : '';
  const authPy = includeAuth ? `,\n        "Authorization": "Bearer ${keyDisplay}"` : '';

  return {
    curl: `curl -X POST ${url} \\\n  -H "Content-Type: application/json"${authCurl} \\\n  -d '${singleLineBody.replace(/'/g, "'\\''")}'`,
    javascript: `const response = await fetch("${url}", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json"${authJs}\n  },\n  body: JSON.stringify(${prettyIndented})\n});\n\nconst data = await response.json();\nconsole.log(data);`,
    python: `import requests\n\npayload = ${pythonPayload}\n\nres = requests.post(\n    "${url}",\n    headers={\n        "Content-Type": "application/json"${authPy}\n    },\n    json=payload\n)\nprint(res.json())`,
  };
}
