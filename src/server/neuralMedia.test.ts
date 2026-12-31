import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiffusionPrompt,
  getNeuralDimensions,
  parseRetryAfterSeconds,
  stripMediaCommandPrefix,
} from './neuralMedia';

test('stripMediaCommandPrefix extracts pure visual subject from natural chat requests', () => {
  assert.equal(
    stripMediaCommandPrefix('Generate an image of gemini as in human form'),
    'gemini as in human form'
  );
  assert.equal(
    stripMediaCommandPrefix('Please draw a portrait of a golden retriever astronaut'),
    'a golden retriever astronaut'
  );
  assert.equal(
    stripMediaCommandPrefix('Create a 10s animated video showing neon Tokyo in the rain'),
    'neon Tokyo in the rain'
  );
  assert.equal(
    stripMediaCommandPrefix('A cozy steaming coffee mug on a wooden desk'),
    'A cozy steaming coffee mug on a wooden desk'
  );
});

test('buildDiffusionPrompt combines cleaned subject, chosen style modifiers, and variation hints', () => {
  const editorial = buildDiffusionPrompt('Generate an image of gemini as in human form', 'editorial');
  assert.ok(editorial.startsWith('gemini as in human form,'));
  assert.ok(editorial.includes('cinematic lighting'));

  const watercolor = buildDiffusionPrompt(
    'A red dragon above a stone castle',
    'watercolor',
    'Dramatic low-angle framing'
  );
  assert.ok(watercolor.includes('watercolor painting'));
  assert.ok(watercolor.includes('Dramatic low-angle framing'));

  const walking = buildDiffusionPrompt('A man walking', 'editorial');
  assert.ok(walking.includes('full-body wide shot'));
  assert.ok(!walking.includes('head-and-shoulders portrait'));
});

test('getNeuralDimensions enforces multiples of 64 within anonymous 0-kudos budget for AI Horde', () => {
  for (const ratio of ['16:9', '1:1', '4:3', '9:16'] as const) {
    const horde = getNeuralDimensions(ratio, 'aihorde');
    assert.equal(horde.width % 64, 0);
    assert.equal(horde.height % 64, 0);
    assert.ok(horde.width * horde.height <= 512 * 512);

    const poll = getNeuralDimensions(ratio, 'pollinations');
    assert.ok(poll.width >= 576 && poll.height >= 576);
  }
});

test('parseRetryAfterSeconds extracts retry delay from header or JSON error body', () => {
  assert.equal(parseRetryAfterSeconds('', '19'), 19);
  assert.equal(
    parseRetryAfterSeconds('{"error":{"message":"Free limit reached. Retry after 17s"}}', null),
    17
  );
  assert.equal(parseRetryAfterSeconds('unknown error', null), 45);
});
