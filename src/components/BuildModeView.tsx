import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FlaskConical,
  KeyRound,
  Link2,
  Loader2,
  Monitor,
  Play,
  RotateCcw,
  Smartphone,
  Unlock,
  Wrench,
} from 'lucide-react';
import type { ApiAccessMode, EngineMode } from '../types';
import { generateBuildAppApi } from '../lib/api';

interface BuildChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  engineUsed?: EngineMode;
  latencyMs?: number;
}

interface BuildModeViewProps {
  engineMode: EngineMode;
  onEngineModeChange: (mode: EngineMode) => void;
  apiAccessMode: ApiAccessMode;
  onToggleApiAccessMode: () => void;
  initialPromptSeed?: string | null;
  onConsumePromptSeed?: () => void;
  onBackToChat: () => void;
  onSwitchToPlayground: () => void;
  onOpenAdvancedPortal: () => void;
  onActivityRecorded: () => void;
  onNotify: (message: string) => void;
}

const STORAGE_KEY = 'axiom_build_workspace_v1';

const STARTER_BUILDS: Array<{ title: string; subtitle: string; prompt: string }> = [
  {
    title: 'Pomodoro Focus Timer',
    subtitle: 'Work/break intervals with session counter and task checklist',
    prompt: 'Build a clean Pomodoro focus timer with 25/5/15 minute modes and a session task list',
  },
  {
    title: 'Arcade Snake Game',
    subtitle: 'Playable canvas snake game with score tracking and touch controls',
    prompt: 'Build a playable arcade snake game with arrow keys, on-screen controls, and high score',
  },
  {
    title: 'Scientific Calculator',
    subtitle: 'Responsive calculator with chained operations and live expression view',
    prompt: 'Build a clean scientific calculator with expression preview, backspace, and square root',
  },
  {
    title: 'Personal Habit Tracker',
    subtitle: '7-day interactive grid with custom habits and weekly progress bar',
    prompt: 'Build a weekly habit tracker with custom habit creation and live completion percentage',
  },
];

