import type { BaseEngineId, RetrievedChunk } from '../types';

export interface TextChunk {
  chunkIndex: number;
  content: string;
  charCount: number;
}

export interface IndexedChunkCandidate {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  content: string;
  embedding: number[] | null;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function sanitizeModelSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function isValidModelSlug(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 64 && SLUG_REGEX.test(slug);
}

export function normalizeThinkingLevel(
  baseModel: BaseEngineId,
  requested: string
): 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' {
  const upper = requested.toUpperCase();
  if (baseModel === 'axiom-local') {
    return 'MINIMAL';
  }
  if (baseModel === 'gemini-4-hydrogen') {
    if (upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
      return upper;
    }
    return 'MEDIUM';
  }
  if (upper === 'MINIMAL' || upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
    return upper;
  }
  return 'LOW';
}

/**
 * Splits raw document text into overlapping chunks, preferring paragraph and sentence breaks.
 */
export function chunkText(
  rawText: string,
  options: { chunkSize?: number; overlap?: number } = {}
): TextChunk[] {
  const chunkSize = Math.max(120, Math.min(options.chunkSize ?? 700, 4000));
  const overlap = Math.max(0, Math.min(options.overlap ?? 120, Math.floor(chunkSize / 2)));

  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) {
    return [];
  }

  if (normalized.length <= chunkSize) {
    return [{ chunkIndex: 0, content: normalized, charCount: normalized.length }];
  }

  const chunks: TextChunk[] = [];
  let start = 0;
  let index = 0;

  while (start < normalized.length) {
    const targetEnd = Math.min(start + chunkSize, normalized.length);
    let end = targetEnd;

    if (targetEnd < normalized.length) {
      const windowSlice = normalized.slice(start, targetEnd);
      const paragraphBreak = windowSlice.lastIndexOf('\n\n');
      const sentenceBreak = Math.max(
        windowSlice.lastIndexOf('. '),
        windowSlice.lastIndexOf('.\n'),
        windowSlice.lastIndexOf('? '),
        windowSlice.lastIndexOf('! ')
      );
      const lineBreak = windowSlice.lastIndexOf('\n');
      const spaceBreak = windowSlice.lastIndexOf(' ');

      const minBreakOffset = Math.floor(chunkSize * 0.45);
      if (paragraphBreak >= minBreakOffset) {
        end = start + paragraphBreak;
      } else if (sentenceBreak >= minBreakOffset) {
        end = start + sentenceBreak + 1;
      } else if (lineBreak >= minBreakOffset) {
        end = start + lineBreak;
      } else if (spaceBreak >= minBreakOffset) {
        end = start + spaceBreak;
      }
    }

    const piece = normalized.slice(start, end).trim();
    if (piece.length > 0) {
      chunks.push({
        chunkIndex: index,
        content: piece,
        charCount: piece.length,
      });
      index += 1;
    }

    if (end >= normalized.length) {
      break;
    }

    const nextStart = Math.max(end - overlap, start + 1);
    start = nextStart;
  }

  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) {
    return 0;
  }
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, similarity));
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'what', 'when', 'where', 'which', 'who',
  'how', 'can', 'will', 'would', 'should', 'could', 'about', 'into', 'your',
  'our', 'their', 'they', 'them', 'then', 'than', 'also', 'just', 'only',
]);

export function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

export function computeLexicalScore(query: string, chunkContent: string): number {
  const queryTokens = tokenizeForSearch(query);
  if (queryTokens.length === 0) {
    return 0;
  }
  const uniqueQueryTokens = Array.from(new Set(queryTokens));
  const contentLower = chunkContent.toLowerCase();
  const contentTokens = tokenizeForSearch(chunkContent);
  const contentSet = new Set(contentTokens);

  let matchedCount = 0;
  let substringBonus = 0;
  for (const token of uniqueQueryTokens) {
    if (contentSet.has(token)) {
      matchedCount += 1;
    } else if (contentLower.includes(token)) {
      matchedCount += 0.65;
    }
  }

  const trimmedQuery = query.trim().toLowerCase();
  if (trimmedQuery.length >= 4 && contentLower.includes(trimmedQuery)) {
    substringBonus = 0.2;
  }

  const coverage = matchedCount / uniqueQueryTokens.length;
  return Math.min(1, Number((coverage * 0.85 + substringBonus).toFixed(4)));
}

export function rankChunksHybrid(params: {
  query: string;
  queryEmbedding: number[] | null;
  candidates: IndexedChunkCandidate[];
  topK: number;
  minScore: number;
}): RetrievedChunk[] {
  const { query, queryEmbedding, candidates, topK, minScore } = params;
  if (!query.trim() || candidates.length === 0 || topK <= 0) {
    return [];
  }

  const scored: RetrievedChunk[] = candidates.map((candidate) => {
    const lexicalScore = computeLexicalScore(query, candidate.content);
    let vectorScore: number | null = null;
    let combinedScore: number;

    if (queryEmbedding && candidate.embedding && candidate.embedding.length === queryEmbedding.length) {
      const rawCosine = cosineSimilarity(queryEmbedding, candidate.embedding);
      vectorScore = Number(Math.max(0, rawCosine).toFixed(4));
      combinedScore = Number((vectorScore * 0.72 + lexicalScore * 0.28).toFixed(4));
    } else {
      combinedScore = lexicalScore;
    }

    return {
      chunkId: candidate.chunkId,
      documentId: candidate.documentId,
      documentTitle: candidate.documentTitle,
      chunkIndex: candidate.chunkIndex,
      content: candidate.content,
      score: combinedScore,
      vectorScore,
      lexicalScore,
    };
  });

  return scored
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex)
    .slice(0, topK);
}

export function buildAugmentedSystemInstruction(
  baseSystemInstruction: string,
  retrievedChunks: RetrievedChunk[],
  responseFormat: 'text' | 'json'
): string {
  const sections: string[] = [];
  const trimmedBase = baseSystemInstruction.trim();
  if (trimmedBase) {
    sections.push(trimmedBase);
  }

  if (retrievedChunks.length > 0) {
    const contextBlock = retrievedChunks
      .map(
        (chunk, idx) =>
          `[Source ${idx + 1}: ${chunk.documentTitle} (Chunk #${chunk.chunkIndex + 1}, relevance ${Math.round(chunk.score * 100)}%)]\n${chunk.content}`
      )
      .join('\n\n---\n\n');

    sections.push(
      [
        'Grounded Knowledge Context:',
        'Use the following retrieved excerpts from the attached knowledge base when answering. Cite the source title when relying on specific facts, and state clearly if the context does not contain the requested detail.',
        '',
        contextBlock,
      ].join('\n')
    );
  }

  if (responseFormat === 'json') {
    sections.push('Respond strictly with valid JSON matching the user request. Do not wrap the JSON in markdown fences.');
  }

  return sections.join('\n\n');
}
