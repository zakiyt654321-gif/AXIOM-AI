import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ChatMessageMedia,
  EngineMode,
  MediaArtStyle,
  MediaAspectRatio,
  MediaGenerationRecord,
  MediaQuality,
  SceneBlueprint,
} from '../types';
import {
  MAX_VIDEO_DURATION_SEC,
  MEDIA_ASPECT_RATIOS,
  MEDIA_STYLE_LIST,
  MIN_VIDEO_DURATION_SEC,
  getDimensionsForAspectRatio,
  normalizeVideoDuration,
  renderBlueprintToSvg,
} from '../shared/mediaEngine';
import {
  drawCustomSvgSceneFrame,
  drawSceneFrame,
  loadBlueprintArtworkImage,
  recordBlueprintToWebmVideo,
  renderBlueprintToPngDataUrlAsync,
  renderBlueprintToThumbnailDataUrlAsync,
} from '../lib/canvasMediaRenderer';
import {
  deleteMediaGenerationApi,
  fetchMediaGenerations,
  generateMediaBlueprintApi,
  saveMediaGenerationApi,
} from '../lib/api';

interface MediaStudioViewProps {
  engineMode: EngineMode;
  onEngineModeChange: (mode: EngineMode) => void;
  initialDraftMedia?: ChatMessageMedia | null;
  onConsumeInitialDraft?: () => void;
  onBackToChat: () => void;
  onSwitchToDeveloper: (tab?: 'api-docs' | 'overview') => void;
  onActivityRecorded: () => void;
  onNotify: (message: string) => void;
}

const STARTER_PROMPTS: Array<{
  label: string;
  prompt: string;
  style: MediaArtStyle;
  kind: 'image' | 'video';
}> = [
  {
    label: 'Cozy desk coffee',
    prompt: 'A steaming ceramic coffee mug beside an open book on a warm wooden desk with morning sunlight',
    style: 'editorial',
    kind: 'image',
  },
  {
    label: 'Fiery red dragon',
    prompt: 'A fierce crimson dragon soaring over a moonlit medieval stone castle under glowing embers',
    style: 'editorial',
    kind: 'image',
  },
  {
    label: 'Synthwave neon skyline',
    prompt: 'Retro synthwave sports car driving toward a glowing cyberpunk city skyline under a neon sun',
    style: 'synthwave',
    kind: 'video',
  },
  {
    label: 'Space pizza astronaut',
    prompt: 'A cheerful astronaut floating in deep space holding a slice of pepperoni pizza near a ringed planet',
    style: 'watercolor',
    kind: 'image',
  },
];

const BATCH_VARIATION_HINTS = [
  'Primary iconic balanced hero framing',
  'Dynamic dramatic angle with warm rim lighting and rich depth',
  'Close-up hero portrait highlighting expressive details and texture',
  'Wide atmospheric composition with contrasting accent palette',
  'Bold editorial poster layout with crisp geometric highlights',
  'Elevated cinematic perspective with luminous ambient glow',
];

