import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Play, RotateCcw, Shield } from 'lucide-react';
import type {
  ApiAccessMode,
  CustomModel,
  FlagshipModelTier,
  GatewayApiKey,
  SceneBlueprint,
} from '../types';
import { buildProtocolSnippets, type ProtocolEndpointMode } from '../lib/format';
import { renderBlueprintToPngDataUrlAsync } from '../lib/canvasMediaRenderer';

interface ApiDocsPlaygroundViewProps {
  tiers: FlagshipModelTier[];
  models: CustomModel[];
  apiKeys: GatewayApiKey[];
  apiAccessMode: ApiAccessMode;
  onApiAccessModeChange: (mode: ApiAccessMode) => void;
  initialProtocol: ProtocolEndpointMode;
  initialModelSlug: string;
  apiKeyDraft: string;
  onApiKeyDraftChange: (value: string) => void;
  onGoToKeys: () => void;
  onRequestCompleted: () => void;
}

const PROTOCOL_TABS: Array<{
  id: ProtocolEndpointMode;
  label: string;
  method: 'POST' | 'GET';
  pathTemplate: string;
  authHeader: string;
  note: string;
}> = [
  {
    id: 'openai',
    label: 'OpenAI / DeepSeek',
    method: 'POST',
    pathTemplate: '/v1/chat/completions',
    authHeader: 'Authorization: Bearer <key>',
    note: 'Drop-in OpenAI & DeepSeek wire format. Includes reasoning_content when reasoning models run and supports stream: true.',
  },
  {
    id: 'claude',
    label: 'Anthropic Claude',
    method: 'POST',
    pathTemplate: '/v1/messages',
    authHeader: 'x-api-key: <key>',
    note: 'Anthropic Messages API format. Returns structured thinking and text content blocks with usage token counts.',
  },
  {
    id: 'gemini',
    label: 'Gemini REST',
    method: 'POST',
    pathTemplate: '/v1/models/{model}:generateContent',
    authHeader: 'x-goog-api-key: <key>',
    note: 'Gemini REST generateContent format. Accepts contents/parts and returns candidates with thought parts and usageMetadata.',
  },
  {
    id: 'image',
    label: 'Free Image API',
    method: 'POST',
    pathTemplate: '/v1/images/generations',
    authHeader: 'Optional Bearer key',
    note: 'OpenAI-compatible free image generator. Returns base64 SVG artwork and a full SceneBlueprint ready for high-res PNG export.',
  },
  {
    id: 'video',
    label: 'Free Video API',
    method: 'POST',
    pathTemplate: '/v1/videos/generations',
    authHeader: 'Optional Bearer key',
    note: 'Free animated video blueprint endpoint. Returns poster artwork, 30fps motion blueprint, and duration metadata for WebM rendering.',
  },
  {
    id: 'list-models',
    label: 'List Models',
    method: 'GET',
    pathTemplate: '/v1/models',
    authHeader: 'Optional Bearer key',
    note: 'Lists built-in Axiom flagship tiers, free image/video models, and custom models.',
  },
];

function buildDefaultPayload(mode: ProtocolEndpointMode, modelSlug: string): string {
  if (mode === 'openai') {
    return JSON.stringify(
      {
        model: modelSlug,
        messages: [
          {
            role: 'user',
            content: 'Calculate (18 * 24) + 128 and explain the result in one sentence.',
          },
        ],
        stream: false,
      },
      null,
      2
    );
  }
  if (mode === 'claude') {
    return JSON.stringify(
      {
        model: modelSlug,
        max_tokens: 512,
        messages: [
          {
            role: 'user',
            content: 'Explain why idempotency keys matter for payment APIs in two concise bullet points.',
          },
        ],
      },
      null,
      2
    );
  }
  if (mode === 'gemini') {
    return JSON.stringify(
      {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Give a concise 2-sentence explanation of hybrid vector + lexical search for RAG.',
              },
            ],
          },
        ],
      },
      null,
      2
    );
  }
  if (mode === 'image') {
    return JSON.stringify(
      {
        prompt: 'A steaming ceramic coffee mug beside an open book on a warm wooden desk',
        style: 'editorial',
        aspect_ratio: '16:9',
        engine: 'cloud',
      },
      null,
      2
    );
  }
  if (mode === 'video') {
    return JSON.stringify(
      {
        prompt: 'A fierce crimson dragon soaring over a moonlit medieval castle with glowing embers',
        style: 'editorial',
        aspect_ratio: '16:9',
        duration_sec: 5,
        engine: 'cloud',
      },
      null,
      2
    );
  }
  return '';
}

