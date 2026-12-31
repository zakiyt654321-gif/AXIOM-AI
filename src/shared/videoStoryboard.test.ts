import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVideoStoryboardFrames,
  clampStoryboardFrameCount,
  resolveStoryboardFrameState,
} from './videoStoryboard';

test('clampStoryboardFrameCount enforces 2..4 range', () => {
  assert.equal(clampStoryboardFrameCount(1), 2);
  assert.equal(clampStoryboardFrameCount(3), 3);
  assert.equal(clampStoryboardFrameCount(9), 4);
  assert.equal(clampStoryboardFrameCount('bad', 3), 3);
});

test('buildVideoStoryboardFrames creates unique seeds, distinct camera moves, and contiguous timeline spans', () => {
  const shots = buildVideoStoryboardFrames({
    prompt: 'A red dragon flying over a glowing volcano at dusk',
    style: 'editorial',
    aspectRatio: '16:9',
    seed: 123456,
    durationSec: 8,
    frameCount: 4,
  });

  assert.equal(shots.length, 4);
  const seeds = new Set(shots.map((s) => s.seed));
  const moves = new Set(shots.map((s) => s.cameraMotion));
  assert.equal(seeds.size, 4, 'each shot must have a unique seed');
  assert.equal(moves.size, 4, 'each shot must have distinct camera choreography');
  assert.equal(shots[0].start01, 0);
  assert.equal(shots[shots.length - 1].end01, 1);
  for (let i = 1; i < shots.length; i += 1) {
    assert.ok(Math.abs(shots[i].start01 - shots[i - 1].end01) < 0.001);
  }
});

test('resolveStoryboardFrameState blends transitions smoothly and settles cleanly on active shot', () => {
  const shots = buildVideoStoryboardFrames({
    prompt: 'Cyberpunk city street in rain',
    style: 'synthwave',
    aspectRatio: '16:9',
    seed: 777,
    frameCount: 3,
  });

  // Start of shot 1 blends from last shot for seamless looping
  const startState = resolveStoryboardFrameState(shots, 0.01);
  assert.equal(startState.activeIndex, 0);
  assert.equal(startState.previousIndex, 2);
  assert.ok(startState.transitionAlpha >= 0 && startState.transitionAlpha < 1);

  // Middle of shot 2 is fully settled on shot 2
  const midState = resolveStoryboardFrameState(shots, 0.52);
  assert.equal(midState.activeIndex, 1);
  assert.equal(midState.previousIndex, null);
  assert.equal(midState.transitionAlpha, 1);

  // Start of shot 3 blends from shot 2
  const cutState = resolveStoryboardFrameState(shots, 0.68);
  assert.equal(cutState.activeIndex, 2);
  assert.equal(cutState.previousIndex, 1);
  assert.ok(cutState.transitionAlpha > 0 && cutState.transitionAlpha < 1);
});

test('action prompts produce coherent full-body tracking shots with wardrobe consistency', () => {
  const walkingShots = buildVideoStoryboardFrames({
    prompt: 'A man walking',
    style: 'editorial',
    aspectRatio: '16:9',
    seed: 5000,
    frameCount: 3,
  });

  assert.equal(walkingShots.length, 3);
  assert.equal(walkingShots[0].label, 'Start Stride');
  assert.equal(walkingShots[1].label, 'Mid-Stride');
  assert.equal(walkingShots[2].label, 'Approaching');
  for (const shot of walkingShots) {
    assert.ok(shot.promptHint.includes('full-body'), 'action shots must enforce full-body framing');
    assert.ok(shot.promptHint.includes('same man'), 'action shots must lock subject consistency');
  }
});
