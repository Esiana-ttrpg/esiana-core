import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { streamCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';
import { prepareDeltaBackupArchive, prepareFullBackupArchive } from './campaignExport/prepareBackupArchive.js';
import { writeShardBundle } from './campaignExport/shardBackup.js';
import { inspectBackupChain, reconstructBackupChain } from './campaignBackupChain.js';
import { CAMPAIGN_BACKUP_FORMAT, CAMPAIGN_DELTA_FORMAT, FINGERPRINTS_PATH } from './campaignExport/types.js';
import { readCampaignBackupZip, readZipTextFile } from './campaignExport/buildCampaignBackupZip.js';
import { sha256ExportFile } from './campaignExport/hashBytes.js';
import { parseFingerprintInventory } from './campaignExport/fingerprints.js';
import type { SovereignExportResult } from './campaignExport/types.js';
import { readFrozenText } from './campaignExport/freezeExport.js';

function sampleExport(overrides?: { title?: string; extraPage?: boolean }): SovereignExportResult {
  const title = overrides?.title ?? 'Harbor';
  const files = [
    {
      path: 'manifest.json',
      content: JSON.stringify({
        format: CAMPAIGN_BACKUP_FORMAT,
        exportKind: 'sovereign',
        exportedAt: new Date().toISOString(),
        exportId: 'export-full',
        chainId: 'export-full',
        campaign: { id: 'camp-1', name: 'World', handle: 'world', gameSystem: null, language: null, version: 1 },
      }),
    },
    { path: 'sovereign/wiki/harbor.md', content: `---\ntitle: ${title}\nesiana_id: page-1\n---\n${title} notes\n` },
    { path: 'sovereign/relations.json', content: JSON.stringify({ links: [], tags: [], tree: [{ pageId: 'page-1', parentId: null, title, path: 'harbor.md' }] }) },
    { path: 'sovereign/operational.json', content: JSON.stringify({ downtimeHavens: [], downtimeProjects: [], pluginData: [] }) },
    { path: 'sovereign/media/manifest.json', content: JSON.stringify({ assets: [] }) },
    { path: 'sovereign/audio.json', content: JSON.stringify({ version: 1, recordings: [] }) },
  ];
  if (overrides?.extraPage) {
    files.push({ path: 'sovereign/wiki/keep.md', content: '---\ntitle: Keep\nesiana_id: page-2\n---\nKeep\n' });
  }
  return {
    manifest: JSON.parse(String(files[0]!.content)),
    files,
  };
}

test('fingerprints match the staged bytes written into the archive', async () => {
  const prepared = await prepareFullBackupArchive(sampleExport({ extraPage: true }));
  try {
    for (const file of prepared.files) {
      if (file.path === 'manifest.json' || file.path === FINGERPRINTS_PATH) continue;
      assert.equal(prepared.fingerprints.paths[file.path], await sha256ExportFile(file));
    }
    const sidecar = prepared.files.find((file) => file.path === FINGERPRINTS_PATH);
    assert.ok(sidecar);
    const inventory = parseFingerprintInventory(JSON.parse(String(sidecar.content)));
    assert.deepEqual(inventory.paths, prepared.fingerprints.paths);
  } finally {
    await prepared.frozen.close();
  }
});

test('incremental export omits unchanged pages and records deletions', async () => {
  const first = await prepareFullBackupArchive(sampleExport({ extraPage: true }));
  const secondSource = sampleExport({ title: 'Harbor Updated' });
  secondSource.manifest.exportId = 'export-delta';
  const delta = await prepareDeltaBackupArchive({
    exportResult: secondSource,
    baseline: first.fingerprints,
    parentExportId: first.exportId,
    chainId: first.chainId,
  });
  try {
    assert.equal(delta.manifest.format, CAMPAIGN_DELTA_FORMAT);
    assert.ok(delta.files.some((file) => file.path === 'sovereign/wiki/harbor.md'));
    assert.equal(delta.files.some((file) => file.path === 'sovereign/wiki/keep.md'), false);
    const tombstones = JSON.parse(String(delta.files.find((file) => file.path === 'sovereign/tombstones.json')?.content ?? '{}')) as { deleted: Array<{ entityKey: string }> };
    assert.ok(tombstones.deleted.some((item) => item.entityKey === 'wiki:page-2'));
  } finally {
    await first.frozen.close();
    await delta.frozen.close();
  }
});

test('full then delta reconstructs the later campaign archive', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-chain-'));
  const first = await prepareFullBackupArchive(sampleExport({ extraPage: true }));
  const secondSource = sampleExport({ title: 'Harbor Updated', extraPage: true });
  secondSource.manifest.exportId = 'export-delta';
  const delta = await prepareDeltaBackupArchive({
    exportResult: secondSource,
    baseline: first.fingerprints,
    parentExportId: first.exportId,
    chainId: first.chainId,
  });
  const fullPath = path.join(dir, 'full.zip');
  const deltaPath = path.join(dir, 'delta.zip');
  await pipeline(streamCampaignBackupZip(first.files), createWriteStream(fullPath));
  await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaPath));
  const reconstructed = await reconstructBackupChain([deltaPath, fullPath]);
  try {
    const entries = await readCampaignBackupZip(await fs.readFile(reconstructed.zipPath));
    const harbor = readZipTextFile(entries, 'sovereign/wiki/harbor.md') ?? '';
    assert.match(harbor, /Harbor Updated/);
    assert.ok(readZipTextFile(entries, 'sovereign/wiki/keep.md'));
    const summary = await inspectBackupChain([deltaPath, fullPath]);
    assert.deepEqual(summary.summary.order.map((item) => item.kind), ['full', 'delta']);
  } finally {
    await reconstructed.close();
    await first.frozen.close();
    await delta.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
    await fs.unlink(reconstructed.zipPath).catch(() => {});
  }
});

