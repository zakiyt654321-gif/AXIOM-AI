import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectChatMediaIntent,
  evaluateSafeMathExpression,
  generateLocalChatReply,
} from './localChat';

test('detectChatMediaIntent distinguishes image and video requests with style and duration', () => {
  const img = detectChatMediaIntent('Generate an image of a calm ocean lighthouse in watercolor style');
  assert.ok(img);
  assert.equal(img?.kind, 'image');
  assert.equal(img?.style, 'watercolor');

  const drawImg = detectChatMediaIntent('Draw a cat sitting under starry mountains');
  assert.ok(drawImg);
  assert.equal(drawImg?.kind, 'image');

  const casualImg = detectChatMediaIntent('Can you make me a picture of a futuristic city?');
  assert.ok(casualImg);
  assert.equal(casualImg?.kind, 'image');

  const nounLeadImg = detectChatMediaIntent('image of a golden sunset over pine trees');
  assert.ok(nounLeadImg);
  assert.equal(nounLeadImg?.kind, 'image');

  const vid = detectChatMediaIntent('Create a 30 second video of a synthwave city at night');
  assert.ok(vid);
  assert.equal(vid?.kind, 'video');
  assert.equal(vid?.style, 'synthwave');
  assert.equal(vid?.durationSec, 30);

  const animVid = detectChatMediaIntent('Animate a rocket launching past Saturn');
  assert.ok(animVid);
  assert.equal(animVid?.kind, 'video');

  assert.equal(detectChatMediaIntent('Explain how HTTP caching works'), null);
  assert.equal(detectChatMediaIntent('Explain how PNG image compression works'), null);
  assert.equal(detectChatMediaIntent('How do I embed an image in HTML?'), null);
});

test('evaluateSafeMathExpression computes valid arithmetic and rejects unsafe strings', () => {
  const r1 = evaluateSafeMathExpression('What is (12 + 8) * 3 - 4^2?');
  assert.ok(r1);
  assert.equal(r1?.value, 44);

  const r2 = evaluateSafeMathExpression('sqrt(144) + 5');
  assert.ok(r2);
  assert.equal(r2?.value, 17);

  assert.equal(evaluateSafeMathExpression('process.exit(1)'), null);
  assert.equal(evaluateSafeMathExpression('10 / 0'), null);
});

test('generateLocalChatReply answers math, RAG chunks, and general prompts with zero external calls', () => {
  const mathReply = generateLocalChatReply({ prompt: 'calculate 25 * 4 + 10' });
  assert.ok(mathReply.text.includes('110'));

  const ragReply = generateLocalChatReply({
    prompt: 'What is our Sev 1 SLA?',
    retrievedChunks: [
      {
        chunkId: 'c1',
        documentId: 'd1',
        documentTitle: 'Axiom API & SLA Handbook',
        chunkIndex: 0,
        content: 'Severity 1 carries a 15-minute initial response target.',
        score: 0.92,
        vectorScore: null,
        lexicalScore: 0.92,
      },
    ],
  });
  assert.ok(ragReply.text.includes('15-minute'));
  assert.ok(ragReply.text.includes('Axiom API & SLA Handbook'));
});

test('generateLocalChatReply supports JSON key extraction, unit conversions, compound interest, follow-ups, and stop sequences', () => {
  const jsonReply = generateLocalChatReply({
    prompt: 'Extract as JSON: "AeroDesk Mini Standing Desk ($349) — bamboo top, quiet motors"',
    systemInstruction: 'Respond strictly with valid JSON containing keys: name, priceUsd, category, highlights.',
    responseFormat: 'json',
  });
  const parsed = JSON.parse(jsonReply.text) as Record<string, unknown>;
  assert.equal(parsed.priceUsd, 349);
  assert.equal(parsed.category, 'Office Furniture');
  assert.ok(Array.isArray(parsed.highlights));

  const conv = generateLocalChatReply({ prompt: 'Convert 100 km to miles' });
  assert.match(conv.text, /62\.1371/);

  const compound = generateLocalChatReply({
    prompt: 'Explain how $200/month invested at 7% annual return grows over 10 years',
  });
  assert.match(compound.text, /\$24,000/);

  const follow = generateLocalChatReply({
    prompt: 'Make it shorter in bullets',
    history: [{ role: 'assistant', content: 'Line one is long enough\nLine two is also long enough' }],
    stopSequences: ['Line two'],
  });
  assert.ok(follow.text.includes('Line one'));
  assert.ok(!follow.text.includes('Line two'));
});

