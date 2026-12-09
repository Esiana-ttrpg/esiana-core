import {
  FINGERPRINTS_PATH,
  type CampaignFingerprintInventory,
  type SovereignExportFile,
} from './types.js';
import { sha256ExportFile } from './hashBytes.js';
import { readFrozenText } from './freezeExport.js';

const WIKI_ID = /^esiana_id:\s*['"]?([^\s'"]+)/m;

function entityKeyForPath(relativePath: string, markdown?: string): string {
  const normalized = relativePath.replace(/\\/g, '/');
  if (normalized.startsWith('sovereign/wiki/') && normalized.endsWith('.md')) {
    const match = markdown ? WIKI_ID.exec(markdown) : null;
    return `wiki:${match?.[1] ?? normalized}`;
  }
  if (normalized.startsWith('sovereign/media/') && normalized !== 'sovereign/media/manifest.json') {
    const filename = normalized.slice('sovereign/media/'.length);
    const id = filename.replace(/\.[^.]+$/, '');
    return `asset:${id}`;
  }
  return `sidecar:${normalized}`;
}

export async function fingerprintStagedExport(
  files: SovereignExportFile[],
  input: { exportId: string; chainId?: string; campaignId: string },
): Promise<CampaignFingerprintInventory> {
  const entities: Record<string, string> = {};
  const paths: Record<string, string> = {};
  const entityPaths: Record<string, string> = {};
  const batchSize = 32;
  const payload = files.filter((file) => file.path !== FINGERPRINTS_PATH && file.path !== 'manifest.json');

  for (let offset = 0; offset < payload.length; offset += batchSize) {
    const batch = payload.slice(offset, offset + batchSize);
    const hashes = await Promise.all(batch.map(async (file) => {
      const digest = await sha256ExportFile(file);
      const markdown = file.path.startsWith('sovereign/wiki/') ? await readFrozenText(file) : undefined;
      return { path: file.path.replace(/\\/g, '/'), digest, key: entityKeyForPath(file.path, markdown) };
    }));
    for (const item of hashes) {
      paths[item.path] = item.digest;
      entities[item.key] = item.digest;
      entityPaths[item.key] = item.path;
    }
  }

  return {
    version: 1,
    exportId: input.exportId,
    ...(input.chainId ? { chainId: input.chainId } : {}),
    campaignId: input.campaignId,
    entities,
    paths,
    entityPaths,
  };
}

export function parseFingerprintInventory(raw: unknown): CampaignFingerprintInventory {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid fingerprints sidecar');
  const value = raw as CampaignFingerprintInventory;
  if (value.version !== 1 || typeof value.exportId !== 'string' || typeof value.campaignId !== 'string') {
    throw new Error('Invalid fingerprints sidecar');
  }
  if (value.chainId !== undefined && (typeof value.chainId !== 'string' || !value.chainId)) {
    throw new Error('Invalid fingerprints sidecar');
  }
  if (!value.entities || typeof value.entities !== 'object' || !value.paths || typeof value.paths !== 'object') {
    throw new Error('Invalid fingerprints sidecar');
  }
  if (value.entityPaths !== undefined && (!value.entityPaths || typeof value.entityPaths !== 'object')) {
    throw new Error('Invalid fingerprints sidecar');
  }
  return value;
}
