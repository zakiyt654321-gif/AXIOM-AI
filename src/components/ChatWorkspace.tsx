import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Film,
  FlaskConical,
  Globe,
  Image as ImageIcon,
  Menu,
  MessageSquare,
  Paperclip,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ArtifactPayload,
  ChatAttachment,
  ChatMessageMedia,
  ChatMessageRecord,
  ConversationSummary,
  CustomModel,
  EngineMode,
  FlagshipModelTier,
  VideoStoryboardFrame,
} from '../types';
import {
  deleteConversationApi,
  fetchConversationDetail,
  fetchConversations,
  generateMediaBlueprintApi,
  saveChatMediaTurnApi,
  saveMediaGenerationApi,
  streamAxiomChat,
  updateConversationApi,
} from '../lib/api';
import { renderBlueprintToThumbnailDataUrlAsync } from '../lib/canvasMediaRenderer';
import { buildVideoStoryboardFrames } from '../shared/videoStoryboard';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ArtifactCanvas } from './ArtifactCanvas';
import { InlineMediaCard } from './InlineMediaCard';

interface ChatWorkspaceProps {
  tiers: FlagshipModelTier[];
  customModels: CustomModel[];
  engineMode: EngineMode;
  onEngineModeChange: (mode: EngineMode) => void;
  preferredModelSlug?: string | null;
  onConsumePreferredModel?: () => void;
  onSwitchToPlayground: () => void;
  onSwitchToBuild: () => void;
  onSwitchToMediaStudio: (draft?: ChatMessageMedia) => void;
  onSwitchToDeveloper: () => void;
  onActivityRecorded: () => void;
  onNotify: (msg: string) => void;
}

const STARTER_CARDS: Array<{
  title: string;
  prompt: string;
  webSearch: boolean;
  deepThink: boolean;
  model: string;
  composerMode?: 'chat' | 'image' | 'video';
}> = [
  {
    title: 'Generate a free PNG artwork',
    prompt: 'Golden hour sunset behind alpine snow mountains, pine forest, and calm lake reflections',
    webSearch: false,
    deepThink: false,
    model: 'axiom-local',
    composerMode: 'image',
  },
  {
    title: 'Generate an animated WebM video',
    prompt: 'Retro synthwave sports car cruising toward a glowing neon skyline at dusk',
    webSearch: false,
    deepThink: false,
    model: 'axiom-local',
    composerMode: 'video',
  },
  {
    title: 'Deep step-by-step reasoning',
    prompt: 'Design a sliding-window API rate limiter that stays accurate across distributed workers. Walk through trade-offs step by step.',
    webSearch: false,
    deepThink: true,
    model: 'axiom-1-reasoner',
    composerMode: 'chat',
  },
  {
    title: 'Query grounded RAG handbook',
    prompt: 'What are our Enterprise API rate limits and Severity 1 incident response SLAs?',
    webSearch: false,
    deepThink: false,
    model: 'docs-concierge',
    composerMode: 'chat',
  },
];

