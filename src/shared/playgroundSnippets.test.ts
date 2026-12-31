import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlaygroundCodeSnippet,
  normalizePlaygroundTurns,
} from './playgroundSnippets';

test('buildPlaygroundCodeSnippet generates valid cURL, JavaScript, and Python snippets with system instruction and JSON mode', () => {
  const opts = {
    baseUrl: 'https://example.com',
    modelSlug: 'axiom-1-pro',
    systemInstruction: 'Respond concisely.',
    temperature: 0.4,
    maxOutputTokens: 1024,
    responseFormat: 'json' as const,
    turns: [{ role: 'user' as const, content: 'List 2 planets' }],
  };

  const curl = buildPlaygroundCodeSnippet('curl', opts);
  assert.match(curl, /https:\/\/example\.com\/v1\/chat\/completions/);
  assert.match(curl, /"role": "system"/);
  assert.match(curl, /"response_format"/);
  assert.match(curl, /"temperature": 0.4/);

  const js = buildPlaygroundCodeSnippet('javascript', opts);
  assert.match(js, /await fetch\(/);
  assert.match(js, /data\.choices\[0\]\.message\.content/);

  const py = buildPlaygroundCodeSnippet('python', opts);
  assert.match(py, /import requests/);
  assert.match(py, /data\["choices"\]\[0\]\["message"\]\["content"\]/);
});

test('normalizePlaygroundTurns filters blank turns and maps model role to assistant', () => {
  const normalized = normalizePlaygroundTurns([
    { role: 'user', content: 'Hello' },
    { role: 'model', content: 'Hi there!' },
    { role: 'user', content: '   ' },
    { role: 'assistant', content: 'Follow up' },
  ]);

  assert.deepEqual(normalized, [
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Hi there!' },
    { role: 'assistant', content: 'Follow up' },
  ]);
});

test('buildPlaygroundCodeSnippet supports Claude and Gemini REST protocols with topP and stop sequences', () => {
  const base = {
    baseUrl: 'https://example.com',
    modelSlug: 'axiom-1-pro',
    systemInstruction: 'Be concise.',
    temperature: 0.3,
    topP: 0.85,
    maxOutputTokens: 512,
    stopSequences: ['END'],
    responseFormat: 'json' as const,
    turns: [{ role: 'user' as const, content: 'Hi' }],
  };

  const claude = buildPlaygroundCodeSnippet('curl', { ...base, protocol: 'claude' });
  assert.match(claude, /\/v1\/messages/);
  assert.match(claude, /"stop_sequences"/);
  assert.match(claude, /"top_p": 0\.85/);

  const gemini = buildPlaygroundCodeSnippet('javascript', { ...base, protocol: 'gemini' });
  assert.match(gemini, /\/v1beta\/models\/axiom-1-pro:generateContent/);
  assert.match(gemini, /"responseMimeType": "application\/json"/);
  assert.match(gemini, /"stopSequences"/);
});

