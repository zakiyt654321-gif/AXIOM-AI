import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalInteractiveApp,
  extractBuildSummary,
  extractRunnableHtml,
  extractTitleFromHtml,
} from './appBuilder';

test('extractRunnableHtml parses fenced html blocks and wraps partial snippets', () => {
  const fenced = 'Built your timer.\n\n```html\n<!doctype html><html><head><title>Timer</title></head><body>Hi</body></html>\n```';
  const parsed = extractRunnableHtml(fenced);
  assert.ok(parsed);
  assert.match(parsed, /<!doctype html>/i);
  assert.match(parsed, /<title>Timer<\/title>/);

  const snippet = '```html\n<div id="app">Hello</div><script>console.log(1)</script>\n```';
  const wrapped = extractRunnableHtml(snippet);
  assert.ok(wrapped);
  assert.match(wrapped, /<!doctype html>/i);
  assert.match(wrapped, /<div id="app">Hello<\/div>/);
});

test('extractBuildSummary strips fenced code and keeps concise plain-text explanation', () => {
  const raw = 'Built a clean Pomodoro timer with task tracking.\n\n```html\n<!doctype html><html><body>x</body></html>\n```';
  const summary = extractBuildSummary(raw, 'Pomodoro');
  assert.equal(summary, 'Built a clean Pomodoro timer with task tracking.');
});

test('extractTitleFromHtml reads document title or falls back cleanly to prompt', () => {
  assert.equal(
    extractTitleFromHtml('<!doctype html><html><head><title>Neon Snake</title></head></html>', 'make snake'),
    'Neon Snake'
  );
  assert.equal(
    extractTitleFromHtml('<!doctype html><html><body>No title</body></html>', 'Build a budget tracker'),
    'Budget tracker'
  );
});

test('buildLocalInteractiveApp generates working apps and applies iterative theme edits', () => {
  const calc = buildLocalInteractiveApp('Build a scientific calculator');
  assert.equal(calc.engineUsed, 'local');
  assert.match(calc.html, /<title>Scientific Calculator<\/title>/);

  const snake = buildLocalInteractiveApp('Create a neon snake game');
  assert.match(snake.html, /<canvas id="board"/);

  const edited = buildLocalInteractiveApp('Switch to dark mode and change accent color to emerald', calc.html);
  assert.match(edited.html, /id="axiom-theme-override"/);
  assert.match(edited.html, /#059669/);
  assert.match(edited.summary, /dark mode/i);
});