function formatDuration(ms: number | null): string {
  if (ms === null || ms <= 0) return '';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function ThoughtDisclosure({
  thinkingText,
  durationMs,
  isStreaming,
}: {
  thinkingText: string;
  durationMs: number | null;
  isStreaming: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!thinkingText.trim() && !isStreaming) return null;

  return (
    <div className="mb-3 border border-[#E4E7EC] rounded-lg bg-[#FAFAFB] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-xs text-[#475569] hover:text-[#0F172A] transition-colors"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Brain className="w-3.5 h-3.5 text-[#1D4ED8]" />
          {isStreaming
            ? 'Reasoning through your request...'
            : durationMs
              ? `Thought for ${formatDuration(durationMs)}`
              : 'Reasoning trace'}
        </span>
        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>
      {expanded && (
        <div className="px-3.5 pb-3 pt-1 border-t border-[#E4E7EC] text-xs leading-relaxed text-[#475569] whitespace-pre-wrap font-mono max-h-64 overflow-y-auto bg-white">
          {thinkingText || 'Analyzing context and constraints...'}
        </div>
      )}
    </div>
  );
}

export function ChatWorkspace({
  tiers,
  customModels,
  engineMode,
  onEngineModeChange,
  preferredModelSlug,
  onConsumePreferredModel,
  onSwitchToPlayground,
  onSwitchToBuild,
  onSwitchToMediaStudio,
  onSwitchToDeveloper,
  onActivityRecorded,
  onNotify,
}: ChatWorkspaceProps) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [threadSearch, setThreadSearch] = useState('');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [selectedModelSlug, setSelectedModelSlug] = useState<string>('axiom-1-pro');
  const [composerMode, setComposerMode] = useState<'chat' | 'image' | 'video'>('chat');
  const [prompt, setPrompt] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [deepThink, setDeepThink] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [activeArtifact, setActiveArtifact] = useState<ArtifactPayload | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadThreads = async (q?: string) => {
    const list = await fetchConversations(q);
    setConversations(list);
    return list;
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const list = await loadThreads();
        if (!mounted) return;
        if (list.length > 0) {
          setActiveConversationId(list[0].id);
          const detail = await fetchConversationDetail(list[0].id);
          if (!mounted) return;
          setMessages(detail.messages);
          setSelectedModelSlug(detail.modelSlug);
        }
      } catch {
        // Handled cleanly in empty state
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadThreads(threadSearch).catch(() => {});
    }, 180);
    return () => window.clearTimeout(timer);
  }, [threadSearch]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (!preferredModelSlug) return;
    setActiveConversationId(null);
    setMessages([]);
    setAttachments([]);
    setActiveArtifact(null);
    setSelectedModelSlug(preferredModelSlug);
    onConsumePreferredModel?.();
  }, [preferredModelSlug, onConsumePreferredModel]);

  const handleSelectThread = async (conv: ConversationSummary) => {
    setMobileSidebarOpen(false);
    setActiveArtifact(null);
    setActiveConversationId(conv.id);
    setSelectedModelSlug(conv.modelSlug);
    setLoadingThread(true);
    try {
      const detail = await fetchConversationDetail(conv.id);
      setMessages(detail.messages);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load conversation.');
    } finally {
      setLoadingThread(false);
    }
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setActiveConversationId(null);
    setMessages([]);
    setAttachments([]);
    setActiveArtifact(null);
    setMobileSidebarOpen(false);
  };

  const handleTogglePin = async (conv: ConversationSummary) => {
    try {
      await updateConversationApi(conv.id, { pinned: !conv.pinned });
      await loadThreads(threadSearch);
    } catch {
      onNotify('Could not update pin state.');
    }
  };

  const handleDeleteThread = async (conv: ConversationSummary) => {
    try {
      await deleteConversationApi(conv.id);
      const next = await loadThreads(threadSearch);
      if (activeConversationId === conv.id) {
        if (next.length > 0) {
          handleSelectThread(next[0]);
        } else {
          handleNewChat();
        }
      }
      onNotify('Conversation deleted.');
    } catch {
      onNotify('Could not delete conversation.');
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const next: ChatAttachment[] = [];

    for (const file of Array.from(fileList).slice(0, 4 - attachments.length)) {
      if (file.size > 4_500_000) {
        onNotify(`"${file.name}" exceeds the 4.5 MB attachment limit.`);
        continue;
      }
      const isImage = file.type.startsWith('image/');
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

      if (isImage || isPdf) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('File read error'));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        next.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          mimeType: file.type || (isPdf ? 'application/pdf' : 'image/png'),
          sizeBytes: file.size,
          kind: isImage ? 'image' : 'pdf',
          dataBase64: base64,
          previewUrl: isImage ? dataUrl : undefined,
        });
      } else {
        const textContent = await file.text();
        next.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          mimeType: file.type || 'text/plain',
          sizeBytes: file.size,
          kind: 'text',
          textContent: textContent.slice(0, 40000),
        });
      }
    }

    setAttachments((prev) => [...prev, ...next].slice(0, 4));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const generateInlineMediaTurn = async (params: {
    kind: 'image' | 'video';
    promptText: string;
    style?: ChatMessageMedia['style'];
    aspectRatio?: ChatMessageMedia['aspectRatio'];
    seed?: number;
  }) => {
    const started = performance.now();
    const tempUserId = `u-${Date.now()}`;
    const tempAssistantId = `a-${Date.now() + 1}`;
    const nowIso = new Date().toISOString();

    const userMsg: ChatMessageRecord = {
      id: tempUserId,
      conversationId: activeConversationId || 'pending',
      role: 'user',
      content: params.promptText,
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      modelSlug: params.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: null,
      createdAt: nowIso,
    };

    const assistantPlaceholder: ChatMessageRecord = {
      id: tempAssistantId,
      conversationId: activeConversationId || 'pending',
      role: 'assistant',
      content: '',
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      modelSlug: params.kind === 'video' ? 'axiom-video-free' : 'axiom-image-free',
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: null,
      createdAt: nowIso,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setPrompt('');
    setIsStreaming(true);
    setStreamingStatus(
      params.kind === 'video'
        ? 'Composing animated WebM scene...'
        : 'Rendering multi-style PNG image...'
    );

    const durMatch = params.promptText.toLowerCase().match(/\b(\d+)\s*(?:s|sec|second|seconds)\b/);
    const requestedDuration = durMatch
      ? Math.max(1, Math.min(120, Number(durMatch[1])))
      : 5;

    const isCloudVideo = params.kind === 'video' && engineMode === 'cloud';
    const plannedShots = isCloudVideo
      ? buildVideoStoryboardFrames({
          prompt: params.promptText,
          style: params.style ?? 'editorial',
          aspectRatio: params.aspectRatio ?? '16:9',
          seed: params.seed,
          durationSec: requestedDuration,
          frameCount: 3,
        })
      : [];

    try {
      const generated = await generateMediaBlueprintApi({
        kind: params.kind,
        prompt: params.promptText,
        style: params.style,
        aspectRatio: params.aspectRatio ?? '16:9',
        durationSec: requestedDuration,
        seed: isCloudVideo && plannedShots[0] ? plannedShots[0].seed : params.seed,
        engine: engineMode,
        preferProvider: isCloudVideo ? 'aihorde' : 'auto',
        variationHint: isCloudVideo && plannedShots[0] ? plannedShots[0].promptHint : undefined,
      });

      let finalBlueprint = generated.blueprint;
      let resolvedEngine = generated.engineUsed;
      if (isCloudVideo && plannedShots.length > 0) {
        setStreamingStatus(`Generating animated keyframes (1/${plannedShots.length})...`);
        const framesByIdx: Array<VideoStoryboardFrame | null> = new Array(plannedShots.length).fill(null);
        if (generated.blueprint.rasterImageDataUrl) {
          framesByIdx[0] = {
            ...plannedShots[0],
            imageDataUrl: generated.blueprint.rasterImageDataUrl,
            provider: generated.blueprint.neuralProvider,
          };
        }
        let doneCount = 1;
        await Promise.all(
          plannedShots.slice(1).map(async (shot) => {
            try {
              const extra = await generateMediaBlueprintApi({
                kind: 'video',
                prompt: params.promptText,
                style: generated.blueprint.style,
                aspectRatio: generated.blueprint.aspectRatio,
                quality: 'standard',
                durationSec: requestedDuration,
                seed: shot.seed,
                engine: 'cloud',
                variationHint: shot.promptHint,
                preferProvider: 'aihorde',
              });
              if (extra.blueprint.rasterImageDataUrl) {
                framesByIdx[shot.index] = {
                  ...shot,
                  imageDataUrl: extra.blueprint.rasterImageDataUrl,
                  provider: extra.blueprint.neuralProvider,
                };
              }
            } catch {
              // Omit failed keyframe instead of contaminating video with an abstract placeholder shape
            } finally {
              doneCount += 1;
              setStreamingStatus(`Generating animated keyframes (${doneCount}/${plannedShots.length})...`);
            }
          })
        );
        const validFrames = framesByIdx.filter((f): f is VideoStoryboardFrame => Boolean(f?.imageDataUrl));
        if (validFrames.length > 0) {
          finalBlueprint = {
            ...generated.blueprint,
            videoMode: 'storyboard',
            videoFrames: validFrames,
          };
          resolvedEngine = 'cloud';
        } else {
          finalBlueprint = {
            ...generated.blueprint,
            rasterImageDataUrl: undefined,
            customSvg: undefined,
            videoMode: 'scene',
            videoFrames: undefined,
          };
          resolvedEngine = 'local';
        }
      }

      const thumbDataUrl = await renderBlueprintToThumbnailDataUrlAsync(finalBlueprint);
      const mediaPayload: ChatMessageMedia = {
        kind: params.kind,
        prompt: finalBlueprint.prompt,
        style: finalBlueprint.style,
        aspectRatio: finalBlueprint.aspectRatio,
        durationSec: finalBlueprint.durationSec,
        seed: finalBlueprint.seed,
        engine: resolvedEngine,
        blueprint: finalBlueprint,
        imageDataUrl: thumbDataUrl,
      };

      const latencyMs = Math.round(performance.now() - started);
      const savedTurn = await saveChatMediaTurnApi({
        conversationId: activeConversationId,
        modelSlug: selectedModelSlug,
        prompt: params.promptText,
        media: mediaPayload,
        latencyMs,
      });

      // Also save into persistent Media Library
      saveMediaGenerationApi({
        kind: params.kind,
        prompt: params.promptText,
        style: finalBlueprint.style,
        aspectRatio: finalBlueprint.aspectRatio,
        durationSec: finalBlueprint.durationSec,
        seed: finalBlueprint.seed,
        engine: resolvedEngine,
        blueprint: finalBlueprint,
        imageDataUrl: thumbDataUrl,
      }).catch(() => {});

      setActiveConversationId(savedTurn.conversationId);
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id === tempUserId) return savedTurn.userMessage;
          if (m.id === tempAssistantId) return savedTurn.assistantMessage;
          return m;
        })
      );
      loadThreads(threadSearch).catch(() => {});
      onActivityRecorded();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Media generation failed.';
      setMessages((prev) =>
        prev.map((m) => (m.id === tempAssistantId ? { ...m, error: errMsg } : m))
      );
    } finally {
      setIsStreaming(false);
      setStreamingStatus(null);
    }
  };

  const sendPrompt = async (opts?: {
    overridePrompt?: string;
    overrideModel?: string;
    overrideWebSearch?: boolean;
    overrideDeepThink?: boolean;
    overrideMode?: 'chat' | 'image' | 'video';
  }) => {
    const textToSend = (opts?.overridePrompt ?? prompt).trim();
    const modelToUse = opts?.overrideModel ?? selectedModelSlug;
    const useSearch = opts?.overrideWebSearch ?? webSearch;
    const useDeepThink = opts?.overrideDeepThink ?? deepThink;
    const activeMode = opts?.overrideMode ?? composerMode;

    if ((!textToSend && attachments.length === 0) || isStreaming) return;

    if (opts?.overrideModel) setSelectedModelSlug(opts.overrideModel);
    if (opts?.overrideWebSearch !== undefined) setWebSearch(opts.overrideWebSearch);
    if (opts?.overrideDeepThink !== undefined) setDeepThink(opts.overrideDeepThink);
    if (opts?.overrideMode) setComposerMode(opts.overrideMode);

    if (activeMode === 'image' || activeMode === 'video') {
      await generateInlineMediaTurn({
        kind: activeMode,
        promptText: textToSend || 'Editorial sunrise over coastal cliffs',
      });
      return;
    }

    const outgoingAttachments = [...attachments];
    const tempUserId = `u-${Date.now()}`;
    const tempAssistantId = `a-${Date.now() + 1}`;
    const nowIso = new Date().toISOString();

    const userMsg: ChatMessageRecord = {
      id: tempUserId,
      conversationId: activeConversationId || 'pending',
      role: 'user',
      content: textToSend || `Analyze attached ${outgoingAttachments.map((a) => a.name).join(', ')}`,
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: outgoingAttachments.map(({ id, name, mimeType, sizeBytes, kind, previewUrl }) => ({
        id,
        name,
        mimeType,
        sizeBytes,
        kind,
        previewUrl,
      })),
      retrievedChunks: [],
      modelSlug: modelToUse,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: null,
      createdAt: nowIso,
    };

    const assistantPlaceholder: ChatMessageRecord = {
      id: tempAssistantId,
      conversationId: activeConversationId || 'pending',
      role: 'assistant',
      content: '',
      thinkingText: '',
      thinkingDurationMs: null,
      citations: [],
      attachments: [],
      retrievedChunks: [],
      modelSlug: modelToUse,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: null,
      createdAt: nowIso,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setPrompt('');
    setAttachments([]);
    setIsStreaming(true);
    setStreamingStatus(
      engineMode === 'local' || modelToUse === 'axiom-local'
        ? 'Running Axiom Local Engine...'
        : 'Generating answer...'
    );

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamAxiomChat(
        {
          conversationId: activeConversationId,
          modelSlug: modelToUse,
          prompt: textToSend,
          attachments: outgoingAttachments,
          webSearch: useSearch,
          deepThink: useDeepThink,
          engineMode,
        },
        {
          onMeta: ({ conversationId, retrievedChunks }) => {
            setActiveConversationId(conversationId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, conversationId, retrievedChunks } : m
              )
            );
            loadThreads(threadSearch).catch(() => {});
          },
          onStatus: (statusMsg) => {
            if (statusMsg) setStreamingStatus(statusMsg);
          },
          onThought: (thoughtDelta) => {
            setStreamingStatus(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, thinkingText: m.thinkingText + thoughtDelta }
                  : m
              )
            );
          },
          onDelta: (delta) => {
            setStreamingStatus(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onDone: ({ message, citations, latencyMs, thinkingDurationMs, usage }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...message,
                      citations,
                      latencyMs,
                      thinkingDurationMs,
                      inputTokens: usage.promptTokens,
                      outputTokens: usage.completionTokens,
                    }
                  : m
              )
            );
            loadThreads(threadSearch).catch(() => {});
            onActivityRecorded();
          },
          onError: (errMsg) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAssistantId ? { ...m, error: errMsg } : m))
            );
            onActivityRecorded();
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errMsg = err instanceof Error ? err.message : 'Streaming connection interrupted.';
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, error: errMsg } : m))
        );
      }
    } finally {
      setIsStreaming(false);
      setStreamingStatus(null);
      abortRef.current = null;
    }
  };

  const retryAssistantMessage = async (assistantIndex: number) => {
    if (isStreaming) return;
    const targetMsg = messages[assistantIndex];
    if (!targetMsg || targetMsg.role !== 'assistant') return;

    // Locate the preceding user prompt in this thread
    let userPrompt = '';
    for (let i = assistantIndex - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        userPrompt = messages[i].content;
        break;
      }
    }
    if (!userPrompt.trim()) return;

    const targetId = targetMsg.id;
    const modelToUse = targetMsg.modelSlug || selectedModelSlug;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === targetId
          ? {
              ...m,
              content: '',
              thinkingText: '',
              thinkingDurationMs: null,
              citations: [],
              fallbackNotice: null,
              error: undefined,
              latencyMs: null,
            }
          : m
      )
    );
    setIsStreaming(true);
    setStreamingStatus('Retrying...');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamAxiomChat(
        {
          conversationId: activeConversationId,
          modelSlug: modelToUse,
          prompt: userPrompt,
          attachments: [],
          webSearch,
          deepThink,
          engineMode,
          replaceMessageId: targetId,
          skipUserAppend: Boolean(activeConversationId),
          forcePrimary: true,
        },
        {
          onMeta: ({ conversationId, retrievedChunks }) => {
            setActiveConversationId(conversationId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId ? { ...m, conversationId, retrievedChunks } : m
              )
            );
          },
          onStatus: (statusMsg) => {
            if (statusMsg) setStreamingStatus(statusMsg);
          },
          onThought: (thoughtDelta) => {
            setStreamingStatus(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId
                  ? { ...m, thinkingText: m.thinkingText + thoughtDelta }
                  : m
              )
            );
          },
          onDelta: (delta) => {
            setStreamingStatus(null);
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, content: m.content + delta } : m))
            );
          },
          onDone: ({ message, citations, latencyMs, thinkingDurationMs, usage }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetId
                  ? {
                      ...message,
                      citations,
                      latencyMs,
                      thinkingDurationMs,
                      inputTokens: usage.promptTokens,
                      outputTokens: usage.completionTokens,
                    }
                  : m
              )
            );
            loadThreads(threadSearch).catch(() => {});
            onActivityRecorded();
          },
          onError: (errMsg) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, error: errMsg } : m))
            );
            onActivityRecorded();
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errMsg = err instanceof Error ? err.message : 'Streaming connection interrupted.';
        setMessages((prev) =>
          prev.map((m) => (m.id === targetId ? { ...m, error: errMsg } : m))
        );
      }
    } finally {
      setIsStreaming(false);
      setStreamingStatus(null);
      abortRef.current = null;
    }
  };

  const pinnedThreads = useMemo(() => conversations.filter((c) => c.pinned), [conversations]);
  const recentThreads = useMemo(() => conversations.filter((c) => !c.pinned), [conversations]);

  const activeModelMeta = useMemo(() => {
    const tier = tiers.find((t) => t.slug === selectedModelSlug);
    if (tier) return { name: tier.name, subtitle: tier.tagline };
    const custom = customModels.find((m) => m.slug === selectedModelSlug);
    if (custom) return { name: custom.name, subtitle: custom.description || `Custom RAG model · ${custom.slug}` };
    return { name: selectedModelSlug, subtitle: '' };
  }, [tiers, customModels, selectedModelSlug]);

  const renderThreadList = (items: ConversationSummary[], heading: string) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-0.5">
        <p className="px-3 pt-2 pb-1 text-[11px] font-medium text-[#64748B]">{heading}</p>
        {items.map((conv) => {
          const isActive = conv.id === activeConversationId;
          return (
            <div
              key={conv.id}
              className={`group flex items-center gap-1 rounded-md transition-colors ${
                isActive ? 'bg-[#EFF6FF]' : 'hover:bg-[#F4F5F7]'
              }`}
            >
              <button
                type="button"
                onClick={() => handleSelectThread(conv)}
                className={`flex-1 min-w-0 text-left px-3 py-2 text-xs truncate ${
                  isActive ? 'text-[#1D4ED8] font-medium' : 'text-[#334155]'
                }`}
              >
                {conv.title}
              </button>
              <div className="pr-1.5 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => handleTogglePin(conv)}
                  aria-label={`${conv.pinned ? 'Unpin' : 'Pin'} ${conv.title}`}
                  className={`p-1 rounded hover:bg-white ${
                    conv.pinned ? 'text-[#1D4ED8]' : 'text-[#64748B]'
                  }`}
                >
                  <Pin className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteThread(conv)}
                  aria-label={`Delete ${conv.title}`}
                  className="p-1 text-[#64748B] hover:text-[#DC2626] rounded hover:bg-white"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const sidebarContent = (
    <>
      <div className="h-14 px-4 flex items-center justify-between border-b border-[#E4E7EC]">
        <span
          className="text-base font-bold tracking-tight text-[#0F172A]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Axiom
        </span>
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-md transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          New Chat
        </button>
      </div>

      <div className="p-3 border-b border-[#E4E7EC]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={threadSearch}
            onChange={(e) => setThreadSearch(e.target.value)}
            placeholder="Search threads..."
            aria-label="Search conversation threads"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>
      </div>

      <nav
        aria-label="Conversation history"
        className="flex-1 overflow-y-auto px-2 py-2 space-y-2"
      >
        {conversations.length === 0 ? (
          <p className="px-3 py-6 text-xs text-[#64748B] text-center">
            No conversations found.
          </p>
        ) : (
          <>
            {renderThreadList(pinnedThreads, 'Pinned')}
            {renderThreadList(recentThreads, 'Recent')}
          </>
        )}
      </nav>

      <div className="p-3 border-t border-[#E4E7EC] space-y-1.5">
        <button
          type="button"
          onClick={() => {
            setMobileSidebarOpen(false);
            onSwitchToPlayground();
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-[#1D4ED8]" />
            Playground
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileSidebarOpen(false);
            onSwitchToBuild();
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <Wrench className="w-4 h-4" />
            Build Mode
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-white/80" />
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileSidebarOpen(false);
            onSwitchToMediaStudio();
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#1D4ED8]" />
            Media Studio
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
        </button>

        <button
          type="button"
          onClick={onSwitchToDeveloper}
          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] font-medium text-[#64748B] hover:text-[#0F172A] rounded-md transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <Code2 className="w-3.5 h-3.5" />
            Advanced API Portal
          </span>
          <ChevronRight className="w-3 h-3" />
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#FAFAFB] text-[#0F172A] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col w-[260px] shrink-0 bg-white border-r border-[#E4E7EC] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-[#0F172A]/25" onClick={() => setMobileSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[82vw] bg-white h-full border-r border-[#E4E7EC] flex flex-col">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Minimal Top Header */}
        <header className="h-14 bg-white border-b border-[#E4E7EC] px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open conversations menu"
              className="md:hidden p-1.5 text-[#475569] hover:text-[#0F172A] rounded shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <label htmlFor="chat-model-picker" className="sr-only">
              Select AI model
            </label>
            <select
              id="chat-model-picker"
              value={selectedModelSlug}
              onChange={(e) => setSelectedModelSlug(e.target.value)}
              className="min-w-0 max-w-full sm:max-w-xs px-3 py-1.5 text-sm font-medium bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] truncate"
            >
              <optgroup label="Axiom Flagship Models">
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

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Chat inference engine"
              className="hidden sm:inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
            >
              <button
                type="button"
                onClick={() => onEngineModeChange('local')}
                className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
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
                className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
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
              onClick={() => onSwitchToMediaStudio()}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#1D4ED8]" />
              Media Studio
            </button>

            <button
              type="button"
              onClick={onSwitchToPlayground}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FlaskConical className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>Playground</span>
            </button>

            <button
              type="button"
              onClick={onSwitchToBuild}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Build</span>
            </button>
          </div>
        </header>

        {/* Split Chat + Optional Sandboxed Artifact Canvas */}
        <div className="flex-1 min-h-0 flex">
          <main className="flex-1 min-w-0 flex flex-col h-[calc(100vh-56px)]">
            {/* Scrollable Messages */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
              {loadingThread ? (
                <div className="max-w-3xl mx-auto space-y-4 animate-pulse py-8">
                  <div className="h-4 w-48 bg-[#E4E7EC] rounded" />
                  <div className="h-24 w-full bg-white border border-[#E4E7EC] rounded-lg" />
                </div>
              ) : messages.length === 0 ? (
                <div className="max-w-2xl mx-auto pt-10 sm:pt-16 space-y-8">
                  <div className="space-y-2">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A]">
                      What are we working on today?
                    </h1>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      {activeModelMeta.name} — {activeModelMeta.subtitle || 'Ask questions, attach files, search the live web with citations, or generate interactive previews.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {STARTER_CARDS.map((card) => (
                      <button
                        key={card.title}
                        type="button"
                        onClick={() =>
                          sendPrompt({
                            overridePrompt: card.prompt,
                            overrideModel: card.model,
                            overrideWebSearch: card.webSearch,
                            overrideDeepThink: card.deepThink,
                            overrideMode: card.composerMode ?? 'chat',
                          })
                        }
                        className="text-left p-4 bg-white border border-[#E4E7EC] hover:border-[#CBD5E1] hover:bg-[#FAFAFB] rounded-lg transition-colors space-y-1.5"
                      >
                        <p className="text-sm font-semibold text-[#0F172A]">{card.title}</p>
                        <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed">
                          {card.prompt}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto space-y-7 pb-6">
                  {messages.map((msg, idx) => {
                    const isLastAssistant =
                      msg.role === 'assistant' && idx === messages.length - 1;
                    return (
                      <article key={msg.id} className="space-y-2">
                        {msg.role === 'user' ? (
                          <div className="flex flex-col items-end space-y-2">
                            {msg.attachments.length > 0 && (
                              <div className="flex flex-wrap justify-end gap-2">
                                {msg.attachments.map((att) => (
                                  <div
                                    key={att.id}
                                    className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-[#E4E7EC] rounded-md text-xs text-[#334155]"
                                  >
                                    {att.previewUrl ? (
                                      <img
                                        src={att.previewUrl}
                                        alt={att.name}
                                        className="w-7 h-7 object-cover rounded"
                                      />
                                    ) : att.kind === 'image' ? (
                                      <ImageIcon className="w-3.5 h-3.5 text-[#64748B]" />
                                    ) : (
                                      <FileText className="w-3.5 h-3.5 text-[#64748B]" />
                                    )}
                                    <span className="truncate max-w-[180px]">{att.name}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="max-w-[85%] px-4 py-3 bg-white border border-[#E4E7EC] rounded-lg text-[15px] leading-relaxed text-[#0F172A] whitespace-pre-wrap">
                              {msg.content}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs text-[#64748B]">
                              <span className="font-semibold text-[#0F172A]">
                                {msg.modelSlug || selectedModelSlug}
                              </span>
                              {(msg.latencyMs !== null || msg.outputTokens > 0) && (
                                <span className="font-mono tabular-nums">
                                  {msg.inputTokens + msg.outputTokens > 0
                                    ? `${msg.inputTokens + msg.outputTokens} tokens`
                                    : ''}
                                  {msg.latencyMs !== null
                                    ? `${msg.inputTokens + msg.outputTokens > 0 ? ' · ' : ''}${formatDuration(msg.latencyMs)}`
                                    : ''}
                                </span>
                              )}
                            </div>

                            {/* Perplexity-Style Web Citations Shelf */}
                            {msg.citations.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-xs font-medium text-[#64748B]">
                                  Sources ({msg.citations.length})
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {msg.citations.map((cit, cIdx) => (
                                    <a
                                      key={cit.uri}
                                      href={cit.uri}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-start justify-between gap-2 px-3 py-2 bg-white border border-[#E4E7EC] hover:border-[#1D4ED8] rounded-md transition-colors"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-xs font-medium text-[#0F172A] truncate">
                                          {cIdx + 1}. {cit.title}
                                        </p>
                                        <p className="text-[11px] text-[#64748B] truncate">
                                          {cit.domain || cit.uri}
                                        </p>
                                      </div>
                                      <ExternalLink className="w-3.5 h-3.5 text-[#64748B] shrink-0 mt-0.5" />
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* DeepSeek / Claude Style Collapsible Reasoning Trace */}
                            <ThoughtDisclosure
                              thinkingText={msg.thinkingText}
                              durationMs={msg.thinkingDurationMs}
                              isStreaming={isStreaming && isLastAssistant && !msg.content}
                            />

                            {/* Error or Markdown Body */}
                            {msg.error ? (
                              <div
                                role="alert"
                                className="px-4 py-3 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg flex flex-wrap items-center justify-between gap-3"
                              >
                                <span className="leading-relaxed">{msg.error}</span>
                                <button
                                  type="button"
                                  disabled={isStreaming}
                                  onClick={() => retryAssistantMessage(idx)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#991B1B] bg-white hover:bg-[#FEE2E2] border border-[#FECACA] rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Retry
                                </button>
                              </div>
                            ) : msg.content ? (
                              <>
                                <MarkdownRenderer
                                  content={msg.content}
                                  onOpenArtifact={(art) => setActiveArtifact(art)}
                                />
                                {msg.media && (
                                  <InlineMediaCard
                                    media={msg.media}
                                    onAnimateToVideo={(m) =>
                                      generateInlineMediaTurn({
                                        kind: 'video',
                                        promptText: m.prompt,
                                        style: m.style,
                                        aspectRatio: m.aspectRatio,
                                        seed: m.seed,
                                      })
                                    }
                                    onOpenInMediaStudio={(m) => onSwitchToMediaStudio(m)}
                                  />
                                )}
                              </>
                            ) : (
                              <p className="text-sm text-[#64748B]">
                                {isStreaming && isLastAssistant
                                  ? streamingStatus || 'Generating answer...'
                                  : 'Generating answer...'}
                              </p>
                            )}

                            {/* Quiet Fallback Attribution Note (unboxed zero-pill metadata) */}
                            {msg.fallbackNotice && !msg.error && !(isStreaming && isLastAssistant) && (
                              <p
                                data-testid="fallback-notice"
                                className="text-xs text-[#64748B]"
                              >
                                {msg.fallbackNotice}
                              </p>
                            )}

                            {/* Retrieved Custom RAG Chunks Notice */}
                            {msg.retrievedChunks.length > 0 && (
                              <p className="text-xs text-[#64748B]">
                                Grounded in {msg.retrievedChunks.length} knowledge{' '}
                                {msg.retrievedChunks.length === 1 ? 'chunk' : 'chunks'}:{' '}
                                {Array.from(new Set(msg.retrievedChunks.map((c) => c.documentTitle))).join(', ')}
                              </p>
                            )}

                            {msg.content && !(isStreaming && isLastAssistant) && (
                              <div className="pt-1 flex items-center gap-4">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(msg.content);
                                      setCopiedMsgId(msg.id);
                                      setTimeout(() => setCopiedMsgId(null), 1500);
                                    } catch {
                                      // Ignore
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
                                >
                                  {copiedMsgId === msg.id ? (
                                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                  {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                                </button>

                                <button
                                  type="button"
                                  disabled={isStreaming}
                                  onClick={() => retryAssistantMessage(idx)}
                                  aria-label={
                                    msg.fallbackNotice
                                      ? 'Retry with primary engine'
                                      : 'Retry response'
                                  }
                                  className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  {msg.fallbackNotice ? 'Retry primary' : 'Retry'}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                  <div ref={endRef} />
                </div>
              )}
            </div>

            {/* Bottom Multimodal Composer */}
            <div className="px-4 sm:px-8 pb-5 pt-2 bg-[#FAFAFB]">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendPrompt();
                }}
                className="max-w-3xl mx-auto bg-white border border-[#E4E7EC] focus-within:border-[#1D4ED8] rounded-xl transition-colors"
              >
                {attachments.length > 0 && (
                  <div className="px-3.5 pt-3 flex flex-wrap gap-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-xs text-[#334155]"
                      >
                        {att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="w-6 h-6 object-cover rounded"
                          />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[#64748B]" />
                        )}
                        <span className="truncate max-w-[140px]">{att.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                          }
                          aria-label={`Remove ${att.name}`}
                          className="p-0.5 text-[#64748B] hover:text-[#DC2626]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <label htmlFor="axiom-chat-input" className="sr-only">
                  Ask Axiom anything
                </label>
                <textarea
                  id="axiom-chat-input"
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendPrompt();
                    }
                  }}
                  placeholder={
                    composerMode === 'image'
                      ? 'Describe a free PNG image to generate...'
                      : composerMode === 'video'
                      ? 'Describe a free animated WebM video scene...'
                      : `Ask ${activeModelMeta.name} anything...`
                  }
                  className="w-full px-4 pt-3.5 pb-2 text-sm bg-transparent text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none resize-none"
                />

                <div className="px-2.5 sm:px-3 pb-2.5 sm:pb-3 flex items-center justify-between gap-1.5 sm:gap-2 flex-wrap">
                  <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-wrap">
                    {/* Composer Mode: Chat | Image | Video */}
                    <div
                      role="group"
                      aria-label="Composer mode"
                      className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
                    >
                      <button
                        type="button"
                        onClick={() => setComposerMode('chat')}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                          composerMode === 'chat'
                            ? 'bg-white text-[#0F172A] shadow-2xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        <MessageSquare className="w-3 h-3" />
                        Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => setComposerMode('image')}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                          composerMode === 'image'
                            ? 'bg-white text-[#1D4ED8] shadow-2xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        <ImageIcon className="w-3 h-3" />
                        Image
                      </button>
                      <button
                        type="button"
                        onClick={() => setComposerMode('video')}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                          composerMode === 'video'
                            ? 'bg-white text-[#1D4ED8] shadow-2xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        <Film className="w-3 h-3" />
                        Video
                      </button>
                    </div>

                    {composerMode === 'chat' && (
                      <>
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept="image/png,image/jpeg,image/webp,.pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.py"
                          onChange={(e) => handleFilesSelected(e.target.files)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          aria-label="Attach image or document"
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">Attach</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={webSearch}
                          onClick={() => setWebSearch((v) => !v)}
                          className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            webSearch
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7]'
                          }`}
                        >
                          <Globe className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">Web</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={deepThink}
                          onClick={() => setDeepThink((v) => !v)}
                          className={`inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            deepThink
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7]'
                          }`}
                        >
                          <Brain className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">Think</span>
                        </button>
                      </>
                    )}
                  </div>

                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={() => {
                        abortRef.current?.abort();
                        setIsStreaming(false);
                      }}
                      aria-label="Stop generating"
                      className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Stop
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!prompt.trim() && attachments.length === 0}
                      aria-label="Send message"
                      className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                      Send
                    </button>
                  )}
                </div>
              </form>
            </div>
          </main>

          {/* Optional Slide-in Live Sandboxed Artifact Preview */}
          {activeArtifact && (
            <ArtifactCanvas
              artifact={activeArtifact}
              onClose={() => setActiveArtifact(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
