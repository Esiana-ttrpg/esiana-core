import assert from 'node:assert/strict';
import test from 'node:test';
import { InlineImageNormalizationError, normalizeInlineImages } from './inlineImageNormalization.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6aQAAAABJRU5ErkJggg==';
const DATA_URL = `data:image/png;base64,${PNG}`;

function fakeIngest() {
  let count = 0;
  return async ({ buffer }: { buffer: Buffer }) => ({
    asset: { id: `asset-${++count}` },
    referenceUrl: `/api/assets/asset-${count}`,
    location: {} as never,
    buffer,
  });
}

test('normalizes TipTap image nodes without changing their other attributes', async () => {
  const result = await normalizeInlineImages({
    campaignId: 'campaign-a',
    document: {
      type: 'doc',
      content: [{ type: 'details', content: [{ type: 'image', attrs: { src: DATA_URL, alt: 'Capital city', width: 480 } }] }],
    },
    ingest: fakeIngest() as never,
    maxBytes: 1024,
  });

  assert.deepEqual(result.document, {
    type: 'doc',
    content: [{ type: 'details', content: [{ type: 'image', attrs: { src: '/api/assets/asset-1', alt: 'Capital city', width: 480 } }] }],
  });
  assert.deepEqual(result.createdAssetIds, ['asset-1']);
});

test('normalizes stored TipTap Markdown while preserving ordinary URLs and deduplicating within a save', async () => {
  const result = await normalizeInlineImages({
    campaignId: 'campaign-a',
    document: [
      { type: 'text-tiptap', content: { markdown: `![First](${DATA_URL})\n\n<img src="${DATA_URL}" alt="Second" />\n\n![remote](https://example.test/map.png)` } },
      { type: 'unknown-widget', config: { untouched: true } },
    ],
    ingest: fakeIngest() as never,
    maxBytes: 1024,
  });
  const markdown = ((result.document as Array<{ content: { markdown: string } }>)[0]!.content.markdown);
  assert.match(markdown, /!\[First\]\(\/api\/assets\/asset-1\)/);
  assert.match(markdown, /src="\/api\/assets\/asset-1"/);
  assert.match(markdown, /https:\/\/example\.test\/map\.png/);
  assert.deepEqual(result.createdAssetIds, ['asset-1']);
  assert.deepEqual((result.document as Array<unknown>)[1], { type: 'unknown-widget', config: { untouched: true } });
});

test('rejects malformed, oversized, and non-image embedded data', async () => {
  await assert.rejects(
    normalizeInlineImages({
      campaignId: 'campaign-a',
      document: { type: 'image', attrs: { src: 'data:image/png;base64,not-base64!' } },
      ingest: fakeIngest() as never,
      maxBytes: 1024,
    }),
    InlineImageNormalizationError,
  );
  await assert.rejects(
    normalizeInlineImages({
      campaignId: 'campaign-a',
      document: { type: 'image', attrs: { src: `data:image/png;base64,${PNG}` } },
      ingest: fakeIngest() as never,
      maxBytes: 1,
    }),
    InlineImageNormalizationError,
  );
  await assert.rejects(
    normalizeInlineImages({
      campaignId: 'campaign-a',
      document: { type: 'image', attrs: { src: `data:text/plain;base64,${PNG}` } },
      ingest: fakeIngest() as never,
      maxBytes: 1024,
    }),
    InlineImageNormalizationError,
  );
});

test('preserves non-image and code-example data URLs while sharing a sibling promotion', async () => {
  const result = await normalizeInlineImages({
    campaignId: 'campaign-a',
    document: [
      { type: 'text-tiptap', content: { markdown: `![One](${DATA_URL})` } },
      { type: 'details', content: [{ type: 'image', attrs: { src: DATA_URL } }] },
      { type: 'text-tiptap', content: { markdown: '[text](data:text/plain;base64,SGVsbG8=)\n\n`![literal](' + DATA_URL + ')`\n\n```\n![literal](' + DATA_URL + ')\n```' } },
    ],
    ingest: fakeIngest() as never,
    maxBytes: 1024,
  });
  const blocks = result.document as Array<{ content?: { markdown: string }; attrs?: { src: string } }>;
  assert.match(blocks[0]!.content!.markdown, /\/api\/assets\/asset-1/);
  assert.equal((blocks[1]!.content as Array<{ attrs: { src: string } }>)[0]!.attrs.src, '/api/assets/asset-1');
  assert.match(blocks[2]!.content!.markdown, /data:text\/plain;base64,SGVsbG8=/);
  assert.match(blocks[2]!.content!.markdown, new RegExp(DATA_URL.replace(/[+/]/g, '\\$&')));
  assert.deepEqual(result.createdAssetIds, ['asset-1']);
});
