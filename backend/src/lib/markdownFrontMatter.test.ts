import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdownFrontMatter } from './markdownFrontMatter.js';

test('parses array, inline array, scalar and nested tags as tag names', () => {
  const cases: Array<[string, string[]]> = [
    ['tags:\n  - Foreshadowing\n  - Ancient History', ['Foreshadowing', 'Ancient History']],
    ['tags: [Foreshadowing, Unresolved]', ['Foreshadowing', 'Unresolved']],
    ['tags: Foreshadowing', ['Foreshadowing']],
    ['tags:\n  - lore/history\n  - lore/mythology', ['lore/history', 'lore/mythology']],
  ];
  for (const [yaml, expected] of cases) {
    const parsed = parseMarkdownFrontMatter(`---\n${yaml}\n---\nBody`);
    assert.deepEqual(parsed.frontMatter.tags, expected);
    assert.equal(parsed.bodyMarkdown, 'Body');
  }
});
