import { ArrowRight, KeyRound, Layers, Terminal } from 'lucide-react';
import type {
  ApiAccessMode,
  ApiProtocol,
  CustomModel,
  FlagshipModelTier,
  GatewayApiKey,
  UsageAnalytics,
} from '../types';
import type { ProtocolEndpointMode } from '../lib/format';
import { formatTokens } from '../lib/format';

interface DeveloperOverviewViewProps {
  analytics: UsageAnalytics | null;
  tiers: FlagshipModelTier[];
  models: CustomModel[];
  apiKeys: GatewayApiKey[];
  apiAccessMode: ApiAccessMode;
  onOpenProtocolDocs: (mode: ProtocolEndpointMode) => void;
  onGoToKeys: () => void;
  onGoToModels: () => void;
}

const PROTOCOL_META: Record<
  ApiProtocol,
  { label: string; route: string; barColor: string; docMode?: ProtocolEndpointMode }
> = {
  openai: {
    label: 'OpenAI / DeepSeek',
    route: 'POST /v1/chat/completions',
    barColor: 'bg-[#1D4ED8]',
    docMode: 'openai',
  },
  claude: {
    label: 'Anthropic Claude',
    route: 'POST /v1/messages',
    barColor: 'bg-[#0F172A]',
    docMode: 'claude',
  },
  gemini: {
    label: 'Gemini REST',
    route: 'POST /v1/models/:model:generateContent',
    barColor: 'bg-[#475569]',
    docMode: 'gemini',
  },
  image: {
    label: 'Free Image API',
    route: 'POST /v1/images/generations',
    barColor: 'bg-[#2563EB]',
    docMode: 'image',
  },
  video: {
    label: 'Free Video API',
    route: 'POST /v1/videos/generations',
    barColor: 'bg-[#0284C7]',
    docMode: 'video',
  },
  chat: {
    label: 'Axiom Chat UI',
    route: 'POST /api/chat/stream',
    barColor: 'bg-[#94A3B8]',
  },
};

