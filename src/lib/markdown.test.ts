import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectArtifactLanguage,
  isSafeHttpUrl,
  parseInlineTokens,
  parseMarkdownBlocks,
} from './markdown';

test('parseMarkdownBlocks parses headings, tables, lists, and fenced code blocks', () => {
  const md = [
    '# Title',
    '',
    'A paragraph with **bold** and `code`.',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '- First item',
    '- Second item',
    '',
    '```html',
    '<div>Hello</div>',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'table');
  assert.equal(blocks[3].type, 'list');
  assert.equal(blocks[4].type, 'code');
  if (blocks[4].type === 'code') {
    assert.equal(blocks[4].language, 'html');
    assert.equal(detectArtifactLanguage(blocks[4].language, blocks[4].code), 'html');
  }
});

test('parseInlineTokens blocks javascript: and data: link schemes', () => {
  assert.equal(isSafeHttpUrl('https://example.com'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);

  const tokens = parseInlineTokens('Visit [Docs](https://example.com) and [Bad](javascript:alert(1))');
  const links = tokens.filter((t) => t.type === 'link');
  assert.equal(links.length, 1);
  if (links[0].type === 'link') {
    assert.equal(links[0].href, 'https://example.com');
  }
});
