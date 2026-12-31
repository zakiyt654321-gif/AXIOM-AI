import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDimensionsForAspectRatio,
  parsePromptToSceneBlueprint,
  renderBlueprintToSvg,
  sanitizeCloudBlueprintOverride,
  sanitizeGeneratedSvg,
} from './mediaEngine';

test('parsePromptToSceneBlueprint infers style, time of day, subjects, and deterministic seed', () => {
  const bp1 = parsePromptToSceneBlueprint({
    prompt: 'A glowing lighthouse by the misty ocean at night in watercolor style',
    aspectRatio: '16:9',
  });
  const bp2 = parsePromptToSceneBlueprint({
    prompt: 'A glowing lighthouse by the misty ocean at night in watercolor style',
    aspectRatio: '16:9',
  });

  assert.equal(bp1.seed, bp2.seed);
  assert.equal(bp1.style, 'watercolor');
  assert.equal(bp1.timeOfDay, 'night');
  assert.ok(bp1.elements.includes('lighthouse'));
  assert.ok(bp1.elements.includes('ocean'));
  assert.equal(bp1.storyboardBeats.length, 3);
});

test('renderBlueprintToSvg outputs safe escaped XML SVG with matching dimensions', () => {
  const bp = parsePromptToSceneBlueprint({
    prompt: 'Synthwave cyberpunk city skyline <script>alert(1)</script>',
    style: 'synthwave',
    aspectRatio: '1:1',
    seed: 424242,
  });
  const svg = renderBlueprintToSvg(bp);
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('width="1024" height="1024"'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
});

test('sanitizeCloudBlueprintOverride merges valid colors/elements and ignores unsafe inputs', () => {
  const base = parsePromptToSceneBlueprint({ prompt: 'Calm desert sunset', aspectRatio: '4:3' });
  const merged = sanitizeCloudBlueprintOverride(
    {
      title: 'Golden Dunes',
      timeOfDay: 'sunset',
      palette: {
        skyTop: '#123456',
        skyMid: 'javascript:alert(1)',
        accent: '#ABCDEF',
      },
      elements: ['desert', 'sun', 'invalid-el'],
      weather: 'sparkles',
    },
    base
  );

  assert.equal(merged.title, 'Golden Dunes');
  assert.equal(merged.palette.skyTop, '#123456');
  assert.equal(merged.palette.skyMid, base.palette.skyMid);
  assert.equal(merged.palette.accent, '#ABCDEF');
  assert.deepEqual(merged.elements, ['desert', 'sun']);
  assert.equal(merged.weather, 'sparkles');
  assert.deepEqual(getDimensionsForAspectRatio('9:16', 'video'), { width: 540, height: 960 });
});

test('media engine supports 1-120s video durations, HD/2K resolutions, and rich multi-subject scenes', () => {
  const longVid = parsePromptToSceneBlueprint({
    prompt: 'Ocean lighthouse with castle, forest, mountains, sailboat, birds, campfire, and stars',
    aspectRatio: '16:9',
    quality: 'ultra',
    durationSec: 60,
  });
  assert.equal(longVid.durationSec, 60);
  assert.equal(longVid.quality, 'ultra');
  assert.ok(longVid.elements.length > 6);

  assert.deepEqual(getDimensionsForAspectRatio('16:9', 'image', 'hd'), { width: 1920, height: 1080 });
  assert.deepEqual(getDimensionsForAspectRatio('16:9', 'image', 'ultra'), { width: 2560, height: 1440 });
  assert.deepEqual(getDimensionsForAspectRatio('16:9', 'video', 'ultra'), { width: 1920, height: 1080 });
});

test('parsePromptToSceneBlueprint distinguishes layouts, new subjects, and prompt color hints', () => {
  const coffee = parsePromptToSceneBlueprint({
    prompt: 'A cozy steaming coffee mug beside an open book on a warm wooden desk',
    aspectRatio: '16:9',
  });
  assert.equal(coffee.layout, 'interior');
  assert.ok(coffee.elements.includes('coffee'));
  assert.ok(coffee.elements.includes('book'));
  assert.ok(!coffee.elements.includes('mountains'));

  const reef = parsePromptToSceneBlueprint({
    prompt: 'A glowing blue coral reef underwater with tropical fish',
    aspectRatio: '16:9',
  });
  assert.equal(reef.layout, 'underwater');
  assert.ok(reef.elements.includes('fish'));

  const dragon = parsePromptToSceneBlueprint({
    prompt: 'A fierce red crimson dragon with glowing fire',
    aspectRatio: '1:1',
  });
  assert.equal(dragon.layout, 'portrait');
  assert.ok(dragon.elements.includes('dragon'));
  assert.equal(dragon.palette.primary.toLowerCase(), '#b91c1c');

  const astro = parsePromptToSceneBlueprint({
    prompt: 'An astronaut floating in deep space holding a slice of pizza near a ringed planet',
    aspectRatio: '16:9',
  });
  assert.equal(astro.layout, 'space');
  assert.ok(astro.elements.includes('astronaut'));
  assert.ok(astro.elements.includes('pizza'));
});

test('sanitizeGeneratedSvg strips dangerous tags/handlers and normalizes valid bespoke SVG', () => {
  const malicious = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" onload="alert(1)">
      <script>alert('xss')</script>
      <foreignObject width="100" height="100"><div>bad</div></foreignObject>
      <rect x="0" y="0" width="800" height="450" fill="#1e293b" onclick="steal()" />
      <circle cx="400" cy="225" r="80" fill="#f97316" />
      <ellipse cx="400" cy="340" rx="120" ry="24" fill="#334155" />
      <path d="M100 100 L200 150 L150 250 Z" fill="#ef4444" />
      <polygon points="500,100 550,200 450,200" fill="#fbbf24" />
      <line x1="0" y1="0" x2="100" y2="100" stroke="#fff" />
      <image href="https://evil.example/track.png" width="10" height="10" />
    </svg>
  `;
  const clean = sanitizeGeneratedSvg(malicious, '16:9');
  assert.ok(clean, 'Expected valid shapes to survive sanitization');
  assert.ok(!clean!.includes('<script'));
  assert.ok(!clean!.includes('<foreignObject'));
  assert.ok(!clean!.includes('<image'));
  assert.ok(!clean!.includes('onload='));
  assert.ok(!clean!.includes('onclick='));
  assert.ok(clean!.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(clean!.includes('viewBox="0 0 800 450"'));

  // Rejects trivially empty SVG (< 5 shapes)
  const trivial = '<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="#000" /></svg>';
  assert.equal(sanitizeGeneratedSvg(trivial, '1:1'), null);

  // renderBlueprintToSvg prefers sanitized customSvg when present
  const bp = parsePromptToSceneBlueprint({ prompt: 'A red dragon', aspectRatio: '16:9' });
  bp.customSvg = clean!;
  assert.equal(renderBlueprintToSvg(bp), clean);
});

test('parsePromptToSceneBlueprint detects walking human subjects instead of abstract diamond fallback', () => {
  const bp = parsePromptToSceneBlueprint({ prompt: 'A man walking', aspectRatio: '16:9' });
  assert.ok(bp.elements.includes('person'));
  assert.ok(!bp.elements.includes('crystal'));
  assert.ok(!bp.elements.includes('abstract'));
  assert.ok(bp.elements.includes('city'));
});