test('a moved page removes its prior path without relying on its digest', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-chain-move-'));
  const first = await prepareFullBackupArchive(sampleExport());
  const movedSource = sampleExport({ title: 'Harbor' });
  movedSource.manifest.exportId = 'export-moved';
  movedSource.files = movedSource.files.map((file) => file.path === 'sovereign/wiki/harbor.md'
    ? { ...file, path: 'sovereign/wiki/renamed-harbor.md' }
    : file);
  const delta = await prepareDeltaBackupArchive({
    exportResult: movedSource,
    baseline: first.fingerprints,
    parentExportId: first.exportId,
    chainId: first.chainId,
  });
  const fullPath = path.join(dir, 'full.zip');
  const deltaPath = path.join(dir, 'delta.zip');
  await pipeline(streamCampaignBackupZip(first.files), createWriteStream(fullPath));
  await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaPath));
  const reconstructed = await reconstructBackupChain([fullPath, deltaPath]);
  try {
    const tombstones = JSON.parse(String(delta.files.find((file) => file.path === 'sovereign/tombstones.json')?.content));
    assert.deepEqual(tombstones.deleted, [{ entityKey: 'wiki:page-1', path: 'sovereign/wiki/harbor.md' }]);
    const entries = await readCampaignBackupZip(await fs.readFile(reconstructed.zipPath));
    assert.equal(readZipTextFile(entries, 'sovereign/wiki/harbor.md'), null);
    assert.ok(readZipTextFile(entries, 'sovereign/wiki/renamed-harbor.md'));
  } finally {
    await reconstructed.close();
    await first.frozen.close();
    await delta.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a changed full-export campaign settings sidecar is included in a delta', async () => {
  const firstSource = sampleExport();
  firstSource.manifest.exportKind = 'full';
  firstSource.files.push({ path: 'esiana/campaign.json', content: JSON.stringify({ campaign: { description: 'First' } }) });
  const first = await prepareFullBackupArchive(firstSource);
  const secondSource = sampleExport();
  secondSource.manifest.exportKind = 'full';
  secondSource.manifest.exportId = 'export-settings-delta';
  secondSource.files.push({ path: 'esiana/campaign.json', content: JSON.stringify({ campaign: { description: 'Updated' } }) });
  const delta = await prepareDeltaBackupArchive({
    exportResult: secondSource,
    baseline: first.fingerprints,
    parentExportId: first.exportId,
    chainId: first.chainId,
  });
  try {
    assert.equal(await readFrozenText(
      delta.files.find((file) => file.path === 'esiana/campaign.json')!,
    ),
      JSON.stringify({ campaign: { description: 'Updated' } }),
    );
  } finally {
    await first.frozen.close();
    await delta.frozen.close();
  }
});

