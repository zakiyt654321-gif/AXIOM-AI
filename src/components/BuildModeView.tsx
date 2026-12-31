import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  FlaskConical,
  FolderOpen,
  History,
  KeyRound,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Trash2,
  Undo2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import type { ApiAccessMode, EngineMode } from '../types';
import { generateBuildAppApi } from '../lib/api';
import { formatHtmlSource } from '../shared/freeCloudText';

interface BuildChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  engineUsed?: EngineMode;
  latencyMs?: number;
}

interface BuildVersionSnapshot {
  id: string;
  label: string;
  code: string;
  timestamp: string;
  engineUsed?: EngineMode;
}

interface BuildProjectRecord {
  id: string;
  title: string;
  code: string;
  messages: BuildChatItem[];
  versions: BuildVersionSnapshot[];
  updatedAt: string;
}

interface ConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error';
  message: string;
  time: string;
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

const PROJECTS_KEY = 'axiom_build_projects_v2';
const LEGACY_KEY = 'axiom_build_workspace_v1';

const STARTER_CATEGORIES: Array<{ label: string; category: string; subtitle: string; prompt: string }> = [
  {
    label: 'Pomodoro Focus Timer',
    category: 'Productivity',
    subtitle: 'Work/break intervals, session counter, and task list',
    prompt: 'Build a clean Pomodoro focus timer with 25/5/15 minute modes and a session task list',
  },
  {
    label: 'Kanban Task Board',
    category: 'Productivity',
    subtitle: '3-column board with priority tags, search, and auto-save',
    prompt: 'Build a Kanban task board with To Do, In Progress, and Done columns',
  },
  {
    label: 'Budget & Expense Tracker',
    category: 'Finance',
    subtitle: 'Income/expense KPIs, category chart, and CSV export',
    prompt: 'Build a personal budget and expense tracker with category bar chart and CSV export',
  },
  {
    label: 'Arcade Snake Game',
    category: 'Game',
    subtitle: 'Canvas snake with keyboard + D-pad controls and best score',
    prompt: 'Build a playable arcade snake game with arrow keys, on-screen controls, and high score',
  },
  {
    label: 'Tic-Tac-Toe Arena',
    category: 'Game',
    subtitle: 'Classic 3×3 game with smart AI opponent and scoreboard',
    prompt: 'Build a tic-tac-toe game with an AI opponent and live score tracking',
  },
  {
    label: 'Markdown Notes Studio',
    category: 'Writing',
    subtitle: 'Split live Markdown editor, preview, multi-note sidebar & .md export',
    prompt: 'Build a markdown notes editor with live preview and multiple saved notes',
  },
  {
    label: 'Dev & Password Toolkit',
    category: 'Utility',
    subtitle: 'Password generator, JSON formatter, Base64, and UUID v4',
    prompt: 'Build a password generator and JSON formatter developer toolkit',
  },
  {
    label: 'Beat Maker Drum Pad',
    category: 'Creative',
    subtitle: '8-step Web Audio drum sequencer with BPM slider',
    prompt: 'Build a beat maker drum pad sequencer with kick, snare, hi-hat, and BPM slider',
  },
];

const QUICK_REFINES: Array<{ label: string; prompt: string }> = [
  { label: 'Dark mode', prompt: 'Switch to dark mode' },
  { label: 'Emerald accent', prompt: 'Change accent color to emerald' },
  { label: 'Animations', prompt: 'Add smooth hover and entrance animations' },
  { label: 'Save & Reset bar', prompt: 'Add export download and reset button bar' },
  { label: 'Mobile polish', prompt: 'Make the layout mobile friendly and responsive' },
  { label: 'Mono font', prompt: 'Switch to monospace font' },
];

function createEmptyProject(title = 'Untitled App'): BuildProjectRecord {
  return {
    id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    code: '',
    messages: [],
    versions: [],
    updatedAt: new Date().toISOString(),
  };
}

