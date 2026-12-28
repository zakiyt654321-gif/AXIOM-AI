import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClaudeResponse,
  formatGeminiRestResponse,
  formatOpenAiResponse,
  parseClaudeMessagesRequest,
  parseGeminiRestRequest,
  resolveModelForExecution,
} from './protocols';

test('resolveModelForExecution resolves built-in Axiom flagship tiers and custom models', () => {
  const pro = resolveModelForExecution('axiom-1-pro', () => null);
  assert.ok(pro);
  assert.equal(pro.isBuiltIn, true);
  assert.equal(pro.baseModel, 'gemini-4-hydrogen');

  const fast = resolveModelForExecution('axiom-1-fast', () => null);
  assert.ok(fast);
  assert.equal(fast.baseModel, 'gemini-3.1-flash-lite');

  const missing = resolveModelForExecution('nonexistent', () => null);
  assert.equal(missing, null);
});

test('parseClaudeMessagesRequest handles string and block content plus system instructions', () => {
  const parsed = parseClaudeMessagesRequest({
    model: 'axiom-1-pro',
    system: 'Be concise.',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'Hello Claude API' }] },
      { role: 'assistant', content: 'Hi there!' },
      { role: 'user', content: 'Summarize HTTP 429.' },
    ],
  });

  assert.equal(parsed.error, undefined);
  assert.equal(parsed.model, 'axiom-1-pro');
  assert.equal(parsed.system, 'Be concise.');
  assert.equal(parsed.messages.length, 3);
  assert.equal(parsed.messages[0].content, 'Hello Claude API');
});

test('parseGeminiRestRequest parses contents array and systemInstruction', () => {
  const parsed = parseGeminiRestRequest({
    systemInstruction: { parts: [{ text: 'Respond in JSON.' }] },
    contents: [
      { role: 'user', parts: [{ text: 'First turn' }] },
      { role: 'model', parts: [{ text: 'Model reply' }] },
      { role: 'user', parts: [{ text: 'Follow up' }] },
    ],
  });

  assert.equal(parsed.error, undefined);
  assert.equal(parsed.system, 'Respond in JSON.');
  assert.equal(parsed.messages.length, 3);
  assert.equal(parsed.messages[1].role, 'assistant');
});

test('wire formatters produce OpenAI/DeepSeek, Claude, and Gemini compliant payloads', () => {
  const openai = formatOpenAiResponse({
    id: 'chatcmpl-1',
    createdUnix: 1700000000,
    modelSlug: 'axiom-1-reasoner',
    baseEngine: 'gemini-4-hydrogen',
    text: 'Final answer',
    thinkingText: 'Step 1: analyze',
    latencyMs: 520,
    inputTokens: 12,
    outputTokens: 34,
    totalTokens: 46,
    retrievedChunks: [],
    citations: [],
  });
  assert.equal(openai.choices[0].message.reasoning_content, 'Step 1: analyze');
  assert.equal(openai.usage.total_tokens, 46);

  const claude = formatClaudeResponse({
    id: 'msg_1',
    modelSlug: 'axiom-1-reasoner',
    text: 'Final answer',
    thinkingText: 'Step 1: analyze',
    inputTokens: 12,
    outputTokens: 34,
  });
  assert.equal(claude.type, 'message');
  assert.equal(claude.content[0].type, 'thinking');
  assert.equal(claude.content[1].type, 'text');
  assert.equal(claude.usage.output_tokens, 34);

  const gemini = formatGeminiRestResponse({
    modelSlug: 'axiom-1-pro',
    text: 'Final answer',
    thinkingText: 'Step 1',
    inputTokens: 12,
    outputTokens: 34,
    totalTokens: 46,
    citations: [{ title: 'Example', uri: 'https://example.com' }],
  });
  assert.equal(gemini.candidates[0].content.parts[0].thought, true);
  assert.equal(gemini.usageMetadata.totalTokenCount, 46);
});
