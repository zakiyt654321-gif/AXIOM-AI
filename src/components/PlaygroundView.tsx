import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FlaskConical,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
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
import {
  buildPlaygroundCodeSnippet,
  type SnippetLanguage,
  type SnippetProtocol,
} from '../shared/playgroundSnippets';
import {
  estimateTokenCount,
  extractTemplateVariables,
  interpolateTemplateVariables,
  parseStopSequences,
  validateJsonOutput,
} from '../shared/freeCloudText';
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

interface CompareRunResult {
  label: string;
  modelSlug: string;
  engineMode: EngineMode;
  temperature: number;
  content: string;
  thinkingText: string;
  latencyMs: number | null;
  inputTokens: number;
  outputTokens: number;
  executedEngine: string | null;
  error?: string;
  running: boolean;
}

interface SavedPromptPreset {
  id: string;
  name: string;
  modelSlug: string;
  systemInstruction: string;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  stopSequencesRaw: string;
  thinkingLevel: ReasoningLevel;
  responseFormat: ResponseFormat;
  turns: Array<{ role: 'user' | 'model'; content: string }>;
  updatedAt: string;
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
const PRESETS_KEY = 'axiom_playground_presets_v1';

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
    text: 'Extract key entities and facts from the user text and respond strictly with valid JSON matching keys: name, priceUsd, category, highlights.',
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
    subtitle: 'Parse unstructured notes into validated, pretty-printed JSON',
    prompt:
      'Extract name, priceUsd, category, and highlights as JSON: "AeroDesk Mini Standing Desk ($349) — compact bamboo top, dual quiet motors, memory height presets for home offices."',
    system: 'Respond strictly with valid JSON containing keys: name, priceUsd, category, highlights.',
    responseFormat: 'json',
    thinkingLevel: 'MINIMAL',
  },
  {
    title: 'Prompt variables template',
    subtitle: 'Test reusable {{topic}} & {{audience}} placeholders live',
    prompt: 'Write a 3-bullet pitch explaining {{topic}} for {{audience}}.',
    system: 'Keep explanations crystal clear for {{audience}} with zero jargon.',
    responseFormat: 'text',
    thinkingLevel: 'LOW',
  },
  {
    title: 'API design trade-offs',
    subtitle: 'Compare REST vs GraphQL vs tRPC with a decision table',
    prompt: 'Compare REST, GraphQL, and tRPC for a small SaaS team building a web + mobile app. Include a decision table.',
    system: 'You are a senior software architect. Be practical and concise.',
    responseFormat: 'text',
    thinkingLevel: 'LOW',
  },
  {
    title: 'Compound growth math',
    subtitle: 'Step-by-step financial projection with final balance',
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
  topP: number;
  maxOutputTokens: number;
  stopSequencesRaw: string;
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
      topP: typeof parsed.topP === 'number' ? parsed.topP : 0.95,
      maxOutputTokens: typeof parsed.maxOutputTokens === 'number' ? parsed.maxOutputTokens : 2048,
      stopSequencesRaw: typeof parsed.stopSequencesRaw === 'string' ? parsed.stopSequencesRaw : '',
      thinkingLevel:
        parsed.thinkingLevel === 'MINIMAL' ||
        parsed.thinkingLevel === 'LOW' ||
        parsed.thinkingLevel === 'MEDIUM' ||
        parsed.thinkingLevel === 'HIGH'
          ? parsed.thinkingLevel
          : 'LOW',
      includeThoughts: parsed.includeThoughts !== false,
      responseFormat: parsed.responseFormat === 'json' ? 'json' : 'text',
      webSearch: Boolean(parsed.webSearch),
      turns: parsed.turns.slice(-24),
    };
  } catch {
    return null;
  }
}

