import fs from 'node:fs';
import { open, type Entry, type ZipFile } from 'yauzl';
import {
  CAMPAIGN_BACKUP_FORMAT,
  CAMPAIGN_BUNDLE_FORMAT,
  CAMPAIGN_DELTA_FORMAT,
  CAMPAIGN_SHARD_FORMAT,
  SHARD_HEADER_PATH,
  type CampaignBundleManifest,
  type CampaignShardHeader,
} from './campaignExport/types.js';
import { parseBundleManifest } from './campaignExport/shardBackup.js';
import { parseFingerprintInventory } from './campaignExport/fingerprints.js';
import { readBackupManifest } from './stagedBackupZip.js';
import type { CampaignFingerprintInventory } from './campaignExport/types.js';
import { hasJsonObjectPrefix } from './campaignBackupJson.js';

// A 10,000-page inventory has one or more hashes per page and can legitimately
// exceed one MiB. Keep the pre-parse guard bounded, while allowing supported
// incremental baselines to be uploaded as standalone JSON.
export const MAX_STANDALONE_FINGERPRINT_METADATA_BYTES = 16 * 1024 * 1024;
export const MAX_STANDALONE_BUNDLE_METADATA_BYTES = 1024 * 1024;

export type InspectedBackupFile =
  | { kind: 'bundle'; path: string; bundle: CampaignBundleManifest }
  | { kind: 'fingerprints'; path: string; inventory: CampaignFingerprintInventory }
  | { kind: 'full'; path: string; manifest: Record<string, unknown> }
  | { kind: 'delta'; path: string; manifest: Record<string, unknown> }
  | { kind: 'shard'; path: string; header: CampaignShardHeader; manifest?: Record<string, unknown> };

async function listZipNames(filename: string): Promise<string[]> {
  const zip = await new Promise<ZipFile>((resolve, reject) => open(filename, { lazyEntries: true, validateEntrySizes: true }, (error, value) => error ? reject(error) : resolve(value!)));
  return new Promise((resolve, reject) => {
    const names: string[] = [];
    zip.on('error', reject);
    zip.on('end', () => resolve(names));
    zip.on('entry', (entry: Entry) => {
      names.push(entry.fileName.replace(/\\/g, '/'));
      zip.readEntry();
    });
    zip.readEntry();
  });
}

async function readZipJson(filename: string, entryName: string): Promise<unknown> {
  const zip = await new Promise<ZipFile>((resolve, reject) => open(filename, { lazyEntries: true, validateEntrySizes: true }, (error, value) => error ? reject(error) : resolve(value!)));
  return new Promise((resolve, reject) => {
    let found = false;
    const fail = (error: unknown) => { zip.close(); reject(error); };
    zip.on('error', fail);
    zip.on('end', () => { if (!found) fail(new Error(`${entryName} is missing`)); });
    zip.on('entry', (entry: Entry) => {
      if (entry.fileName.replace(/\\/g, '/') !== entryName) { zip.readEntry(); return; }
      found = true;
      void (async () => {
        if (entry.uncompressedSize > 1048576) throw new Error('Backup metadata is too large');
        const stream = await new Promise<NodeJS.ReadableStream>((yes, no) => zip.openReadStream(entry, (error, value) => error ? no(error) : yes(value!)));
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        zip.close();
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      })().catch(fail);
    });
    zip.readEntry();
  });
}

export async function inspectBackupFile(filePath: string): Promise<InspectedBackupFile> {
  const handle = await fs.promises.open(filePath, 'r');
  const header = Buffer.alloc(64);
  try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
  if (hasJsonObjectPrefix(header)) {
    const stat = await fs.promises.stat(filePath);
    if (stat.size > MAX_STANDALONE_FINGERPRINT_METADATA_BYTES) {
      throw new Error('Backup metadata is too large');
    }
    const raw = JSON.parse(await fs.promises.readFile(filePath, 'utf8')) as { format?: string };
    if (raw.format === CAMPAIGN_BUNDLE_FORMAT) {
      if (stat.size > MAX_STANDALONE_BUNDLE_METADATA_BYTES) {
        throw new Error('Backup bundle metadata is too large');
      }
      return { kind: 'bundle', path: filePath, bundle: parseBundleManifest(raw) };
    }
    return { kind: 'fingerprints', path: filePath, inventory: parseFingerprintInventory(raw) };
  }

  const names = await listZipNames(filePath);
  if (names.includes(SHARD_HEADER_PATH)) {
    const shard = await readZipJson(filePath, SHARD_HEADER_PATH) as CampaignShardHeader;
    if (
      shard.format !== CAMPAIGN_SHARD_FORMAT
      || typeof shard.exportId !== 'string' || !shard.exportId
      || typeof shard.campaignId !== 'string' || !shard.campaignId
      || typeof shard.chainId !== 'string' || !shard.chainId
      || (shard.kind !== 'full' && shard.kind !== 'delta')
      || !Number.isInteger(shard.index) || !Number.isInteger(shard.total)
      || shard.index < 1 || shard.total < 1 || shard.index > shard.total
    ) {
      throw new Error('Unsupported or invalid backup shard manifest');
    }
    const manifest = names.includes('manifest.json')
      ? await readZipJson(filePath, 'manifest.json') as Record<string, unknown>
      : undefined;
    return { kind: 'shard', path: filePath, header: shard, manifest };
  }

  const manifest = await readBackupManifest(filePath) as Record<string, unknown>;
  if (manifest.format === CAMPAIGN_BACKUP_FORMAT) return { kind: 'full', path: filePath, manifest };
  if (manifest.format === CAMPAIGN_DELTA_FORMAT) return { kind: 'delta', path: filePath, manifest };
  throw new Error(`Unsupported backup format: ${String(manifest.format ?? 'unknown')}`);
}

export function isAcceptedBackupFinalize(inspected: InspectedBackupFile): boolean {
  return inspected.kind === 'full' || inspected.kind === 'delta' || inspected.kind === 'shard' || inspected.kind === 'bundle' || inspected.kind === 'fingerprints';
}

export { CAMPAIGN_BUNDLE_FORMAT };
