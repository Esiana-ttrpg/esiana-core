import fs from 'node:fs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { stageBackupZip, type StagedBackupZip } from './stagedBackupZip.js';
import { streamCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';
import { sha256File } from './campaignExport/hashBytes.js';
import { parseFingerprintInventory } from './campaignExport/fingerprints.js';
import {
  CAMPAIGN_BACKUP_FORMAT,
  FINGERPRINTS_PATH,
  TOMBSTONES_PATH,
  type CampaignDeltaTombstones,
  type CampaignFingerprintInventory,
  type SovereignExportFile,
} from './campaignExport/types.js';
import { inspectBackupFile, type InspectedBackupFile } from './campaignBackupInspect.js';
import { env } from '../config/env.js';

export interface BackupChainMember {
  exportId: string;
  parentExportId: string | null;
  chainId: string;
  campaignId: string;
  kind: 'full' | 'delta';
  files: SovereignExportFile[];
  staged: StagedBackupZip[];
}

export interface InspectedBackupChain {
  campaignId: string;
  chainId: string;
  order: Array<{ exportId: string; kind: 'full' | 'delta' }>;
}

function campaignIdOf(manifest: Record<string, unknown> | undefined): string {
  const campaign = manifest?.campaign;
  if (campaign && typeof campaign === 'object' && typeof (campaign as { id?: unknown }).id === 'string') {
    return (campaign as { id: string }).id;
  }
  throw new Error('Backup campaign identity is missing');
}

async function filesFromStaged(staged: StagedBackupZip): Promise<SovereignExportFile[]> {
  return Object.values(staged.files)
    .filter((entry) => entry.name !== 'shard.json')
    .map((entry) => ({ path: entry.name, content: '', sourcePath: entry.sourcePath }));
}

async function materializeLogicalArchive(
  members: InspectedBackupFile[],
): Promise<{ files: SovereignExportFile[]; staged: StagedBackupZip[]; manifest: Record<string, unknown>; kind: 'full' | 'delta' }> {
  const shards = members.filter((item) => item.kind === 'shard');
  if (shards.length) {
    const total = shards[0]!.kind === 'shard' ? shards[0].header.total : 0;
    if (shards.length !== total) throw new Error('Backup shard set is incomplete');
    const ordered = [...shards].sort((a, b) => (a.kind === 'shard' && b.kind === 'shard' ? a.header.index - b.header.index : 0));
    const staged: StagedBackupZip[] = [];
    const files: SovereignExportFile[] = [];
    let manifest: Record<string, unknown> | undefined;
    for (const shard of ordered) {
      if (shard.kind !== 'shard') continue;
      const zip = await stageBackupZip(shard.path);
      staged.push(zip);
      files.push(...await filesFromStaged(zip));
      if (shard.manifest) manifest = shard.manifest;
    }
    if (!manifest) throw new Error('Backup manifest.json is missing');
    const kind = manifest.format === CAMPAIGN_BACKUP_FORMAT ? 'full' : 'delta';
    return { files, staged, manifest, kind };
  }

  const archive = members.find((item) => item.kind === 'full' || item.kind === 'delta');
  if (!archive || (archive.kind !== 'full' && archive.kind !== 'delta')) {
    throw new Error('A full or delta backup archive is required');
  }
  const staged = await stageBackupZip(archive.path);
  return {
    files: await filesFromStaged(staged),
    staged: [staged],
    manifest: archive.manifest,
    kind: archive.kind,
  };
}

export async function inspectBackupChain(filePaths: string[]): Promise<{
  inspected: InspectedBackupFile[];
  summary: InspectedBackupChain;
}> {
  const inspected = await Promise.all(filePaths.map((filePath) => inspectBackupFile(filePath)));
  const bundles = inspected.filter((item) => item.kind === 'bundle');
  const shardFiles = inspected.filter((item) => item.kind === 'shard');
  if (shardFiles.length && !bundles.length) throw new Error('Sharded backups require a bundle manifest');
  for (const bundle of bundles) {
    if (bundle.kind !== 'bundle') continue;
    for (const shard of bundle.bundle.shards) {
      const found = inspected.find((item) => item.kind === 'shard'
        && item.header.exportId === bundle.bundle.exportId
        && item.header.index === shard.index);
      if (!found) throw new Error(`Missing backup shard ${shard.filename}`);
      const digest = await sha256File(found.path);
      const size = (await fs.promises.stat(found.path)).size;
      if (digest !== shard.sha256 || size !== shard.sizeBytes) {
        throw new Error(`Backup shard checksum mismatch: ${shard.filename}`);
      }
    }
  }

  const logical: Array<{ manifest: Record<string, unknown>; kind: 'full' | 'delta' }> = [];
  const shards = inspected.filter((item) => item.kind === 'shard');
  if (shards.length) {
    const groups = new Map<string, InspectedBackupFile[]>();
    for (const shard of shards) {
      if (shard.kind !== 'shard') continue;
      const list = groups.get(shard.header.exportId) ?? [];
      list.push(shard);
      groups.set(shard.header.exportId, list);
    }
    for (const group of groups.values()) {
      const materialized = await materializeLogicalArchive(group);
      logical.push({ manifest: materialized.manifest, kind: materialized.kind });
      await Promise.all(materialized.staged.map((zip) => zip.close()));
    }
  }
  for (const item of inspected) {
    if (item.kind === 'full' || item.kind === 'delta') logical.push({ manifest: item.manifest, kind: item.kind });
  }
  if (!logical.length) throw new Error('No campaign backup archives were found');

  const full = logical.filter((item) => item.kind === 'full');
  if (full.length !== 1) throw new Error('Restore requires exactly one full backup in the chain');
  const campaignId = campaignIdOf(full[0]!.manifest);
  const chainId = String(full[0]!.manifest.chainId ?? full[0]!.manifest.exportId ?? '');
  if (logical.some((item) => campaignIdOf(item.manifest) !== campaignId)) {
    throw new Error('Backup chain mixes campaigns');
  }

  const byParent = new Map<string, { manifest: Record<string, unknown>; kind: 'full' | 'delta' }>();
  for (const item of logical) {
    if (item.kind !== 'delta') continue;
    const parent = String(item.manifest.parentExportId ?? '');
    if (!parent) throw new Error('Delta backup is missing its parent export');
    if (byParent.has(parent)) throw new Error('Backup chain has conflicting deltas');
    byParent.set(parent, item);
  }

  const order: InspectedBackupChain['order'] = [{
    exportId: String(full[0]!.manifest.exportId ?? 'legacy-full'),
    kind: 'full',
  }];
  let cursor = order[0]!.exportId;
  while (byParent.has(cursor)) {
    const next = byParent.get(cursor)!;
    order.push({ exportId: String(next.manifest.exportId), kind: 'delta' });
    byParent.delete(cursor);
    cursor = order[order.length - 1]!.exportId;
  }
  if (byParent.size) throw new Error('Backup chain is missing a parent baseline');

  return { inspected, summary: { campaignId, chainId, order } };
}

async function reconstructFiles(members: BackupChainMember[]): Promise<SovereignExportFile[]> {
  const full = members[0];
  if (!full || full.kind !== 'full') throw new Error('Restore requires a full backup baseline');
  const files = new Map(full.files.map((file) => [file.path, file]));

  for (const delta of members.slice(1)) {
    const tombstoneFile = delta.files.find((file) => file.path === TOMBSTONES_PATH);
    if (tombstoneFile?.sourcePath) {
      const tombstones = JSON.parse(await fs.promises.readFile(tombstoneFile.sourcePath, 'utf8')) as CampaignDeltaTombstones;
      for (const deleted of tombstones.deleted ?? []) {
        if (deleted.path) files.delete(deleted.path);
      }
    }
    for (const file of delta.files) {
      if (file.path === 'manifest.json' || file.path === TOMBSTONES_PATH) continue;
      files.set(file.path, file);
    }
  }

  const manifestFile = files.get('manifest.json') ?? full.files.find((file) => file.path === 'manifest.json');
  if (!manifestFile) throw new Error('Backup manifest.json is missing');
  const fingerprints = files.get(FINGERPRINTS_PATH);
  if (fingerprints?.sourcePath) parseFingerprintInventory(JSON.parse(await fs.promises.readFile(fingerprints.sourcePath, 'utf8')));
  return [...files.values()];
}

export async function reconstructBackupChain(filePaths: string[]): Promise<{
  zipPath: string;
  campaignId: string;
  exportId: string;
  fingerprints: CampaignFingerprintInventory | null;
  close: () => Promise<void>;
}> {
  const { inspected, summary } = await inspectBackupChain(filePaths);
  const members: BackupChainMember[] = [];
  const stagedAll: StagedBackupZip[] = [];
  try {
    for (const step of summary.order) {
      const group = inspected.filter((item) => {
        if (item.kind === 'shard') return item.header.exportId === step.exportId;
        if (item.kind === 'full' || item.kind === 'delta') {
          return String(item.manifest.exportId ?? 'legacy-full') === step.exportId;
        }
        return false;
      });
      const materialized = await materializeLogicalArchive(group.length ? group : inspected.filter((item) => item.kind === step.kind));
      stagedAll.push(...materialized.staged);
      members.push({
        exportId: step.exportId,
        parentExportId: step.kind === 'delta' ? String(materialized.manifest.parentExportId) : null,
        chainId: summary.chainId,
        campaignId: summary.campaignId,
        kind: step.kind,
        files: materialized.files,
        staged: materialized.staged,
      });
    }

    const files = await reconstructFiles(members);
    const zipPath = path.join(env.uploadsDir, `campaign-reconstructed-${randomUUID()}.zip`);
    try {
      await pipeline(streamCampaignBackupZip(files), createWriteStream(zipPath));
    } catch (error) {
      await fs.promises.unlink(zipPath).catch(() => {});
      throw error;
    }
    const fingerprintFile = files.find((file) => file.path === FINGERPRINTS_PATH);
    const fingerprints = fingerprintFile?.sourcePath
      ? parseFingerprintInventory(JSON.parse(await fs.promises.readFile(fingerprintFile.sourcePath, 'utf8')))
      : null;
    return {
      zipPath,
      campaignId: summary.campaignId,
      exportId: summary.order[summary.order.length - 1]!.exportId,
      fingerprints,
      close: async () => {
        await Promise.all(stagedAll.map((zip) => zip.close()));
        await fs.promises.unlink(zipPath).catch(() => {});
      },
    };
  } catch (error) {
    await Promise.all(stagedAll.map((zip) => zip.close()));
    throw error;
  }
}