function loadProjects(): { projects: BuildProjectRecord[]; activeId: string } {
  try {
    const raw = window.localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { projects?: BuildProjectRecord[]; activeId?: string };
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        const activeId =
          parsed.activeId && parsed.projects.some((p) => p.id === parsed.activeId)
            ? parsed.activeId
            : parsed.projects[0].id;
        return { projects: parsed.projects.slice(0, 20), activeId };
      }
    }
    const legacy = window.localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const p = JSON.parse(legacy) as { title?: string; code?: string; messages?: BuildChatItem[] };
      if (typeof p.code === 'string' && (p.code || (Array.isArray(p.messages) && p.messages.length > 0))) {
        const migrated: BuildProjectRecord = {
          id: 'proj-migrated',
          title: p.title || 'Untitled App',
          code: p.code,
          messages: Array.isArray(p.messages) ? p.messages.slice(-40) : [],
          versions: p.code
            ? [{ id: 'v-init', label: 'Initial build', code: p.code, timestamp: new Date().toISOString() }]
            : [],
          updatedAt: new Date().toISOString(),
        };
        return { projects: [migrated], activeId: migrated.id };
      }
    }
  } catch {
    // Ignore parse errors
  }
  const fresh = createEmptyProject();
  return { projects: [fresh], activeId: fresh.id };
}

