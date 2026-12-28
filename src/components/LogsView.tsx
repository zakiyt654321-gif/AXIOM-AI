import { useState } from 'react';
import { RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { ApiProtocol, RequestLog } from '../types';
import { formatRelativeTime, formatTimestamp, formatTokens } from '../lib/format';

interface LogsViewProps {
  logs: RequestLog[];
  loading: boolean;
  search: string;
  protocolFilter: 'all' | ApiProtocol;
  statusFilter: 'all' | 'success' | 'error';
  onSearchChange: (value: string) => void;
  onProtocolFilterChange: (value: 'all' | ApiProtocol) => void;
  onStatusFilterChange: (value: 'all' | 'success' | 'error') => void;
  onRefresh: () => void;
  onClearLogs: () => Promise<void>;
}

const PROTOCOL_LABELS: Record<ApiProtocol, string> = {
  openai: 'OpenAI / DeepSeek',
  claude: 'Claude',
  gemini: 'Gemini REST',
  image: 'Image API',
  video: 'Video API',
  chat: 'Axiom Chat',
};

export function LogsView({
  logs,
  loading,
  search,
  protocolFilter,
  statusFilter,
  onSearchChange,
  onProtocolFilterChange,
  onStatusFilterChange,
  onRefresh,
  onClearLogs,
}: LogsViewProps) {
  const [selectedLog, setSelectedLog] = useState<RequestLog | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const avgLatency =
    logs.length > 0
      ? Math.round(logs.reduce((acc, l) => acc + l.latencyMs, 0) / logs.length)
      : 0;
  const successCount = logs.filter((l) => l.statusCode >= 200 && l.statusCode < 300).length;
  const totalTokens = logs.reduce((acc, l) => acc + (l.totalTokens || 0), 0);

  return (
    <div className="space-y-5">
      {/* Compact Metric Strip (flat single-elevation with vertical dividers) */}
      <section
        aria-label="Log summary metrics"
        className="bg-white border border-[#E4E7EC] rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E4E7EC]"
      >
        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Matching Requests</p>
          <p className="text-xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {logs.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Total Tokens</p>
          <p className="text-xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {formatTokens(totalTokens)}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Success Rate</p>
          <p className="text-xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {logs.length > 0 ? `${Math.round((successCount / logs.length) * 100)}%` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#64748B]">Average Latency</p>
          <p className="text-xl font-semibold text-[#0F172A] font-mono tabular-nums mt-1">
            {logs.length > 0 ? `${avgLatency} ms` : '—'}
          </p>
        </div>
      </section>

      {/* Filter Bar & Table */}
      <section
        aria-label="Request logs table"
        className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
      >
        <div className="p-4 border-b border-[#E4E7EC] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search model, prompt, or key..."
                aria-label="Search request logs"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[#F4F5F7] rounded-md">
              {(['all', 'openai', 'claude', 'gemini', 'image', 'video', 'chat'] as const).map((proto) => (
                <button
                  key={proto}
                  type="button"
                  onClick={() => onProtocolFilterChange(proto)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    protocolFilter === proto
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {proto === 'all'
                    ? 'All'
                    : proto === 'openai'
                      ? 'OpenAI'
                      : proto === 'claude'
                        ? 'Claude'
                        : proto === 'gemini'
                          ? 'Gemini'
                          : proto === 'image'
                            ? 'Image'
                            : proto === 'video'
                              ? 'Video'
                              : 'Chat'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-[#F4F5F7] rounded-md">
              {(['all', 'success', 'error'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => onStatusFilterChange(st)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {st === 'all' ? 'All Status' : st === 'success' ? '2xx OK' : 'Errors'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {logs.length > 0 &&
              (confirmClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearLogs();
                      setConfirmClear(false);
                      setSelectedLog(null);
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1.5 text-xs text-[#64748B] hover:text-[#0F172A]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#DC2626] rounded-md transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              ))}
          </div>
        </div>

        {loading && logs.length === 0 ? (
          <div className="divide-y divide-[#E4E7EC]">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="px-4 py-3.5 flex items-center gap-4 animate-pulse">
                <div className="h-3 w-16 bg-[#E4E7EC] rounded" />
                <div className="h-3 w-28 bg-[#E4E7EC] rounded" />
                <div className="h-3 flex-1 bg-[#F4F5F7] rounded" />
                <div className="h-3 w-14 bg-[#E4E7EC] rounded" />
              </div>
            ))}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-[#0F172A]">No request logs match your filters</p>
            <p className="text-xs text-[#64748B]">
              Send a message in Axiom Chat or execute a request in the API Playground to inspect full payloads here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#FAFAFB] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Model & Protocol</th>
                  <th className="py-2.5 px-3">Prompt Preview</th>
                  <th className="py-2.5 px-3 text-right">Tokens</th>
                  <th className="py-2.5 px-4 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] text-xs">
                {logs.map((log) => {
                  const statusColor =
                    log.statusCode >= 200 && log.statusCode < 300
                      ? 'text-[#16A34A]'
                      : log.statusCode >= 400 && log.statusCode < 500
                        ? 'text-[#D97706]'
                        : 'text-[#DC2626]';
                  return (
                    <tr
                      key={log.id}
                      className="hover:bg-[#FAFAFB] transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-[#64748B] tabular-nums whitespace-nowrap">
                        {formatTimestamp(log.createdAt)}
                      </td>
                      <td className={`py-3 px-3 font-mono font-semibold tabular-nums whitespace-nowrap ${statusColor}`}>
                        {log.statusCode} {log.statusCode < 300 ? 'OK' : 'ERR'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedLog(log)}
                          className="text-left group focus-visible:outline-none focus-visible:underline"
                        >
                          <span className="font-mono font-medium text-[#0F172A] group-hover:text-[#1D4ED8] block">
                            {log.modelSlug}
                          </span>
                          <span className="text-[11px] text-[#64748B]">
                            {PROTOCOL_LABELS[log.protocol] || log.protocol}
                            {log.apiKeyName ? ` · ${log.apiKeyName}` : ''} · {log.endpoint}
                          </span>
                        </button>
                      </td>
                      <td className="py-3 px-3 max-w-sm">
                        <button
                          type="button"
                          onClick={() => setSelectedLog(log)}
                          className="text-left text-[#334155] hover:text-[#0F172A] truncate block w-full"
                        >
                          {log.promptPreview || '(empty prompt)'}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-[#475569] tabular-nums whitespace-nowrap">
                        {log.totalTokens > 0 ? formatTokens(log.totalTokens) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#0F172A] tabular-nums whitespace-nowrap">
                        {log.latencyMs} ms
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Log Detail Slide-Over Drawer */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-40 bg-[#0F172A]/25 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Request log details for ${selectedLog.modelSlug}`}
        >
          <div className="w-full max-w-2xl bg-white h-full border-l border-[#E4E7EC] flex flex-col">
            <div className="px-6 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] font-mono truncate">
                  {selectedLog.endpoint}
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
                  {selectedLog.modelSlug} · {PROTOCOL_LABELS[selectedLog.protocol] || selectedLog.protocol} · HTTP {selectedLog.statusCode} · {selectedLog.latencyMs} ms · {selectedLog.totalTokens} tokens ·{' '}
                  {formatRelativeTime(selectedLog.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                aria-label="Close log details"
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {selectedLog.errorMessage && (
                <div className="px-4 py-3 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
                  {selectedLog.errorMessage}
                </div>
              )}

              {selectedLog.retrievedChunks.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[#0F172A]">
                    Retrieved RAG Context ({selectedLog.retrievedChunks.length})
                  </h4>
                  <div className="divide-y divide-[#E4E7EC] border border-[#E4E7EC] rounded-md">
                    {selectedLog.retrievedChunks.map((ch) => (
                      <div key={ch.chunkId} className="p-3 space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-[#0F172A]">
                            {ch.documentTitle} · Chunk #{ch.chunkIndex + 1}
                          </span>
                          <span className="font-mono text-[#1D4ED8] tabular-nums">
                            {Math.round(ch.score * 100)}%
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] leading-relaxed">{ch.content}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-[#0F172A]">Request Payload</h4>
                <pre className="p-3.5 text-xs font-mono bg-[#FAFAFB] border border-[#E4E7EC] rounded-md overflow-x-auto whitespace-pre-wrap break-words text-[#1E293B]">
                  <code>{selectedLog.requestPayload}</code>
                </pre>
              </div>

              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-[#0F172A]">Response Payload</h4>
                <pre className="p-3.5 text-xs font-mono bg-[#FAFAFB] border border-[#E4E7EC] rounded-md overflow-x-auto whitespace-pre-wrap break-words text-[#1E293B]">
                  <code>{selectedLog.responsePayload}</code>
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
