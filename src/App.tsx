import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Code2,
  KeyRound,
  Layers,
  Menu,
  X,
} from 'lucide-react';
import type {
  ApiAccessMode,
  ApiProtocol,
  AppSurface,
  ChatMessageMedia,
  CreatedGatewayApiKey,
  CustomModel,
  CustomModelInput,
  DeveloperTab,
  EngineMode,
  FlagshipModelTier,
  GatewayApiKey,
  GatewaySettings,
  KnowledgeDocument,
  RequestLog,
  UsageAnalytics,
} from './types';
import {
  clearRequestLogsApi,
  createApiKeyApi,
  createModelApi,
  deleteApiKeyApi,
  deleteDocumentApi,
  deleteModelApi,
  fetchAnalytics,
  fetchApiKeys,
  fetchDocuments,
  fetchGatewaySettings,
  fetchModels,
  fetchRequestLogs,
  fetchTiers,
  revokeApiKeyApi,
  updateGatewaySettingsApi,
  updateModelApi,
} from './lib/api';
import type { ProtocolEndpointMode } from './lib/format';
import { ChatWorkspace } from './components/ChatWorkspace';
import { PlaygroundView } from './components/PlaygroundView';
import { BuildModeView } from './components/BuildModeView';
import { MediaStudioView } from './components/MediaStudioView';
import { DeveloperOverviewView } from './components/DeveloperOverviewView';
import { ApiDocsPlaygroundView } from './components/ApiDocsPlaygroundView';
import { ModelsView } from './components/ModelsView';
import { KnowledgeView } from './components/KnowledgeView';
import { ApiKeysView } from './components/ApiKeysView';
import { LogsView } from './components/LogsView';

const DEVELOPER_NAV: Array<{
  id: DeveloperTab;
  label: string;
  description: string;
  icon: typeof BarChart3;
}> = [
  {
    id: 'overview',
    label: 'Overview & Usage',
    description: 'Token throughput, latency, and protocol breakdown across your Axiom workspace.',
    icon: BarChart3,
  },
  {
    id: 'api-docs',
    label: 'API Docs & Playground',
    description: 'Keyless-first multi-protocol tester and SDK snippets for OpenAI, Claude, Gemini REST, and Free Image & Video APIs.',
    icon: Code2,
  },
  {
    id: 'models',
    label: 'Custom Models',
    description: 'Create custom personas with system prompts, reasoning depth, and attached RAG documents.',
    icon: Layers,
  },
  {
    id: 'knowledge',
    label: 'Knowledge Base',
    description: 'Upload or paste domain documents for hybrid vector + lexical retrieval grounding.',
    icon: BookOpen,
  },
  {
    id: 'keys',
    label: 'API Keys',
    description: 'Optional access keys & workspace API Access Policy switches (Open by default).',
    icon: KeyRound,
  },
  {
    id: 'logs',
    label: 'Request Logs',
    description: 'Inspect live requests, token counts, retrieved RAG chunks, and wire payloads.',
    icon: Activity,
  },
];

