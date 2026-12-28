import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSseFrames, shouldUseStaticRuntime } from './staticRuntime';

test('shouldUseStaticRuntime activates on github.io hosts or VITE_STATIC_MODE=true only', () => {
  assert.equal(shouldUseStaticRuntime('alice.github.io', undefined), true);
  assert.equal(shouldUseStaticRuntime('localhost', 'true'), true);
  assert.equal(shouldUseStaticRuntime('localhost', undefined), false);
  assert.equal(shouldUseStaticRuntime('axiom-ai.onrender.com', undefined), false);
});

test('encodeSseFrames formats valid SSE event/data frames', () => {
  const out = encodeSseFrames([
    { event: 'delta', data: { text: 'Hello' } },
    { event: 'done', data: { latencyMs: 12 } },
  ]);
  assert.equal(
    out,
    'event: delta\ndata: {"text":"Hello"}\n\nevent: done\ndata: {"latencyMs":12}\n\n'
  );
});
