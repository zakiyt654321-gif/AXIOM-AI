import { useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  KeyRound,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  ApiAccessMode,
  CreatedGatewayApiKey,
  CustomModel,
  FlagshipModelTier,
  GatewayApiKey,
} from '../types';
import { formatRelativeTime, formatTokens } from '../lib/format';

interface ApiKeysViewProps {
  apiKeys: GatewayApiKey[];
  tiers: FlagshipModelTier[];
  models: CustomModel[];
  apiAccessMode: ApiAccessMode;
  onApiAccessModeChange: (mode: ApiAccessMode) => void;
  newlyCreatedKey: CreatedGatewayApiKey | null;
  onDismissNewKey: () => void;
  onCreateKey: (name: string, allowedModelSlugs: string[] | null) => Promise<void>;
  onRevokeKey: (id: string) => Promise<void>;
  onDeleteKey: (id: string) => Promise<void>;
  onUseKeyInTester: (rawKey: string) => void;
}

export function ApiKeysView({
  apiKeys,
  tiers,
  models,
  apiAccessMode,
  onApiAccessModeChange,
  newlyCreatedKey,
  onDismissNewKey,
  onCreateKey,
  onRevokeKey,
  onDeleteKey,
  onUseKeyInTester,
}: ApiKeysViewProps) {
  const [name, setName] = useState('');
  const [scopeMode, setScopeMode] = useState<'all' | 'selected'>('all');
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleSlug = (slug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!name.trim()) {
      setErrorMsg('Enter a descriptive label for this API key.');
      return;
    }
    if (scopeMode === 'selected' && selectedSlugs.length === 0) {
      setErrorMsg('Select at least one allowed model slug or switch scope to All Models.');
      return;
    }

    setCreating(true);
    try {
      await onCreateKey(name.trim(), scopeMode === 'selected' ? selectedSlugs : null);
      setName('');
      setScopeMode('all');
      setSelectedSlugs([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyKey = async () => {
    if (!newlyCreatedKey) return;
    try {
      await navigator.clipboard.writeText(newlyCreatedKey.rawKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in some sandboxed contexts; user can still select text directly
    }
  };

  const scopeChoices = [
    ...tiers.map((t) => ({ slug: t.slug, group: 'Flagship' })),
    ...models.map((m) => ({ slug: m.slug, group: 'Custom' })),
  ];

  return (
    <div className="space-y-6">
      {/* Switchable API Access Policy Banner */}
      <section
        aria-label="API access policy"
        className="bg-white border border-[#E4E7EC] rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              API Keys Are Optional by Default
            </h2>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Everything in Axiom is free. Keep API Access on <strong>Open (No Key)</strong> to call chat, image, and video endpoints with zero headers, or switch to <strong>Private Models Only</strong> to lock only private custom RAG models.
          </p>
        </div>

        <div
          role="group"
          aria-label="API key requirement mode"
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

      {/* One-time Key Reveal Banner */}
      {newlyCreatedKey && (
        <div
          role="status"
          className="bg-white border border-[#1D4ED8] rounded-lg p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Axiom API key created — copy it now
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                For security, Axiom stores only a SHA-256 hash of this token. You will not be able to reveal it again after closing this banner.
              </p>
            </div>
            <button
              type="button"
              onClick={onDismissNewKey}
              className="text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
            >
              Dismiss
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="newly-created-api-key"
              className="flex-1 min-w-[260px] px-3.5 py-2.5 text-xs font-mono bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-[#0F172A] select-all overflow-x-auto"
            >
              {newlyCreatedKey.rawKey}
            </code>
            <button
              type="button"
              onClick={handleCopyKey}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Key'}
            </button>
            <button
              type="button"
              onClick={() => onUseKeyInTester(newlyCreatedKey.rawKey)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Terminal className="w-3.5 h-3.5" />
              Use in API Playground
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Create Key Form */}
        <section
          aria-label="Create Axiom API key"
          className="lg:col-span-4 bg-white border border-[#E4E7EC] rounded-lg"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC]">
            <h2 className="text-sm font-semibold text-[#0F172A]">Mint API Key</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Works across OpenAI/DeepSeek (<span className="font-mono">Bearer</span>), Claude (<span className="font-mono">x-api-key</span>), and Gemini (<span className="font-mono">x-goog-api-key</span>).
            </p>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
              >
                {errorMsg}
              </div>
            )}

            <div>
              <label htmlFor="api-key-name" className="block text-xs font-medium text-[#334155] mb-1">
                Key Label
              </label>
              <input
                id="api-key-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Production Backend Worker"
                className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#334155]">Model Access Scope</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4F5F7] rounded-md">
                <button
                  type="button"
                  onClick={() => setScopeMode('all')}
                  className={`py-1.5 text-xs font-medium rounded transition-colors ${
                    scopeMode === 'all'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  All Models
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode('selected')}
                  className={`py-1.5 text-xs font-medium rounded transition-colors ${
                    scopeMode === 'selected'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Specific Slugs
                </button>
              </div>

              {scopeMode === 'selected' && (
                <div className="border border-[#E4E7EC] rounded-md divide-y divide-[#E4E7EC] max-h-48 overflow-y-auto">
                  {scopeChoices.map((choice) => (
                    <label
                      key={choice.slug}
                      className="flex items-center justify-between gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-[#FAFAFB]"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={selectedSlugs.includes(choice.slug)}
                          onChange={() => toggleSlug(choice.slug)}
                          className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D4ED8]"
                        />
                        <span className="font-mono text-[#0F172A] truncate">{choice.slug}</span>
                      </span>
                      <span className="text-[11px] text-[#64748B] shrink-0">{choice.group}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              {creating ? 'Generating...' : 'Create API Key'}
            </button>
          </form>
        </section>

        {/* Right: Existing Keys Table */}
        <section
          aria-label="Issued Axiom API keys"
          className="lg:col-span-8 bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Issued API Keys</h2>
              <p className="text-xs text-[#64748B] tabular-nums">
                {apiKeys.filter((k) => !k.revokedAt).length} active · {apiKeys.length} total
              </p>
            </div>
          </div>

          {apiKeys.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-[#0F172A]">No API keys issued yet</p>
              <p className="text-xs text-[#64748B]">
                Create your first <span className="font-mono">ax_live_</span> key on the left to authenticate calls to{' '}
                <span className="font-mono">/v1/chat/completions</span>,{' '}
                <span className="font-mono">/v1/messages</span>, and{' '}
                <span className="font-mono">/v1/models/:model:generateContent</span>.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E7EC] bg-[#FAFAFB] text-xs font-medium text-[#64748B]">
                    <th className="py-2.5 px-4">Label & Prefix</th>
                    <th className="py-2.5 px-3">Scope</th>
                    <th className="py-2.5 px-3 text-right">Requests</th>
                    <th className="py-2.5 px-3 text-right">Tokens</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E7EC] text-sm">
                  {apiKeys.map((key) => {
                    const isRevoked = Boolean(key.revokedAt);
                    return (
                      <tr key={key.id} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-medium text-[#0F172A]">{key.name}</p>
                          <p className="text-xs font-mono text-[#64748B] mt-0.5">
                            {key.keyPrefix} · Last used {formatRelativeTime(key.lastUsedAt)}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-xs text-[#475569]">
                          {key.allowedModelSlugs
                            ? key.allowedModelSlugs.join(', ')
                            : 'All models'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-[#0F172A] tabular-nums">
                          {key.requestCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-[#475569] tabular-nums">
                          {formatTokens(key.totalTokens)}
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          {isRevoked ? (
                            <span className="font-medium text-[#DC2626]">Revoked</span>
                          ) : (
                            <span className="font-medium text-[#16A34A]">Active</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {!isRevoked && (
                              <button
                                type="button"
                                onClick={() => onRevokeKey(key.id)}
                                aria-label={`Revoke ${key.name}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#B45309] border border-[#E4E7EC] hover:bg-[#FFFBEB] rounded transition-colors"
                              >
                                <Ban className="w-3 h-3" />
                                Revoke
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteKey(key.id)}
                              aria-label={`Delete ${key.name}`}
                              className="p-1.5 text-[#64748B] hover:text-[#DC2626] rounded transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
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
