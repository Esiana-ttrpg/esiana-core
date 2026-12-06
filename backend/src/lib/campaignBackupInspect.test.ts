import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectBackupFile } from './campaignBackupInspect.js';
import { CAMPAIGN_BACKUP_FORMAT } from './campaignExport/types.js';
import { buildCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';

test('legacy full backups remain inspectable without fingerprints', async () => {
  const zip = await buildCampaignBackupZip([
    {
      path: 'manifest.json',
      content: JSON.stringify({
        format: CAMPAIGN_BACKUP_FORMAT,
        exportKind: 'sovereign',
        exportedAt: new Date().toISOString(),
        campaign: { id: 'camp-legacy', name: 'Legacy', handle: 'legacy', gameSystem: null, language: null, version: 1 },
      }),
    },
    { path: 'sovereign/wiki/page.md', content: '---\ntitle: Page\nesiana_id: p1\n---\nHi\n' },
  ]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-legacy-'));
  const filePath = path.join(dir, 'legacy.zip');
  await fs.writeFile(filePath, zip);
  try {
    const inspected = await inspectBackupFile(filePath);
    assert.equal(inspected.kind, 'full');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
