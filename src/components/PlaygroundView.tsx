import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FlaskConical,
  Globe,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CustomModel,
  EngineMode,
  FlagshipModelTier,
  ReasoningLevel,
  ResponseFormat,
  WebCitation,
} from '../types';
import { streamPlaygroundRun } from '../lib/api';
import { buildPlaygroundCodeSnippet } from '../shared/playgroundSnippets';
import { MarkdownRenderer } from './MarkdownRenderer';

interface PlaygroundTurnItem {
  id: string;
  role: 'user' | 'model';
  content: string;
  thinkingText?: string;
  citations?: WebCitation[];
  latencyMs?: number | null;
  inputTokens?: number;
  outputTokens?: number;
  executedEngine?: string | null;
  fallbackNotice?: string | null;
  error?: string;
}

interface PlaygroundViewProps {
  tiers: FlagshipModelTier[];
  customModels: CustomModel[];
  engineMode: EngineMode;
  onEngineModeChange: (mode: EngineMode) => void;
  onBackToChat: () => void;
  onSwitchToBuild: (seedPrompt?: string) => void;
  onOpenApiPortal: () => void;
  onActivityRecorded: () => void;
  onNotify: (message: string) => void;
}

const STORAGE_KEY = 'axiom_playground_workspace_v1';

const SYSTEM_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: 'Concise Assistant',
    text: 'You are a crisp, direct assistant. Give accurate answers using clean bullet points and minimal fluff.',
  },
  {
    label: 'Software Architect',
    text: 'You are a senior software architect. Walk through trade-offs, edge cases, and provide clean, production-ready code.',
  },
  {
    label: 'JSON Extractor',
    text: 'Extract key entities and facts from the user text and respond strictly with valid JSON matching the requested keys.',
  },
  {
    label: 'Clear Tutor',
    text: 'Explain concepts step by step using simple everyday analogies and one concrete worked example.',
  },
];

const STARTER_PROMPTS: Array<{
  title: string;
  subtitle: string;
  prompt: string;
  system?: string;
  responseFormat?: ResponseFormat;
  thinkingLevel?: ReasoningLevel;
}> = [
  {
    title: 'Structured JSON extraction',
    subtitle: 'Parse unstructured product notes into clean JSON',
    prompt: 'Extract name, price, category, and 3 highlights as JSON: "AeroDesk Mini Standing Desk ($349) — compact bamboo top, dual quiet motors, memory height presets for home offices."',
    system: 'Respond strictly with valid JSON containing keys: name, priceUsd, category, highlights.',
    responseFormat: 'json',
    thinkingLevel: 'MINIMAL',
  },
  {
    title: 'API design trade-offs',
    subtitle: 'Compare REST vs GraphQL vs tRPC with concrete guidance',
    prompt: 'Compare REST, GraphQL, and tRPC for a small SaaS team building a web + mobile app. Include a decision table.',
    system: 'You are a senior software architect. Be practical and concise.',
    responseFormat: 'text',
    thinkingLevel: 'LOW',
  },
  {
    title: 'Prompt engineering test',
    subtitle: 'Draft sharp product launch microcopy with tone control',
    prompt: 'Write 3 punchy landing page headlines and subheads for a privacy-first offline note-taking app.',
    system: 'Write crisp, plain-English editorial copy with zero buzzwords.',
    responseFormat: 'text',
    thinkingLevel: 'LOW',
  },
  {
    title: 'Step-by-step math explanation',
    subtitle: 'Break down compound interest intuitively',
    prompt: 'Explain how $200/month invested at 7% annual return grows over 10 years, step by step.',
    system: 'Explain clearly using everyday language and show the final estimate.',
    responseFormat: 'text',
    thinkingLevel: 'MEDIUM',
  },
];

const THINKING_LEVELS: ReasoningLevel[] = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];

interface SavedPlaygroundState {
  modelSlug: string;
  systemInstruction: string;
  temperature: number;
  maxOutputTokens: number;
  thinkingLevel: ReasoningLevel;
  includeThoughts: boolean;
  responseFormat: ResponseFormat;
  webSearch: boolean;
  turns: PlaygroundTurnItem[];
}

