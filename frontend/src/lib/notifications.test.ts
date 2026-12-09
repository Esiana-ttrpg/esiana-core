import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { downloadNotificationExportParts } from './notifications.js';

describe('downloadNotificationExportParts', () => {
  afterEach(() => {
    mock.restoreAll();
    // @ts-expect-error test cleanup
    delete globalThis.document;
  });

  it('falls back when no download part has a string URL', () => {
    // @ts-expect-error minimal DOM stub
    globalThis.document = {
      createElement: () => ({ click: mock.fn() }),
      body: { appendChild: () => {} },
    };

    assert.equal(
      downloadNotificationExportParts({ downloads: [{ filename: 'backup.zip' }, { url: 42 }] }),
      false,
    );
  });

  it('returns true only after clicking a string download URL', () => {
    const click = mock.fn();
    const remove = mock.fn();
    // @ts-expect-error minimal DOM stub
    globalThis.document = {
      createElement: () => ({ click, remove, href: '', download: '', rel: '' }),
      body: { appendChild: () => {} },
    };

    assert.equal(
      downloadNotificationExportParts({
        downloads: [
          { filename: 'ignored.zip' },
          { url: 'https://downloads.example/backup.zip', filename: 'backup.zip' },
        ],
      }),
      true,
    );
    assert.equal(click.mock.callCount(), 1);
    assert.equal(remove.mock.callCount(), 1);
  });
});