function loadPresets(): SavedPromptPreset[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedPromptPreset[];
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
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

  const [mode, setMode] = useState<'single' | 'compare'>('single');
  const [modelSlug, setModelSlug] = useState<string>(saved?.modelSlug ?? 'axiom-1-pro');
  const [compareModelB, setCompareModelB] = useState<string>('axiom-1-fast');
  const [compareEngineB, setCompareEngineB] = useState<EngineMode>(engineMode === 'cloud' ? 'local' : 'cloud');
  const [compareTempB, setCompareTempB] = useState<number>(0.2);

  const [systemInstruction, setSystemInstruction] = useState<string>(saved?.systemInstruction ?? '');
  const [systemOpen, setSystemOpen] = useState<boolean>(true);
  const [temperature, setTemperature] = useState<number>(saved?.temperature ?? 0.7);
  const [topP, setTopP] = useState<number>(saved?.topP ?? 0.95);
  const [maxOutputTokens, setMaxOutputTokens] = useState<number>(saved?.maxOutputTokens ?? 2048);
  const [stopSequencesRaw, setStopSequencesRaw] = useState<string>(saved?.stopSequencesRaw ?? '');
  const [thinkingLevel, setThinkingLevel] = useState<ReasoningLevel>(saved?.thinkingLevel ?? 'LOW');
  const [includeThoughts, setIncludeThoughts] = useState<boolean>(saved?.includeThoughts ?? true);
  const [responseFormat, setResponseFormat] = useState<ResponseFormat>(saved?.responseFormat ?? 'text');
  const [webSearch, setWebSearch] = useState<boolean>(saved?.webSearch ?? false);

  const [turns, setTurns] = useState<PlaygroundTurnItem[]>(saved?.turns ?? []);
  const [compareResults, setCompareResults] = useState<[CompareRunResult, CompareRunResult] | null>(null);
  const [composer, setComposer] = useState<string>('');
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [rawViewIds, setRawViewIds] = useState<Record<string, boolean>>({});
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState<boolean>(false);

  const [presets, setPresets] = useState<SavedPromptPreset[]>(() => loadPresets());
  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [presetNameDraft, setPresetNameDraft] = useState<string>('');

  const [codeModalOpen, setCodeModalOpen] = useState<boolean>(false);
  const [codeProtocol, setCodeProtocol] = useState<SnippetProtocol>('openai');
  const [codeLang, setCodeLang] = useState<SnippetLanguage>('curl');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const payload: SavedPlaygroundState = {
        modelSlug,
        systemInstruction,
        temperature,
        topP,
        maxOutputTokens,
        stopSequencesRaw,
        thinkingLevel,
        includeThoughts,
        responseFormat,
        webSearch,
        turns: turns.slice(-24),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [
    modelSlug,
    systemInstruction,
    temperature,
    topP,
    maxOutputTokens,
    stopSequencesRaw,
    thinkingLevel,
    includeThoughts,
    responseFormat,
    webSearch,
    turns,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PRESETS_KEY, JSON.stringify(presets.slice(0, 30)));
    } catch {
      // Ignore quota errors
    }
  }, [presets]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCodeModalOpen(false);
        setPresetsOpen(false);
        setMobileSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const detectedVariables = useMemo(() => {
    const blob = [systemInstruction, composer, ...turns.map((t) => t.content)].join('\n');
    return extractTemplateVariables(blob);
  }, [systemInstruction, composer, turns]);

  const stopSequences = useMemo(() => parseStopSequences(stopSequencesRaw), [stopSequencesRaw]);

  const estimatedInputTokens = useMemo(() => {
    const sys = interpolateTemplateVariables(systemInstruction, variableValues);
    const body = [...turns.map((t) => t.content), composer]
      .map((s) => interpolateTemplateVariables(s, variableValues))
      .join('\n');
    return estimateTokenCount(`${sys}\n${body}`);
  }, [systemInstruction, turns, composer, variableValues]);

  const sessionStats = useMemo(() => {
    const modelTurns = turns.filter((t) => t.role === 'model' && t.latencyMs != null);
    const totalTokens = turns.reduce(
      (sum, t) => sum + (t.inputTokens ?? 0) + (t.outputTokens ?? 0),
      0
    );
    const avgLatencyMs =
      modelTurns.length > 0
        ? Math.round(modelTurns.reduce((s, t) => s + (t.latencyMs ?? 0), 0) / modelTurns.length)
        : null;
    return { runs: modelTurns.length, totalTokens, avgLatencyMs };
  }, [turns]);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
    setCompareResults((prev) =>
      prev ? [{ ...prev[0], running: false }, { ...prev[1], running: false }] : null
    );
  };

  const executeCompareRun = async (promptText: string) => {
    const resolvedSys = interpolateTemplateVariables(systemInstruction, variableValues);
    const resolvedPrompt = interpolateTemplateVariables(promptText, variableValues);
    if (!resolvedPrompt.trim()) {
      onNotify('Enter a prompt to compare side by side.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);

    const initA: CompareRunResult = {
      label: 'Config A',
      modelSlug,
      engineMode,
      temperature,
      content: '',
      thinkingText: '',
      latencyMs: null,
      inputTokens: 0,
      outputTokens: 0,
      executedEngine: null,
      running: true,
    };
    const initB: CompareRunResult = {
      label: 'Config B',
      modelSlug: compareModelB,
      engineMode: compareEngineB,
      temperature: compareTempB,
      content: '',
      thinkingText: '',
      latencyMs: null,
      inputTokens: 0,
      outputTokens: 0,
      executedEngine: null,
      running: true,
    };
    setCompareResults([initA, initB]);

    const patchSide = (side: 0 | 1, updater: (cur: CompareRunResult) => CompareRunResult) => {
      setCompareResults((prev) => {
        if (!prev) return prev;
        return side === 0 ? [updater(prev[0]), prev[1]] : [prev[0], updater(prev[1])];
      });
    };

    const runOne = async (side: 0 | 1, cfg: CompareRunResult) => {
      try {
        await streamPlaygroundRun(
          {
            modelSlug: cfg.modelSlug,
            systemInstruction: resolvedSys,
            turns: [{ role: 'user', content: resolvedPrompt }],
            temperature: cfg.temperature,
            topP,
            maxOutputTokens,
            stopSequences,
            thinkingLevel,
            includeThoughts,
            responseFormat,
            webSearch,
            engineMode: cfg.engineMode,
          },
          {
            onThought: (text) =>
              patchSide(side, (c) => ({ ...c, thinkingText: c.thinkingText + text })),
            onDelta: (text) => patchSide(side, (c) => ({ ...c, content: c.content + text })),
            onDone: (meta) =>
              patchSide(side, (c) => ({
                ...c,
                latencyMs: meta.latencyMs,
                executedEngine: meta.executedEngine,
                inputTokens: meta.usage.promptTokens,
                outputTokens: meta.usage.completionTokens,
                running: false,
              })),
            onError: (msg) => patchSide(side, (c) => ({ ...c, error: msg, running: false })),
          },
          controller.signal
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          patchSide(side, (c) => ({
            ...c,
            error: err instanceof Error ? err.message : 'Run interrupted',
            running: false,
          }));
        }
      }
    };

    await Promise.all([runOne(0, initA), runOne(1, initB)]);
    setIsRunning(false);
    abortRef.current = null;
    onActivityRecorded();
  };

  const executeRun = async (
    turnsToSend: PlaygroundTurnItem[],
    overrideOpts?: {
      systemInstruction?: string;
      responseFormat?: ResponseFormat;
      thinkingLevel?: ReasoningLevel;
    }
  ) => {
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

    const resolvedSystem = interpolateTemplateVariables(
      overrideOpts?.systemInstruction ?? systemInstruction,
      variableValues
    );
    const resolvedTurns = cleanTurns.map((t) => ({
      role: t.role,
      content: interpolateTemplateVariables(t.content, variableValues),
    }));

    try {
      await streamPlaygroundRun(
        {
          modelSlug,
          systemInstruction: resolvedSystem,
          turns: resolvedTurns,
          temperature,
          topP,
          maxOutputTokens,
          stopSequences,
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
                t.id === assistantId ? { ...t, thinkingText: (t.thinkingText || '') + text } : t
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
    if (mode === 'compare') {
      const targetPrompt =
        draft ||
        [...turns].reverse().find((t) => t.role === 'user' && t.content.trim())?.content ||
        '';
      executeCompareRun(targetPrompt);
      return;
    }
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

  const handleRetryFromTurn = (turnIndex: number) => {
    const sliced = turns.slice(0, turns[turnIndex].role === 'model' ? turnIndex : turnIndex + 1);
    if (sliced.length === 0) return;
    executeRun(sliced);
  };

  const handleCopyTurn = async (turn: PlaygroundTurnItem) => {
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopiedTurnId(turn.id);
      setTimeout(() => setCopiedTurnId(null), 1500);
    } catch {
      onNotify('Could not copy message.');
    }
  };

  const handleFormatJsonTurn = (turnId: string, modeType: 'pretty' | 'minify') => {
    setTurns((prev) =>
      prev.map((t) => {
        if (t.id !== turnId) return t;
        const check = validateJsonOutput(t.content);
        if (!check.valid) return t;
        return {
          ...t,
          content: modeType === 'pretty' ? check.formatted ?? t.content : check.minified ?? t.content,
        };
      })
    );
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

    if (starter.prompt.includes('{{')) {
      setComposer(starter.prompt);
      setVariableValues({ topic: 'local-first software', audience: 'non-technical founders' });
      onNotify('Filled sample {{variables}} — edit them and click Run.');
      return;
    }

    const nextTurns: PlaygroundTurnItem[] = [
      { id: `pu-${Date.now()}`, role: 'user', content: starter.prompt },
    ];
    if (mode === 'compare') {
      setComposer(starter.prompt);
      executeCompareRun(starter.prompt);
    } else {
      executeRun(nextTurns, {
        systemInstruction: starter.system ?? systemInstruction,
        responseFormat: starter.responseFormat ?? responseFormat,
        thinkingLevel: starter.thinkingLevel ?? thinkingLevel,
      });
    }
  };

  const handleSavePreset = () => {
    const name =
      presetNameDraft.trim() ||
      systemInstruction.trim().slice(0, 28) ||
      composer.trim().slice(0, 28) ||
      `Prompt ${presets.length + 1}`;
    const preset: SavedPromptPreset = {
      id: `pre-${Date.now()}`,
      name,
      modelSlug,
      systemInstruction,
      temperature,
      topP,
      maxOutputTokens,
      stopSequencesRaw,
      thinkingLevel,
      responseFormat,
      turns: turns.map((t) => ({ role: t.role, content: t.content })),
      updatedAt: new Date().toISOString(),
    };
    setPresets((prev) => [preset, ...prev].slice(0, 30));
    setPresetNameDraft('');
    onNotify(`Saved preset "${name}".`);
  };

  const handleLoadPreset = (p: SavedPromptPreset) => {
    setModelSlug(p.modelSlug);
    setSystemInstruction(p.systemInstruction);
    setTemperature(p.temperature);
    setTopP(p.topP);
    setMaxOutputTokens(p.maxOutputTokens);
    setStopSequencesRaw(p.stopSequencesRaw);
    setThinkingLevel(p.thinkingLevel);
    setResponseFormat(p.responseFormat);
    setTurns(p.turns.map((t, i) => ({ id: `lp-${Date.now()}-${i}`, role: t.role, content: t.content })));
    setPresetsOpen(false);
    onNotify(`Loaded "${p.name}".`);
  };

  const handleExportSession = (fmt: 'md' | 'json') => {
    if (turns.length === 0) return;
    const content =
      fmt === 'json'
        ? JSON.stringify(
            { modelSlug, systemInstruction, temperature, topP, maxOutputTokens, stopSequences, responseFormat, turns },
            null,
            2
          )
        : [
            `# Axiom Playground Session`,
            `- Model: ${modelSlug} (${engineMode})`,
            `- Temp: ${temperature} | Top-P: ${topP} | Max tokens: ${maxOutputTokens}`,
            ...(systemInstruction ? [`\n## System Instructions\n${systemInstruction}`] : []),
            ...turns.map((t) => `\n## ${t.role === 'user' ? 'User' : 'Model'}\n${t.content}`),
          ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([content], { type: fmt === 'json' ? 'application/json' : 'text/markdown' })
    );
    a.download = `axiom-playground.${fmt}`;
    a.click();
  };

  const handleResetSettings = () => {
    setModelSlug('axiom-1-pro');
    setTemperature(0.7);
    setTopP(0.95);
    setMaxOutputTokens(2048);
    setStopSequencesRaw('');
    setThinkingLevel('LOW');
    setIncludeThoughts(true);
    setResponseFormat('text');
    setWebSearch(false);
    onNotify('Reset Run Settings to defaults.');
  };

  const handleClearWorkspace = () => {
    handleStop();
    setTurns([]);
    setCompareResults(null);
    setComposer('');
    setSystemInstruction('');
    onNotify('Cleared Playground.');
  };

  const codeSnippet = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    const previewTurns = composer.trim()
      ? [...turns, { role: 'user' as const, content: interpolateTemplateVariables(composer.trim(), variableValues) }]
      : turns.map((t) => ({ role: t.role, content: interpolateTemplateVariables(t.content, variableValues) }));
    return buildPlaygroundCodeSnippet(codeLang, {
      protocol: codeProtocol,
      baseUrl: origin,
      modelSlug,
      systemInstruction: interpolateTemplateVariables(systemInstruction, variableValues),
      temperature,
      topP,
      maxOutputTokens,
      stopSequences,
      responseFormat,
      turns: previewTurns,
    });
  }, [
    codeLang,
    codeProtocol,
    modelSlug,
    systemInstruction,
    temperature,
    topP,
    maxOutputTokens,
    stopSequences,
    responseFormat,
    turns,
    composer,
    variableValues,
  ]);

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

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Model */}
        <div className="space-y-1.5">
          <label htmlFor="pg-model-select" className="block text-xs font-medium text-[#334155]">
            {mode === 'compare' ? 'Model A' : 'Model'}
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

        {/* Compare B config */}
        {mode === 'compare' && (
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E4E7EC] space-y-2.5">
            <p className="text-[11px] font-semibold text-[#1D4ED8]">Config B (Side-by-Side)</p>
            <select
              aria-label="Model B"
              value={compareModelB}
              onChange={(e) => setCompareModelB(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-[#E4E7EC] rounded"
            >
              {tiers.map((t) => (
                <option key={t.id} value={t.slug}>
                  {t.name}
                </option>
              ))}
            </select>
            <div className="flex gap-1 bg-white p-0.5 rounded border border-[#E4E7EC]">
              {(['local', 'cloud'] as EngineMode[]).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => setCompareEngineB(eng)}
                  className={`flex-1 py-1 text-[11px] font-medium rounded ${
                    compareEngineB === eng ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'text-[#64748B]'
                  }`}
                >
                  {eng === 'local' ? 'Local' : 'Free Cloud'}
                </button>
              ))}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#475569]">Temp B</span>
                <span className="font-mono">{compareTempB.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={compareTempB}
                onChange={(e) => setCompareTempB(Number(e.target.value))}
                className="w-full accent-[#1D4ED8]"
              />
            </div>
          </div>
        )}

        {/* Temperature */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="pg-temp-slider" className="font-medium text-[#334155]">
              Temperature
            </label>
            <span className="font-mono tabular-nums text-[#0F172A]">{temperature.toFixed(2)}</span>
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

        {/* Top-P */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="pg-topp-slider" className="font-medium text-[#334155]">
              Top-P
            </label>
            <span className="font-mono tabular-nums text-[#0F172A]">{topP.toFixed(2)}</span>
          </div>
          <input
            id="pg-topp-slider"
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={topP}
            onChange={(e) => setTopP(Number(e.target.value))}
            className="w-full accent-[#1D4ED8]"
          />
        </div>

        {/* Output length */}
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

        {/* Stop sequences */}
        <div className="space-y-1">
          <label htmlFor="pg-stop-seq" className="block text-xs font-medium text-[#334155]">
            Stop sequences
          </label>
          <input
            id="pg-stop-seq"
            type="text"
            value={stopSequencesRaw}
            onChange={(e) => setStopSequencesRaw(e.target.value)}
            placeholder="e.g. END, ###"
            className="w-full px-2.5 py-1.5 text-xs bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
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
                  thinkingLevel === lvl ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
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
                  responseFormat === fmt ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {fmt === 'text' ? 'Plain / Markdown' : 'JSON Mode'}
              </button>
            ))}
          </div>
        </div>

        {/* Tools */}
        <div className="space-y-2.5 pt-2 border-t border-[#E4E7EC]">
          <p className="text-xs font-semibold text-[#0F172A]">Tools</p>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="flex items-center gap-2 text-xs text-[#334155]">
              <Globe className="w-3.5 h-3.5 text-[#1D4ED8]" />
              Search grounding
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

        {/* Session stats */}
        {sessionStats.runs > 0 && (
          <div className="p-2.5 rounded-lg bg-[#FAFAFB] border border-[#E4E7EC] grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <span className="block text-[#64748B]">Total tokens</span>
              <strong className="font-mono text-[#0F172A]">{sessionStats.totalTokens}</strong>
            </div>
            <div>
              <span className="block text-[#64748B]">Avg latency</span>
              <strong className="font-mono text-[#0F172A]">
                {sessionStats.avgLatencyMs !== null
                  ? sessionStats.avgLatencyMs < 1000
                    ? `${sessionStats.avgLatencyMs}ms`
                    : `${(sessionStats.avgLatencyMs / 1000).toFixed(1)}s`
                  : '—'}
              </strong>
            </div>
          </div>
        )}

        {/* Export & Hand-off */}
        <div className="space-y-2 pt-3 border-t border-[#E4E7EC]">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={turns.length === 0}
              onClick={() => handleExportSession('md')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#334155] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md disabled:opacity-40"
            >
              <Download className="w-3 h-3" />
              Export .md
            </button>
            <button
              type="button"
              disabled={turns.length === 0}
              onClick={() => handleExportSession('json')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#334155] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md disabled:opacity-40"
            >
              <Download className="w-3 h-3" />
              Export .json
            </button>
          </div>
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
      {/* Header */}
      <header className="h-14 bg-white border-b border-[#E4E7EC] px-3 sm:px-5 flex items-center justify-between gap-2 sticky top-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md whitespace-nowrap shrink-0"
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
          <div
            role="tablist"
            aria-label="Studio mode"
            className="hidden md:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] ml-1"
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              Build
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Single vs Compare Mode */}
          <div
            role="group"
            aria-label="Playground layout mode"
            className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                mode === 'single' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              Single
            </button>
            <button
              type="button"
              onClick={() => setMode('compare')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                mode === 'compare' ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              Compare
            </button>
          </div>

          {/* Saved Prompts Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setPresetsOpen((v) => !v)}
              aria-label="Saved prompts"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md whitespace-nowrap"
            >
              <Bookmark className="w-3.5 h-3.5 text-[#64748B]" />
              <span className="hidden xl:inline">Prompts</span>
              {presets.length > 0 && <span className="text-[11px] font-mono text-[#64748B]">{presets.length}</span>}
            </button>
            {presetsOpen && (
              <div className="absolute right-0 mt-1.5 w-80 bg-white border border-[#E4E7EC] rounded-lg shadow-lg z-40 overflow-hidden">
                <div className="p-2.5 border-b border-[#E4E7EC] flex items-center gap-1.5">
                  <input
                    value={presetNameDraft}
                    onChange={(e) => setPresetNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSavePreset();
                    }}
                    placeholder="Preset name..."
                    className="flex-1 px-2 py-1 text-xs border border-[#E4E7EC] rounded bg-[#FAFAFB]"
                  />
                  <button
                    type="button"
                    onClick={handleSavePreset}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    Save
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F5F9]">
                  {presets.length === 0 ? (
                    <p className="p-3 text-xs text-[#64748B]">No saved prompt presets yet.</p>
                  ) : (
                    presets.map((p) => (
                      <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#FAFAFB]">
                        <button type="button" onClick={() => handleLoadPreset(p)} className="flex-1 text-left min-w-0">
                          <p className="text-xs font-semibold text-[#0F172A] truncate">{p.name}</p>
                          <p className="text-[10px] text-[#64748B] truncate">
                            {p.modelSlug} · {p.responseFormat.toUpperCase()} · {p.turns.length} turn(s)
                          </p>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${p.name}`}
                          onClick={() => setPresets((prev) => prev.filter((x) => x.id !== p.id))}
                          className="p-1 text-[#94A3B8] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Engine toggle */}
          <div
            role="group"
            aria-label="Playground engine"
            className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => onEngineModeChange('local')}
              className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                engineMode === 'local' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              Local
            </button>
            <button
              type="button"
              onClick={() => onEngineModeChange('cloud')}
              className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                engineMode === 'cloud' ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#64748B]'
              }`}
            >
              Free Cloud
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCodeModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span className="hidden sm:inline">Get code</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileSettingsOpen(true)}
            aria-label="Open run settings"
            className="lg:hidden inline-flex items-center p-1.5 text-[#475569] border border-[#E4E7EC] rounded-md"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRunClick}
              disabled={!composer.trim() && turns.every((t) => !t.content.trim())}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-md whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run
            </button>
          )}
        </div>
      </header>

      {/* Main Split */}
      <div className="flex-1 min-h-0 flex">
        <main className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
            <div className={`${mode === 'compare' ? 'max-w-5xl' : 'max-w-3xl'} mx-auto space-y-4`}>
              {/* System Instructions */}
              <section className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSystemOpen((v) => !v)}
                  aria-expanded={systemOpen}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#0F172A] hover:bg-[#FAFAFB]"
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
                      placeholder="Give high-level instructions (supports {{variables}}, JSON keys, tone, persona)..."
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] focus:border-[#1D4ED8] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] resize-y focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SYSTEM_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setSystemInstruction(preset.text)}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#475569] bg-[#F4F5F7] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] rounded-md"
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

              {/* Dynamic {{variable}} substitution inputs */}
              {detectedVariables.length > 0 && (
                <section className="bg-[#EFF6FF]/60 border border-[#DBEAFE] rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#1D4ED8]">
                      Prompt Variables ({detectedVariables.length})
                    </span>
                    <span className="text-[11px] text-[#475569]">
                      Automatically injected when you click Run
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {detectedVariables.map((varName) => (
                      <label key={varName} className="block space-y-1">
                        <span className="font-mono text-[11px] font-semibold text-[#1E3A8A]">
                          {`{{${varName}}}`}
                        </span>
                        <input
                          type="text"
                          value={variableValues[varName] ?? ''}
                          onChange={(e) =>
                            setVariableValues((prev) => ({ ...prev, [varName]: e.target.value }))
                          }
                          placeholder={`Value for ${varName}`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#BFDBFE] rounded-md focus:outline-none focus:border-[#1D4ED8]"
                        />
                      </label>
                    ))}
                  </div>
                </section>
              )}

              {/* Compare Side-by-Side Output */}
              {mode === 'compare' && (
                <div className="space-y-3">
                  {!compareResults ? (
                    <div className="bg-white border border-dashed border-[#CBD5E1] rounded-lg p-6 text-center space-y-1.5">
                      <p className="text-sm font-semibold text-[#0F172A]">Side-by-Side Compare Mode</p>
                      <p className="text-xs text-[#64748B]">
                        Type one prompt below and click Run to execute Config A ({modelSlug} · {engineMode}) vs Config B ({compareModelB} · {compareEngineB}) simultaneously.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {compareResults.map((res) => {
                        const cmpJson =
                          res.content.trim() &&
                          (responseFormat === 'json' ||
                            res.content.trim().startsWith('{') ||
                            res.content.trim().startsWith('['))
                            ? validateJsonOutput(res.content)
                            : null;
                        return (
                          <div key={res.label} className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden flex flex-col">
                            <div className="px-3.5 py-2 border-b border-[#F1F5F9] bg-[#FAFAFB] flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-[#0F172A] truncate">
                                  {res.label} · {res.modelSlug} ({res.engineMode})
                                </span>
                                {cmpJson && (
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                                      cmpJson.valid ? 'bg-[#DCFCE7] text-[#166534]' : 'bg-[#FEE2E2] text-[#991B1B]'
                                    }`}
                                  >
                                    {cmpJson.valid ? 'Valid JSON' : 'Invalid JSON'}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono text-[#64748B] shrink-0">
                                {res.running
                                  ? 'Running...'
                                  : `${res.inputTokens + res.outputTokens} tok · ${res.latencyMs ?? 0}ms`}
                              </span>
                            </div>
                            <div className="p-3.5 flex-1 text-sm leading-relaxed">
                              {res.error ? (
                                <p className="text-xs text-[#991B1B]">{res.error}</p>
                              ) : cmpJson?.valid ? (
                                <pre className="p-3 rounded-lg bg-[#0F172A] text-[#E2E8F0] text-xs font-mono leading-relaxed overflow-x-auto">
                                  <code>{cmpJson.formatted ?? res.content}</code>
                                </pre>
                              ) : res.content ? (
                                <MarkdownRenderer content={res.content} />
                              ) : (
                                <div className="flex items-center gap-2 text-xs text-[#64748B]">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                                  Generating...
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Single Mode: Starters OR Multi-Turn List */}
              {mode === 'single' && (turns.length === 0 ? (
                <div className="pt-3 space-y-4">
                  <div className="space-y-1">
                    <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                      Test prompts with full control
                    </h1>
                    <p className="text-xs text-[#64748B]">
                      Use System Instructions, <code className="text-[#1D4ED8]">{`{{variables}}`}</code>, JSON Mode validation, or switch to <strong>Compare</strong> to benchmark two configs side by side.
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

                  {turns.map((turn, idx) => {
                    const isRaw = Boolean(rawViewIds[turn.id]);
                    const isThoughtOpen = Boolean(expandedThoughts[turn.id]);
                    const jsonCheck =
                      turn.role === 'model' &&
                      turn.content.trim() &&
                      (responseFormat === 'json' || turn.content.trim().startsWith('{') || turn.content.trim().startsWith('['))
                        ? validateJsonOutput(turn.content)
                        : null;

                    return (
                      <div
                        key={turn.id}
                        className={`bg-white border rounded-lg overflow-hidden ${
                          turn.role === 'user' ? 'border-[#DBEAFE]' : 'border-[#E4E7EC]'
                        }`}
                      >
                        <div className="px-3.5 py-2 border-b border-[#F1F5F9] flex items-center justify-between gap-2 bg-[#FAFAFB] flex-wrap">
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
                              title="Toggle role between User and Model"
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                turn.role === 'user'
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : 'bg-[#F1F5F9] text-[#0F172A]'
                              }`}
                            >
                              {turn.role === 'user' ? 'User' : 'Model'}
                            </button>

                            {turn.latencyMs !== undefined && turn.latencyMs !== null && (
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

                            {jsonCheck && (
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                  jsonCheck.valid
                                    ? 'bg-[#DCFCE7] text-[#166534]'
                                    : 'bg-[#FEE2E2] text-[#991B1B]'
                                }`}
                              >
                                {jsonCheck.valid ? 'Valid JSON' : 'Invalid JSON'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {jsonCheck?.valid && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleFormatJsonTurn(turn.id, 'pretty')}
                                  className="text-[11px] font-medium text-[#475569] hover:text-[#1D4ED8]"
                                >
                                  Format
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleFormatJsonTurn(turn.id, 'minify')}
                                  className="text-[11px] font-medium text-[#475569] hover:text-[#1D4ED8]"
                                >
                                  Minify
                                </button>
                              </>
                            )}
                            {turn.role === 'model' && turn.content && (
                              <button
                                type="button"
                                onClick={() => setRawViewIds((prev) => ({ ...prev, [turn.id]: !isRaw }))}
                                className="text-[11px] font-medium text-[#64748B] hover:text-[#0F172A]"
                              >
                                {isRaw ? 'Formatted' : 'Edit'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() => handleRetryFromTurn(idx)}
                              aria-label="Regenerate from this turn"
                              title="Regenerate from this turn"
                              className="p-1 text-[#64748B] hover:text-[#1D4ED8] disabled:opacity-35 rounded"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyTurn(turn)}
                              aria-label="Copy turn text"
                              title="Copy message"
                              className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
                            >
                              {copiedTurnId === turn.id ? (
                                <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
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
                                  setExpandedThoughts((prev) => ({ ...prev, [turn.id]: !isThoughtOpen }))
                                }
                                className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <Brain className="w-3 h-3 text-[#1D4ED8]" />
                                  Thinking trace
                                </span>
                                {isThoughtOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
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
                            jsonCheck?.valid ? (
                              <pre className="p-3 rounded-lg bg-[#0F172A] text-[#E2E8F0] text-xs font-mono leading-relaxed overflow-x-auto">
                                <code>{turn.content}</code>
                              </pre>
                            ) : (
                              <div className="text-sm leading-relaxed text-[#0F172A]">
                                <MarkdownRenderer content={turn.content} />
                              </div>
                            )
                          ) : (
                            <div className="flex items-center gap-2 text-xs text-[#64748B]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                              Generating response...
                            </div>
                          )}

                          {turn.fallbackNotice && (
                            <p className="text-[11px] text-[#B45309]">{turn.fallbackNotice}</p>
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
              ))}
            </div>
          </div>

          {/* Bottom Composer */}
          <div className="border-t border-[#E4E7EC] bg-white px-4 sm:px-6 py-3 shrink-0">
            <div className={`${mode === 'compare' ? 'max-w-5xl' : 'max-w-3xl'} mx-auto border border-[#E4E7EC] focus-within:border-[#1D4ED8] rounded-lg bg-[#FAFAFB] focus-within:bg-white transition-colors`}>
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
                placeholder="Type a prompt (supports {{variables}})... Press Ctrl+Enter to Run"
                className="w-full px-3.5 pt-2.5 pb-1 text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] resize-none focus:outline-none"
              />
              <div className="px-3 pb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {mode === 'single' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleAddTurnOnly('user')}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded"
                      >
                        <Plus className="w-3 h-3" />
                        User
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddTurnOnly('model')}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded"
                      >
                        <Plus className="w-3 h-3" />
                        Model
                      </button>
                    </>
                  )}
                  <span className="text-[11px] font-mono text-[#64748B] truncate ml-1">
                    ~{estimatedInputTokens} input tok
                  </span>
                </div>

                <button
                  type="button"
                  disabled={isRunning || (!composer.trim() && turns.every((t) => !t.content.trim()))}
                  onClick={handleRunClick}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-md whitespace-nowrap"
                >
                  <Play className="w-3 h-3 fill-current" />
                  {mode === 'compare' ? 'Compare' : 'Run'}
                </button>
              </div>
            </div>
          </div>
        </main>

        {/* Desktop Settings Panel */}
        <aside aria-label="Run settings" className="hidden lg:block w-[290px] shrink-0 border-l border-[#E4E7EC] h-full">
          {renderSettingsPanel()}
        </aside>

        {/* Mobile Settings Drawer */}
        {mobileSettingsOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex justify-end">
            <div className="fixed inset-0 bg-[#0F172A]/25" onClick={() => setMobileSettingsOpen(false)} aria-hidden="true" />
            <div className="relative w-80 max-w-[88vw] h-full border-l border-[#E4E7EC] bg-white">
              {renderSettingsPanel()}
            </div>
          </div>
        )}
      </div>

      {/* Multi-Protocol Get Code Modal */}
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
                  Keyless-ready call matching your current Playground settings across 3 API formats.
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

            <div className="px-4 pt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
                  {(['openai', 'claude', 'gemini'] as SnippetProtocol[]).map((proto) => (
                    <button
                      key={proto}
                      type="button"
                      onClick={() => setCodeProtocol(proto)}
                      className={`px-2.5 py-1 text-xs font-medium rounded ${
                        codeProtocol === proto ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#64748B]'
                      }`}
                    >
                      {proto === 'openai' ? 'OpenAI' : proto === 'claude' ? 'Claude' : 'Gemini REST'}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
                  {(['curl', 'javascript', 'python'] as SnippetLanguage[]).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setCodeLang(lang)}
                      className={`px-2.5 py-1 text-xs font-medium rounded ${
                        codeLang === lang ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
                      }`}
                    >
                      {lang === 'curl' ? 'cURL' : lang === 'javascript' ? 'JavaScript' : 'Python'}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleCopySnippet}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md"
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