function loadSavedPlayground(): SavedPlaygroundState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPlaygroundState>;
    if (!Array.isArray(parsed.turns)) return null;
    return {
      modelSlug: typeof parsed.modelSlug === 'string' ? parsed.modelSlug : 'axiom-1-pro',
      systemInstruction: typeof parsed.systemInstruction === 'string' ? parsed.systemInstruction : '',
      temperature: typeof parsed.temperature === 'number' ? parsed.temperature : 0.7,
      maxOutputTokens: typeof parsed.maxOutputTokens === 'number' ? parsed.maxOutputTokens : 2048,
      thinkingLevel:
        parsed.thinkingLevel === 'MINIMAL' ||
        parsed.thinkingLevel === 'LOW' ||
        parsed.thinkingLevel === 'MEDIUM' ||
        parsed.thinkingLevel === 'HIGH'
          ? parsed.thinkingLevel
          : 'LOW',
      includeThoughts: Boolean(parsed.includeThoughts),
      responseFormat: parsed.responseFormat === 'json' ? 'json' : 'text',
      webSearch: Boolean(parsed.webSearch),
      turns: parsed.turns.slice(-24),
    };
  } catch {
    return null;
  }
}

export function PlaygroundView({
  tiers,
  customModels,
  engineMode,
  onEngineModeChange,
  onBackToChat,
  onSwitchToBuild,
  onOpenApiPortal,
  onActivityRecorded,
  onNotify,
}: PlaygroundViewProps) {
  const saved = useMemo(() => loadSavedPlayground(), []);

  const [modelSlug, setModelSlug] = useState<string>(saved?.modelSlug ?? 'axiom-1-pro');
  const [systemInstruction, setSystemInstruction] = useState<string>(saved?.systemInstruction ?? '');
  const [systemOpen, setSystemOpen] = useState<boolean>(true);
  const [temperature, setTemperature] = useState<number>(saved?.temperature ?? 0.7);
  const [maxOutputTokens, setMaxOutputTokens] = useState<number>(saved?.maxOutputTokens ?? 2048);
  const [thinkingLevel, setThinkingLevel] = useState<ReasoningLevel>(saved?.thinkingLevel ?? 'LOW');
  const [includeThoughts, setIncludeThoughts] = useState<boolean>(saved?.includeThoughts ?? true);
  const [responseFormat, setResponseFormat] = useState<ResponseFormat>(saved?.responseFormat ?? 'text');
  const [webSearch, setWebSearch] = useState<boolean>(saved?.webSearch ?? false);

  const [turns, setTurns] = useState<PlaygroundTurnItem[]>(saved?.turns ?? []);
  const [composer, setComposer] = useState<string>('');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [rawViewIds, setRawViewIds] = useState<Record<string, boolean>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState<boolean>(false);

  const [codeModalOpen, setCodeModalOpen] = useState<boolean>(false);
  const [codeLang, setCodeLang] = useState<'curl' | 'javascript' | 'python'>('curl');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const payload: SavedPlaygroundState = {
        modelSlug,
        systemInstruction,
        temperature,
        maxOutputTokens,
        thinkingLevel,
        includeThoughts,
        responseFormat,
        webSearch,
        turns: turns.slice(-24),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    modelSlug,
    systemInstruction,
    temperature,
    maxOutputTokens,
    thinkingLevel,
    includeThoughts,
    responseFormat,
    webSearch,
    turns,
  ]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns.length]);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
  };

  const executeRun = async (turnsToSend: PlaygroundTurnItem[], overrideOpts?: {
    systemInstruction?: string;
    responseFormat?: ResponseFormat;
    thinkingLevel?: ReasoningLevel;
  }) => {
    const cleanTurns = turnsToSend.filter((t) => t.content.trim().length > 0);
    if (cleanTurns.length === 0 || isRunning) {
      onNotify('Type a prompt message before clicking Run.');
      return;
    }

    const assistantId = `pm-${Date.now()}`;
    const placeholder: PlaygroundTurnItem = {
      id: assistantId,
      role: 'model',
      content: '',
      thinkingText: '',
      citations: [],
    };

    setTurns([...turnsToSend, placeholder]);
    setIsRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamPlaygroundRun(
        {
          modelSlug,
          systemInstruction: overrideOpts?.systemInstruction ?? systemInstruction,
          turns: cleanTurns.map((t) => ({ role: t.role, content: t.content })),
          temperature,
          maxOutputTokens,
          thinkingLevel: overrideOpts?.thinkingLevel ?? thinkingLevel,
          includeThoughts,
          responseFormat: overrideOpts?.responseFormat ?? responseFormat,
          webSearch,
          engineMode,
        },
        {
          onThought: (text) => {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? { ...t, thinkingText: (t.thinkingText || '') + text }
                  : t
              )
            );
          },
          onDelta: (text) => {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId ? { ...t, content: t.content + text } : t
              )
            );
          },
          onDone: (meta) => {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === assistantId
                  ? {
                      ...t,
                      latencyMs: meta.latencyMs,
                      executedEngine: meta.executedEngine,
                      citations: meta.citations,
                      fallbackNotice: meta.fallbackNotice,
                      inputTokens: meta.usage.promptTokens,
                      outputTokens: meta.usage.completionTokens,
                    }
                  : t
              )
            );
            onActivityRecorded();
          },
          onError: (msg) => {
            setTurns((prev) =>
              prev.map((t) => (t.id === assistantId ? { ...t, error: msg } : t))
            );
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Playground run interrupted.';
        setTurns((prev) =>
          prev.map((t) => (t.id === assistantId ? { ...t, error: msg } : t))
        );
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleRunClick = () => {
    const draft = composer.trim();
    if (draft) {
      const nextTurns: PlaygroundTurnItem[] = [
        ...turns,
        { id: `pu-${Date.now()}`, role: 'user', content: draft },
      ];
      setComposer('');
      executeRun(nextTurns);
    } else {
      executeRun(turns);
    }
  };

  const handleAddTurnOnly = (role: 'user' | 'model') => {
    const text = composer.trim();
    setTurns((prev) => [
      ...prev,
      { id: `pt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, role, content: text },
    ]);
    if (text) setComposer('');
  };

  const handleStarter = (starter: (typeof STARTER_PROMPTS)[number]) => {
    if (starter.system !== undefined) setSystemInstruction(starter.system);
    if (starter.responseFormat) setResponseFormat(starter.responseFormat);
    if (starter.thinkingLevel) setThinkingLevel(starter.thinkingLevel);
    const nextTurns: PlaygroundTurnItem[] = [
      { id: `pu-${Date.now()}`, role: 'user', content: starter.prompt },
    ];
    executeRun(nextTurns, {
      systemInstruction: starter.system ?? systemInstruction,
      responseFormat: starter.responseFormat ?? responseFormat,
      thinkingLevel: starter.thinkingLevel ?? thinkingLevel,
    });
  };

  const handleResetSettings = () => {
    setModelSlug('axiom-1-pro');
    setTemperature(0.7);
    setMaxOutputTokens(2048);
    setThinkingLevel('LOW');
    setIncludeThoughts(true);
    setResponseFormat('text');
    setWebSearch(false);
    onNotify('Reset Run Settings to defaults.');
  };

  const handleClearWorkspace = () => {
    handleStop();
    setTurns([]);
    setComposer('');
    setSystemInstruction('');
    onNotify('Cleared Playground.');
  };

  const codeSnippet = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    const previewTurns = composer.trim()
      ? [...turns, { role: 'user' as const, content: composer.trim() }]
      : turns;
    return buildPlaygroundCodeSnippet(codeLang, {
      baseUrl: origin,
      modelSlug,
      systemInstruction,
      temperature,
      maxOutputTokens,
      responseFormat,
      turns: previewTurns.map((t) => ({ role: t.role, content: t.content })),
    });
  }, [codeLang, modelSlug, systemInstruction, temperature, maxOutputTokens, responseFormat, turns, composer]);

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(codeSnippet);
      setCopiedCode(true);
      onNotify('Copied API snippet.');
      setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      onNotify('Could not copy snippet.');
    }
  };

  const lastUserPrompt = useMemo(() => {
    if (composer.trim()) return composer.trim();
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'user' && turns[i].content.trim()) return turns[i].content.trim();
    }
    return '';
  }, [composer, turns]);

  const renderSettingsPanel = () => (
    <div className="flex flex-col h-full bg-white">
      <div className="h-11 px-4 border-b border-[#E4E7EC] flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-semibold text-[#0F172A]">Run Settings</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleResetSettings}
            className="text-[11px] font-medium text-[#64748B] hover:text-[#0F172A]"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => setMobileSettingsOpen(false)}
            aria-label="Close run settings"
            className="lg:hidden p-1 text-[#64748B] hover:text-[#0F172A] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Model picker */}
        <div className="space-y-1.5">
          <label htmlFor="pg-model-select" className="block text-xs font-medium text-[#334155]">
            Model
          </label>
          <select
            id="pg-model-select"
            value={modelSlug}
            onChange={(e) => setModelSlug(e.target.value)}
            className="w-full px-2.5 py-2 text-xs font-medium bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
          >
            <optgroup label="Axiom Tiers">
              {tiers.map((t) => (
                <option key={t.id} value={t.slug}>
                  {t.name}
                </option>
              ))}
            </optgroup>
            {customModels.length > 0 && (
              <optgroup label="Custom RAG Models">
                {customModels.map((m) => (
                  <option key={m.id} value={m.slug}>
                    {m.name} ({m.slug})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        {/* Temperature */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="pg-temp-slider" className="font-medium text-[#334155]">
              Temperature
            </label>
            <span className="font-mono tabular-nums text-[#0F172A]">
              {temperature.toFixed(2)}
            </span>
          </div>
          <input
            id="pg-temp-slider"
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
            className="w-full accent-[#1D4ED8]"
          />
          <div className="flex justify-between text-[10px] text-[#64748B]">
            <span>Precise</span>
            <span>Balanced</span>
            <span>Creative</span>
          </div>
        </div>

        {/* Max output tokens */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="pg-max-tokens" className="font-medium text-[#334155]">
              Output length
            </label>
            <span className="font-mono tabular-nums text-[#0F172A]">{maxOutputTokens}</span>
          </div>
          <input
            id="pg-max-tokens"
            type="range"
            min={128}
            max={8192}
            step={128}
            value={maxOutputTokens}
            onChange={(e) => setMaxOutputTokens(Number(e.target.value))}
            className="w-full accent-[#1D4ED8]"
          />
        </div>

        {/* Thinking level */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[#334155]">Thinking level</span>
          <div className="grid grid-cols-4 gap-1 bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
            {THINKING_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setThinkingLevel(lvl)}
                className={`py-1 text-[11px] font-medium rounded transition-colors ${
                  thinkingLevel === lvl
                    ? 'bg-white text-[#1D4ED8] shadow-2xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {lvl === 'MINIMAL' ? 'Min' : lvl.charAt(0) + lvl.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Response format */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[#334155]">Response format</span>
          <div className="grid grid-cols-2 gap-1 bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
            {(['text', 'json'] as ResponseFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setResponseFormat(fmt)}
                className={`py-1.5 text-xs font-medium rounded transition-colors ${
                  responseFormat === fmt
                    ? 'bg-white text-[#0F172A] shadow-2xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {fmt === 'text' ? 'Plain / Markdown' : 'JSON Mode'}
              </button>
            ))}
          </div>
        </div>

        {/* Tools toggles */}
        <div className="space-y-3 pt-2 border-t border-[#E4E7EC]">
          <p className="text-xs font-semibold text-[#0F172A]">Tools</p>

          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="flex items-center gap-2 text-xs text-[#334155]">
              <Globe className="w-3.5 h-3.5 text-[#1D4ED8]" />
              Google Search grounding
            </span>
            <input
              type="checkbox"
              checked={webSearch}
              onChange={(e) => setWebSearch(e.target.checked)}
              className="w-4 h-4 accent-[#1D4ED8]"
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="flex items-center gap-2 text-xs text-[#334155]">
              <Brain className="w-3.5 h-3.5 text-[#1D4ED8]" />
              Show thinking trace
            </span>
            <input
              type="checkbox"
              checked={includeThoughts}
              onChange={(e) => setIncludeThoughts(e.target.checked)}
              className="w-4 h-4 accent-[#1D4ED8]"
            />
          </label>
        </div>

        {/* Hand-off actions */}
        <div className="space-y-2 pt-3 border-t border-[#E4E7EC]">
          <button
            type="button"
            onClick={() => onSwitchToBuild(lastUserPrompt || undefined)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
          >
            <Wrench className="w-3.5 h-3.5" />
            Open prompt in Build
          </button>

          <button
            type="button"
            onClick={onOpenApiPortal}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
          >
            <Code2 className="w-3.5 h-3.5" />
            Developer API Portal
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#FAFAFB] text-[#0F172A] flex flex-col">
      {/* Clean Single-Row Studio Header */}
      <header className="h-14 bg-white border-b border-[#E4E7EC] px-4 sm:px-5 flex items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Chat
          </button>

          <span className="h-4 w-px bg-[#E4E7EC] shrink-0" aria-hidden="true" />

          <span
            className="text-sm sm:text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Axiom Playground
          </span>

          {/* 1-tap mode switch between separate Playground & Build Mode */}
          <div
            role="tablist"
            aria-label="Studio mode"
            className="hidden md:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] ml-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-white text-[#1D4ED8] rounded shadow-2xs whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Playground
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={() => onSwitchToBuild(lastUserPrompt || undefined)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded transition-colors whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              Build
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Engine toggle */}
          <div
            role="group"
            aria-label="Playground engine"
            className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => onEngineModeChange('local')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'local'
                  ? 'bg-white text-[#0F172A] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Local
            </button>
            <button
              type="button"
              onClick={() => onEngineModeChange('cloud')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'cloud'
                  ? 'bg-white text-[#1D4ED8] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Free Cloud
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCodeModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span className="hidden sm:inline">Get code</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileSettingsOpen(true)}
            aria-label="Open run settings"
            className="lg:hidden inline-flex items-center gap-1 p-1.5 text-[#475569] hover:text-[#0F172A] border border-[#E4E7EC] rounded-md"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRunClick}
              disabled={!composer.trim() && turns.every((t) => !t.content.trim())}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run
            </button>
          )}
        </div>
      </header>

      {/* Main Split: Prompt Workbench + Run Settings */}
      <div className="flex-1 min-h-0 flex">
        <main className="flex-1 min-w-0 flex flex-col">
          {/* Scrollable Prompt Canvas */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
            <div className="max-w-3xl mx-auto space-y-4">
              {/* System Instructions Card (Google AI Studio Signature Control) */}
              <section className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSystemOpen((v) => !v)}
                  aria-expanded={systemOpen}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#0F172A] hover:bg-[#FAFAFB] transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    {systemOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
                    )}
                    System Instructions
                  </span>
                  <span className="text-[11px] font-normal text-[#64748B] truncate max-w-[260px]">
                    {systemInstruction.trim()
                      ? systemInstruction.trim().slice(0, 48)
                      : 'Optional tone, role & format rules'}
                  </span>
                </button>
                {systemOpen && (
                  <div className="px-4 pb-3.5 pt-1 border-t border-[#E4E7EC] space-y-2.5">
                    <textarea
                      id="pg-system-instructions"
                      rows={2}
                      value={systemInstruction}
                      onChange={(e) => setSystemInstruction(e.target.value)}
                      placeholder="Give the model high-level instructions (e.g. persona, tone, JSON schema, or constraints)..."
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] focus:border-[#1D4ED8] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] resize-y focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SYSTEM_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setSystemInstruction(preset.text)}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#475569] bg-[#F4F5F7] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] rounded-md transition-colors"
                        >
                          {preset.label}
                        </button>
                      ))}
                      {systemInstruction && (
                        <button
                          type="button"
                          onClick={() => setSystemInstruction('')}
                          className="px-2 py-1 text-[11px] font-medium text-[#64748B] hover:text-[#DC2626]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Empty State Starters OR Editable Multi-Turn List */}
              {turns.length === 0 ? (
                <div className="pt-4 space-y-4">
                  <div className="space-y-1">
                    <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                      Test prompts with full control
                    </h1>
                    <p className="text-xs text-[#64748B]">
                      Edit System Instructions, adjust temperature and thinking level on the right, then click Run or press Ctrl+Enter.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {STARTER_PROMPTS.map((starter) => (
                      <button
                        key={starter.title}
                        type="button"
                        onClick={() => handleStarter(starter)}
                        className="text-left p-3.5 bg-white hover:bg-[#FAFAFB] border border-[#E4E7EC] hover:border-[#CBD5E1] rounded-lg transition-colors space-y-1"
                      >
                        <p className="text-xs font-semibold text-[#0F172A]">{starter.title}</p>
                        <p className="text-[11px] text-[#64748B] leading-snug">{starter.subtitle}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#64748B]">
                    <span>{turns.length} prompt {turns.length === 1 ? 'turn' : 'turns'}</span>
                    <button
                      type="button"
                      onClick={handleClearWorkspace}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#DC2626]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Clear all
                    </button>
                  </div>

                  {turns.map((turn) => {
                    const isRaw = Boolean(rawViewIds[turn.id]);
                    const isThoughtOpen = Boolean(expandedThoughts[turn.id]);
                    return (
                      <div
                        key={turn.id}
                        className={`bg-white border rounded-lg overflow-hidden ${
                          turn.role === 'user' ? 'border-[#DBEAFE]' : 'border-[#E4E7EC]'
                        }`}
                      >
                        <div className="px-3.5 py-2 border-b border-[#F1F5F9] flex items-center justify-between gap-2 bg-[#FAFAFB]">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setTurns((prev) =>
                                  prev.map((t) =>
                                    t.id === turn.id
                                      ? { ...t, role: t.role === 'user' ? 'model' : 'user' }
                                      : t
                                  )
                                )
                              }
                              title="Toggle turn role between User and Model"
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                turn.role === 'user'
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : 'bg-[#F1F5F9] text-[#0F172A]'
                              }`}
                            >
                              {turn.role === 'user' ? 'User' : 'Model'}
                            </button>

                            {(turn.latencyMs !== undefined && turn.latencyMs !== null) && (
                              <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                                {turn.executedEngine ? `${turn.executedEngine} · ` : ''}
                                {(turn.inputTokens ?? 0) + (turn.outputTokens ?? 0) > 0
                                  ? `${(turn.inputTokens ?? 0) + (turn.outputTokens ?? 0)} tok · `
                                  : ''}
                                {turn.latencyMs < 1000
                                  ? `${turn.latencyMs}ms`
                                  : `${(turn.latencyMs / 1000).toFixed(1)}s`}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {turn.role === 'model' && turn.content && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRawViewIds((prev) => ({ ...prev, [turn.id]: !isRaw }))
                                }
                                className="text-[11px] font-medium text-[#64748B] hover:text-[#0F172A]"
                              >
                                {isRaw ? 'Formatted' : 'Edit raw'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setTurns((prev) => prev.filter((t) => t.id !== turn.id))}
                              aria-label="Remove turn"
                              className="p-1 text-[#94A3B8] hover:text-[#DC2626] rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="p-3.5 space-y-2.5">
                          {turn.thinkingText && (
                            <div className="border border-[#E4E7EC] rounded-md bg-[#FAFAFB] overflow-hidden">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedThoughts((prev) => ({
                                    ...prev,
                                    [turn.id]: !isThoughtOpen,
                                  }))
                                }
                                className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <Brain className="w-3 h-3 text-[#1D4ED8]" />
                                  Thinking trace
                                </span>
                                {isThoughtOpen ? (
                                  <ChevronDown className="w-3 h-3" />
                                ) : (
                                  <ChevronRight className="w-3 h-3" />
                                )}
                              </button>
                              {isThoughtOpen && (
                                <pre className="px-3 pb-2.5 pt-1 border-t border-[#E4E7EC] text-[11px] font-mono text-[#475569] whitespace-pre-wrap max-h-48 overflow-y-auto bg-white">
                                  {turn.thinkingText}
                                </pre>
                              )}
                            </div>
                          )}

                          {turn.error ? (
                            <p className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded px-3 py-2">
                              {turn.error}
                            </p>
                          ) : turn.role === 'user' || isRaw ? (
                            <textarea
                              rows={Math.max(2, Math.min(10, turn.content.split('\n').length + 1))}
                              value={turn.content}
                              onChange={(e) =>
                                setTurns((prev) =>
                                  prev.map((t) =>
                                    t.id === turn.id ? { ...t, content: e.target.value } : t
                                  )
                                )
                              }
                              placeholder={turn.role === 'user' ? 'User message...' : 'Model output...'}
                              className="w-full text-xs sm:text-sm leading-relaxed text-[#0F172A] bg-transparent resize-y focus:outline-none font-sans"
                            />
                          ) : turn.content ? (
                            <div className="text-sm leading-relaxed text-[#0F172A]">
                              <MarkdownRenderer content={turn.content} />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 text-xs text-[#64748B]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                              Generating response...
                            </div>
                          )}

                          {turn.citations && turn.citations.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#F1F5F9]">
                              {turn.citations.map((cit) => (
                                <a
                                  key={cit.uri}
                                  href={cit.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded"
                                >
                                  <span className="truncate max-w-[160px]">{cit.domain || cit.title}</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={endRef} />
                </div>
              )}
            </div>
          </div>

          {/* Bottom Composer */}
          <div className="border-t border-[#E4E7EC] bg-white px-4 sm:px-6 py-3 shrink-0">
            <div className="max-w-3xl mx-auto border border-[#E4E7EC] focus-within:border-[#1D4ED8] rounded-lg bg-[#FAFAFB] focus-within:bg-white transition-colors">
              <label htmlFor="pg-prompt-input" className="sr-only">
                Playground prompt input
              </label>
              <textarea
                id="pg-prompt-input"
                rows={2}
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleRunClick();
                  }
                }}
                placeholder="Type a prompt here... (Ctrl+Enter or ⌘+Enter to Run)"
                className="w-full px-3.5 pt-2.5 pb-1 text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] resize-none focus:outline-none"
              />
              <div className="px-3 pb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddTurnOnly('user')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    Add User
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddTurnOnly('model')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    Add Model
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isRunning || (!composer.trim() && turns.every((t) => !t.content.trim()))}
                  onClick={handleRunClick}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
                >
                  <Play className="w-3 h-3 fill-current" />
                  Run
                </button>
              </div>
            </div>
          </div>
        </main>

        {/* Desktop Right Run Settings Panel */}
        <aside
          aria-label="Run settings"
          className="hidden lg:block w-[290px] shrink-0 border-l border-[#E4E7EC] h-full"
        >
          {renderSettingsPanel()}
        </aside>

        {/* Mobile Run Settings Drawer */}
        {mobileSettingsOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
            <div
              className="fixed inset-0 bg-[#0F172A]/25"
              onClick={() => setMobileSettingsOpen(false)}
              aria-hidden="true"
            />
            <div className="relative w-80 max-w-[88vw] h-full border-l border-[#E4E7EC] bg-white">
              {renderSettingsPanel()}
            </div>
          </div>
        )}
      </div>

      {/* Get Code Modal */}
      {codeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35"
          onClick={() => setCodeModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Get API code snippet"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white border border-[#E4E7EC] rounded-xl shadow-lg overflow-hidden flex flex-col max-h-[82vh]"
          >
            <div className="px-4 py-3 border-b border-[#E4E7EC] flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">Get code</h2>
                <p className="text-[11px] text-[#64748B]">
                  Keyless-ready call matching your current Playground settings.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCodeModalOpen(false)}
                aria-label="Close get code modal"
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 pt-3 flex items-center justify-between gap-2">
              <div className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
                {(['curl', 'javascript', 'python'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setCodeLang(lang)}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      codeLang === lang
                        ? 'bg-white text-[#0F172A] shadow-2xs'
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy code
                  </>
                )}
              </button>
            </div>

            <div className="p-4 overflow-auto flex-1">
              <pre className="p-4 rounded-lg bg-[#0F172A] text-[#E2E8F0] text-xs font-mono leading-relaxed overflow-x-auto">
                <code>{codeSnippet}</code>
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
