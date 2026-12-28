import { useRef, useState } from 'react';
import {
  FileText,
  Layers,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DocumentChunkRecord,
  KnowledgeDocument,
  RetrievedChunk,
} from '../types';
import {
  createDocumentApi,
  fetchDocumentChunks,
  searchDocumentsApi,
} from '../lib/api';
import { formatCharCount, formatRelativeTime } from '../lib/format';

interface KnowledgeViewProps {
  documents: KnowledgeDocument[];
  onDocumentsChanged: () => Promise<void>;
  onDeleteDocument: (id: string) => Promise<void>;
  onNotify: (message: string) => void;
}

export function KnowledgeView({
  documents,
  onDocumentsChanged,
  onDeleteDocument,
  onNotify,
}: KnowledgeViewProps) {
  const [title, setTitle] = useState('');
  const [collectionName, setCollectionName] = useState('Platform Docs');
  const [content, setContent] = useState('');
  const [filename, setFilename] = useState('');
  const [sourceType, setSourceType] = useState<'paste' | 'upload'>('paste');
  const [chunkSize, setChunkSize] = useState(650);
  const [overlap, setOverlap] = useState(100);
  const [indexing, setIndexing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<RetrievedChunk[] | null>(null);
  const [searchMode, setSearchMode] = useState<'hybrid' | 'lexical' | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [inspectingDoc, setInspectingDoc] = useState<KnowledgeDocument | null>(null);
  const [inspectedChunks, setInspectedChunks] = useState<DocumentChunkRecord[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setFormError(null);
    if (file.size > 500_000) {
      setFormError('File exceeds the 500 KB text upload limit.');
      return;
    }
    try {
      const text = await file.text();
      setContent(text);
      setFilename(file.name);
      setSourceType('upload');
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch {
      setFormError('Could not read the selected file as UTF-8 text.');
    }
  };

  const handleIndexSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) {
      setFormError('Enter a document title.');
      return;
    }
    if (!content.trim()) {
      setFormError('Paste text or upload a text file to index.');
      return;
    }

    setIndexing(true);
    try {
      await createDocumentApi({
        title: title.trim(),
        content,
        sourceType,
        filename: filename || undefined,
        collectionName: collectionName.trim() || 'General',
        chunkSize,
        overlap,
      });
      setTitle('');
      setContent('');
      setFilename('');
      setSourceType('paste');
      await onDocumentsChanged();
      onNotify('Document chunked and indexed into the knowledge base.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to index document.');
    } finally {
      setIndexing(false);
    }
  };

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError(null);
    if (!searchQuery.trim()) {
      setSearchError('Enter a query to preview retrieval.');
      return;
    }
    setSearching(true);
    try {
      const res = await searchDocumentsApi({
        query: searchQuery.trim(),
        topK: 5,
        minScore: 0.05,
      });
      setSearchResults(res.results);
      setSearchMode(res.mode);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Retrieval preview failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleInspectChunks = async (doc: KnowledgeDocument) => {
    setInspectingDoc(doc);
    setLoadingChunks(true);
    try {
      const chunks = await fetchDocumentChunks(doc.id);
      setInspectedChunks(chunks);
    } catch {
      setInspectedChunks([]);
    } finally {
      setLoadingChunks(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Add & Index Document */}
        <section
          aria-label="Add knowledge document"
          className="lg:col-span-5 bg-white border border-[#E4E7EC] rounded-lg"
        >
          <div className="px-5 py-4 border-b border-[#E4E7EC]">
            <h2 className="text-sm font-semibold text-[#0F172A]">Index Knowledge Document</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Upload Markdown, text, CSV, or JSON files — or paste source text for RAG chunking.
            </p>
          </div>

          <form onSubmit={handleIndexSubmit} className="p-5 space-y-4">
            {formError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
              >
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="doc-title" className="block text-xs font-medium text-[#334155] mb-1">
                  Document Title
                </label>
                <input
                  id="doc-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Internal API Rate Limits"
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label htmlFor="doc-collection" className="block text-xs font-medium text-[#334155] mb-1">
                  Collection
                </label>
                <input
                  id="doc-collection"
                  type="text"
                  value={collectionName}
                  onChange={(e) => setCollectionName(e.target.value)}
                  placeholder="Platform Docs"
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="doc-content" className="text-xs font-medium text-[#334155]">
                  Source Content
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.markdown,.json,.csv,.log"
                    onChange={(e) => handleFileSelected(e.target.files?.[0])}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload file
                  </button>
                </div>
              </div>
              <textarea
                id="doc-content"
                rows={7}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  if (!filename) setSourceType('paste');
                }}
                placeholder="Paste handbook excerpts, API specifications, or domain policies..."
                className="w-full px-3 py-2.5 text-sm leading-relaxed bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
              {filename && (
                <p className="mt-1 text-xs text-[#64748B] font-mono truncate">
                  Loaded file: {filename}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="doc-chunk-size" className="block text-xs font-medium text-[#334155] mb-1">
                  Chunk Size (chars)
                </label>
                <input
                  id="doc-chunk-size"
                  type="number"
                  min={150}
                  max={3000}
                  step={50}
                  value={chunkSize}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-[#E4E7EC] rounded-md text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="doc-overlap" className="block text-xs font-medium text-[#334155] mb-1">
                  Overlap (chars)
                </label>
                <input
                  id="doc-overlap"
                  type="number"
                  min={0}
                  max={600}
                  step={20}
                  value={overlap}
                  onChange={(e) => setOverlap(Number(e.target.value))}
                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-[#E4E7EC] rounded-md text-[#0F172A]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={indexing}
              className="w-full px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
            >
              {indexing ? 'Chunking & Generating Embeddings...' : 'Index Document'}
            </button>
          </form>
        </section>

        {/* Right: Document Library + Retrieval Preview */}
        <div className="lg:col-span-7 space-y-6">
          {/* Indexed Documents Table */}
          <section
            aria-label="Indexed knowledge documents"
            className="bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E4E7EC] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">Indexed Library</h2>
                <p className="text-xs text-[#64748B] tabular-nums">
                  {documents.length} {documents.length === 1 ? 'document' : 'documents'} ·{' '}
                  {documents.reduce((acc, d) => acc + d.chunkCount, 0)} total chunks
                </p>
              </div>
            </div>

            {documents.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-[#0F172A]">No knowledge documents indexed</p>
                <p className="text-xs text-[#64748B] mt-1">
                  Add a document on the left to ground your custom models with domain context.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E4E7EC] bg-[#FAFAFB] text-xs font-medium text-[#64748B]">
                      <th className="py-2.5 px-4">Document</th>
                      <th className="py-2.5 px-3 text-right">Chunks</th>
                      <th className="py-2.5 px-3 text-right">Size</th>
                      <th className="py-2.5 px-3">Index</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E7EC] text-sm">
                    {documents.map((doc) => (
                      <tr key={doc.id} className="hover:bg-[#FAFAFB] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-start gap-2.5">
                            <FileText className="w-4 h-4 text-[#64748B] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <p className="font-medium text-[#0F172A] truncate">{doc.title}</p>
                              <div className="text-xs text-[#64748B] flex flex-wrap items-center gap-x-1.5">
                                <span className="whitespace-nowrap">{doc.collectionName}</span>
                                <span aria-hidden="true">·</span>
                                <span className="whitespace-nowrap tabular-nums">
                                  {doc.attachedModelCount}{' '}
                                  {doc.attachedModelCount === 1 ? 'model' : 'models'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="whitespace-nowrap">
                                  {formatRelativeTime(doc.createdAt)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-[#0F172A] tabular-nums">
                          {doc.chunkCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                          {formatCharCount(doc.charCount)}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#475569] whitespace-nowrap">
                          {doc.embeddingModel ? 'Hybrid vector' : 'Lexical'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleInspectChunks(doc)}
                              aria-label={`Inspect chunks for ${doc.title}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#334155] border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded transition-colors"
                            >
                              <Layers className="w-3.5 h-3.5" />
                              Chunks
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteDocument(doc.id)}
                              aria-label={`Delete ${doc.title}`}
                              className="p-1.5 text-[#64748B] hover:text-[#DC2626] rounded transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Live Retrieval Preview */}
          <section
            aria-label="Live retrieval preview"
            className="bg-white border border-[#E4E7EC] rounded-lg p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Retrieval Preview</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Test how your indexed knowledge chunks rank against a natural-language query.
              </p>
            </div>

            <form onSubmit={handleRunSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="e.g., Enterprise rate limit or SLA response target"
                  aria-label="Retrieval preview query"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {searching ? 'Searching...' : 'Test Retrieval'}
              </button>
            </form>

            {searchError && (
              <p role="alert" className="text-xs text-[#DC2626]">
                {searchError}
              </p>
            )}

            {searchResults !== null && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs text-[#64748B]">
                  <span className="tabular-nums">
                    {searchResults.length} matching {searchResults.length === 1 ? 'chunk' : 'chunks'}
                  </span>
                  {searchMode && (
                    <span>
                      Scoring mode: {searchMode === 'hybrid' ? 'Hybrid vector + lexical' : 'Lexical'}
                    </span>
                  )}
                </div>

                {searchResults.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-3">
                    No chunks scored above the minimum relevance threshold for that query.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E4E7EC] border border-[#E4E7EC] rounded-md">
                    {searchResults.map((hit) => (
                      <div key={hit.chunkId} className="p-3.5 space-y-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0F172A]">
                            {hit.documentTitle} · Chunk #{hit.chunkIndex + 1}
                          </span>
                          <span className="text-xs font-mono font-medium text-[#1D4ED8] tabular-nums">
                            {Math.round(hit.score * 100)}% match
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] leading-relaxed">{hit.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Chunk Inspector Drawer */}
      {inspectingDoc && (
        <div
          className="fixed inset-0 z-40 bg-[#0F172A]/25 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Chunks for ${inspectingDoc.title}`}
        >
          <div className="w-full max-w-xl bg-white h-full border-l border-[#E4E7EC] flex flex-col">
            <div className="px-6 py-4 border-b border-[#E4E7EC] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  {inspectingDoc.title}
                </h3>
                <p className="text-xs text-[#64748B] font-mono tabular-nums">
                  {inspectingDoc.chunkCount} chunks · {formatCharCount(inspectingDoc.charCount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingDoc(null)}
                aria-label="Close chunk inspector"
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#E4E7EC] p-6 space-y-4">
              {loadingChunks ? (
                <p className="text-sm text-[#64748B]">Loading chunks...</p>
              ) : (
                inspectedChunks.map((chunk) => (
                  <div key={chunk.id} className="pt-4 first:pt-0 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-[#64748B] font-mono tabular-nums">
                      <span>Chunk #{chunk.chunkIndex + 1}</span>
                      <span>
                        {chunk.charCount} chars · {chunk.hasEmbedding ? 'Embedded' : 'Lexical only'}
                      </span>
                    </div>
                    <p className="text-xs text-[#334155] leading-relaxed whitespace-pre-wrap bg-[#FAFAFB] border border-[#E4E7EC] rounded-md p-3">
                      {chunk.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