export function ApiDocsPlaygroundView({
  tiers,
  models,
  apiKeys,
  apiAccessMode,
  onApiAccessModeChange,
  initialProtocol,
  initialModelSlug,
  apiKeyDraft,
  onApiKeyDraftChange,
  onGoToKeys,
  onRequestCompleted,
}: ApiDocsPlaygroundViewProps) {
  const [mode, setMode] = useState<ProtocolEndpointMode>(initialProtocol);
  const [selectedSlug, setSelectedSlug] = useState<string>(
    initialModelSlug || tiers[0]?.slug || models[0]?.slug || 'axiom-local'
  );
  const [payloadJson, setPayloadJson] = useState<string>(() =>
    buildDefaultPayload(initialProtocol, initialModelSlug || tiers[0]?.slug || 'axiom-local')
  );
  const [snippetTab, setSnippetTab] = useState<'curl' | 'javascript' | 'python'>('curl');
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedResponse, setCopiedResponse] = useState(false);

  const [sending, setSending] = useState(false);
  const [responseState, setResponseState] = useState<{
    status: number;
    latencyMs: number;
    body: string;
    previewPngUrl?: string;
  } | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialProtocol);
    setPayloadJson(buildDefaultPayload(initialProtocol, selectedSlug));
  }, [initialProtocol]);

  useEffect(() => {
    if (initialModelSlug) {
      setSelectedSlug(initialModelSlug);
      setPayloadJson(buildDefaultPayload(mode, initialModelSlug));
    }
  }, [initialModelSlug]);

  const activeSpec = PROTOCOL_TABS.find((t) => t.id === mode) ?? PROTOCOL_TABS[0];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const activeKeyCount = apiKeys.filter((k) => !k.revokedAt).length;
  const selectedCustomModel = models.find((m) => m.slug === selectedSlug);
  const keyRequiredForCurrentTarget =
    apiAccessMode === 'key-required' ||
    (apiAccessMode === 'private-models-only' &&
      (mode === 'openai' || mode === 'claude' || mode === 'gemini') &&
      Boolean(selectedCustomModel?.requireApiKey));

  const resolvedEndpointUrl =
    mode === 'openai'
      ? '/v1/chat/completions'
      : mode === 'claude'
        ? '/v1/messages'
        : mode === 'gemini'
          ? `/v1/models/${encodeURIComponent(selectedSlug)}:generateContent`
          : mode === 'image'
            ? '/v1/images/generations'
            : mode === 'video'
              ? '/v1/videos/generations'
              : '/v1/models';

  const handleModeChange = (nextMode: ProtocolEndpointMode) => {
    setMode(nextMode);
    setPayloadJson(buildDefaultPayload(nextMode, selectedSlug));
    setClientError(null);
  };

  const handleModelChange = (nextSlug: string) => {
    setSelectedSlug(nextSlug);
    if (mode === 'openai' || mode === 'claude') {
      try {
        const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
        parsed.model = nextSlug;
        setPayloadJson(JSON.stringify(parsed, null, 2));
      } catch {
        setPayloadJson(buildDefaultPayload(mode, nextSlug));
      }
    }
  };

  const snippets = useMemo(
    () =>
      buildProtocolSnippets({
        origin,
        mode,
        modelSlug: selectedSlug,
        apiKey: apiKeyDraft,
        payloadJson: payloadJson || '{}',
        keyRequired: keyRequiredForCurrentTarget,
      }),
    [origin, mode, selectedSlug, apiKeyDraft, payloadJson, keyRequiredForCurrentTarget]
  );

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(snippets[snippetTab]);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyResponse = async () => {
    if (!responseState) return;
    try {
      await navigator.clipboard.writeText(responseState.body);
      setCopiedResponse(true);
      setTimeout(() => setCopiedResponse(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setClientError(null);

    const headers: Record<string, string> = {};
    const trimmedKey = apiKeyDraft.trim();

    if (mode === 'claude') {
      headers['anthropic-version'] = '2023-06-01';
      if (trimmedKey) headers['x-api-key'] = trimmedKey;
    } else if (mode === 'gemini') {
      if (trimmedKey) headers['x-goog-api-key'] = trimmedKey;
    } else {
      if (trimmedKey) headers['Authorization'] = `Bearer ${trimmedKey}`;
    }

    let bodyToSend: string | undefined;
    if (mode !== 'list-models') {
      try {
        const parsed = JSON.parse(payloadJson);
        bodyToSend = JSON.stringify(parsed);
        headers['Content-Type'] = 'application/json';
      } catch {
        setClientError('Request JSON body contains a syntax error. Fix it before sending.');
        return;
      }
    }

    setSending(true);
    const started = performance.now();
    try {
      const res = await fetch(resolvedEndpointUrl, {
        method: activeSpec.method,
        headers,
        body: bodyToSend,
      });
      const latencyMs = Math.round(performance.now() - started);
      const rawText = await res.text();
      let formattedBody = rawText;
      let previewPngUrl: string | undefined;
      try {
        const parsedRes = JSON.parse(rawText) as {
          blueprint?: SceneBlueprint;
          data?: Array<{ blueprint?: SceneBlueprint }>;
        };
        formattedBody = JSON.stringify(parsedRes, null, 2);
        const bp = parsedRes.blueprint || parsedRes.data?.[0]?.blueprint;
        if (res.ok && bp && bp.palette && bp.aspectRatio) {
          previewPngUrl = await renderBlueprintToPngDataUrlAsync(bp);
        }
      } catch {
        // Keep raw SSE or plain text output
      }
      setResponseState({
        status: res.status,
        latencyMs,
        body: formattedBody,
        previewPngUrl,
      });
      onRequestCompleted();
    } catch (err) {
      setClientError(err instanceof Error ? err.message : 'Network request failed.');
    } finally {
      setSending(false);
    }
  };

  const showModelSelector = mode === 'openai' || mode === 'claude' || mode === 'gemini';

  return (
    <div className="space-y-5">
      {/* Switchable API Access Policy Card */}
      <section
        aria-label="API access policy"
        className="bg-white border border-[#E4E7EC] rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <h2 className="text-sm font-semibold text-[#0F172A]">Axiom API Access Policy</h2>
          </div>
          <p className="text-xs text-[#64748B]">
            {apiAccessMode === 'open'
              ? 'Open (No Key): Call chat, image, and video endpoints directly with zero API keys.'
              : apiAccessMode === 'private-models-only'
              ? 'Private Models Only: Built-in chat, image, and video APIs are keyless; private custom models require an ax_live_ key.'
              : 'Strict Key Lock: Every /v1/* endpoint requires a valid Axiom API key.'}
          </p>
        </div>

        <div
          role="group"
          aria-label="Select API access policy"
          className="inline-flex flex-wrap items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
        >
          {(
            [
              { id: 'open', label: 'Open (No Key)' },
              { id: 'private-models-only', label: 'Private Models Only' },
              { id: 'key-required', label: 'Strict Key Lock' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onApiAccessModeChange(opt.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                apiAccessMode === opt.id
                  ? 'bg-white text-[#1D4ED8] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>
      {/* Protocol Selector & Spec Header */}
      <section
        aria-label="API protocol specification"
        className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="API protocol format"
          className="flex flex-wrap items-center border-b border-[#E4E7EC] bg-[#FAFAFB] px-3 pt-2 gap-1"
        >
          {PROTOCOL_TABS.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleModeChange(tab.id)}
                className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-md'
                    : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="font-semibold text-[#1D4ED8]">{activeSpec.method}</span>
              <span className="text-[#0F172A] break-all">{resolvedEndpointUrl}</span>
              <span className="text-[#94A3B8]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#64748B]">
                {keyRequiredForCurrentTarget ? activeSpec.authHeader : 'Keyless enabled (no auth header required)'}
              </span>
            </div>
            <p className="text-xs text-[#475569]">{activeSpec.note}</p>
          </div>
        </div>
      </section>

      {/* Main Split Playground */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Request Builder */}
        <section
          aria-label="Live API request builder"
          className="xl:col-span-6 bg-white border border-[#E4E7EC] rounded-lg"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Interactive Request</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Sends a real HTTP request to your local Axiom server and records it in Request Logs.
              </p>
            </div>
            {mode !== 'list-models' && (
              <button
                type="button"
                onClick={() => setPayloadJson(buildDefaultPayload(mode, selectedSlug))}
                className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#0F172A] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Reset JSON
              </button>
            )}
          </div>

          <form onSubmit={handleSendRequest} className="p-5 space-y-4">
            {clientError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
              >
                {clientError}
              </div>
            )}

            {showModelSelector && (
              <div>
                <label
                  htmlFor="playground-model-select"
                  className="block text-xs font-medium text-[#334155] mb-1.5"
                >
                  Target Model
                </label>
                <select
                  id="playground-model-select"
                  value={selectedSlug}
                  onChange={(e) => handleModelChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                >
                  <optgroup label="Axiom Flagship Tiers">
                    {tiers.map((tier) => (
                      <option key={tier.slug} value={tier.slug}>
                        {tier.slug} — {tier.name}
                      </option>
                    ))}
                  </optgroup>
                  {models.length > 0 && (
                    <optgroup label="Custom Models (RAG & Personas)">
                      {models.map((m) => (
                        <option key={m.id} value={m.slug}>
                          {m.slug} — {m.name}{m.requireApiKey ? ' (Private)' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="playground-api-key"
                  className="text-xs font-medium text-[#334155]"
                >
                  Axiom API Key {keyRequiredForCurrentTarget ? '(Required)' : '(Optional — Keyless Enabled)'}
                </label>
                <button
                  type="button"
                  onClick={onGoToKeys}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                >
                  <KeyRound className="w-3 h-3" />
                  {activeKeyCount === 0 ? 'Optional: Mint key' : 'Manage keys'}
                </button>
              </div>
              <input
                id="playground-api-key"
                type="text"
                value={apiKeyDraft}
                onChange={(e) => onApiKeyDraftChange(e.target.value)}
                placeholder={
                  keyRequiredForCurrentTarget
                    ? 'ax_live_... (required by current policy)'
                    : 'Leave blank — no API key needed in Open mode'
                }
                className="w-full px-3 py-2 text-xs font-mono bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                {keyRequiredForCurrentTarget
                  ? `Key required by current policy. Sent via ${activeSpec.authHeader.split(':')[0]}.`
                  : 'No API key required — click Send immediately for a keyless HTTP 200 response.'}
              </p>
            </div>

            {mode !== 'list-models' && (
              <div>
                <label
                  htmlFor="playground-json-body"
                  className="block text-xs font-medium text-[#334155] mb-1.5"
                >
                  Request JSON Payload
                </label>
                <textarea
                  id="playground-json-body"
                  rows={11}
                  value={payloadJson}
                  onChange={(e) => setPayloadJson(e.target.value)}
                  spellCheck={false}
                  className="w-full px-3.5 py-2.5 text-xs font-mono leading-relaxed bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
            >
              <Play className="w-4 h-4" />
              {sending ? 'Sending Request...' : `Send ${activeSpec.method} Request`}
            </button>
          </form>
        </section>

        {/* Right: Live Response + Code Snippets */}
        <div className="xl:col-span-6 space-y-6">
          {/* Live Response Card */}
          <section
            aria-label="Live API response"
            className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E4E7EC] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <h2 className="text-sm font-semibold text-[#0F172A]">Response</h2>
                {responseState && (
                  <>
                    <span
                      data-testid="api-response-status"
                      className={`font-mono font-semibold tabular-nums ${
                        responseState.status >= 200 && responseState.status < 300
                          ? 'text-[#16A34A]'
                          : responseState.status >= 400 && responseState.status < 500
                            ? 'text-[#D97706]'
                            : 'text-[#DC2626]'
                      }`}
                    >
                      HTTP {responseState.status}
                    </span>
                    <span className="text-[#94A3B8]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-[#64748B] tabular-nums">
                      {responseState.latencyMs} ms
                    </span>
                  </>
                )}
              </div>
              {responseState && (
                <button
                  type="button"
                  onClick={handleCopyResponse}
                  className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#0F172A]"
                >
                  {copiedResponse ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedResponse ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>

            {responseState ? (
              <div>
                {responseState.previewPngUrl && (
                  <div className="p-4 border-b border-[#E4E7EC] bg-white">
                    <img
                      src={responseState.previewPngUrl}
                      alt="Generated API media preview"
                      className="w-full h-auto max-h-72 object-contain rounded border border-[#E4E7EC]"
                    />
                  </div>
                )}
                <pre
                  data-testid="api-response-body"
                  className="p-4 text-xs font-mono leading-relaxed text-[#0F172A] bg-[#FAFAFB] max-h-[340px] overflow-y-auto whitespace-pre-wrap break-words"
                >
                  <code>{responseState.body}</code>
                </pre>
              </div>
            ) : (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-[#0F172A]">Ready to send request</p>
                <p className="text-xs text-[#64748B] mt-1">
                  {keyRequiredForCurrentTarget
                    ? 'Paste an ax_live_ key and click Send to inspect the exact protocol payload.'
                    : 'Click Send right away — no API key is required in Open mode.'}
                </p>
              </div>
            )}
          </section>

          {/* Code Snippets */}
          <section
            aria-label="Client code snippets"
            className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#E4E7EC] bg-[#FAFAFB] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(['curl', 'javascript', 'python'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSnippetTab(lang)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                      snippetTab === lang
                        ? 'bg-white text-[#0F172A] border border-[#E4E7EC]'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {lang === 'curl' ? 'cURL' : lang === 'javascript' ? 'JavaScript' : 'Python'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#334155] hover:text-[#0F172A] rounded transition-colors"
              >
                {copiedSnippet ? (
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedSnippet ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-4 text-xs font-mono leading-relaxed text-[#1E293B] bg-white overflow-x-auto whitespace-pre-wrap break-words">
              <code>{snippets[snippetTab]}</code>
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
}
