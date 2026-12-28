import { useState } from 'react';
import { Check, Code2, Copy, Download, Eye, X } from 'lucide-react';
import type { ArtifactPayload } from '../types';

interface ArtifactCanvasProps {
  artifact: ArtifactPayload;
  onClose: () => void;
}

export function ArtifactCanvas({ artifact, onClose }: ArtifactCanvasProps) {
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);

  const srcDoc =
    artifact.language === 'svg'
      ? `<!doctype html><html><head><meta charset="utf-8" /><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAFAFB;padding:24px;box-sizing:border-box;}svg{max-width:100%;height:auto;}</style></head><body>${artifact.code}</body></html>`
      : artifact.code;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    const ext = artifact.language === 'svg' ? 'svg' : 'html';
    const mime = artifact.language === 'svg' ? 'image/svg+xml' : 'text/html';
    const blob = new Blob([artifact.code], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `axiom-artifact.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      aria-label="Live artifact preview"
      className="w-full lg:w-[48%] xl:w-[46%] shrink-0 bg-white border-l border-[#E4E7EC] flex flex-col h-[calc(100vh-56px)] sticky top-14"
    >
      <div className="px-4 py-3 border-b border-[#E4E7EC] flex items-center justify-between gap-2 bg-[#FAFAFB]">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#0F172A] truncate">{artifact.title}</h2>
          <p className="text-[11px] font-mono text-[#64748B]">
            Sandboxed {artifact.language.toUpperCase()} preview
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-[#E4E7EC]/60 rounded-md" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'preview'}
              onClick={() => setTab('preview')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                tab === 'preview' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'code'}
              onClick={() => setTab('code')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                tab === 'code' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Code
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy artifact code"
            className="p-1.5 text-[#475569] hover:text-[#0F172A] rounded"
          >
            {copied ? <Check className="w-4 h-4 text-[#16A34A]" /> : <Copy className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download artifact file"
            className="p-1.5 text-[#475569] hover:text-[#0F172A] rounded"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close artifact preview"
            className="p-1.5 text-[#475569] hover:text-[#0F172A] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 bg-[#FAFAFB]">
        {tab === 'preview' ? (
          <iframe
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="w-full h-full border-0 bg-white"
          />
        ) : (
          <pre className="h-full overflow-auto p-4 text-xs font-mono leading-relaxed text-[#0F172A] bg-white">
            <code>{artifact.code}</code>
          </pre>
        )}
      </div>
    </aside>
  );
}
