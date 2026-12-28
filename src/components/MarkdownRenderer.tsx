import { useState } from 'react';
import { Check, Copy, Eye } from 'lucide-react';
import type { ArtifactPayload } from '../types';
import {
  detectArtifactLanguage,
  parseInlineTokens,
  parseMarkdownBlocks,
} from '../lib/markdown';

interface MarkdownRendererProps {
  content: string;
  onOpenArtifact?: (artifact: ArtifactPayload) => void;
}

function InlineText({ text }: { text: string }) {
  const tokens = parseInlineTokens(text);
  return (
    <>
      {tokens.map((tok, idx) => {
        switch (tok.type) {
          case 'code':
            return (
              <code
                key={idx}
                className={`px-1.5 py-0.5 text-[0.85em] font-mono bg-[#F4F5F7] text-[#0F172A] rounded border border-[#E4E7EC] ${
                  tok.value.length <= 32 ? 'whitespace-nowrap' : 'break-all'
                }`}
              >
                {tok.value}
              </code>
            );
          case 'bold':
            return (
              <strong key={idx} className="font-semibold text-[#0F172A]">
                {tok.value}
              </strong>
            );
          case 'italic':
            return (
              <em key={idx} className="italic">
                {tok.value}
              </em>
            );
          case 'link':
            return (
              <a
                key={idx}
                href={tok.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#1D4ED8] hover:underline break-words"
              >
                {tok.label}
              </a>
            );
          case 'text':
          default:
            return <span key={idx}>{tok.value}</span>;
        }
      })}
    </>
  );
}

function CodeBlock({
  language,
  code,
  blockIndex,
  onOpenArtifact,
}: {
  language: string;
  code: string;
  blockIndex: number;
  onOpenArtifact?: (artifact: ArtifactPayload) => void;
}) {
  const [copied, setCopied] = useState(false);
  const artifactLang = detectArtifactLanguage(language, code);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="my-3 border border-[#E4E7EC] rounded-lg overflow-hidden bg-white">
      <div className="px-3.5 py-2 bg-[#FAFAFB] border-b border-[#E4E7EC] flex items-center justify-between gap-2">
        <span className="text-xs font-mono text-[#64748B]">
          {language || 'code'}
        </span>
        <div className="flex items-center gap-2">
          {artifactLang && onOpenArtifact && (
            <button
              type="button"
              onClick={() =>
                onOpenArtifact({
                  id: `art-${blockIndex}-${code.length}`,
                  title: artifactLang === 'svg' ? 'SVG Graphic Preview' : 'Interactive HTML Preview',
                  language: artifactLang,
                  code,
                })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded transition-colors whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview Artifact
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre className="p-4 text-xs font-mono leading-relaxed text-[#0F172A] overflow-x-auto bg-white">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownRenderer({ content, onOpenArtifact }: MarkdownRendererProps) {
  const blocks = parseMarkdownBlocks(content);

  return (
    <div className="space-y-3 text-[15px] leading-[1.68] text-[#1E293B]">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading': {
            const cls =
              block.level === 1
                ? 'text-xl font-bold text-[#0F172A] mt-5 first:mt-0'
                : block.level === 2
                  ? 'text-lg font-semibold text-[#0F172A] mt-4 first:mt-0'
                  : 'text-base font-semibold text-[#0F172A] mt-3 first:mt-0';
            if (block.level === 1) return <h2 key={idx} className={cls}><InlineText text={block.text} /></h2>;
            if (block.level === 2) return <h3 key={idx} className={cls}><InlineText text={block.text} /></h3>;
            return <h4 key={idx} className={cls}><InlineText text={block.text} /></h4>;
          }

          case 'paragraph':
            return (
              <p key={idx} className="whitespace-pre-wrap">
                <InlineText text={block.text} />
              </p>
            );

          case 'code':
            return (
              <CodeBlock
                key={idx}
                language={block.language}
                code={block.code}
                blockIndex={idx}
                onOpenArtifact={onOpenArtifact}
              />
            );

          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="px-4 py-2.5 bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-sm text-[#475569] whitespace-pre-wrap"
              >
                <InlineText text={block.text} />
              </blockquote>
            );

          case 'list':
            if (block.ordered) {
              return (
                <ol key={idx} className="list-decimal pl-5 space-y-1.5">
                  {block.items.map((item, i) => (
                    <li key={i} className="pl-1">
                      <InlineText text={item} />
                    </li>
                  ))}
                </ol>
              );
            }
            return (
              <ul key={idx} className="list-disc pl-5 space-y-1.5">
                {block.items.map((item, i) => (
                  <li key={i} className="pl-1">
                    <InlineText text={item} />
                  </li>
                ))}
              </ul>
            );

          case 'table':
            return (
              <div key={idx} className="my-3 overflow-x-auto border border-[#E4E7EC] rounded-lg bg-white">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-[#FAFAFB] border-b border-[#E4E7EC]">
                      {block.headers.map((h, i) => (
                        <th key={i} className="py-2.5 px-3.5 text-xs font-semibold text-[#334155]">
                          <InlineText text={h} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC]">
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[#FAFAFB]">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="py-2.5 px-3.5 text-xs text-[#334155]">
                            <InlineText text={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case 'hr':
            return <hr key={idx} className="border-t border-[#E4E7EC] my-4" />;
        }
      })}
    </div>
  );
}
