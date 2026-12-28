import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  FileText,
  Play,
  Plus,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  BaseEngineId,
  CustomModel,
  CustomModelInput,
  KnowledgeDocument,
  ReasoningLevel,
  ResponseFormat,
} from '../types';
import { formatRelativeTime } from '../lib/format';

interface ModelsViewProps {
  models: CustomModel[];
  documents: KnowledgeDocument[];
  selectedModelId: string | null;
  isCreatingNew: boolean;
  onSelectModel: (id: string) => void;
  onStartNewModel: () => void;
  onSaveModel: (input: CustomModelInput, existingId: string | null) => Promise<CustomModel>;
  onDeleteModel: (id: string) => Promise<void>;
  onOpenInPlayground: (slug: string) => void;
  onOpenInTester: (slug: string) => void;
  onGoToKnowledge: () => void;
}

const EMPTY_FORM: CustomModelInput = {
  slug: '',
  name: '',
  description: '',
  baseModel: 'gemini-4-hydrogen',
  systemInstruction: '',
  thinkingLevel: 'MEDIUM',
  responseFormat: 'text',
  enableSearchGrounding: false,
  requireApiKey: false,
  ragTopK: 3,
  ragMinScore: 0.12,
  documentIds: [],
};

function toSlugDraft(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function ModelsView({
  models,
  documents,
  selectedModelId,
  isCreatingNew,
  onSelectModel,
  onStartNewModel,
  onSaveModel,
  onDeleteModel,
  onOpenInPlayground,
  onOpenInTester,
  onGoToKnowledge,
}: ModelsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [form, setForm] = useState<CustomModelInput>(EMPTY_FORM);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedModel = useMemo(
    () => (isCreatingNew ? null : models.find((m) => m.id === selectedModelId) ?? models[0] ?? null),
    [isCreatingNew, models, selectedModelId]
  );

  useEffect(() => {
    setErrorMsg(null);
    setConfirmDeleteId(null);
    if (isCreatingNew) {
      setForm(EMPTY_FORM);
      setSlugTouched(false);
      return;
    }
    if (selectedModel) {
      setForm({
        slug: selectedModel.slug,
        name: selectedModel.name,
        description: selectedModel.description,
        baseModel: selectedModel.baseModel,
        systemInstruction: selectedModel.systemInstruction,
        thinkingLevel: selectedModel.thinkingLevel,
        responseFormat: selectedModel.responseFormat,
        enableSearchGrounding: selectedModel.enableSearchGrounding,
        requireApiKey: selectedModel.requireApiKey,
        ragTopK: selectedModel.ragTopK,
        ragMinScore: selectedModel.ragMinScore,
        documentIds: [...selectedModel.documentIds],
      });
      setSlugTouched(true);
    }
  }, [isCreatingNew, selectedModel]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.slug.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
    );
  }, [models, searchQuery]);

  const reasoningOptions: ReasoningLevel[] =
    form.baseModel === 'axiom-local'
      ? ['MINIMAL']
      : form.baseModel === 'gemini-3.1-flash-lite'
        ? ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']
        : ['LOW', 'MEDIUM', 'HIGH'];

  const handleEngineChange = (nextEngine: BaseEngineId) => {
    setForm((prev) => ({
      ...prev,
      baseModel: nextEngine,
      thinkingLevel:
        nextEngine === 'axiom-local'
          ? 'MINIMAL'
          : nextEngine === 'gemini-4-hydrogen' && prev.thinkingLevel === 'MINIMAL'
            ? 'MEDIUM'
            : prev.thinkingLevel,
    }));
  };

  const toggleDocument = (docId: string) => {
    setForm((prev) => {
      const exists = prev.documentIds.includes(docId);
      return {
        ...prev,
        documentIds: exists
          ? prev.documentIds.filter((id) => id !== docId)
          : [...prev.documentIds, docId],
      };
    });
  };

  const handleClone = () => {
    if (!selectedModel) return;
    onStartNewModel();
    const clonedName = `${selectedModel.name} Copy`;
    setForm({
      slug: toSlugDraft(`${selectedModel.slug}-copy`),
      name: clonedName,
      description: selectedModel.description,
      baseModel: selectedModel.baseModel,
      systemInstruction: selectedModel.systemInstruction,
      thinkingLevel: selectedModel.thinkingLevel,
      responseFormat: selectedModel.responseFormat,
      enableSearchGrounding: selectedModel.enableSearchGrounding,
      requireApiKey: selectedModel.requireApiKey,
      ragTopK: selectedModel.ragTopK,
      ragMinScore: selectedModel.ragMinScore,
      documentIds: [...selectedModel.documentIds],
    });
    setSlugTouched(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!form.name.trim()) {
      setErrorMsg('Enter a model name before saving.');
      return;
    }
    const slugToSave = form.slug.trim() || toSlugDraft(form.name);
    if (slugToSave.length < 2) {
      setErrorMsg('Enter a valid URL slug (at least 2 lowercase letters or numbers).');
      return;
    }
    setSaving(true);
    try {
      await onSaveModel({ ...form, slug: slugToSave }, isCreatingNew ? null : selectedModel?.id ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save custom model.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedModel) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDeleteModel(selectedModel.id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete model.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Directory Column */}
      <section
        aria-label="Custom models directory"
        className="lg:col-span-4 bg-white border border-[#E4E7EC] rounded-lg overflow-hidden"
      >
        <div className="p-4 border-b border-[#E4E7EC] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Custom Models</h2>
              <p className="text-xs text-[#64748B] tabular-nums">
                {models.length} {models.length === 1 ? 'model' : 'models'} configured
              </p>
            </div>
            <button
              type="button"
              onClick={onStartNewModel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by name or slug..."
              aria-label="Filter custom models"
              className="w-full pl-8 pr-3 py-1.5 text-sm bg-[#FAFAFB] border border-[#E4E7EC] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:bg-white transition-colors"
            />
          </div>
        </div>

        <div className="divide-y divide-[#E4E7EC] max-h-[calc(100vh-240px)] overflow-y-auto">
          {filteredModels.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-sm font-medium text-[#0F172A]">No matching models</p>
              <p className="text-xs text-[#64748B]">
                Adjust your search or create a new custom model configuration.
              </p>
            </div>
          ) : (
            filteredModels.map((model) => {
              const isSelected = !isCreatingNew && selectedModel?.id === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => onSelectModel(model.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1D4ED8] ${
                    isSelected ? 'bg-[#EFF6FF]/70' : 'hover:bg-[#FAFAFB]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`text-sm font-semibold truncate ${
                        isSelected ? 'text-[#1D4ED8]' : 'text-[#0F172A]'
                      }`}
                    >
                      {model.name}
                    </span>
                    <span className="text-xs text-[#64748B] tabular-nums shrink-0">
                      {formatRelativeTime(model.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-mono text-[#475569] truncate">{model.slug}</p>
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[#64748B] truncate">
                    <span className="font-mono">{model.baseModel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {model.documentIds.length} {model.documentIds.length === 1 ? 'doc' : 'docs'}
                    </span>
                    {model.responseFormat === 'json' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>JSON</span>
                      </>
                    )}
                    {model.requireApiKey && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#1D4ED8] font-medium">Private</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Split-Pane Configuration Editor */}
      <section
        aria-label="Model configuration editor"
        className="lg:col-span-8 bg-white border border-[#E4E7EC] rounded-lg"
      >
        <form onSubmit={handleSubmit}>
          {/* Editor Header */}
          <div className="px-6 py-4 border-b border-[#E4E7EC] flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#0F172A] truncate">
                {isCreatingNew ? 'Create Custom Model' : selectedModel?.name || 'Configure Model'}
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5 font-mono truncate">
                {form.slug
                  ? `model: "${form.slug}" · /v1/chat/completions · /v1/messages · /v1/models/${form.slug}:generateContent`
                  : 'Define a unique slug to expose this model across all Axiom API protocols'}
              </p>
            </div>

            {!isCreatingNew && selectedModel && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenInPlayground(selectedModel.slug)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5 text-[#1D4ED8]" />
                  Open in Chat
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInTester(selectedModel.slug)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E4E7EC] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#475569]" />
                  API Playground
                </button>
                <button
                  type="button"
                  onClick={handleClone}
                  aria-label={`Clone ${selectedModel.name}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F4F5F7] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Clone
                </button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mx-6 mt-4 px-4 py-3 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
            >
              {errorMsg}
            </div>
          )}

          <div className="p-6 space-y-6">
            {/* Identity Fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="model-name" className="block text-xs font-medium text-[#334155] mb-1.5">
                  Model Name
                </label>
                <input
                  id="model-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      name: nextName,
                      slug: slugTouched ? prev.slug : toSlugDraft(nextName),
                    }));
                  }}
                  placeholder="e.g., Security Policy Advisor"
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] transition-colors"
                />
              </div>

              <div>
                <label htmlFor="model-slug" className="block text-xs font-medium text-[#334155] mb-1.5">
                  API Slug
                </label>
                <input
                  id="model-slug"
                  type="text"
                  required
                  value={form.slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setForm((prev) => ({ ...prev, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }));
                  }}
                  placeholder="security-policy-advisor"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] transition-colors"
                />
              </div>
            </div>

            <div>
              <label htmlFor="model-description" className="block text-xs font-medium text-[#334155] mb-1.5">
                Short Description
              </label>
              <input
                id="model-description"
                type="text"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Summarize what this custom model specializes in."
                className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] transition-colors"
              />
            </div>

            {/* System Prompt */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="model-system-prompt" className="block text-xs font-medium text-[#334155]">
                  System Instructions & Persona
                </label>
                <span className="text-xs text-[#64748B] font-mono tabular-nums">
                  {form.systemInstruction.length} chars
                </span>
              </div>
              <textarea
                id="model-system-prompt"
                rows={6}
                value={form.systemInstruction}
                onChange={(e) => setForm((prev) => ({ ...prev, systemInstruction: e.target.value }))}
                placeholder="Define the role, tone, constraints, and output rules for this custom model..."
                className="w-full px-3.5 py-2.5 text-sm leading-relaxed bg-[#FAFAFB] focus:bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] transition-colors"
              />
            </div>

            {/* Engine & Behavior Controls */}
            <div className="pt-5 border-t border-[#E4E7EC] grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="model-engine" className="block text-xs font-medium text-[#334155] mb-1.5">
                  Base Engine
                </label>
                <select
                  id="model-engine"
                  value={form.baseModel}
                  onChange={(e) => handleEngineChange(e.target.value as BaseEngineId)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="gemini-4-hydrogen">gemini-4-hydrogen (Free Cloud)</option>
                  <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Free Cloud Fast)</option>
                  <option value="axiom-local">axiom-local (Built-In Local Engine)</option>
                </select>
              </div>

              <div>
                <label htmlFor="model-thinking" className="block text-xs font-medium text-[#334155] mb-1.5">
                  Reasoning Depth
                </label>
                <select
                  id="model-thinking"
                  value={form.thinkingLevel}
                  onChange={(e) => setForm((prev) => ({ ...prev, thinkingLevel: e.target.value as ReasoningLevel }))}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                >
                  {reasoningOptions.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl.charAt(0) + lvl.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="model-format" className="block text-xs font-medium text-[#334155] mb-1.5">
                  Response Format
                </label>
                <select
                  id="model-format"
                  value={form.responseFormat}
                  onChange={(e) => setForm((prev) => ({ ...prev, responseFormat: e.target.value as ResponseFormat }))}
                  className="w-full px-3 py-2 text-sm bg-white border border-[#E4E7EC] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                >
                  <option value="text">Markdown / Prose</option>
                  <option value="json">Structured JSON</option>
                </select>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-start justify-between gap-4 py-3 px-4 bg-[#FAFAFB] border border-[#E4E7EC] rounded-md">
                <div>
                  <label htmlFor="model-grounding" className="text-sm font-medium text-[#0F172A] block">
                    Google Search Grounding
                  </label>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Allow this model to verify recent facts against live web search results when answering.
                  </p>
                </div>
                <input
                  id="model-grounding"
                  type="checkbox"
                  checked={form.enableSearchGrounding}
                  onChange={(e) => setForm((prev) => ({ ...prev, enableSearchGrounding: e.target.checked }))}
                  className="mt-1 h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="flex items-start justify-between gap-4 py-3 px-4 bg-[#FAFAFB] border border-[#E4E7EC] rounded-md">
                <div>
                  <label htmlFor="model-require-key" className="text-sm font-medium text-[#0F172A] block">
                    Private Model (Require API Key)
                  </label>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    When API Access Policy is set to Private Models Only, callers must pass an ax_live_ key to invoke this custom model.
                  </p>
                </div>
                <input
                  id="model-require-key"
                  type="checkbox"
                  checked={Boolean(form.requireApiKey)}
                  onChange={(e) => setForm((prev) => ({ ...prev, requireApiKey: e.target.checked }))}
                  className="mt-1 h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
              </div>
            </div>

            {/* RAG Knowledge Base Binding */}
            <div className="pt-5 border-t border-[#E4E7EC] space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#0F172A]">Attached Knowledge Base (RAG)</h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Select documents whose indexed chunks are retrieved automatically on every request.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoToKnowledge}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                >
                  Manage Documents
                </button>
              </div>

              {documents.length === 0 ? (
                <div className="p-4 border border-dashed border-[#D0D5DD] rounded-md text-center">
                  <p className="text-sm text-[#475569]">No documents indexed yet.</p>
                  <button
                    type="button"
                    onClick={onGoToKnowledge}
                    className="mt-2 text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    Upload or paste your first document
                  </button>
                </div>
              ) : (
                <div className="border border-[#E4E7EC] rounded-md divide-y divide-[#E4E7EC]">
                  {documents.map((doc) => {
                    const checked = form.documentIds.includes(doc.id);
                    return (
                      <label
                        key={doc.id}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 cursor-pointer hover:bg-[#FAFAFB] transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDocument(doc.id)}
                            className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                          />
                          <FileText className="w-4 h-4 text-[#64748B] shrink-0" />
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-[#0F172A] block truncate">
                              {doc.title}
                            </span>
                            <span className="text-xs text-[#64748B]">
                              {doc.collectionName} · {doc.chunkCount} chunks ·{' '}
                              {doc.embeddingModel ? 'Vector + Lexical' : 'Lexical index'}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="model-rag-topk" className="text-xs font-medium text-[#334155]">
                      Retrieved Chunks (Top-K)
                    </label>
                    <span className="text-xs font-mono text-[#0F172A] tabular-nums">{form.ragTopK}</span>
                  </div>
                  <input
                    id="model-rag-topk"
                    type="range"
                    min={1}
                    max={8}
                    step={1}
                    value={form.ragTopK}
                    onChange={(e) => setForm((prev) => ({ ...prev, ragTopK: Number(e.target.value) }))}
                    className="w-full accent-[#1D4ED8]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="model-rag-threshold" className="text-xs font-medium text-[#334155]">
                      Minimum Relevance Score
                    </label>
                    <span className="text-xs font-mono text-[#0F172A] tabular-nums">
                      {Math.round(form.ragMinScore * 100)}%
                    </span>
                  </div>
                  <input
                    id="model-rag-threshold"
                    type="range"
                    min={0}
                    max={0.8}
                    step={0.05}
                    value={form.ragMinScore}
                    onChange={(e) => setForm((prev) => ({ ...prev, ragMinScore: Number(e.target.value) }))}
                    className="w-full accent-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Footer Action Bar */}
          <div className="px-6 py-4 border-t border-[#E4E7EC] bg-[#FAFAFB] rounded-b-lg flex flex-wrap items-center justify-between gap-3">
            <div>
              {!isCreatingNew && selectedModel && (
                confirmDeleteId === selectedModel.id ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#991B1B] font-medium">Delete this model?</span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleConfirmDelete}
                      className="px-2.5 py-1 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded transition-colors"
                    >
                      {deleting ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedModel.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#DC2626] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Model
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving...' : isCreatingNew ? 'Create Model' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
