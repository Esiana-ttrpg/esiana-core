import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectBackupFile } from './campaignBackupInspect.js';
import { CAMPAIGN_BACKUP_FORMAT, CAMPAIGN_BUNDLE_FORMAT } from './campaignExport/types.js';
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

test('standalone backup metadata is size-limited before parsing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-metadata-'));
  const filePath = path.join(dir, 'oversized.bundle.json');
  await fs.writeFile(filePath, `{"format":"esiana-campaign-bundle-v1","padding":"${'x'.repeat(1024 * 1024)}"}`);
  try {
    await assert.rejects(() => inspectBackupFile(filePath), /metadata is too large/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('standalone fingerprint inventories allow supported large page sets', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-fingerprint-large-'));
  const filePath = path.join(dir, 'fingerprints.json');
  const paths = Object.fromEntries(
    Array.from({ length: 10_000 }, (_, index) => [
      `sovereign/wiki/page-${index}.md`,
      `${String(index).padStart(64, '0')}`,
    ]),
  );
  await fs.writeFile(filePath, JSON.stringify({
    version: 1,
    exportId: 'export-1',
    campaignId: 'campaign-1',
    entities: paths,
    paths,
  }));
  try {
    const inspected = await inspectBackupFile(filePath);
    assert.equal(inspected.kind, 'fingerprints');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('bundle metadata keeps its smaller dedicated limit', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-bundle-metadata-'));
  const filePath = path.join(dir, 'oversized.bundle.json');
  await fs.writeFile(filePath, JSON.stringify({
    format: CAMPAIGN_BUNDLE_FORMAT,
    exportId: 'export-1',
    campaignId: 'campaign-1',
    chainId: 'export-1',
    kind: 'full',
    shards: [],
    padding: 'x'.repeat(1024 * 1024),
  }));
  try {
    await assert.rejects(() => inspectBackupFile(filePath), /bundle metadata is too large/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('JSON fingerprints with leading whitespace are inspected as JSON', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-fingerprint-'));
  const filePath = path.join(dir, 'fingerprints.json');
  await fs.writeFile(filePath, `\n  ${JSON.stringify({
    version: 1,
    exportId: 'export-1',
    campaignId: 'campaign-1',
    entities: {},
    paths: {},
  })}`);
  try {
    const inspected = await inspectBackupFile(filePath);
    assert.equal(inspected.kind, 'fingerprints');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
