import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStopSequences,
  estimateTokenCount,
  extractTemplateVariables,
  formatHtmlSource,
  interpolateTemplateVariables,
  parseStopSequences,
  validateJsonOutput,
} from './freeCloudText';

test('extractTemplateVariables and interpolateTemplateVariables handle unique placeholders cleanly', () => {
  const src = 'Explain {{topic}} to {{audience}} using {{topic}} examples.';
  assert.deepEqual(extractTemplateVariables(src), ['topic', 'audience']);
  assert.equal(
    interpolateTemplateVariables(src, { topic: 'RAG', audience: 'founders' }),
    'Explain RAG to founders using RAG examples.'
  );
  assert.equal(
    interpolateTemplateVariables(src, { topic: 'RAG' }),
    'Explain RAG to {{audience}} using RAG examples.'
  );
});

test('validateJsonOutput validates raw and fenced JSON and rejects malformed syntax', () => {
  const ok = validateJsonOutput('```json\n{"a":1,"b":[2,3]}\n```');
  assert.equal(ok.valid, true);
  assert.equal(ok.minified, '{"a":1,"b":[2,3]}');
  assert.match(ok.formatted ?? '', /\n  "a": 1/);

  const bad = validateJsonOutput('{broken');
  assert.equal(bad.valid, false);
  assert.ok(bad.error);
});

test('parseStopSequences and applyStopSequences trim output at earliest stop token', () => {
  const stops = parseStopSequences('END, ###\nSTOP');
  assert.deepEqual(stops, ['END', '###', 'STOP']);
  assert.equal(applyStopSequences('Hello world ### trailing text END', stops), 'Hello world ');
  assert.equal(applyStopSequences('No stop token here', stops), 'No stop token here');
});

test('formatHtmlSource indents nested HTML while preserving script bodies', () => {
  const formatted = formatHtmlSource('<!doctype html><html><head><title>Hi</title></head><body><div class="a"><p>Hello</p><script>const x = 1;</script></div></body></html>');
  assert.match(formatted, /\n  <head>\n    <title>Hi<\/title>/);
  assert.match(formatted, /const x = 1;/);
});

test('estimateTokenCount returns zero for empty input and positive estimate otherwise', () => {
  assert.equal(estimateTokenCount('   '), 0);
  assert.equal(estimateTokenCount('12345678'), 2);
});
