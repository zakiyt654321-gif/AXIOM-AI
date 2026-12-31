import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Film, Loader2, Pause, Play } from 'lucide-react';
import type { ChatMessageMedia } from '../types';
import { getDimensionsForAspectRatio } from '../shared/mediaEngine';
import {
  drawSceneFrame,
  loadBlueprintArtworkImage,
  recordBlueprintToWebmVideo,
  renderBlueprintToPngDataUrl,
  renderBlueprintToPngDataUrlAsync,
} from '../lib/canvasMediaRenderer';
import {
  drawMultiShotStoryboardFrame,
  drawSingleImageKineticFrame,
  preloadStoryboardShots,
} from '../lib/videoStoryboardRenderer';

interface InlineMediaCardProps {
  media: ChatMessageMedia;
  onAnimateToVideo?: (media: ChatMessageMedia) => void;
  onOpenInMediaStudio?: (media: ChatMessageMedia) => void;
}

function downloadDataOrBlobUrl(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function InlineMediaCard({
  media,
  onAnimateToVideo,
  onOpenInMediaStudio,
}: InlineMediaCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(media.kind === 'video');
  const [recording, setRecording] = useState(false);
  const [recordPct, setRecordPct] = useState(0);
  const [webmUrl, setWebmUrl] = useState<string | null>(null);

  // Start immediately with neural raster or server/thumbnail imageDataUrl, then upgrade to full-res lossless PNG
  const [pngUrl, setPngUrl] = useState<string>(() => {
    if (media.kind === 'image') {
      if (media.blueprint.rasterImageDataUrl) return media.blueprint.rasterImageDataUrl;
      if (media.imageDataUrl) return media.imageDataUrl;
    }
    if (!media.blueprint.customSvg && !media.blueprint.rasterImageDataUrl) {
      try {
        return renderBlueprintToPngDataUrl(media.blueprint);
      } catch {
        return media.imageDataUrl ?? '';
      }
    }
    return media.imageDataUrl ?? '';
  });

  useEffect(() => {
    if (media.kind !== 'image') return;
    let cancelled = false;
    const immediate = media.blueprint.rasterImageDataUrl || media.imageDataUrl;
    if (immediate) {
      setPngUrl(immediate);
    }
    renderBlueprintToPngDataUrlAsync(media.blueprint)
      .then((renderedPng) => {
        if (!cancelled && renderedPng) {
          setPngUrl(renderedPng);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [media]);

  // Revoke any generated blob URL on unmount
  useEffect(() => {
    return () => {
      if (webmUrl) {
        URL.revokeObjectURL(webmUrl);
      }
    };
  }, [webmUrl]);

  // Live animated canvas loop for video messages (until WebM video element takes over)
  useEffect(() => {
    if (media.kind !== 'video' || webmUrl) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims = getDimensionsForAspectRatio(media.aspectRatio, 'video');
    canvas.width = dims.width;
    canvas.height = dims.height;

    const durationMs = Math.max(1, media.durationSec ?? media.blueprint.durationSec ?? 5) * 1000;
    const hasStoryboardFrames = Boolean(
      media.blueprint.videoFrames?.some((f) => Boolean(f.imageDataUrl))
    );
    const hasArtwork = Boolean(media.blueprint.rasterImageDataUrl || media.blueprint.customSvg);
    let rafId = 0;
    let cancelled = false;
    let loadedShots: Awaited<ReturnType<typeof preloadStoryboardShots>> = [];
    let artworkImg: HTMLImageElement | null = null;
    const started = performance.now();

    const drawCurrentFrame = (now: number) => {
      const progress = isPlaying ? ((now - started) % durationMs) / durationMs : 0.22;
      if (loadedShots.length > 0) {
        drawMultiShotStoryboardFrame(ctx, loadedShots, media.blueprint, dims.width, dims.height, progress);
      } else if (artworkImg) {
        drawSingleImageKineticFrame(ctx, artworkImg, media.blueprint, dims.width, dims.height, progress);
      } else if (!hasArtwork && !hasStoryboardFrames) {
        drawSceneFrame(ctx, media.blueprint, dims.width, dims.height, progress);
      }
    };

    const renderTick = (now: number) => {
      if (cancelled) return;
      drawCurrentFrame(now);
      if (isPlaying) {
        rafId = requestAnimationFrame(renderTick);
      }
    };

    if (hasStoryboardFrames) {
      preloadStoryboardShots(media.blueprint.videoFrames).then((shots) => {
        if (cancelled) return;
        loadedShots = shots;
        drawCurrentFrame(performance.now());
        if (isPlaying) {
          rafId = requestAnimationFrame(renderTick);
        }
      });
    } else if (hasArtwork) {
      loadBlueprintArtworkImage(media.blueprint).then((img) => {
        if (cancelled) return;
        artworkImg = img;
        drawCurrentFrame(performance.now());
        if (isPlaying) {
          rafId = requestAnimationFrame(renderTick);
        }
      });
    } else {
      rafId = requestAnimationFrame(renderTick);
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [media, isPlaying, webmUrl]);

  const handleRecordAndDownloadWebm = async () => {
    if (webmUrl) {
      downloadDataOrBlobUrl(webmUrl, `axiom-video-${media.seed}.webm`);
      return;
    }
    setRecording(true);
    setRecordPct(0);
    try {
      const encoded = await recordBlueprintToWebmVideo(media.blueprint, (pct) => setRecordPct(pct));
      if (encoded.blobUrl) {
        setWebmUrl(encoded.blobUrl);
        downloadDataOrBlobUrl(encoded.blobUrl, `axiom-video-${media.seed}.webm`);
      } else if (encoded.posterDataUrl) {
        downloadDataOrBlobUrl(encoded.posterDataUrl, `axiom-frame-${media.seed}.png`);
      }
    } finally {
      setRecording(false);
    }
  };

  const aspectClass =
    media.aspectRatio === '1:1'
      ? 'aspect-square max-w-md mx-auto'
      : media.aspectRatio === '9:16'
      ? 'aspect-[9/16] max-w-[260px] mx-auto'
      : media.aspectRatio === '4:3'
      ? 'aspect-[4/3] max-w-xl mx-auto'
      : 'aspect-video w-full';

  return (
    <div
      data-testid={`inline-media-${media.kind}`}
      className="mt-3 rounded-lg border border-[#E4E7EC] bg-[#FAFAFB] overflow-hidden"
    >
      <div className="w-full bg-[#0F172A]">
        <div className={`w-full ${aspectClass} relative overflow-hidden`}>
          {media.kind === 'image' ? (
            <img
              src={pngUrl}
              alt={media.prompt}
              className="w-full h-full object-cover block"
            />
          ) : webmUrl ? (
            <video
              src={webmUrl}
              controls
              loop
              autoPlay
              playsInline
              className="w-full h-full object-cover block"
            />
          ) : (
            <canvas
              ref={canvasRef}
              data-testid="inline-video-canvas"
              className="w-full h-full object-cover block"
            />
          )}
        </div>
      </div>

      <div className="px-3.5 py-2.5 bg-white border-t border-[#E4E7EC] flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] text-[#64748B] font-mono tabular-nums truncate">
          {media.kind === 'video'
            ? media.blueprint.videoFrames && media.blueprint.videoFrames.length > 1
              ? `${media.blueprint.videoFrames.length}-Shot Storyboard WebM`
              : 'WebM Video'
            : 'PNG Image'}{' '}
          · {media.style} · {media.aspectRatio}
          {media.kind === 'video' ? ` · ${media.durationSec ?? media.blueprint.durationSec}s` : ''} · Seed{' '}
          {media.seed} · {media.engine === 'cloud' ? 'Free Cloud' : 'Local Engine'}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {media.kind === 'image' ? (
            <>
              <button
                type="button"
                onClick={() => downloadDataOrBlobUrl(pngUrl, `axiom-image-${media.seed}.png`)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#1D4ED8]" />
                Download PNG
              </button>
              {onAnimateToVideo && (
                <button
                  type="button"
                  onClick={() => onAnimateToVideo(media)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  Animate to Video
                </button>
              )}
            </>
          ) : (
            <>
              {!webmUrl && (
                <button
                  type="button"
                  onClick={() => setIsPlaying((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F4F5F7] border border-[#E4E7EC] rounded-md transition-colors"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? 'Pause' : 'Play'}
                </button>
              )}
              <button
                type="button"
                disabled={recording}
                onClick={handleRecordAndDownloadWebm}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
              >
                {recording ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Encoding {recordPct}%
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    Download WebM
                  </>
                )}
              </button>
            </>
          )}

          {onOpenInMediaStudio && (
            <button
              type="button"
              onClick={() => onOpenInMediaStudio(media)}
              aria-label="Open in Media Studio"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#64748B] hover:text-[#0F172A] rounded-md transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Studio
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
