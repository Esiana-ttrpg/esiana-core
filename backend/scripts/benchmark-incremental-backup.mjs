import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const { prepareDeltaBackupArchive, prepareFullBackupArchive } = await import('../dist/backend/src/lib/campaignExport/prepareBackupArchive.js').catch(() =>
  import('../src/lib/campaignExport/prepareBackupArchive.ts'),
);
const { streamCampaignBackupZip } = await import('../src/lib/campaignExport/buildCampaignBackupZip.ts');
const { writeShardBundle } = await import('../src/lib/campaignExport/shardBackup.ts');

function rss() {
  return process.memoryUsage().rss;
}

const pageCount = Number(process.env.EXTREME_ARCHIVE_PAGES ?? 10000);
const files = [
  {
    path: 'manifest.json',
    content: JSON.stringify({
      format: 'esiana-campaign-backup-v2',
      exportKind: 'sovereign',
      exportedAt: new Date().toISOString(),
      exportId: 'bench-full',
      chainId: 'bench-full',
      campaign: { id: 'bench', name: 'Extreme Archive', handle: 'extreme', gameSystem: null, language: null, version: 1 },
    }),
  },
  { path: 'sovereign/relations.json', content: JSON.stringify({ links: [], tags: [], tree: [] }) },
  { path: 'sovereign/operational.json', content: JSON.stringify({ downtimeHavens: [], downtimeProjects: [], pluginData: [] }) },
  { path: 'sovereign/media/manifest.json', content: JSON.stringify({ assets: [] }) },
  { path: 'sovereign/audio.json', content: JSON.stringify({ version: 1 }) },
];
for (let i = 0; i < pageCount; i += 1) {
  files.push({
    path: `sovereign/wiki/page-${i}.md`,
    content: `---\ntitle: Page ${i}\nesiana_id: page-${i}\n---\nLore ${i}\n`,
  });
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-extreme-'));
const peak = { rss: rss() };
const mark = () => { peak.rss = Math.max(peak.rss, rss()); };

const fullStart = performance.now();
const full = await prepareFullBackupArchive({ manifest: JSON.parse(files[0].content), files });
mark();
const fullZip = path.join(dir, 'full.zip');
await pipeline(streamCampaignBackupZip(full.files), createWriteStream(fullZip));
mark();
const fullMs = performance.now() - fullStart;
const fullSize = (await fs.stat(fullZip)).size;

files[files.findIndex((file) => file.path === 'sovereign/wiki/page-0.md')].content =
  '---\ntitle: Page 0\nesiana_id: page-0\n---\nChanged lore\n';
const deltaStart = performance.now();
const delta = await prepareDeltaBackupArchive({
  exportResult: { manifest: { ...JSON.parse(files[0].content), exportId: 'bench-delta' }, files },
  baseline: full.fingerprints,
  parentExportId: full.exportId,
  chainId: full.chainId,
});
mark();
const deltaZip = path.join(dir, 'delta.zip');
await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaZip));
mark();
const deltaMs = performance.now() - deltaStart;
const shards = await writeShardBundle({
  files: full.files,
  outputDir: dir,
  basename: 'full-sharded',
  exportId: full.exportId,
  campaignId: 'bench',
  chainId: full.chainId,
  kind: 'full',
});
mark();

const report = {
  profile: 'benchmark-extreme-synthetic',
  pages: pageCount,
  fullArchiveBytes: fullSize,
  deltaArchiveBytes: (await fs.stat(deltaZip)).size,
  shardCount: shards.bundle.shards.length,
  fullMs: Math.round(fullMs),
  incrementalMs: Math.round(deltaMs),
  peakRssBytes: peak.rss,
};
console.log(JSON.stringify(report, null, 2));
await full.frozen.close();
await delta.frozen.close();
await fs.rm(dir, { recursive: true, force: true });
