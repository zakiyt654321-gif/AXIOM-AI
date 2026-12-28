import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAugmentedSystemInstruction,
  chunkText,
  computeLexicalScore,
  cosineSimilarity,
  isValidModelSlug,
  normalizeThinkingLevel,
  rankChunksHybrid,
  sanitizeModelSlug,
} from './rag';

test('slug sanitization and validation', () => {
  assert.equal(sanitizeModelSlug('  Support Concierge v2! '), 'support-concierge-v2');
  assert.equal(isValidModelSlug('support-concierge-v2'), true);
  assert.equal(isValidModelSlug('a'), false);
  assert.equal(isValidModelSlug('Invalid_Slug'), false);
});

test('thinking level normalization enforces engine compatibility', () => {
  assert.equal(normalizeThinkingLevel('gemini-4-hydrogen', 'MINIMAL'), 'MEDIUM');
  assert.equal(normalizeThinkingLevel('gemini-4-hydrogen', 'LOW'), 'LOW');
  assert.equal(normalizeThinkingLevel('gemini-3.1-flash-lite', 'MINIMAL'), 'MINIMAL');
});

test('chunkText splits long documents with overlap and skips empty input', () => {
  assert.deepEqual(chunkText('   '), []);

  const short = chunkText('Short policy note.');
  assert.equal(short.length, 1);
  assert.equal(short[0].content, 'Short policy note.');

  const paragraphA = 'Rate limits protect API stability. '.repeat(12).trim();
  const paragraphB = 'Enterprise tokens allow 1200 requests per minute. '.repeat(12).trim();
  const chunks = chunkText(`${paragraphA}\n\n${paragraphB}`, { chunkSize: 320, overlap: 60 });
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].chunkIndex, 0);
  assert.equal(chunks[1].chunkIndex, 1);
  for (const chunk of chunks) {
    assert.ok(chunk.content.length > 0);
    assert.equal(chunk.charCount, chunk.content.length);
  }
});

test('cosineSimilarity handles identical, orthogonal, and mismatched vectors', () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0, 0], [1, 0, 0]) - 1) < 1e-6);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
});

test('computeLexicalScore rewards exact query terms and phrase matches', () => {
  const high = computeLexicalScore('API rate limit 1200', 'Our API enforces a rate limit of 1200 requests per minute.');
  const low = computeLexicalScore('API rate limit 1200', 'Release notes cover UI spacing updates.');
  assert.ok(high > 0.6);
  assert.equal(low, 0);
});

test('rankChunksHybrid blends vector and lexical relevance and respects topK and minScore', () => {
  const ranked = rankChunksHybrid({
    query: 'rate limit policy',
    queryEmbedding: [1, 0, 0],
    topK: 2,
    minScore: 0.25,
    candidates: [
      {
        chunkId: 'c1',
        documentId: 'd1',
        documentTitle: 'API Handbook',
        chunkIndex: 0,
        content: 'The API rate limit policy caps burst traffic at 1200 rpm.',
        embedding: [0.95, 0.05, 0],
      },
      {
        chunkId: 'c2',
        documentId: 'd1',
        documentTitle: 'API Handbook',
        chunkIndex: 1,
        content: 'Authentication requires Bearer tokens in the header.',
        embedding: [0.4, 0.9, 0],
      },
      {
        chunkId: 'c3',
        documentId: 'd2',
        documentTitle: 'Lunch Menu',
        chunkIndex: 0,
        content: 'Sandwiches are served at noon.',
        embedding: [0, 0, 1],
      },
    ],
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].chunkId, 'c1');
  assert.ok(ranked[0].score > ranked[1].score);
});

test('buildAugmentedSystemInstruction appends grounded citations and JSON instruction', () => {
  const prompt = buildAugmentedSystemInstruction(
    'You are a support assistant.',
    [
      {
        chunkId: 'c1',
        documentId: 'd1',
        documentTitle: 'Billing Guide',
        chunkIndex: 0,
        content: 'Invoices are issued on the 1st of each month.',
        score: 0.88,
        vectorScore: 0.9,
        lexicalScore: 0.82,
      },
    ],
    'json'
  );

  assert.match(prompt, /You are a support assistant\./);
  assert.match(prompt, /Billing Guide/);
  assert.match(prompt, /strictly with valid JSON/i);
});