function triggerDownload(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function MediaStudioView({
  engineMode,
  onEngineModeChange,
  initialDraftMedia,
  onConsumeInitialDraft,
  onBackToChat,
  onSwitchToDeveloper,
  onActivityRecorded,
  onNotify,
}: MediaStudioViewProps) {
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const [prompt, setPrompt] = useState(
    'A steaming ceramic coffee mug beside an open book on a warm wooden desk with morning sunlight'
  );
  const [style, setStyle] = useState<MediaArtStyle>('editorial');
  const [aspectRatio, setAspectRatio] = useState<MediaAspectRatio>('16:9');
  const [quality, setQuality] = useState<MediaQuality>('hd');
  const [batchCount, setBatchCount] = useState<number>(1);
  const [durationSec, setDurationSec] = useState<number>(5);
  const [ambientAudio, setAmbientAudio] = useState<boolean>(false);
  const [seedInput, setSeedInput] = useState<string>('');

  const [generating, setGenerating] = useState(false);
  const [encodeProgress, setEncodeProgress] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeBlueprint, setActiveBlueprint] = useState<SceneBlueprint | null>(null);
  const [activeEngineUsed, setActiveEngineUsed] = useState<EngineMode>('local');
  const [activePngUrl, setActivePngUrl] = useState<string | null>(null);
  const [activeSvg, setActiveSvg] = useState<string | null>(null);
  const [activeWebmUrl, setActiveWebmUrl] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<'image' | 'video'>('image');
  const [batchResults, setBatchResults] = useState<
    Array<{ blueprint: SceneBlueprint; pngUrl: string; svg: string }>
  >([]);
  const [liveCanvasPlaying, setLiveCanvasPlaying] = useState(true);

  const [library, setLibrary] = useState<MediaGenerationRecord[]>([]);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'image' | 'video'>('all');
  const [copiedApi, setCopiedApi] = useState(false);

  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef<number>(0);

  // Load saved media gallery on mount
  useEffect(() => {
    fetchMediaGenerations('all')
      .then(setLibrary)
      .catch(() => {});
  }, []);

  // Cleanup WebM blob URL on replace/unmount
  useEffect(() => {
    return () => {
      if (activeWebmUrl) {
        URL.revokeObjectURL(activeWebmUrl);
      }
    };
  }, [activeWebmUrl]);

  // Apply handoff from Chat inline card
  useEffect(() => {
    if (!initialDraftMedia) return;
    const seq = ++loadSeqRef.current;
    setKind(initialDraftMedia.kind);
    setPrompt(initialDraftMedia.prompt);
    setStyle(initialDraftMedia.style);
    setAspectRatio(initialDraftMedia.aspectRatio);
    setDurationSec(initialDraftMedia.durationSec ?? initialDraftMedia.blueprint.durationSec ?? 4);
    setSeedInput(String(initialDraftMedia.seed));
    setActiveBlueprint(initialDraftMedia.blueprint);
    setActiveKind(initialDraftMedia.kind);
    setActiveEngineUsed(initialDraftMedia.engine);
    setActiveSvg(renderBlueprintToSvg(initialDraftMedia.blueprint));
    setActivePngUrl(initialDraftMedia.imageDataUrl ?? null);
    setActiveWebmUrl(null);
    onConsumeInitialDraft?.();

    renderBlueprintToPngDataUrlAsync(
      initialDraftMedia.blueprint,
      initialDraftMedia.blueprint.quality ?? 'hd'
    )
      .then((png) => {
        if (loadSeqRef.current === seq && png) {
          setActivePngUrl(png);
        }
      })
      .catch(() => {});
  }, [initialDraftMedia, onConsumeInitialDraft]);

  // Live canvas fallback animation when viewing a video without encoded WebM blob
  useEffect(() => {
    if (!activeBlueprint || activeKind !== 'video' || activeWebmUrl) return;
    const canvas = liveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims = getDimensionsForAspectRatio(activeBlueprint.aspectRatio, 'video');
    canvas.width = dims.width;
    canvas.height = dims.height;

    const durMs = Math.max(3, activeBlueprint.durationSec || 4) * 1000;
    const hasArtwork = Boolean(activeBlueprint.rasterImageDataUrl || activeBlueprint.customSvg);
    let rafId = 0;
    let cancelled = false;
    let artworkImg: HTMLImageElement | null = null;
    const started = performance.now();

    const drawCurrent = (now: number) => {
      const progress = liveCanvasPlaying ? ((now - started) % durMs) / durMs : 0.25;
      if (artworkImg) {
        drawCustomSvgSceneFrame(ctx, artworkImg, activeBlueprint, dims.width, dims.height, progress, true);
      } else if (!hasArtwork) {
        drawSceneFrame(ctx, activeBlueprint, dims.width, dims.height, progress);
      }
    };

    const tick = (now: number) => {
      if (cancelled) return;
      drawCurrent(now);
      if (liveCanvasPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (hasArtwork) {
      loadBlueprintArtworkImage(activeBlueprint).then((img) => {
        if (cancelled) return;
        artworkImg = img;
        drawCurrent(performance.now());
        if (liveCanvasPlaying) {
          rafId = requestAnimationFrame(tick);
        }
      });
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [activeBlueprint, activeKind, activeWebmUrl, liveCanvasPlaying]);

  const handleGenerate = async (override?: {
    kind?: 'image' | 'video';
    prompt?: string;
    style?: MediaArtStyle;
  }) => {
    const targetKind = override?.kind ?? kind;
    const targetPrompt = (override?.prompt ?? prompt).trim();
    const targetStyle = override?.style ?? style;

    if (!targetPrompt) {
      setErrorMsg('Describe the scene you want Axiom to generate.');
      return;
    }

    setErrorMsg(null);
    setGenerating(true);
    setEncodeProgress(targetKind === 'video' ? 5 : 0);

    const parsedSeed = seedInput.trim() ? Number(seedInput.trim()) : undefined;
    const validSeed = parsedSeed && Number.isFinite(parsedSeed) && parsedSeed > 0 ? Math.floor(parsedSeed) : undefined;

    const safeDuration = normalizeVideoDuration(durationSec, 5);
    const totalImages = targetKind === 'image' ? Math.max(1, Math.min(8, batchCount)) : 1;

    try {
      const res = await generateMediaBlueprintApi({
        kind: targetKind,
        prompt: targetPrompt,
        style: targetStyle,
        aspectRatio,
        quality,
        durationSec: safeDuration,
        seed: validSeed,
        engine: engineMode,
        ambientAudio,
        variationHint: totalImages > 1 ? BATCH_VARIATION_HINTS[0] : undefined,
      });

      setActiveEngineUsed(res.engineUsed);
      setActiveKind(targetKind);

      if (activeWebmUrl) {
        URL.revokeObjectURL(activeWebmUrl);
        setActiveWebmUrl(null);
      }

      if (targetKind === 'image') {
        const renderedBatch: Array<{ blueprint: SceneBlueprint; pngUrl: string; svg: string }> = [];
        const savedRecords: MediaGenerationRecord[] = [];

        // For Free Cloud batches > 1, fetch distinct bespoke compositions in parallel
        const extraCloudResponses =
          res.engineUsed === 'cloud' && totalImages > 1
            ? await Promise.all(
                Array.from({ length: totalImages - 1 }, (_, i) => {
                  const idx = i + 1;
                  const itemSeed = ((res.blueprint.seed + idx * 7919) % 900_000) + 100_000;
                  return generateMediaBlueprintApi({
                    kind: 'image',
                    prompt: targetPrompt,
                    style: targetStyle,
                    aspectRatio,
                    quality,
                    durationSec: safeDuration,
                    seed: itemSeed,
                    engine: 'cloud',
                    ambientAudio,
                    variationHint: BATCH_VARIATION_HINTS[idx % BATCH_VARIATION_HINTS.length],
                  }).catch(() => null);
                })
              )
            : [];

        for (let idx = 0; idx < totalImages; idx++) {
          const itemSeed =
            idx === 0
              ? res.blueprint.seed
              : ((res.blueprint.seed + idx * 7919) % 900_000) + 100_000;
          const extraRes = idx > 0 ? extraCloudResponses[idx - 1] : null;
          const variantBlueprint: SceneBlueprint =
            idx === 0
              ? { ...res.blueprint, quality }
              : extraRes
              ? { ...extraRes.blueprint, quality }
              : {
                  ...res.blueprint,
                  quality,
                  seed: itemSeed,
                  customSvg: undefined,
                  rasterImageDataUrl: undefined,
                };
          const pngDataUrl = await renderBlueprintToPngDataUrlAsync(variantBlueprint, quality);
          const svgText =
            idx === 0
              ? res.svg
              : extraRes
              ? extraRes.svg
              : renderBlueprintToSvg(variantBlueprint);
          const thumbDataUrl = await renderBlueprintToThumbnailDataUrlAsync(variantBlueprint);

          renderedBatch.push({ blueprint: variantBlueprint, pngUrl: pngDataUrl, svg: svgText });

          const saved = await saveMediaGenerationApi({
            kind: 'image',
            prompt: targetPrompt,
            style: variantBlueprint.style,
            aspectRatio: variantBlueprint.aspectRatio,
            durationSec: variantBlueprint.durationSec,
            seed: variantBlueprint.seed,
            engine: extraRes ? extraRes.engineUsed : res.engineUsed,
            blueprint: variantBlueprint,
            imageDataUrl: thumbDataUrl || pngDataUrl,
          });
          savedRecords.push(saved);
        }

        const primary = renderedBatch[0];
        setBatchResults(renderedBatch);
        setActiveBlueprint(primary.blueprint);
        setActiveSvg(primary.svg);
        setActivePngUrl(primary.pngUrl);
        setLibrary((prev) => [...savedRecords.reverse(), ...prev]);
        onActivityRecorded();
        onNotify(
          totalImages > 1
            ? `Generated ${totalImages} PNG variations and saved to library.`
            : 'PNG image generated and saved to library.'
        );
      } else {
        setBatchResults([]);
        const videoBp: SceneBlueprint = { ...res.blueprint, quality, durationSec: safeDuration };
        setActiveBlueprint(videoBp);
        setActiveSvg(res.svg);

        const controller = new AbortController();
        recordAbortRef.current = controller;

        const encoded = await recordBlueprintToWebmVideo(
          videoBp,
          (pct) => setEncodeProgress(pct),
          { quality, signal: controller.signal }
        );
        recordAbortRef.current = null;

        setActivePngUrl(encoded.posterDataUrl);
        setActiveWebmUrl(encoded.blobUrl);
        setLiveCanvasPlaying(true);

        const thumbDataUrl = await renderBlueprintToThumbnailDataUrlAsync(videoBp);
        const saved = await saveMediaGenerationApi({
          kind: 'video',
          prompt: targetPrompt,
          style: videoBp.style,
          aspectRatio: videoBp.aspectRatio,
          durationSec: videoBp.durationSec,
          seed: videoBp.seed,
          engine: res.engineUsed,
          blueprint: videoBp,
          imageDataUrl: thumbDataUrl || encoded.posterDataUrl,
        });

        setLibrary((prev) => [saved, ...prev]);
        onActivityRecorded();
        onNotify(`Animated ${videoBp.durationSec}s video generated and saved to library.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate media.');
    } finally {
      recordAbortRef.current = null;
      setGenerating(false);
      setEncodeProgress(0);
    }
  };

  const handleLoadLibraryItem = (item: MediaGenerationRecord) => {
    const seq = ++loadSeqRef.current;
    const itemQuality = item.blueprint.quality ?? 'standard';
    setKind(item.kind);
    setPrompt(item.prompt);
    setStyle(item.style);
    setAspectRatio(item.aspectRatio);
    setQuality(itemQuality);
    setDurationSec(item.durationSec);
    setSeedInput(String(item.seed));
    setBatchResults([]);
    setActiveBlueprint(item.blueprint);
    setActiveKind(item.kind);
    setActiveEngineUsed(item.engine);
    setActiveSvg(renderBlueprintToSvg(item.blueprint));
    setActivePngUrl(item.imageDataUrl ?? null);
    if (activeWebmUrl) {
      URL.revokeObjectURL(activeWebmUrl);
      setActiveWebmUrl(null);
    }
    setLiveCanvasPlaying(true);

    renderBlueprintToPngDataUrlAsync(item.blueprint, itemQuality)
      .then((png) => {
        if (loadSeqRef.current === seq && png) {
          setActivePngUrl(png);
        }
      })
      .catch(() => {});
  };

  const handleDeleteLibraryItem = async (item: MediaGenerationRecord) => {
    try {
      await deleteMediaGenerationApi(item.id);
      setLibrary((prev) => prev.filter((x) => x.id !== item.id));
      onNotify('Creation removed from Media Library.');
    } catch {
      onNotify('Could not delete media item.');
    }
  };

  const handleDownloadSvg = () => {
    if (!activeSvg || !activeBlueprint) return;
    const blob = new Blob([activeSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `axiom-art-${activeBlueprint.seed}.svg`);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyKeylessCurl = async () => {
    const origin = window.location.origin;
    const endpoint = activeKind === 'video' ? '/v1/videos/generations' : '/v1/images/generations';
    const payload =
      activeKind === 'video'
        ? {
            prompt: activeBlueprint?.prompt || prompt,
            style: activeBlueprint?.style || style,
            aspect_ratio: activeBlueprint?.aspectRatio || aspectRatio,
            duration_sec: activeBlueprint?.durationSec || durationSec,
            engine: engineMode,
          }
        : {
            prompt: activeBlueprint?.prompt || prompt,
            style: activeBlueprint?.style || style,
            aspect_ratio: activeBlueprint?.aspectRatio || aspectRatio,
            engine: engineMode,
          };
    const curl = `curl -X POST ${origin}${endpoint} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(payload)}'`;
    await navigator.clipboard.writeText(curl);
    setCopiedApi(true);
    window.setTimeout(() => setCopiedApi(false), 1800);
    onNotify('Copied keyless curl command.');
  };

  const filteredLibrary =
    libraryFilter === 'all' ? library : library.filter((item) => item.kind === libraryFilter);

  const previewAspectClass =
    (activeBlueprint?.aspectRatio ?? aspectRatio) === '1:1'
      ? 'aspect-square max-w-[480px]'
      : (activeBlueprint?.aspectRatio ?? aspectRatio) === '9:16'
      ? 'aspect-[9/16] max-w-[280px]'
      : (activeBlueprint?.aspectRatio ?? aspectRatio) === '4:3'
      ? 'aspect-[4/3] max-w-[580px]'
      : 'aspect-video max-w-[700px]';

  return (
    <div className="min-h-screen bg-[#FAFAFB] text-[#0F172A] flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-4 sm:px-6 bg-white border-b border-[#E4E7EC] flex items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#1D4ED8]" />
            Chat
          </button>
          <span className="h-4 w-px bg-[#E4E7EC]" aria-hidden="true" />
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-[#0F172A] text-white text-xs font-bold shrink-0">
              A
            </span>
            <h1 className="font-display text-sm sm:text-base font-semibold text-[#0F172A] truncate">
              Media Studio
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Switchable Engine Toggle */}
          <div
            role="group"
            aria-label="Generation engine"
            className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]"
          >
            <button
              type="button"
              onClick={() => onEngineModeChange('local')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                engineMode === 'local'
                  ? 'bg-white text-[#0F172A] shadow-2xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Local Engine
            </button>
            <button
              type="button"
              onClick={() => onEngineModeChange('cloud')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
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
            onClick={() => onSwitchToDeveloper('api-docs')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
          >
            <Code2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
            API Docs
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Control Panel */}
        <section
          aria-label="Media generation controls"
          className="lg:col-span-4 bg-white border border-[#E4E7EC] rounded-lg p-5 space-y-5 self-start"
        >
          {/* Image / Video Switch */}
          <div>
            <span className="block text-xs font-medium text-[#475569] mb-2">Output Format</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setKind('image')}
                className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                  kind === 'image'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                    : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Image (PNG)
              </button>
              <button
                type="button"
                onClick={() => setKind('video')}
                className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                  kind === 'video'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                    : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                Video (WebM)
              </button>
            </div>
          </div>

          {/* Prompt */}
          <div>
            <label
              htmlFor="media-prompt-input"
              className="block text-xs font-medium text-[#475569] mb-1.5"
            >
              Scene Prompt
            </label>
            <textarea
              id="media-prompt-input"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the landscape, subject, lighting, or motion you want to create..."
              className="w-full px-3 py-2 text-sm text-[#0F172A] bg-[#FAFAFB] border border-[#E4E7EC] rounded-md focus:outline-none focus:border-[#1D4ED8] resize-none"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setPrompt(preset.prompt);
                    setStyle(preset.style);
                    setKind(preset.kind);
                  }}
                  className="text-[11px] text-[#475569] hover:text-[#1D4ED8] bg-[#FAFAFB] hover:bg-[#EFF6FF] border border-[#E4E7EC] rounded px-2 py-0.5 transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Visual Style */}
          <div>
            <span className="block text-xs font-medium text-[#475569] mb-2">Visual Style</span>
            <div className="grid grid-cols-2 gap-1.5">
              {MEDIA_STYLE_LIST.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStyle(item.id)}
                  className={`px-2.5 py-2 text-left text-xs font-medium rounded-md border transition-colors ${
                    style === item.id
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                      : 'bg-white text-[#334155] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio */}
          <div>
            <span className="block text-xs font-medium text-[#475569] mb-2">Aspect Ratio</span>
            <div className="grid grid-cols-4 gap-1.5">
              {MEDIA_ASPECT_RATIOS.map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`py-1.5 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                    aspectRatio === ratio
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                      : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          </div>

          {/* Quality / Resolution */}
          <div>
            <span className="block text-xs font-medium text-[#475569] mb-2">Resolution</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'standard', label: kind === 'video' ? '540p' : 'HD' },
                  { id: 'hd', label: kind === 'video' ? '720p' : 'Full HD' },
                  { id: 'ultra', label: kind === 'video' ? '1080p' : '2K Ultra' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setQuality(opt.id)}
                  className={`py-1.5 text-xs font-medium rounded-md border transition-colors ${
                    quality === opt.id
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                      : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Image Batch Variations */}
          {kind === 'image' && (
            <div>
              <span className="block text-xs font-medium text-[#475569] mb-2">Variations (Batch)</span>
              <div className="grid grid-cols-4 gap-1.5">
                {[1, 2, 4, 6].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setBatchCount(count)}
                    className={`py-1.5 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                      batchCount === count
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                        : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                    }`}
                  >
                    {count}x
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Video Settings */}
          {kind === 'video' && (
            <div className="space-y-3 pt-1 border-t border-[#E4E7EC]">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="media-duration-input" className="text-xs font-medium text-[#475569]">
                    Duration (1–120s)
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="media-duration-input"
                      type="number"
                      min={MIN_VIDEO_DURATION_SEC}
                      max={MAX_VIDEO_DURATION_SEC}
                      value={durationSec}
                      onChange={(e) => setDurationSec(normalizeVideoDuration(e.target.value, 5))}
                      className="w-16 px-2 py-0.5 text-xs font-mono tabular-nums text-right bg-[#FAFAFB] border border-[#E4E7EC] rounded focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <span className="text-[11px] text-[#64748B]">sec</span>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[5, 15, 30, 60].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setDurationSec(sec)}
                      className={`py-1 text-xs font-mono tabular-nums rounded border transition-colors ${
                        durationSec === sec
                          ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] font-semibold'
                          : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="block text-xs font-medium text-[#475569] mb-1.5">Ambient Audio</span>
                <button
                  type="button"
                  onClick={() => setAmbientAudio((v) => !v)}
                  className={`w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded border transition-colors ${
                    ambientAudio
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                      : 'bg-white text-[#475569] border-[#E4E7EC] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {ambientAudio ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {ambientAudio ? 'Soft Synth Enabled' : 'Muted'}
                </button>
              </div>
            </div>
          )}

          {/* Seed */}
          <div>
            <label
              htmlFor="media-seed-input"
              className="block text-xs font-medium text-[#475569] mb-1.5"
            >
              Seed (Optional)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="media-seed-input"
                type="text"
                inputMode="numeric"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value.replace(/[^\d]/g, '').slice(0, 7))}
                placeholder="Auto from prompt"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#FAFAFB] border border-[#E4E7EC] rounded-md focus:outline-none focus:border-[#1D4ED8]"
              />
              <button
                type="button"
                onClick={() => setSeedInput(String(Math.floor(100000 + Math.random() * 899999)))}
                aria-label="Randomize seed"
                className="p-1.5 text-[#475569] hover:text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerate()}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {kind === 'video' ? `Recording WebM (${encodeProgress}%)` : `Rendering ${batchCount > 1 ? `${batchCount} PNGs` : 'PNG'}...`}
                </>
              ) : kind === 'video' ? (
                <>
                  <Film className="w-4 h-4" />
                  Generate {durationSec}s Video
                </>
              ) : (
                <>
                  <ImageIcon className="w-4 h-4" />
                  Generate {batchCount > 1 ? `${batchCount} Images` : 'Image'}
                </>
              )}
            </button>

            {generating && kind === 'video' && (
              <button
                type="button"
                onClick={() => recordAbortRef.current?.abort()}
                className="px-3 py-2.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors whitespace-nowrap"
              >
                Finish Early
              </button>
            )}
          </div>

          <p className="text-[11px] text-[#64748B] leading-relaxed">
            Unlimited free generations built directly into Axiom — no daily caps, no paid API keys, up to 2K PNG batches and 120s WebM clips.
          </p>
        </section>

        {/* Right Stage + Persistent Library */}
        <div className="lg:col-span-8 space-y-6">
          {/* Preview Stage */}
          <section
            aria-label="Media preview stage"
            className="bg-white border border-[#E4E7EC] rounded-lg p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                  {activeBlueprint ? activeBlueprint.title : 'Live Preview Stage'}
                </h2>
                <p className="text-xs text-[#64748B] font-mono tabular-nums mt-0.5">
                  {activeBlueprint
                    ? `${activeKind === 'video' ? 'WebM Video' : 'PNG Image'} · ${activeBlueprint.style} · ${activeBlueprint.aspectRatio} · Seed ${activeBlueprint.seed} · ${
                        activeEngineUsed === 'cloud' ? 'Free Cloud' : 'Local Engine'
                      }`
                    : 'Choose a prompt and style on the left, then click Generate.'}
                </p>
              </div>
              {activeBlueprint && (
                <button
                  type="button"
                  onClick={handleCopyKeylessCurl}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#334155] bg-[#FAFAFB] hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
                >
                  {copiedApi ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedApi ? 'Copied API Call' : 'Copy Keyless API Call'}
                </button>
              )}
            </div>

            <div className="min-h-[300px] rounded-md border border-[#E4E7EC] bg-[#FAFAFB] flex items-center justify-center p-4">
              {!activeBlueprint ? (
                <div className="text-center max-w-sm space-y-2 py-8">
                  <p className="text-sm font-medium text-[#0F172A]">Ready to create</p>
                  <p className="text-xs text-[#64748B]">
                    Generate crisp multi-style PNG artwork or 30fps animated WebM videos right inside your browser with zero paid API keys.
                  </p>
                </div>
              ) : (
                <div
                  data-testid="media-studio-preview"
                  className={`w-full ${previewAspectClass} rounded overflow-hidden border border-[#E4E7EC] bg-[#0F172A] shadow-2xs`}
                >
                  {activeKind === 'image' && activePngUrl ? (
                    <img
                      src={activePngUrl}
                      alt={activeBlueprint.prompt}
                      className="w-full h-full object-cover block"
                    />
                  ) : activeWebmUrl ? (
                    <video
                      src={activeWebmUrl}
                      controls
                      loop
                      autoPlay
                      playsInline
                      className="w-full h-full object-cover block"
                    />
                  ) : (
                    <canvas
                      ref={liveCanvasRef}
                      data-testid="media-studio-video-canvas"
                      className="w-full h-full object-cover block"
                    />
                  )}
                </div>
              )}
            </div>

            {/* Batch Variation Strip */}
            {activeKind === 'image' && batchResults.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#64748B]">
                  Batch Variations ({batchResults.length}) — click any frame to inspect or download
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {batchResults.map((variant) => {
                    const isSelected = activeBlueprint?.seed === variant.blueprint.seed;
                    return (
                      <button
                        key={variant.blueprint.seed}
                        type="button"
                        onClick={() => {
                          setActiveBlueprint(variant.blueprint);
                          setActivePngUrl(variant.pngUrl);
                          setActiveSvg(variant.svg);
                        }}
                        className={`rounded overflow-hidden border transition-all text-left bg-[#0F172A] ${
                          isSelected
                            ? 'border-[#1D4ED8] ring-2 ring-[#BFDBFE]'
                            : 'border-[#E4E7EC] hover:border-[#94A3B8]'
                        }`}
                      >
                        <img
                          src={variant.pngUrl}
                          alt={`Variation seed ${variant.blueprint.seed}`}
                          className="w-full aspect-video object-cover block"
                        />
                        <span className="block px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-white text-[#475569] truncate">
                          #{variant.blueprint.seed}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Output Actions */}
            {activeBlueprint && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {activeKind === 'image' && activePngUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(activePngUrl, `axiom-image-${activeBlueprint.seed}.png`)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PNG
                    </button>
                  )}

                  {activeKind === 'video' && (
                    <>
                      {activeWebmUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(activeWebmUrl, `axiom-video-${activeBlueprint.seed}.webm`)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download WebM
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLiveCanvasPlaying((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
                        >
                          {liveCanvasPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          {liveCanvasPlaying ? 'Pause Live Preview' : 'Play Live Preview'}
                        </button>
                      )}
                    </>
                  )}

                  {activeSvg && !activeBlueprint.rasterImageDataUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadSvg}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-[#64748B]" />
                      Download SVG
                    </button>
                  )}

                  {activeKind === 'image' && (
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => {
                        setKind('video');
                        handleGenerate({ kind: 'video', prompt: activeBlueprint.prompt, style: activeBlueprint.style });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors"
                    >
                      <Film className="w-3.5 h-3.5" />
                      Animate to Video
                    </button>
                  )}
                </div>

                <span className="text-[11px] text-[#64748B]">
                  Camera: {activeBlueprint.cameraMotion} · Weather: {activeBlueprint.weather}
                </span>
              </div>
            )}
          </section>

          {/* Saved Media Library */}
          <section
            aria-label="Saved media library"
            className="bg-white border border-[#E4E7EC] rounded-lg p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-sm font-semibold text-[#0F172A]">Media Library</h2>
                <span className="text-xs font-mono tabular-nums text-[#64748B]">
                  {filteredLibrary.length} saved
                </span>
              </div>
              <div className="inline-flex items-center bg-[#F4F5F7] p-0.5 rounded-md border border-[#E4E7EC]">
                {(['all', 'image', 'video'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setLibraryFilter(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors ${
                      libraryFilter === tab
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {tab === 'all' ? 'All' : tab === 'image' ? 'Images' : 'Videos'}
                  </button>
                ))}
              </div>
            </div>

            {filteredLibrary.length === 0 ? (
              <p className="text-xs text-[#64748B] py-6 text-center border border-dashed border-[#E4E7EC] rounded-md">
                No saved {libraryFilter === 'all' ? 'creations' : `${libraryFilter}s`} yet. Generate an image or video above to build your library.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {filteredLibrary.map((item) => (
                  <div
                    key={item.id}
                    className="border border-[#E4E7EC] rounded-md overflow-hidden bg-[#FAFAFB] flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadLibraryItem(item)}
                      className="aspect-video w-full bg-[#0F172A] overflow-hidden block text-left relative group"
                    >
                      {item.imageDataUrl ? (
                        <img
                          src={item.imageDataUrl}
                          alt={item.prompt}
                          className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-[#94A3B8]">
                          {item.kind === 'video' ? 'Video Scene' : 'Image Scene'}
                        </div>
                      )}
                    </button>
                    <div className="p-2.5 bg-white border-t border-[#E4E7EC] flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleLoadLibraryItem(item)}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-xs font-medium text-[#0F172A] truncate">{item.prompt}</p>
                        <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5 truncate">
                          {item.kind === 'video' ? `Video · ${item.durationSec}s` : 'PNG'} · {item.style} · {item.aspectRatio}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLibraryItem(item)}
                        aria-label={`Delete "${item.prompt}"`}
                        className="p-1 text-[#94A3B8] hover:text-[#DC2626] rounded shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