export default function App() {
  const [surface, setSurface] = useState<AppSurface>('chat');
  const [devTab, setDevTab] = useState<DeveloperTab>('overview');
  const [devMobileNavOpen, setDevMobileNavOpen] = useState(false);

  const [tiers, setTiers] = useState<FlagshipModelTier[]>([]);
  const [models, setModels] = useState<CustomModel[]>([]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [apiKeys, setApiKeys] = useState<GatewayApiKey[]>([]);
  const [analytics, setAnalytics] = useState<UsageAnalytics | null>(null);
  const [logs, setLogs] = useState<RequestLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [gatewaySettings, setGatewaySettings] = useState<GatewaySettings>({
    apiAccessMode: 'open',
    defaultEngineMode: 'cloud',
    updatedAt: '',
  });
  const [engineMode, setEngineMode] = useState<EngineMode>('cloud');
  const [mediaStudioDraft, setMediaStudioDraft] = useState<ChatMessageMedia | null>(null);

  // Models editor state
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [isCreatingModel, setIsCreatingModel] = useState(false);

  // Chat & Build handoff state
  const [preferredChatModelSlug, setPreferredChatModelSlug] = useState<string | null>(null);
  const [buildPromptSeed, setBuildPromptSeed] = useState<string | null>(null);

  // API Docs & Playground state
  const [apiDocsProtocol, setApiDocsProtocol] = useState<ProtocolEndpointMode>('openai');
  const [apiDocsModelSlug, setApiDocsModelSlug] = useState<string>('axiom-local');
  const [apiKeyDraft, setApiKeyDraft] = useState<string>('');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<CreatedGatewayApiKey | null>(null);

  // Logs filter state
  const [logSearch, setLogSearch] = useState('');
  const [logProtocolFilter, setLogProtocolFilter] = useState<'all' | ApiProtocol>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'success' | 'error'>('all');

  // Toast notification
  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadCoreData = useCallback(async () => {
    const [nextTiers, nextModels, nextDocs, nextKeys, nextAnalytics, nextSettings] = await Promise.all([
      fetchTiers(),
      fetchModels(),
      fetchDocuments(),
      fetchApiKeys(),
      fetchAnalytics(),
      fetchGatewaySettings(),
    ]);
    setTiers(nextTiers);
    setModels(nextModels);
    setDocuments(nextDocs);
    setApiKeys(nextKeys);
    setAnalytics(nextAnalytics);
    setGatewaySettings(nextSettings);
    setEngineMode(nextSettings.defaultEngineMode);
    setSelectedModelId((prev) =>
      prev && nextModels.some((m) => m.id === prev) ? prev : nextModels[0]?.id ?? null
    );
  }, []);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const nextLogs = await fetchRequestLogs({
        search: logSearch,
        protocol: logProtocolFilter,
        status: logStatusFilter,
      });
      setLogs(nextLogs);
    } catch {
      // Ignore transient log fetch failure
    } finally {
      setLogsLoading(false);
    }
  }, [logSearch, logProtocolFilter, logStatusFilter]);

  useEffect(() => {
    loadCoreData().catch(() => {});
  }, [loadCoreData]);

  useEffect(() => {
    if (surface === 'developer' && devTab === 'logs') {
      loadLogs();
    }
  }, [surface, devTab, loadLogs]);

  const handleActivityRecorded = useCallback(() => {
    fetchAnalytics()
      .then(setAnalytics)
      .catch(() => {});
    fetchApiKeys()
      .then(setApiKeys)
      .catch(() => {});
    if (surface === 'developer' && devTab === 'logs') {
      loadLogs();
    }
  }, [surface, devTab, loadLogs]);

  const handleSaveModel = async (
    input: CustomModelInput,
    existingId: string | null
  ): Promise<CustomModel> => {
    const saved = existingId
      ? await updateModelApi(existingId, input)
      : await createModelApi(input);
    const [nextModels, nextDocs] = await Promise.all([fetchModels(), fetchDocuments()]);
    setModels(nextModels);
    setDocuments(nextDocs);
    setSelectedModelId(saved.id);
    setIsCreatingModel(false);
    notify(existingId ? `Updated "${saved.name}".` : `Created custom model "${saved.slug}".`);
    return saved;
  };

  const handleDeleteModel = async (id: string) => {
    await deleteModelApi(id);
    const [nextModels, nextDocs] = await Promise.all([fetchModels(), fetchDocuments()]);
    setModels(nextModels);
    setDocuments(nextDocs);
    setSelectedModelId(nextModels[0]?.id ?? null);
    setIsCreatingModel(false);
    notify('Custom model deleted.');
  };

  const handleDocumentsChanged = async () => {
    const [nextDocs, nextModels] = await Promise.all([fetchDocuments(), fetchModels()]);
    setDocuments(nextDocs);
    setModels(nextModels);
  };

  const handleDeleteDocument = async (id: string) => {
    await deleteDocumentApi(id);
    await handleDocumentsChanged();
    notify('Document removed from knowledge base.');
  };

  const handleCreateKey = async (name: string, allowedModelSlugs: string[] | null) => {
    const created = await createApiKeyApi({ name, allowedModelSlugs });
    setNewlyCreatedKey(created);
    const nextKeys = await fetchApiKeys();
    setApiKeys(nextKeys);
    notify(`API key "${created.name}" created.`);
  };

  const handleRevokeKey = async (id: string) => {
    await revokeApiKeyApi(id);
    setApiKeys(await fetchApiKeys());
    notify('API key revoked.');
  };

  const handleDeleteKey = async (id: string) => {
    await deleteApiKeyApi(id);
    setApiKeys(await fetchApiKeys());
    notify('API key deleted.');
  };

  const handleClearLogs = async () => {
    await clearRequestLogsApi();
    setLogs([]);
    setAnalytics(await fetchAnalytics());
    notify('Request logs cleared.');
  };

  const handleUpdateApiAccessMode = async (mode: ApiAccessMode) => {
    try {
      const updated = await updateGatewaySettingsApi({ apiAccessMode: mode });
      setGatewaySettings(updated);
      const label =
        mode === 'open'
          ? 'Open (No API Key Required)'
          : mode === 'private-models-only'
          ? 'Private Custom Models Only'
          : 'Strict Key Lock (All Endpoints)';
      notify(`API access switched to: ${label}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update API access policy.');
    }
  };

  const handleEngineModeChange = (mode: EngineMode) => {
    setEngineMode(mode);
    updateGatewaySettingsApi({ defaultEngineMode: mode })
      .then(setGatewaySettings)
      .catch(() => {});
  };

  const handleToggleApiAccessMode = () => {
    const next: ApiAccessMode = gatewaySettings.apiAccessMode === 'open' ? 'key-required' : 'open';
    handleUpdateApiAccessMode(next);
  };

  const openPlayground = () => {
    setSurface('playground');
    setDevMobileNavOpen(false);
  };

  const openBuildMode = (seedPrompt?: string) => {
    if (seedPrompt && seedPrompt.trim()) {
      setBuildPromptSeed(seedPrompt.trim());
    }
    setSurface('build');
    setDevMobileNavOpen(false);
  };

  const openMediaStudio = (draft?: ChatMessageMedia) => {
    if (draft) {
      setMediaStudioDraft(draft);
    }
    setSurface('media');
    setDevMobileNavOpen(false);
  };

  const openDeveloperPortal = (tab: DeveloperTab = 'overview') => {
    setDevTab(tab);
    setSurface('developer');
    setDevMobileNavOpen(false);
    fetchAnalytics()
      .then(setAnalytics)
      .catch(() => {});
    fetchApiKeys()
      .then(setApiKeys)
      .catch(() => {});
  };

  const activeNavMeta =
    DEVELOPER_NAV.find((item) => item.id === devTab) ?? DEVELOPER_NAV[0];

  const renderDevSidebar = () => (
    <div className="flex flex-col h-full bg-white">
      <div className="h-14 px-4 border-b border-[#E4E7EC] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-[#0F172A] text-white text-xs font-bold tracking-tight shrink-0">
            A
          </span>
          <span className="font-display font-semibold text-sm text-[#0F172A] truncate">
            Axiom API
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDevMobileNavOpen(false)}
          aria-label="Close developer menu"
          className="lg:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav
        aria-label="Developer portal navigation"
        className="flex-1 overflow-y-auto p-3 space-y-1"
      >
        {DEVELOPER_NAV.map((item) => {
          const Icon = item.icon;
          const isActive = devTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setDevTab(item.id);
                setDevMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors text-left ${
                isActive
                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'text-[#334155] hover:bg-[#F4F5F7] hover:text-[#0F172A]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#E4E7EC] shrink-0">
        <button
          type="button"
          onClick={() => {
            setSurface('chat');
            setDevMobileNavOpen(false);
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#1D4ED8]" />
          Back to Axiom Chat
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAFAFB] text-[#0F172A]">
      {surface === 'chat' ? (
        <ChatWorkspace
          tiers={tiers}
          customModels={models}
          engineMode={engineMode}
          onEngineModeChange={handleEngineModeChange}
          preferredModelSlug={preferredChatModelSlug}
          onConsumePreferredModel={() => setPreferredChatModelSlug(null)}
          onSwitchToPlayground={openPlayground}
          onSwitchToBuild={() => openBuildMode()}
          onSwitchToMediaStudio={openMediaStudio}
          onSwitchToDeveloper={() => openDeveloperPortal('overview')}
          onActivityRecorded={handleActivityRecorded}
          onNotify={notify}
        />
      ) : surface === 'playground' ? (
        <PlaygroundView
          tiers={tiers}
          customModels={models}
          engineMode={engineMode}
          onEngineModeChange={handleEngineModeChange}
          onBackToChat={() => setSurface('chat')}
          onSwitchToBuild={(seed) => openBuildMode(seed)}
          onOpenApiPortal={() => openDeveloperPortal('overview')}
          onActivityRecorded={handleActivityRecorded}
          onNotify={notify}
        />
      ) : surface === 'build' ? (
        <BuildModeView
          engineMode={engineMode}
          onEngineModeChange={handleEngineModeChange}
          apiAccessMode={gatewaySettings.apiAccessMode}
          onToggleApiAccessMode={handleToggleApiAccessMode}
          initialPromptSeed={buildPromptSeed}
          onConsumePromptSeed={() => setBuildPromptSeed(null)}
          onBackToChat={() => setSurface('chat')}
          onSwitchToPlayground={openPlayground}
          onOpenAdvancedPortal={() => openDeveloperPortal('overview')}
          onActivityRecorded={handleActivityRecorded}
          onNotify={notify}
        />
      ) : surface === 'media' ? (
        <MediaStudioView
          engineMode={engineMode}
          onEngineModeChange={handleEngineModeChange}
          initialDraftMedia={mediaStudioDraft}
          onConsumeInitialDraft={() => setMediaStudioDraft(null)}
          onBackToChat={() => setSurface('chat')}
          onSwitchToDeveloper={(tab) => openDeveloperPortal(tab ?? 'api-docs')}
          onActivityRecorded={handleActivityRecorded}
          onNotify={notify}
        />
      ) : (
        <div className="min-h-screen flex bg-[#FAFAFB]">
          {/* Desktop Developer Sidebar */}
          <aside className="hidden lg:block w-60 shrink-0 border-r border-[#E4E7EC] sticky top-0 h-screen">
            {renderDevSidebar()}
          </aside>

          {/* Mobile Developer Drawer */}
          {devMobileNavOpen && (
            <div className="fixed inset-0 z-50 lg:hidden flex">
              <div
                className="fixed inset-0 bg-[#0F172A]/25"
                onClick={() => setDevMobileNavOpen(false)}
                aria-hidden="true"
              />
              <div className="relative w-64 max-w-[82vw] h-full border-r border-[#E4E7EC]">
                {renderDevSidebar()}
              </div>
            </div>
          )}

          {/* Developer Main Content */}
          <div className="flex-1 min-w-0 flex flex-col">
            <header className="h-14 px-4 sm:px-6 bg-white border-b border-[#E4E7EC] flex items-center justify-between gap-3 sticky top-0 z-20">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setDevMobileNavOpen(true)}
                  aria-label="Open developer menu"
                  className="lg:hidden p-1.5 text-[#475569] hover:text-[#0F172A] rounded shrink-0"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <h1 className="font-display text-sm sm:text-base font-semibold text-[#0F172A] truncate">
                  {activeNavMeta.label}
                </h1>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openPlayground}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Playground
                </button>
                <button
                  type="button"
                  onClick={() => openBuildMode()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Build Mode
                </button>
                <button
                  type="button"
                  onClick={() => setSurface('chat')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#1D4ED8]" />
                  Axiom Chat
                </button>
              </div>
            </header>

            <main className="flex-1 px-4 sm:px-6 py-6 max-w-6xl w-full mx-auto space-y-5">
              <p className="text-xs sm:text-sm text-[#475569]">{activeNavMeta.description}</p>

              {devTab === 'overview' && (
                <DeveloperOverviewView
                  analytics={analytics}
                  tiers={tiers}
                  models={models}
                  apiKeys={apiKeys}
                  apiAccessMode={gatewaySettings.apiAccessMode}
                  onOpenProtocolDocs={(mode) => {
                    setApiDocsProtocol(mode);
                    setDevTab('api-docs');
                  }}
                  onGoToKeys={() => setDevTab('keys')}
                  onGoToModels={() => setDevTab('models')}
                />
              )}

              {devTab === 'api-docs' && (
                <ApiDocsPlaygroundView
                  tiers={tiers}
                  models={models}
                  apiKeys={apiKeys}
                  apiAccessMode={gatewaySettings.apiAccessMode}
                  onApiAccessModeChange={handleUpdateApiAccessMode}
                  initialProtocol={apiDocsProtocol}
                  initialModelSlug={apiDocsModelSlug}
                  apiKeyDraft={apiKeyDraft}
                  onApiKeyDraftChange={setApiKeyDraft}
                  onGoToKeys={() => setDevTab('keys')}
                  onRequestCompleted={handleActivityRecorded}
                />
              )}

              {devTab === 'models' && (
                <ModelsView
                  models={models}
                  documents={documents}
                  selectedModelId={selectedModelId}
                  isCreatingNew={isCreatingModel}
                  onSelectModel={(id) => {
                    setSelectedModelId(id);
                    setIsCreatingModel(false);
                  }}
                  onStartNewModel={() => setIsCreatingModel(true)}
                  onSaveModel={handleSaveModel}
                  onDeleteModel={handleDeleteModel}
                  onOpenInPlayground={(slug) => {
                    setPreferredChatModelSlug(slug);
                    setSurface('chat');
                  }}
                  onOpenInTester={(slug) => {
                    setApiDocsModelSlug(slug);
                    setApiDocsProtocol('openai');
                    setDevTab('api-docs');
                  }}
                  onGoToKnowledge={() => setDevTab('knowledge')}
                />
              )}

              {devTab === 'knowledge' && (
                <KnowledgeView
                  documents={documents}
                  onDocumentsChanged={handleDocumentsChanged}
                  onDeleteDocument={handleDeleteDocument}
                  onNotify={notify}
                />
              )}

              {devTab === 'keys' && (
                <ApiKeysView
                  apiKeys={apiKeys}
                  tiers={tiers}
                  models={models}
                  apiAccessMode={gatewaySettings.apiAccessMode}
                  onApiAccessModeChange={handleUpdateApiAccessMode}
                  newlyCreatedKey={newlyCreatedKey}
                  onDismissNewKey={() => setNewlyCreatedKey(null)}
                  onCreateKey={handleCreateKey}
                  onRevokeKey={handleRevokeKey}
                  onDeleteKey={handleDeleteKey}
                  onUseKeyInTester={(rawKey) => {
                    setApiKeyDraft(rawKey);
                    setDevTab('api-docs');
                  }}
                />
              )}

              {devTab === 'logs' && (
                <LogsView
                  logs={logs}
                  loading={logsLoading}
                  search={logSearch}
                  protocolFilter={logProtocolFilter}
                  statusFilter={logStatusFilter}
                  onSearchChange={setLogSearch}
                  onProtocolFilterChange={setLogProtocolFilter}
                  onStatusFilterChange={setLogStatusFilter}
                  onRefresh={loadLogs}
                  onClearLogs={handleClearLogs}
                />
              )}
            </main>
          </div>
        </div>
      )}

      {/* Minimal Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 px-4 py-2.5 text-xs font-medium text-white bg-[#0F172A] rounded-md shadow-sm flex items-center gap-3"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-[#94A3B8] hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