export function DeveloperOverviewView({
  analytics,
  tiers,
  models,
  apiKeys,
  apiAccessMode,
  onOpenProtocolDocs,
  onGoToKeys,
  onGoToModels,
}: DeveloperOverviewViewProps) {
  const activeKeyCount = apiKeys.filter((k) => !k.revokedAt).length;
  const totalRequests = analytics?.totalRequests ?? 0;
  const maxProtocolRequests = Math.max(
    1,
    ...(analytics?.byProtocol.map((p) => p.requests) ?? [1])
  );

  const protocolRows: Array<{ protocol: ApiProtocol; requests: number; tokens: number }> = (
    ['openai', 'claude', 'gemini', 'image', 'video', 'chat'] as ApiProtocol[]
  ).map((protocol) => {
    const found = analytics?.byProtocol.find((p) => p.protocol === protocol);
    return {
      protocol,
      requests: found?.requests ?? 0,
      tokens: found?.tokens ?? 0,
    };
  });

  const policyLabel =
    apiAccessMode === 'open'
      ? 'Open · No API Key Required'
      : apiAccessMode === 'private-models-only'
      ? 'Private Models Only'
      : 'Strict Key Lock';

  return (
    <div className="space-y-6">
      {/* Primary KPI Strip */}
      <section
        aria-label="Platform usage metrics"
        className="bg-white border border-[#E4E7EC] rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E7EC]"
      >
        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Total API & Chat Requests</p>
          <p className="text-2xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {totalRequests.toLocaleString()}
          </p>
          <p className="text-xs text-[#64748B] mt-1 tabular-nums">
            {tiers.length} flagship · {models.length} custom models
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Total Token Throughput</p>
          <p className="text-2xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {formatTokens(analytics?.totalTokens ?? 0)}
          </p>
          <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
            {formatTokens(analytics?.totalInputTokens ?? 0)} in ·{' '}
            {formatTokens(analytics?.totalOutputTokens ?? 0)} out
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Average Latency</p>
          <p className="text-2xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {analytics && analytics.totalRequests > 0 ? `${analytics.avgLatencyMs} ms` : '—'}
          </p>
          <p className="text-xs text-[#64748B] mt-1">End-to-end gateway turnaround</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">API Access Policy</p>
          <p className="text-base font-semibold text-[#1D4ED8] mt-1.5 truncate">
            {policyLabel}
          </p>
          <p className="text-xs text-[#64748B] mt-1 tabular-nums">
            {activeKeyCount} optional {activeKeyCount === 1 ? 'key' : 'keys'} issued
          </p>
        </div>
      </section>

      {/* Multi-Protocol Drop-in Compatibility Strip */}
      <section
        aria-label="Supported API protocols"
        className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#E4E7EC] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">Drop-In Multi-Protocol Gateway</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Call chat, image, and video endpoints directly with zero keys in Open mode, or lock private models with optional <span className="font-mono">ax_live_</span> keys.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToKeys}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5" />
            API Access & Keys
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-[#E4E7EC]">
          {[
            {
              mode: 'openai' as ProtocolEndpointMode,
              title: 'OpenAI / DeepSeek',
              route: 'POST /v1/chat/completions',
              auth: apiAccessMode === 'key-required' ? 'Bearer key required' : 'Keyless in Open mode',
              summary: 'Supports axiom-local, SSE streaming, JSON mode, and reasoning.',
            },
            {
              mode: 'claude' as ProtocolEndpointMode,
              title: 'Anthropic Claude',
              route: 'POST /v1/messages',
              auth: apiAccessMode === 'key-required' ? 'x-api-key required' : 'Keyless in Open mode',
              summary: 'Structured thinking and text blocks with SSE events.',
            },
            {
              mode: 'gemini' as ProtocolEndpointMode,
              title: 'Gemini REST',
              route: 'POST /v1/models/:model:generateContent',
              auth: apiAccessMode === 'key-required' ? 'x-goog-api-key required' : 'Keyless in Open mode',
              summary: 'Contents/parts payloads with candidates and usage metadata.',
            },
            {
              mode: 'image' as ProtocolEndpointMode,
              title: 'Free Image API',
              route: 'POST /v1/images/generations',
              auth: apiAccessMode === 'key-required' ? 'Bearer key required' : '100% Free · Keyless',
              summary: 'Multi-style artwork & SceneBlueprint for instant PNG export.',
            },
            {
              mode: 'video' as ProtocolEndpointMode,
              title: 'Free Video API',
              route: 'POST /v1/videos/generations',
              auth: apiAccessMode === 'key-required' ? 'Bearer key required' : '100% Free · Keyless',
              summary: '30fps motion blueprint & poster for browser WebM clips.',
            },
          ].map((proto) => (
            <div key={proto.mode} className="p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#0F172A]">{proto.title}</h3>
                <p className="text-[11px] font-mono text-[#1D4ED8] break-all">{proto.route}</p>
                <p className="text-[11px] text-[#64748B]">{proto.auth}</p>
                <p className="text-xs text-[#475569] leading-relaxed pt-1">{proto.summary}</p>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => onOpenProtocolDocs(proto.mode)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] transition-colors"
                >
                  Open Playground
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Protocol Traffic Breakdown */}
        <section
          aria-label="Traffic by protocol"
          className="lg:col-span-5 bg-white border border-[#E4E7EC] rounded-lg"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC]">
            <h2 className="text-sm font-semibold text-[#0F172A]">Traffic by Protocol</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Distribution of requests and token volume across endpoints.
            </p>
          </div>
          <div className="p-5 space-y-4">
            {protocolRows.map((row) => {
              const meta = PROTOCOL_META[row.protocol];
              const pct = Math.max(
                row.requests > 0 ? 6 : 0,
                Math.round((row.requests / maxProtocolRequests) * 100)
              );
              return (
                <div key={row.protocol} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-[#0F172A]">{meta.label}</span>
                    <span className="font-mono text-[#475569] tabular-nums">
                      {row.requests} req · {formatTokens(row.tokens)} tok
                    </span>
                  </div>
                  <div className="h-2 bg-[#F4F5F7] rounded-sm overflow-hidden">
                    <div
                      className={`h-full ${meta.barColor} transition-all`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono text-[#64748B] truncate">{meta.route}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Per-Model Usage Table */}
        <section
          aria-label="Usage by model"
          className="lg:col-span-7 bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Usage by Model</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Flagship tiers and custom RAG models ranked by traffic.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onGoToModels}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap"
              >
                <Layers className="w-3.5 h-3.5" />
                Custom Models
              </button>
              <button
                type="button"
                onClick={() => onOpenProtocolDocs('openai')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap"
              >
                <Terminal className="w-3.5 h-3.5" />
                Test API
              </button>
            </div>
          </div>

          {!analytics || analytics.byModel.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#0F172A]">No model traffic recorded yet</p>
              <p className="text-xs text-[#64748B] mt-1">
                Send a message in Axiom Chat or execute a request in the API Playground.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E7EC] bg-[#FAFAFB] text-xs font-medium text-[#64748B]">
                    <th className="py-2.5 px-5">Model Slug</th>
                    <th className="py-2.5 px-3 text-right">Requests</th>
                    <th className="py-2.5 px-3 text-right">Tokens</th>
                    <th className="py-2.5 px-5 text-right">Avg Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] text-xs">
                  {analytics.byModel.map((row) => {
                    const isFlagship = tiers.some((t) => t.slug === row.modelSlug);
                    return (
                      <tr key={row.modelSlug} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3 px-5">
                          <span className="font-mono font-medium text-[#0F172A]">
                            {row.modelSlug}
                          </span>
                          <span className="text-[#64748B] ml-2">
                            {isFlagship ? 'Flagship' : 'Custom RAG'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#0F172A] tabular-nums">
                          {row.requests}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#475569] tabular-nums">
                          {formatTokens(row.tokens)}
                        </td>
                        <td className="py-3 px-5 text-right font-mono text-[#0F172A] tabular-nums whitespace-nowrap">
                          {row.avgLatencyMs} ms
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
