import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { streamCampaignBackupZip } from './buildCampaignBackupZip.js';
import { sha256File } from './hashBytes.js';
import {
  CAMPAIGN_BUNDLE_FORMAT,
  CAMPAIGN_SHARD_FORMAT,
  SHARD_HEADER_PATH,
  SHARD_TARGET_BYTES,
  type CampaignBundleManifest,
  type SovereignExportFile,
} from './types.js';

export interface WrittenShardBundle {
  bundle: CampaignBundleManifest;
  bundlePath: string;
  shardPaths: string[];
}

async function entrySize(file: SovereignExportFile): Promise<number> {
  if (file.sourcePath) return (await fs.promises.stat(file.sourcePath)).size;
  if (Buffer.isBuffer(file.content)) return file.content.length;
  return Buffer.byteLength(String(file.content));
}

export async function packExportShards(
  files: SovereignExportFile[],
  targetBytes = SHARD_TARGET_BYTES,
): Promise<SovereignExportFile[][]> {
  const sized = await Promise.all(files.map(async (file) => ({ file, size: await entrySize(file) })));
  const shards: SovereignExportFile[][] = [];
  let current: SovereignExportFile[] = [];
  let currentSize = 0;

  for (const item of sized) {
    if (item.size > targetBytes) {
      if (current.length) shards.push(current);
      shards.push([item.file]);
      current = [];
      currentSize = 0;
      continue;
    }
    if (current.length && currentSize + item.size > targetBytes) {
      shards.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(item.file);
    currentSize += item.size;
  }
  if (current.length) shards.push(current);
  return shards.length ? shards : [[]];
}

export async function writeShardBundle(input: {
  files: SovereignExportFile[];
  outputDir: string;
  basename: string;
  exportId: string;
  campaignId: string;
  chainId: string;
  kind: 'full' | 'delta';
  targetBytes?: number;
}): Promise<WrittenShardBundle> {
  await fs.promises.mkdir(input.outputDir, { recursive: true });
  const packed = await packExportShards(input.files, input.targetBytes ?? SHARD_TARGET_BYTES);
  const shardPaths: string[] = [];
  const shards: CampaignBundleManifest['shards'] = [];

  const bundlePath = path.join(input.outputDir, `${input.basename}.bundle.json`);
  const outputPaths = [bundlePath];
  try {
    for (const [index, payload] of packed.entries()) {
      const filename = `${input.basename}.part${String(index + 1).padStart(3, '0')}.zip`;
      const shardPath = path.join(input.outputDir, filename);
      outputPaths.push(shardPath);
      const header = {
        format: CAMPAIGN_SHARD_FORMAT,
        exportId: input.exportId,
        campaignId: input.campaignId,
        chainId: input.chainId,
        kind: input.kind,
        index: index + 1,
        total: packed.length,
      };
      await pipeline(
        streamCampaignBackupZip([
          { path: SHARD_HEADER_PATH, content: JSON.stringify(header, null, 2) },
          ...payload,
        ]),
        createWriteStream(shardPath),
      );
      const stat = await fs.promises.stat(shardPath);
      shards.push({
        index: index + 1,
        filename,
        sizeBytes: stat.size,
        sha256: await sha256File(shardPath),
      });
      shardPaths.push(shardPath);
    }

    const bundle: CampaignBundleManifest = {
      format: CAMPAIGN_BUNDLE_FORMAT,
      exportId: input.exportId,
      campaignId: input.campaignId,
      chainId: input.chainId,
      kind: input.kind,
      shards,
    };
    await fs.promises.writeFile(bundlePath, JSON.stringify(bundle, null, 2));
    return { bundle, bundlePath, shardPaths };
  } catch (error) {
    await Promise.all(outputPaths.map((filePath) => fs.promises.unlink(filePath).catch(() => {})));
    throw error;
  }
}

export function parseBundleManifest(raw: unknown): CampaignBundleManifest {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid backup bundle manifest');
  const value = raw as CampaignBundleManifest;
  if (value.format !== CAMPAIGN_BUNDLE_FORMAT) throw new Error('Unsupported backup bundle format');
  if (!value.exportId || !value.campaignId || !value.chainId || !Array.isArray(value.shards)) {
    throw new Error('Invalid backup bundle manifest');
  }
  return value;
}