function injectRuntimeErrorBridge(html: string): string {
  const bridge = `<script>(function(){window.addEventListener('error',function(e){try{parent.postMessage({type:'axiom-build-error',message:e.message||'Runtime script error'},'*');}catch(_){}});window.addEventListener('unhandledrejection',function(e){try{parent.postMessage({type:'axiom-build-error',message:String(e.reason||'Unhandled promise rejection')},'*');}catch(_){}});})();</script>`;
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${bridge}`);
  }
  return `${bridge}${html}`;
}

function loadSavedWorkspace(): {
  title: string;
  code: string;
  messages: BuildChatItem[];
} | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      title?: unknown;
      code?: unknown;
      messages?: unknown;
    };
    if (typeof parsed.code !== 'string' || !Array.isArray(parsed.messages)) return null;
    return {
      title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'Untitled App',
      code: parsed.code,
      messages: parsed.messages.slice(-30) as BuildChatItem[],
    };
  } catch {
    return null;
  }
}

export function BuildModeView({
  engineMode,
  onEngineModeChange,
  apiAccessMode,
  onToggleApiAccessMode,
  initialPromptSeed,
  onConsumePromptSeed,
  onBackToChat,
  onSwitchToPlayground,
  onOpenAdvancedPortal,
  onActivityRecorded,
  onNotify,
}: BuildModeViewProps) {
  const saved = useMemo(() => loadSavedWorkspace(), []);
  const [appTitle, setAppTitle] = useState<string>(saved?.title ?? 'Untitled App');
  const [code, setCode] = useState<string>(saved?.code ?? '');
  const [renderedCode, setRenderedCode] = useState<string>(saved?.code ?? '');
  const [messages, setMessages] = useState<BuildChatItem[]>(saved?.messages ?? []);

  const [prompt, setPrompt] = useState('');

  useEffect(() => {
    if (!initialPromptSeed) return;
    setPrompt(initialPromptSeed);
    onConsumePromptSeed?.();
  }, [initialPromptSeed, onConsumePromptSeed]);
  const [isBuilding, setIsBuilding] = useState(false);
  const [activePaneTab, setActivePaneTab] = useState<'preview' | 'code'>('preview');
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [runNonce, setRunNonce] = useState(0);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedApiUrl, setCopiedApiUrl] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const hasUnsavedCodeEdits = code !== renderedCode;

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          title: appTitle,
          code,
          messages: messages.slice(-30),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [appTitle, code, messages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isBuilding]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; message?: string } | null;
      if (data && data.type === 'axiom-build-error' && typeof data.message === 'string') {
        setRuntimeError(data.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleRun = () => {
    if (!code.trim()) {
      onNotify('Type a prompt on the left to build an app first.');
      return;
    }
    setRuntimeError(null);
    setRenderedCode(code);
    setActivePaneTab('preview');
    setRunNonce((n) => n + 1);
    onNotify(`Running "${appTitle}"`);
  };

  const handleBuildPrompt = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text || isBuilding) return;

    const userMsg: BuildChatItem = {
      id: `bu-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const nextHistory = [...messages, userMsg].slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setPrompt('');
    setIsBuilding(true);
    setRuntimeError(null);

    try {
      const result = await generateBuildAppApi({
        prompt: text,
        currentCode: code.trim() ? code : undefined,
        history: nextHistory.slice(0, -1),
        engineMode,
      });

      setAppTitle(result.title);
      setCode(result.html);
      setRenderedCode(result.html);
      setActivePaneTab('preview');
      setRunNonce((n) => n + 1);

      const assistantMsg: BuildChatItem = {
        id: `ba-${Date.now() + 1}`,
        role: 'assistant',
        content: result.summary,
        engineUsed: result.engineUsed,
        latencyMs: result.latencyMs,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      onActivityRecorded();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not build app right now.';
      setMessages((prev) => [
        ...prev,
        {
          id: `be-${Date.now() + 1}`,
          role: 'assistant',
          content: `Build paused: ${msg}`,
        },
      ]);
    } finally {
      setIsBuilding(false);
    }
  };

  const handleNewProject = () => {
    setAppTitle('Untitled App');
    setCode('');
    setRenderedCode('');
    setMessages([]);
    setRuntimeError(null);
    setActivePaneTab('preview');
    onNotify('Started a clean Build workspace.');
  };

  const handleCopyCode = async () => {
    if (!code.trim()) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      onNotify('Could not copy code.');
    }
  };

  const handleCopyApiUrl = async () => {
    const endpoint = `${window.location.origin}/v1/chat/completions`;
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopiedApiUrl(true);
      onNotify(`Copied API endpoint: ${endpoint}`);
      setTimeout(() => setCopiedApiUrl(false), 1600);
    } catch {
      onNotify(endpoint);
    }
  };

  const handleDownloadHtml = () => {
    if (!code.trim()) return;
    const blob = new Blob([code], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = appTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'axiom-app';
    a.href = url;
    a.download = `${safeName}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const iframeSrcDoc = useMemo(() => {
    if (!renderedCode.trim()) return '';
    return injectRuntimeErrorBridge(renderedCode);
  }, [renderedCode]);

  const isApiOpen = apiAccessMode === 'open';

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#FAFAFB] text-[#0F172A] flex flex-col">
      {/* Clean Single-Row Top Bar */}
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
            Axiom Build
          </span>

          {/* 1-tap switch between separate Playground and Build modes */}
          <div
            role="tablist"
            aria-label="Studio mode"
            className="hidden md:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] ml-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onSwitchToPlayground}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Playground
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-white text-[#1D4ED8] rounded shadow-2xs whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              Build
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* 1-Tap API Switch */}
          <div className="inline-flex items-center border border-[#E4E7EC] rounded-md bg-[#FAFAFB] overflow-hidden">
            <button
              type="button"
              onClick={onToggleApiAccessMode}
              title={
                isApiOpen
                  ? 'API is Open (no key needed). Tap once to lock with API keys.'
                  : 'API requires a key. Tap once to switch back to Open keyless mode.'
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F4F5F7] transition-colors whitespace-nowrap shrink-0"
            >
              {isApiOpen ? (
                <Unlock className="w-3.5 h-3.5 text-[#16A34A]" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
              )}
              <span>{isApiOpen ? 'API: Open' : 'API: Key'}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyApiUrl}
              aria-label="Copy API endpoint URL"
              title="Copy live API endpoint URL"
              className="px-2 py-1.5 border-l border-[#E4E7EC] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F5F7] transition-colors shrink-0"
            >
              {copiedApiUrl ? (
                <Check className="w-3.5 h-3.5 text-[#16A34A]" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* 1-Tap Engine Switch */}
          <div
            role="group"
            aria-label="Build engine"
            className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => onEngineModeChange('local')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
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
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                engineMode === 'cloud'
                  ? 'bg-white text-[#1D4ED8] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Free Cloud
            </button>
          </div>

          {/* Primary 1-Tap Run Action */}
          <button
            type="button"
            onClick={handleRun}
            disabled={!code.trim() || isBuilding}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{hasUnsavedCodeEdits ? 'Run Edits' : 'Run'}</span>
          </button>

          {/* Quiet secondary link to full Developer Portal */}
          <button
            type="button"
            onClick={onOpenAdvancedPortal}
            className="hidden md:inline-flex items-center px-2 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
          >
            API Portal
          </button>
        </div>
      </header>

      {/* Main Split Build Mode Window: Chat on Left + Live Preview/Code on Right */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Pane: AI Builder Chat */}
        <section
          aria-label="Build prompt chat"
          className="w-full lg:w-[400px] xl:w-[430px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-[#E4E7EC] flex flex-col min-h-[380px] lg:min-h-0"
        >
          {/* Chat Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-5 pt-2">
                <div className="space-y-1.5">
                  <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                    What do you want to build?
                  </h1>
                  <p className="text-xs text-[#64748B] leading-relaxed">
                    Describe any app, game, calculator, or tool. Axiom writes the code and runs it live on the right.
                  </p>
                </div>

                <div className="space-y-2">
                  {STARTER_BUILDS.map((starter) => (
                    <button
                      key={starter.title}
                      type="button"
                      disabled={isBuilding}
                      onClick={() => handleBuildPrompt(starter.prompt)}
                      className="w-full text-left p-3 bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-lg transition-colors space-y-0.5 disabled:opacity-50"
                    >
                      <p className="text-xs font-semibold text-[#0F172A]">{starter.title}</p>
                      <p className="text-[11px] text-[#64748B] leading-snug">{starter.subtitle}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={
                      msg.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start space-y-1'
                    }
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[88%] px-3.5 py-2.5 bg-[#EFF6FF] text-[#0F172A] border border-[#DBEAFE] rounded-lg text-xs leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                          <span className="font-semibold text-[#0F172A]">Axiom Build</span>
                          {msg.latencyMs !== undefined && (
                            <span className="font-mono tabular-nums">
                              {msg.engineUsed === 'local' ? 'Local' : 'Free Cloud'} ·{' '}
                              {msg.latencyMs < 1000
                                ? `${msg.latencyMs}ms`
                                : `${(msg.latencyMs / 1000).toFixed(1)}s`}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#334155] leading-relaxed">{msg.content}</p>
                      </div>
                    )}
                  </div>
                ))}

                {isBuilding && (
                  <div className="flex items-center gap-2 text-xs text-[#475569] py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D4ED8]" />
                    <span>
                      {code.trim() ? 'Updating your app...' : 'Building your app...'}
                    </span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </>
            )}
          </div>

          {/* Prompt Composer */}
          <div className="p-3 border-t border-[#E4E7EC] bg-white shrink-0">
            <div className="border border-[#E4E7EC] focus-within:border-[#1D4ED8] rounded-lg bg-[#FAFAFB] focus-within:bg-white transition-colors">
              <label htmlFor="build-prompt-input" className="sr-only">
                Describe what you want to build
              </label>
              <textarea
                id="build-prompt-input"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleBuildPrompt();
                  }
                }}
                placeholder={
                  code.trim()
                    ? 'Ask for changes (e.g. "Switch to dark mode" or "Add a reset button")...'
                    : 'Describe what you want to build...'
                }
                className="w-full px-3 pt-2.5 pb-1 text-xs sm:text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] resize-none focus:outline-none"
              />
              <div className="px-2.5 pb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#64748B] truncate">
                  {code.trim() ? 'Iterates on live app' : 'Single-file HTML, CSS & JS'}
                </span>
                <button
                  type="button"
                  disabled={!prompt.trim() || isBuilding}
                  onClick={() => handleBuildPrompt()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  Build
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Right Pane: Live App Runner & Editable Code View */}
        <section
          aria-label="Live app preview and code"
          className="flex-1 min-w-0 flex flex-col bg-[#FAFAFB] min-h-[520px] lg:min-h-0"
        >
          {/* Compact Workspace Sub-bar */}
          <div className="h-11 px-4 bg-white border-b border-[#E4E7EC] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div
                role="tablist"
                aria-label="Workspace view"
                className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePaneTab === 'preview'}
                  onClick={() => setActivePaneTab('preview')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    activePaneTab === 'preview'
                      ? 'bg-white text-[#0F172A] shadow-2xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePaneTab === 'code'}
                  onClick={() => setActivePaneTab('code')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    activePaneTab === 'code'
                      ? 'bg-white text-[#0F172A] shadow-2xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Code
                </button>
              </div>

              <span className="text-xs font-medium text-[#475569] truncate">
                {appTitle}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activePaneTab === 'preview' && code.trim() && (
                <div
                  role="group"
                  aria-label="Preview viewport size"
                  className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] mr-1"
                >
                  <button
                    type="button"
                    onClick={() => setViewportMode('desktop')}
                    aria-label="Desktop preview"
                    className={`p-1 rounded transition-colors ${
                      viewportMode === 'desktop'
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewportMode('mobile')}
                    aria-label="Mobile preview"
                    className={`p-1 rounded transition-colors ${
                      viewportMode === 'mobile'
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={!code.trim()}
                onClick={handleCopyCode}
                aria-label="Copy HTML code"
                title="Copy HTML code"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-40 rounded-md transition-colors"
              >
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                disabled={!code.trim()}
                onClick={handleDownloadHtml}
                aria-label="Download HTML file"
                title="Download standalone HTML app"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-40 rounded-md transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={!code.trim() && messages.length === 0}
                onClick={handleNewProject}
                aria-label="Reset workspace"
                title="Start a new app"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                New
              </button>
            </div>
          </div>

          {/* Canvas Body */}
          <div className="flex-1 min-h-0 flex flex-col relative">
            {activePaneTab === 'preview' ? (
              renderedCode.trim() ? (
                <div className="flex-1 min-h-0 flex items-center justify-center p-0 sm:p-4 overflow-auto">
                  <div
                    className={`bg-white h-full transition-all duration-200 overflow-hidden ${
                      viewportMode === 'mobile'
                        ? 'w-[390px] max-w-full border border-[#E4E7EC] rounded-xl shadow-xs'
                        : 'w-full border border-[#E4E7EC] sm:rounded-lg'
                    }`}
                  >
                    <iframe
                      key={`${runNonce}-${viewportMode}`}
                      title={appTitle}
                      sandbox="allow-scripts allow-forms"
                      srcDoc={iframeSrcDoc}
                      className="w-full h-full border-0 bg-white block"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <div className="max-w-sm space-y-2.5">
                    <div className="w-10 h-10 mx-auto rounded-lg bg-white border border-[#E4E7EC] flex items-center justify-center">
                      <Wrench className="w-5 h-5 text-[#1D4ED8]" />
                    </div>
                    <h2 className="text-sm font-semibold text-[#0F172A]">
                      Live App Preview
                    </h2>
                    <p className="text-xs text-[#64748B] leading-relaxed">
                      Pick a starter on the left or describe what you want to build. Your app will render and run live right here.
                    </p>
                  </div>
                </div>
              )
            ) : (
              <div className="flex-1 min-h-0 flex flex-col bg-white">
                <label htmlFor="build-code-editor" className="sr-only">
                  Editable app HTML source code
                </label>
                <textarea
                  id="build-code-editor"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleRun();
                    }
                  }}
                  spellCheck={false}
                  placeholder="<!-- Build an app with chat on the left, or paste HTML/CSS/JS here and click Run -->"
                  className="flex-1 min-h-[440px] lg:min-h-0 w-full h-full p-4 text-xs font-mono leading-relaxed text-[#0F172A] bg-white resize-none focus:outline-none"
                />
              </div>
            )}

            {/* Inline Runtime Error Bar (only shown if preview throws a real JS error) */}
            {runtimeError && (
              <div
                role="alert"
                className="px-4 py-2.5 bg-[#FEF2F2] border-t border-[#FECACA] flex items-center justify-between gap-3 text-xs text-[#991B1B]"
              >
                <span className="truncate font-mono">{runtimeError}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBuilding}
                    onClick={() => handleBuildPrompt(`Fix this runtime error: ${runtimeError}`)}
                    className="px-2.5 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded transition-colors whitespace-nowrap"
                  >
                    Fix with AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuntimeError(null)}
                    className="text-xs font-medium text-[#991B1B] hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
