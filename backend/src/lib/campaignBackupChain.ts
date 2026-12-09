import fs from 'node:fs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { stageBackupZip, type StagedBackupZip } from './stagedBackupZip.js';
import { streamCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';
import { sha256File } from './campaignExport/hashBytes.js';
import { parseFingerprintInventory } from './campaignExport/fingerprints.js';
import {
  CAMPAIGN_BACKUP_FORMAT,
  CAMPAIGN_DELTA_FORMAT,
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

type ShardFile = Extract<InspectedBackupFile, { kind: 'shard' }>;

function campaignIdOf(manifest: Record<string, unknown> | undefined): string {
  const campaign = manifest?.campaign;
  if (campaign && typeof campaign === 'object' && typeof (campaign as { id?: unknown }).id === 'string') {
    return (campaign as { id: string }).id;
  }
  throw new Error('Backup campaign identity is missing');
}

function requiredManifestId(manifest: Record<string, unknown>, key: string): string {
  const value = manifest[key];
  if (typeof value !== 'string' || !value) throw new Error(`Backup manifest ${key} is missing`);
  return value;
}

function assertBundleMatchesShards(
  bundle: Extract<InspectedBackupFile, { kind: 'bundle' }>['bundle'],
  shards: ShardFile[],
): void {
  if (bundle.kind !== 'full' && bundle.kind !== 'delta') {
    throw new Error('Invalid backup bundle manifest');
  }
  if (bundle.shards.length !== shards.length || bundle.shards.length === 0) {
    throw new Error('Backup bundle metadata does not match uploaded shards');
  }
  const expected = new Map<number, typeof bundle.shards[number]>();
  for (const shard of bundle.shards) {
    if (
      !Number.isInteger(shard.index) || shard.index < 1
      || !shard.filename || !Number.isSafeInteger(shard.sizeBytes) || shard.sizeBytes < 0
      || !/^[a-f\d]{64}$/i.test(shard.sha256)
      || expected.has(shard.index)
    ) {
      throw new Error('Invalid backup bundle manifest');
    }
    expected.set(shard.index, shard);
  }
  for (const shard of shards) {
    if (
      shard.header.exportId !== bundle.exportId
      || shard.header.campaignId !== bundle.campaignId
      || shard.header.chainId !== bundle.chainId
      || shard.header.kind !== bundle.kind
      || shard.header.total !== bundle.shards.length
      || !expected.has(shard.header.index)
    ) {
      throw new Error('Backup bundle metadata does not match uploaded shards');
    }
  }
}

function validateShardManifests(group: ShardFile[]): Record<string, unknown> {
  const header = group[0]?.header;
  if (!header) throw new Error('Backup shard set is incomplete');
  const manifests = group.flatMap((shard) => shard.manifest ? [shard.manifest] : []);
  const accepted = manifests[0];
  if (!accepted) throw new Error('Backup manifest.json is missing from shard set');
  if (accepted.format !== CAMPAIGN_BACKUP_FORMAT && accepted.format !== CAMPAIGN_DELTA_FORMAT) {
    throw new Error('Unsupported backup manifest in shard');
  }
  const kind = accepted.format === CAMPAIGN_BACKUP_FORMAT ? 'full' : 'delta';
  if (
    requiredManifestId(accepted, 'exportId') !== header.exportId
    || campaignIdOf(accepted) !== header.campaignId
    || requiredManifestId(accepted, 'chainId') !== header.chainId
    || kind !== header.kind
  ) {
    throw new Error('Backup shard metadata does not match its archive manifest');
  }
  for (const manifest of manifests.slice(1)) {
    if (!isDeepStrictEqual(manifest, accepted)) {
      throw new Error('Backup shard set has conflicting manifest entries');
    }
  }
  return accepted;
}

async function filesFromStaged(staged: StagedBackupZip): Promise<SovereignExportFile[]> {
  return Object.values(staged.files)
    .filter((entry) => entry.name !== 'shard.json')
    .map((entry) => ({ path: entry.name, content: '', sourcePath: entry.sourcePath }));
}

async function materializeLogicalArchive(
  members: InspectedBackupFile[],
  acceptedShardManifest?: Record<string, unknown>,
): Promise<{ files: SovereignExportFile[]; staged: StagedBackupZip[]; manifest: Record<string, unknown>; kind: 'full' | 'delta' }> {
  const shards = members.filter((item) => item.kind === 'shard');
  if (shards.length) {
    const total = shards[0]!.kind === 'shard' ? shards[0].header.total : 0;
    if (shards.length !== total) throw new Error('Backup shard set is incomplete');
    const ordered = [...shards].sort((a, b) => (a.kind === 'shard' && b.kind === 'shard' ? a.header.index - b.header.index : 0));
    const staged: StagedBackupZip[] = [];
    const files: SovereignExportFile[] = [];
    try {
      for (const shard of ordered) {
        if (shard.kind !== 'shard') continue;
        const zip = await stageBackupZip(shard.path);
        staged.push(zip);
        files.push(...(await filesFromStaged(zip)).filter((file) => file.path !== 'manifest.json'));
      }
      if (!acceptedShardManifest) throw new Error('Backup manifest.json is missing');
      if (acceptedShardManifest.format !== CAMPAIGN_BACKUP_FORMAT && acceptedShardManifest.format !== CAMPAIGN_DELTA_FORMAT) {
        throw new Error('Unsupported backup manifest in shard');
      }
      const kind = acceptedShardManifest.format === CAMPAIGN_BACKUP_FORMAT ? 'full' : 'delta';
      files.push({ path: 'manifest.json', content: JSON.stringify(acceptedShardManifest) });
      return { files, staged, manifest: acceptedShardManifest, kind };
    } catch (error) {
      await Promise.all(staged.map((zip) => zip.close()));
      throw error;
    }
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
  acceptedShardManifests: Map<string, Record<string, unknown>>;
}> {
  const inspected = await Promise.all(filePaths.map((filePath) => inspectBackupFile(filePath)));
  const bundles = inspected.filter((item) => item.kind === 'bundle');
  const shardFiles = inspected.filter((item) => item.kind === 'shard');
  if (shardFiles.length && !bundles.length) throw new Error('Sharded backups require a bundle manifest');
  const shardsByExportId = new Map<string, Array<Extract<InspectedBackupFile, { kind: 'shard' }>>>();
  for (const shard of shardFiles) {
    const group = shardsByExportId.get(shard.header.exportId) ?? [];
    group.push(shard);
    shardsByExportId.set(shard.header.exportId, group);
  }
  const bundleByExportId = new Map<string, Extract<InspectedBackupFile, { kind: 'bundle' }>>();
  for (const bundle of bundles) {
    if (bundleByExportId.has(bundle.bundle.exportId)) throw new Error('Duplicate backup bundle metadata');
    bundleByExportId.set(bundle.bundle.exportId, bundle);
  }
  if (bundleByExportId.size !== shardsByExportId.size) {
    throw new Error('Backup bundle metadata does not match uploaded shards');
  }
  for (const [exportId, group] of shardsByExportId) {
    const bundle = bundleByExportId.get(exportId);
    if (!bundle) throw new Error('Sharded backups require a matching bundle manifest');
    assertBundleMatchesShards(bundle.bundle, group);
    for (const shard of bundle.bundle.shards) {
      const found = group.find((item) => item.header.index === shard.index);
      if (!found) throw new Error(`Missing backup shard ${shard.filename}`);
      const digest = await sha256File(found.path);
      const size = (await fs.promises.stat(found.path)).size;
      if (digest !== shard.sha256 || size !== shard.sizeBytes) {
        throw new Error(`Backup shard checksum mismatch: ${shard.filename}`);
      }
    }
  }

  const acceptedShardManifests = new Map<string, Record<string, unknown>>();
  const logical: Array<{ manifest: Record<string, unknown>; kind: 'full' | 'delta'; shard?: ShardFile['header'] }> = [];
  const shards = inspected.filter((item) => item.kind === 'shard');
  if (shards.length) {
    const groups = new Map<string, Array<Extract<InspectedBackupFile, { kind: 'shard' }>>>();
    for (const shard of shards) {
      if (shard.kind !== 'shard') continue;
      const list = groups.get(shard.header.exportId) ?? [];
      list.push(shard);
      groups.set(shard.header.exportId, list);
    }
    for (const group of groups.values()) {
      // Inspection must only read bounded metadata from the ZIP entries. Full
      // extraction belongs to reconstruction after the chain is accepted.
      const manifest = validateShardManifests(group);
      const kind = manifest.format === CAMPAIGN_BACKUP_FORMAT ? 'full' : 'delta';
      acceptedShardManifests.set(group[0]!.header.exportId, manifest);
      logical.push({ manifest, kind, shard: group[0]!.header });
    }
  }
  for (const item of inspected) {
    if (item.kind === 'full' || item.kind === 'delta') logical.push({ manifest: item.manifest, kind: item.kind });
  }
  if (!logical.length) throw new Error('No campaign backup archives were found');

  const full = logical.filter((item) => item.kind === 'full');
  if (full.length !== 1) throw new Error('Restore requires exactly one full backup in the chain');
  const campaignId = campaignIdOf(full[0]!.manifest);
  const fullExportId = typeof full[0]!.manifest.exportId === 'string'
    ? requiredManifestId(full[0]!.manifest, 'exportId')
    : 'legacy-full';
  const chainId = typeof full[0]!.manifest.chainId === 'string'
    ? requiredManifestId(full[0]!.manifest, 'chainId')
    : fullExportId;
  const exportIds = new Set<string>();
  for (const item of logical) {
    const exportId = item.kind === 'full' && item.manifest.exportId == null
      ? 'legacy-full'
      : requiredManifestId(item.manifest, 'exportId');
    if (exportIds.has(exportId)) throw new Error('Backup chain has duplicate export IDs');
    exportIds.add(exportId);
    if (campaignIdOf(item.manifest) !== campaignId) throw new Error('Backup chain mixes campaigns');
    const itemChainId = item.kind === 'full' && item.manifest.chainId == null
      ? fullExportId
      : requiredManifestId(item.manifest, 'chainId');
    if (itemChainId !== chainId) throw new Error('Backup chain mixes chain IDs');
    if (item.shard && (
      item.shard.exportId !== exportId
      || item.shard.campaignId !== campaignId
      || item.shard.chainId !== chainId
      || item.shard.kind !== item.kind
    )) {
      throw new Error('Backup shard metadata does not match its archive manifest');
    }
  }

  const byParent = new Map<string, { manifest: Record<string, unknown>; kind: 'full' | 'delta' }>();
  for (const item of logical) {
    if (item.kind !== 'delta') continue;
    const parent = requiredManifestId(item.manifest, 'parentExportId');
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

  return { inspected, summary: { campaignId, chainId, order }, acceptedShardManifests };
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
  const { inspected, summary, acceptedShardManifests } = await inspectBackupChain(filePaths);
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
      const materialized = await materializeLogicalArchive(
        group.length ? group : inspected.filter((item) => item.kind === step.kind),
        acceptedShardManifests.get(step.exportId),
      );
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