function injectRuntimeBridge(html: string): string {
  const bridge = `<script>(function(){
    function post(level, args){
      try {
        var msg = Array.prototype.slice.call(args).map(function(a){
          if (a && typeof a === 'object') { try { return JSON.stringify(a); } catch(_) { return String(a); } }
          return String(a);
        }).join(' ');
        parent.postMessage({ type: 'axiom-build-console', level: level, message: msg.slice(0, 600) }, '*');
      } catch(_) {}
    }
    ['log','warn','error'].forEach(function(lvl){
      var orig = console[lvl];
      console[lvl] = function(){ post(lvl, arguments); if (orig) return orig.apply(console, arguments); };
    });
    window.addEventListener('error', function(e){
      post('error', [e.message || 'Runtime script error']);
      try { parent.postMessage({ type: 'axiom-build-error', message: e.message || 'Runtime script error' }, '*'); } catch(_) {}
    });
    window.addEventListener('unhandledrejection', function(e){
      var r = String(e.reason || 'Unhandled promise rejection');
      post('error', [r]);
      try { parent.postMessage({ type: 'axiom-build-error', message: r }, '*'); } catch(_) {}
    });
  })();</script>`;
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${bridge}`);
  }
  return `${bridge}${html}`;
}

function timeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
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
  const initial = useMemo(() => loadProjects(), []);
  const [projects, setProjects] = useState<BuildProjectRecord[]>(initial.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initial.activeId);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const [code, setCode] = useState<string>(activeProject.code);
  const [renderedCode, setRenderedCode] = useState<string>(activeProject.code);
  const [historyIndex, setHistoryIndex] = useState<number>(Math.max(0, activeProject.versions.length - 1));

  const [prompt, setPrompt] = useState('');
  const [isBuilding, setIsBuilding] = useState(false);
  const [activePaneTab, setActivePaneTab] = useState<'preview' | 'code' | 'split'>('preview');
  const [viewportMode, setViewportMode] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [fullscreenPreview, setFullscreenPreview] = useState(false);
  const [runNonce, setRunNonce] = useState(0);

  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedApiUrl, setCopiedApiUrl] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(activeProject.title);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!initialPromptSeed) return;
    setPrompt(initialPromptSeed);
    onConsumePromptSeed?.();
  }, [initialPromptSeed, onConsumePromptSeed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        PROJECTS_KEY,
        JSON.stringify({ projects: projects.slice(0, 20), activeId: activeProjectId })
      );
    } catch {
      // Ignore quota errors
    }
  }, [projects, activeProjectId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeProject.messages.length, isBuilding]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; message?: string; level?: string } | null;
      if (!data) return;
      if (data.type === 'axiom-build-error' && typeof data.message === 'string') {
        setRuntimeError(data.message);
      } else if (data.type === 'axiom-build-console' && typeof data.message === 'string') {
        const level =
          data.level === 'error' || data.level === 'warn' ? data.level : 'log';
        setConsoleLogs((prev) => [
          ...prev.slice(-79),
          {
            id: `cl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            level,
            message: data.message as string,
            time: new Date().toLocaleTimeString([], { hour12: false }),
          },
        ]);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreenPreview(false);
        setProjectsOpen(false);
        setHistoryOpen(false);
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const updateActiveProject = (updater: (p: BuildProjectRecord) => BuildProjectRecord) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? { ...updater(p), updatedAt: new Date().toISOString() } : p))
    );
  };

  const switchProject = (project: BuildProjectRecord) => {
    setActiveProjectId(project.id);
    setCode(project.code);
    setRenderedCode(project.code);
    setTitleDraft(project.title);
    setHistoryIndex(Math.max(0, project.versions.length - 1));
    setRuntimeError(null);
    setConsoleLogs([]);
    setProjectsOpen(false);
    setHistoryOpen(false);
    setRunNonce((n) => n + 1);
  };

  const handleCreateProject = () => {
    const fresh = createEmptyProject();
    setProjects((prev) => [fresh, ...prev].slice(0, 20));
    switchProject(fresh);
    onNotify('Created a new Build project.');
  };

  const handleDeleteProject = (id: string) => {
    if (projects.length <= 1) {
      const fresh = createEmptyProject();
      setProjects([fresh]);
      switchProject(fresh);
      return;
    }
    const nextList = projects.filter((p) => p.id !== id);
    setProjects(nextList);
    if (id === activeProject.id) {
      switchProject(nextList[0]);
    }
  };

  const commitTitleEdit = () => {
    const trimmed = titleDraft.trim() || 'Untitled App';
    updateActiveProject((p) => ({ ...p, title: trimmed }));
    setTitleDraft(trimmed);
    setEditingTitle(false);
  };

  const hasUnsavedCodeEdits = code !== renderedCode;

  const handleRun = () => {
    if (!code.trim()) {
      onNotify('Type a prompt on the left to build an app first.');
      return;
    }
    setRuntimeError(null);
    setConsoleLogs([]);
    setRenderedCode(code);
    updateActiveProject((p) => ({ ...p, code }));
    if (activePaneTab === 'code') setActivePaneTab('preview');
    setRunNonce((n) => n + 1);
    onNotify(`Running "${activeProject.title}"`);
  };

  const handleFormatCode = () => {
    if (!code.trim()) return;
    const formatted = formatHtmlSource(code);
    setCode(formatted);
    updateActiveProject((p) => ({ ...p, code: formatted }));
    onNotify('Formatted HTML source.');
  };

  const restoreVersion = (index: number) => {
    const target = activeProject.versions[index];
    if (!target) return;
    setHistoryIndex(index);
    setCode(target.code);
    setRenderedCode(target.code);
    setRuntimeError(null);
    setConsoleLogs([]);
    setRunNonce((n) => n + 1);
    updateActiveProject((p) => ({ ...p, code: target.code }));
    setHistoryOpen(false);
    onNotify(`Restored v${index + 1}: ${target.label}`);
  };

  const handleBuildPrompt = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text || isBuilding) return;

    const userMsg: BuildChatItem = {
      id: `bu-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const nextHistory = [...activeProject.messages, userMsg].slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    updateActiveProject((p) => ({ ...p, messages: [...p.messages, userMsg] }));
    setPrompt('');
    setIsBuilding(true);
    setRuntimeError(null);
    setConsoleLogs([]);

    try {
      const result = await generateBuildAppApi({
        prompt: text,
        currentCode: code.trim() ? code : undefined,
        history: nextHistory.slice(0, -1),
        engineMode,
      });

      const snapshot: BuildVersionSnapshot = {
        id: `v-${Date.now()}`,
        label: text.slice(0, 42) + (text.length > 42 ? '…' : ''),
        code: result.html,
        timestamp: new Date().toISOString(),
        engineUsed: result.engineUsed,
      };

      const assistantMsg: BuildChatItem = {
        id: `ba-${Date.now() + 1}`,
        role: 'assistant',
        content: result.summary,
        engineUsed: result.engineUsed,
        latencyMs: result.latencyMs,
      };

      const nextVersions = [...activeProject.versions.slice(0, historyIndex + 1), snapshot].slice(-20);
      setCode(result.html);
      setRenderedCode(result.html);
      setTitleDraft(result.title);
      if (activePaneTab === 'code') setActivePaneTab('preview');
      setRunNonce((n) => n + 1);
      setHistoryIndex(Math.max(0, nextVersions.length - 1));

      updateActiveProject((p) => ({
        ...p,
        title: result.title,
        code: result.html,
        messages: [...p.messages, assistantMsg].slice(-40),
        versions: nextVersions,
      }));
      onActivityRecorded();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not build app right now.';
      updateActiveProject((p) => ({
        ...p,
        messages: [
          ...p.messages,
          { id: `be-${Date.now() + 1}`, role: 'assistant', content: `Build paused: ${msg}` },
        ],
      }));
    } finally {
      setIsBuilding(false);
    }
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
    const safeName =
      activeProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
      'axiom-app';
    a.href = url;
    a.download = `${safeName}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const iframeSrcDoc = useMemo(() => {
    if (!renderedCode.trim()) return '';
    return injectRuntimeBridge(renderedCode);
  }, [renderedCode]);

  const codeStats = useMemo(() => {
    const lines = code ? code.split('\n').length : 0;
    const kb = (new Blob([code]).size / 1024).toFixed(1);
    return { lines, kb };
  }, [code]);

  const isApiOpen = apiAccessMode === 'open';
  const canUndo = activeProject.versions.length > 0 && historyIndex > 0;
  const canRedo = historyIndex < activeProject.versions.length - 1;
  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;

  const viewportWidthClass =
    viewportMode === 'mobile'
      ? 'w-[390px] max-w-full border border-[#E4E7EC] rounded-xl shadow-xs'
      : viewportMode === 'tablet'
      ? 'w-[768px] max-w-full border border-[#E4E7EC] rounded-xl shadow-xs'
      : 'w-full border border-[#E4E7EC] sm:rounded-lg';

  const renderPreviewFrame = () =>
    renderedCode.trim() ? (
      <div className="flex-1 min-h-0 flex items-center justify-center p-0 sm:p-3 overflow-auto bg-[#F4F5F7]/70">
        <div className={`bg-white h-full transition-all duration-200 overflow-hidden ${viewportWidthClass}`}>
          <iframe
            key={`${activeProject.id}-${runNonce}-${viewportMode}`}
            title={activeProject.title}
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
          <h2 className="text-sm font-semibold text-[#0F172A]">Live App Preview</h2>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Pick a starter template on the left or describe any app. Free Cloud writes custom layouts; Local builds 12+ interactive apps instantaneously.
          </p>
        </div>
      </div>
    );

  const renderCodeEditor = () => (
    <div className="flex-1 min-h-0 flex flex-col bg-white">
      <div className="px-3 py-1.5 border-b border-[#E4E7EC] bg-[#FAFAFB] flex items-center justify-between gap-2 text-[11px] text-[#64748B] shrink-0">
        <span className="font-mono tabular-nums">
          index.html · {codeStats.lines} lines · {codeStats.kb} KB
        </span>
        <div className="flex items-center gap-2">
          {hasUnsavedCodeEdits && (
            <span className="text-[#D97706] font-medium">Unsaved edits</span>
          )}
          <button
            type="button"
            disabled={!code.trim()}
            onClick={handleFormatCode}
            className="px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:text-[#0F172A] bg-white border border-[#E4E7EC] rounded disabled:opacity-40"
          >
            Format
          </button>
        </div>
      </div>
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
        placeholder="<!-- Build an app with chat on the left, or paste HTML/CSS/JS here and press Ctrl+Enter to Run -->"
        className="flex-1 min-h-[360px] lg:min-h-0 w-full h-full p-4 text-xs font-mono leading-relaxed text-[#0F172A] bg-white resize-none focus:outline-none"
      />
    </div>
  );

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#FAFAFB] text-[#0F172A] flex flex-col">
      {/* Top Header */}
      <header className="h-14 bg-white border-b border-[#E4E7EC] px-3 sm:px-5 flex items-center justify-between gap-2 sticky top-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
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

          <div
            role="tablist"
            aria-label="Studio mode"
            className="hidden md:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] ml-1"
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

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Projects switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setProjectsOpen((v) => !v);
                setHistoryOpen(false);
              }}
              aria-label="Saved projects"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#64748B]" />
              <span className="hidden xl:inline max-w-[120px] truncate">{activeProject.title}</span>
              <span className="text-[11px] font-mono text-[#64748B]">{projects.length}</span>
            </button>
            {projectsOpen && (
              <div className="absolute right-0 mt-1.5 w-72 bg-white border border-[#E4E7EC] rounded-lg shadow-lg z-40 overflow-hidden">
                <div className="px-3 py-2 border-b border-[#E4E7EC] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0F172A]">Saved Projects</span>
                  <button
                    type="button"
                    onClick={handleCreateProject}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded"
                  >
                    <Plus className="w-3 h-3" />
                    New
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-[#F1F5F9]">
                  {projects.map((p) => (
                    <div
                      key={p.id}
                      className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                        p.id === activeProject.id ? 'bg-[#EFF6FF]' : 'hover:bg-[#FAFAFB]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => switchProject(p)}
                        className="flex-1 text-left min-w-0"
                      >
                        <p className="font-semibold text-[#0F172A] truncate">{p.title}</p>
                        <p className="text-[10px] text-[#64748B]">
                          {p.versions.length} versions · {timeShort(p.updatedAt)}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${p.title}`}
                        onClick={() => handleDeleteProject(p.id)}
                        className="p-1 text-[#94A3B8] hover:text-[#DC2626] rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 1-Tap API Switch */}
          <div className="hidden sm:inline-flex items-center border border-[#E4E7EC] rounded-md bg-[#FAFAFB] overflow-hidden">
            <button
              type="button"
              onClick={onToggleApiAccessMode}
              title={isApiOpen ? 'API is Open. Tap to lock.' : 'API requires key. Tap to open.'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F4F5F7] whitespace-nowrap"
            >
              {isApiOpen ? (
                <Unlock className="w-3.5 h-3.5 text-[#16A34A]" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
              )}
              <span>{isApiOpen ? 'Open' : 'Key'}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyApiUrl}
              aria-label="Copy API endpoint URL"
              className="px-2 py-1.5 border-l border-[#E4E7EC] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F5F7]"
            >
              {copiedApiUrl ? (
                <Check className="w-3.5 h-3.5 text-[#16A34A]" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Engine Switch */}
          <div
            role="group"
            aria-label="Build engine"
            className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => onEngineModeChange('local')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'local' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Local
            </button>
            <button
              type="button"
              onClick={() => onEngineModeChange('cloud')}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                engineMode === 'cloud' ? 'bg-white text-[#1D4ED8] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Free Cloud
            </button>
          </div>

          <button
            type="button"
            onClick={handleRun}
            disabled={!code.trim() || isBuilding}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{hasUnsavedCodeEdits ? 'Run Edits' : 'Run'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenAdvancedPortal}
            className="hidden xl:inline-flex items-center px-2 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
          >
            API Portal
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Pane: AI Builder Chat */}
        <section
          aria-label="Build prompt chat"
          className="w-full lg:w-[390px] xl:w-[420px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-[#E4E7EC] flex flex-col min-h-[380px] lg:min-h-0"
        >
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            {activeProject.messages.length === 0 ? (
              <div className="space-y-4 pt-1">
                <div className="space-y-1">
                  <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                    What do you want to build?
                  </h1>
                  <p className="text-xs text-[#64748B] leading-relaxed">
                    Pick a template below or describe your own app. Switch to <strong className="text-[#0F172A]">Free Cloud</strong> for custom AI layouts or <strong className="text-[#0F172A]">Local</strong> for instant built-in apps.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {STARTER_CATEGORIES.map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      disabled={isBuilding}
                      onClick={() => handleBuildPrompt(starter.prompt)}
                      className="w-full text-left p-2.5 bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] hover:border-[#CBD5E1] rounded-lg transition-colors space-y-0.5 disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#0F172A]">{starter.label}</p>
                        <span className="text-[10px] font-medium text-[#64748B]">{starter.category}</span>
                      </div>
                      <p className="text-[11px] text-[#64748B] leading-snug">{starter.subtitle}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeProject.messages.map((msg) => (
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
                      {code.trim()
                        ? `Updating your app (${engineMode === 'cloud' ? 'Free Cloud' : 'Local'})...`
                        : `Building your app (${engineMode === 'cloud' ? 'Free Cloud' : 'Local'})...`}
                    </span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </>
            )}
          </div>

          {/* Quick Refine Chips (when app exists) */}
          {code.trim() && (
            <div className="px-3 pt-2 pb-1.5 border-t border-[#F1F5F9] flex flex-wrap items-center gap-1.5 bg-white shrink-0">
              <Sparkles className="w-3 h-3 text-[#1D4ED8] shrink-0" />
              {QUICK_REFINES.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isBuilding}
                  onClick={() => handleBuildPrompt(chip.prompt)}
                  className="px-2 py-1 text-[11px] font-medium text-[#334155] bg-[#F4F5F7] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] rounded whitespace-nowrap transition-colors disabled:opacity-40"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}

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
                    ? 'Ask for edits ("Dark mode", "Rename to Focus Pro", "Add animations")...'
                    : 'Describe what you want to build...'
                }
                className="w-full px-3 pt-2.5 pb-1 text-xs sm:text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] resize-none focus:outline-none"
              />
              <div className="px-2.5 pb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#64748B] truncate">
                  {code.trim() ? 'Saves version snapshot on every edit' : 'Single-file HTML, CSS & JS'}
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

        {/* Right Pane: Live Preview / Split / Code + Console */}
        <section
          aria-label="Live app preview and code"
          className="flex-1 min-w-0 flex flex-col bg-[#FAFAFB] min-h-[520px] lg:min-h-0"
        >
          {/* Sub-bar */}
          <div className="h-11 px-3 sm:px-4 bg-white border-b border-[#E4E7EC] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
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
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                    activePaneTab === 'preview' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePaneTab === 'split'}
                  onClick={() => setActivePaneTab('split')}
                  className={`hidden xl:inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                    activePaneTab === 'split' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  Split
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePaneTab === 'code'}
                  onClick={() => setActivePaneTab('code')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                    activePaneTab === 'code' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Code
                </button>
              </div>

              {editingTitle ? (
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitleEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTitleEdit();
                    if (e.key === 'Escape') {
                      setTitleDraft(activeProject.title);
                      setEditingTitle(false);
                    }
                  }}
                  autoFocus
                  aria-label="Project title"
                  className="px-1.5 py-0.5 text-xs font-semibold text-[#0F172A] border border-[#1D4ED8] rounded bg-white max-w-[180px]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(activeProject.title);
                    setEditingTitle(true);
                  }}
                  title="Click to rename project"
                  className="text-xs font-medium text-[#475569] hover:text-[#0F172A] truncate max-w-[180px]"
                >
                  {activeProject.title}
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {/* Undo / Redo / History */}
              <div className="hidden sm:inline-flex items-center gap-0.5 mr-1">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => restoreVersion(historyIndex - 1)}
                  aria-label="Undo version"
                  title="Undo to previous version"
                  className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-30 rounded"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={() => restoreVersion(historyIndex + 1)}
                  aria-label="Redo version"
                  title="Redo next version"
                  className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-30 rounded"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <div className="relative">
                  <button
                    type="button"
                    disabled={activeProject.versions.length === 0}
                    onClick={() => {
                      setHistoryOpen((v) => !v);
                      setProjectsOpen(false);
                    }}
                    aria-label="Version history"
                    title="Version history"
                    className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-30 rounded"
                  >
                    <History className="w-3.5 h-3.5" />
                    {activeProject.versions.length > 0 && (
                      <span className="font-mono">v{historyIndex + 1}</span>
                    )}
                  </button>
                  {historyOpen && (
                    <div className="absolute right-0 mt-1.5 w-64 bg-white border border-[#E4E7EC] rounded-lg shadow-lg z-40 overflow-hidden">
                      <div className="px-3 py-2 border-b border-[#E4E7EC] text-xs font-semibold text-[#0F172A]">
                        Version History
                      </div>
                      <div className="max-h-60 overflow-y-auto divide-y divide-[#F1F5F9]">
                        {activeProject.versions.map((v, idx) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => restoreVersion(idx)}
                            className={`w-full text-left px-3 py-2 text-xs transition-colors ${
                              idx === historyIndex ? 'bg-[#EFF6FF]' : 'hover:bg-[#FAFAFB]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">v{idx + 1}</span>
                              <span className="text-[10px] font-mono text-[#64748B]">
                                {v.engineUsed === 'cloud' ? 'Cloud' : 'Local'} · {timeShort(v.timestamp)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#475569] truncate">{v.label}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Viewport Toggle */}
              {activePaneTab !== 'code' && code.trim() && (
                <div
                  role="group"
                  aria-label="Preview viewport size"
                  className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC] mr-1"
                >
                  <button
                    type="button"
                    onClick={() => setViewportMode('desktop')}
                    aria-label="Desktop preview"
                    className={`p-1 rounded ${
                      viewportMode === 'desktop' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewportMode('tablet')}
                    aria-label="Tablet preview"
                    className={`p-1 rounded ${
                      viewportMode === 'tablet' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
                    }`}
                  >
                    <Tablet className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewportMode('mobile')}
                    aria-label="Mobile preview"
                    className={`p-1 rounded ${
                      viewportMode === 'mobile' ? 'bg-white text-[#0F172A] shadow-2xs' : 'text-[#64748B]'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setConsoleOpen((v) => !v)}
                aria-label="Toggle console output"
                title="Console output"
                className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  consoleOpen ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F4F5F7]'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                {errorCount > 0 && (
                  <span className="px-1 rounded bg-[#DC2626] text-white text-[10px] font-mono">
                    {errorCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                disabled={!renderedCode.trim()}
                onClick={() => setFullscreenPreview(true)}
                aria-label="Fullscreen preview"
                title="Fullscreen preview"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-35 rounded-md"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={!code.trim()}
                onClick={handleCopyCode}
                aria-label="Copy HTML code"
                title="Copy HTML code"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-35 rounded-md"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                disabled={!code.trim()}
                onClick={handleDownloadHtml}
                aria-label="Download HTML file"
                title="Download standalone HTML app"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] disabled:opacity-35 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleCreateProject}
                aria-label="New project"
                title="Start a new project"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden md:inline">New</span>
              </button>
            </div>
          </div>

          {/* Main Canvas */}
          <div className="flex-1 min-h-0 flex flex-col relative">
            {activePaneTab === 'preview' && renderPreviewFrame()}
            {activePaneTab === 'code' && renderCodeEditor()}
            {activePaneTab === 'split' && (
              <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#E4E7EC]">
                <div className="min-h-0 flex flex-col">{renderCodeEditor()}</div>
                <div className="min-h-0 flex flex-col">{renderPreviewFrame()}</div>
              </div>
            )}

            {/* Interactive Console Drawer */}
            {consoleOpen && (
              <div className="h-40 border-t border-[#E4E7EC] bg-[#0F172A] text-[#E2E8F0] flex flex-col shrink-0">
                <div className="px-3 py-1.5 border-b border-[#1E293B] flex items-center justify-between text-[11px]">
                  <span className="font-mono font-semibold text-[#94A3B8]">
                    Console ({consoleLogs.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConsoleLogs([])}
                      className="text-[#94A3B8] hover:text-white"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConsoleOpen(false)}
                      aria-label="Close console"
                      className="text-[#94A3B8] hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] space-y-1">
                  {consoleLogs.length === 0 ? (
                    <p className="text-[#64748B]">No console output captured from this preview run yet.</p>
                  ) : (
                    consoleLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className={`flex items-start gap-2 ${
                          entry.level === 'error'
                            ? 'text-[#FCA5A5]'
                            : entry.level === 'warn'
                            ? 'text-[#FCD34D]'
                            : 'text-[#CBD5E1]'
                        }`}
                      >
                        <span className="text-[#64748B] shrink-0">{entry.time}</span>
                        <span className="break-all">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Inline Runtime Error Bar */}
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
                    className="px-2.5 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded whitespace-nowrap"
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

      {/* Fullscreen Preview Overlay */}
      {fullscreenPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen app preview"
          className="fixed inset-0 z-50 bg-[#0F172A] flex flex-col"
        >
          <div className="h-11 px-4 bg-[#111827] border-b border-[#1F2937] flex items-center justify-between text-white">
            <span className="text-xs font-semibold truncate">{activeProject.title}</span>
            <button
              type="button"
              onClick={() => setFullscreenPreview(false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#1E293B] hover:bg-[#334155] rounded"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              Exit
            </button>
          </div>
          <iframe
            title={`${activeProject.title} fullscreen`}
            sandbox="allow-scripts allow-forms"
            srcDoc={iframeSrcDoc}
            className="flex-1 w-full border-0 bg-white"
          />
        </div>
      )}
    </div>
  );
}