test('oversized entries become their own shard and bundle checksums match', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-shard-'));
  const prepared = await prepareFullBackupArchive({
    ...sampleExport(),
    files: [
      ...sampleExport().files,
      { path: 'sovereign/media/big.bin', content: Buffer.alloc(64, 7) },
    ],
  });
  const bundle = await writeShardBundle({
    files: prepared.files,
    outputDir: dir,
    basename: 'world',
    exportId: prepared.exportId,
    campaignId: 'camp-1',
    chainId: prepared.chainId,
    kind: 'full',
    targetBytes: 32,
  });
  try {
    assert.ok(bundle.bundle.shards.length >= 2);
    const oversized = bundle.bundle.shards.find((shard) => shard.sizeBytes > 32);
    assert.ok(oversized, 'expected an oversized single-entry shard');
    const summary = await inspectBackupChain([bundle.bundlePath, ...bundle.shardPaths]);
    assert.equal(summary.summary.campaignId, 'camp-1');
    await fs.writeFile(bundle.shardPaths[0]!, 'corrupt');
    await assert.rejects(() => inspectBackupChain([bundle.bundlePath, ...bundle.shardPaths]), /checksum mismatch|incomplete|Unsupported|manifest|zip file|truncated/i);
  } finally {
    await prepared.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('missing shards, mixed campaigns, and a delta without its full backup fail closed', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-chain-fail-'));
  const first = await prepareFullBackupArchive(sampleExport());
  const other = await prepareFullBackupArchive({
    ...sampleExport(),
    manifest: {
      ...sampleExport().manifest,
      campaign: { id: 'camp-2', name: 'Other', handle: 'other', gameSystem: null, language: null, version: 1 },
    },
    files: sampleExport().files.map((file) => file.path === 'manifest.json'
      ? {
          ...file,
          content: JSON.stringify({
            ...JSON.parse(String(file.content)),
            campaign: { id: 'camp-2', name: 'Other', handle: 'other', gameSystem: null, language: null, version: 1 },
          }),
        }
      : file),
  });
  const deltaSource = sampleExport({ title: 'Harbor Updated' });
  deltaSource.manifest.exportId = 'export-delta';
  const delta = await prepareDeltaBackupArchive({
    exportResult: deltaSource,
    baseline: first.fingerprints,
    parentExportId: first.exportId,
    chainId: first.chainId,
  });
  const bundle = await writeShardBundle({
    files: first.files,
    outputDir: dir,
    basename: 'world',
    exportId: first.exportId,
    campaignId: 'camp-1',
    chainId: first.chainId,
    kind: 'full',
    targetBytes: 64,
  });
  const fullPath = path.join(dir, 'full.zip');
  const otherPath = path.join(dir, 'other.zip');
  const deltaPath = path.join(dir, 'delta.zip');
  await pipeline(streamCampaignBackupZip(first.files), createWriteStream(fullPath));
  await pipeline(streamCampaignBackupZip(other.files), createWriteStream(otherPath));
  await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaPath));
  try {
    await assert.rejects(() => inspectBackupChain([bundle.bundlePath, bundle.shardPaths[0]!]), /Missing backup shard|incomplete|bundle/i);
    await assert.rejects(() => inspectBackupChain([fullPath, otherPath]), /mixes campaigns|exactly one full/i);
    await assert.rejects(() => reconstructBackupChain([deltaPath]), /full backup/i);
  } finally {
    await first.frozen.close();
    await other.frozen.close();
    await delta.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('shard bundles and chain lineage must match exactly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-chain-metadata-'));
  const prepared = await prepareFullBackupArchive(sampleExport());
  const bundle = await writeShardBundle({
    files: prepared.files,
    outputDir: dir,
    basename: 'world',
    exportId: prepared.exportId,
    campaignId: 'camp-1',
    chainId: prepared.chainId,
    kind: 'full',
    targetBytes: 64,
  });
  const extraBundlePath = path.join(dir, 'extra.bundle.json');
  const mismatchedBundlePath = path.join(dir, 'mismatched.bundle.json');
  try {
    const raw = JSON.parse(await fs.readFile(bundle.bundlePath, 'utf8')) as Record<string, unknown>;
    await fs.writeFile(extraBundlePath, JSON.stringify({ ...raw, exportId: 'unexpected-export' }));
    await assert.rejects(
      () => inspectBackupChain([bundle.bundlePath, extraBundlePath, ...bundle.shardPaths]),
      /bundle metadata/i,
    );

    await fs.writeFile(mismatchedBundlePath, JSON.stringify({ ...raw, campaignId: 'camp-other' }));
    await assert.rejects(
      () => inspectBackupChain([mismatchedBundlePath, ...bundle.shardPaths]),
      /bundle metadata/i,
    );
  } finally {
    await prepared.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('shard groups reject conflicting embedded manifest entries', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-shard-conflict-'));
  const prepared = await prepareFullBackupArchive(sampleExport());
  const acceptedManifest = prepared.files.find((file) => file.path === 'manifest.json')!;
  const conflictingManifest = {
    ...JSON.parse(String(acceptedManifest.content)),
    harmlessButConflictingField: 'different',
  };
  const bundle = await writeShardBundle({
    files: [
      { path: 'manifest.json', content: acceptedManifest.content },
      { path: 'manifest.json', content: JSON.stringify(conflictingManifest) },
      ...prepared.files.filter((file) => file.path !== 'manifest.json'),
    ],
    outputDir: dir,
    basename: 'world',
    exportId: prepared.exportId,
    campaignId: 'camp-1',
    chainId: prepared.chainId,
    kind: 'full',
    targetBytes: 1,
  });
  try {
    await assert.rejects(
      () => inspectBackupChain([bundle.bundlePath, ...bundle.shardPaths]),
      /conflicting manifest entries/i,
    );
  } finally {
    await prepared.frozen.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
