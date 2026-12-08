import { randomUUID } from 'node:crypto';
import {
  CAMPAIGN_DELTA_FORMAT,
  FINGERPRINTS_PATH,
  TOMBSTONES_PATH,
  type CampaignBackupManifest,
  type CampaignDeltaManifest,
  type CampaignDeltaTombstones,
  type CampaignFingerprintInventory,
  type SovereignExportFile,
  type SovereignExportResult,
} from './types.js';
import { freezeExportFiles, readFrozenText, type FrozenExport } from './freezeExport.js';
import { fingerprintStagedExport } from './fingerprints.js';

export interface PreparedBackupArchive {
  frozen: FrozenExport;
  files: SovereignExportFile[];
  fingerprints: CampaignFingerprintInventory;
  manifest: CampaignBackupManifest | CampaignDeltaManifest;
  exportId: string;
  chainId: string;
  kind: 'full' | 'delta';
}

function replaceOrAdd(files: SovereignExportFile[], next: SovereignExportFile): SovereignExportFile[] {
  const index = files.findIndex((file) => file.path === next.path);
  if (index === -1) return [...files, next];
  const copy = files.slice();
  copy[index] = next;
  return copy;
}

export async function prepareFullBackupArchive(
  exportResult: SovereignExportResult,
): Promise<PreparedBackupArchive> {
  const frozen = await freezeExportFiles(exportResult.files);
  try {
    const exportId = exportResult.manifest.exportId ?? randomUUID();
    const chainId = exportResult.manifest.chainId ?? exportId;
    const fingerprints = await fingerprintStagedExport(frozen.files, {
      exportId,
      chainId,
      campaignId: exportResult.manifest.campaign.id,
    });
    const manifest = { ...exportResult.manifest, exportId, chainId, fingerprintsPath: FINGERPRINTS_PATH };
    const files = replaceOrAdd(
      replaceOrAdd(frozen.files, {
        path: 'manifest.json',
        content: JSON.stringify(manifest, null, 2),
      }),
      {
        path: FINGERPRINTS_PATH,
        content: JSON.stringify(fingerprints, null, 2),
      },
    );
    return {
      frozen,
      files,
      fingerprints,
      manifest,
      exportId,
      chainId,
      kind: 'full',
    };
  } catch (error) {
    await frozen.close();
    throw error;
  }
}

export async function prepareDeltaBackupArchive(input: {
  exportResult: SovereignExportResult;
  baseline: CampaignFingerprintInventory;
  parentExportId: string;
  chainId: string;
}): Promise<PreparedBackupArchive> {
  const frozen = await freezeExportFiles(input.exportResult.files);
  try {
    const exportId = input.exportResult.manifest.exportId ?? randomUUID();
    const fingerprints = await fingerprintStagedExport(frozen.files, {
      exportId,
      chainId: input.chainId,
      campaignId: input.exportResult.manifest.campaign.id,
    });

    const changed = frozen.files.filter((file) => {
      if (file.path === 'manifest.json') return false;
      const previous = input.baseline.paths[file.path];
      return previous !== fingerprints.paths[file.path];
    });

    const deleted: CampaignDeltaTombstones['deleted'] = [];
    for (const entityKey of Object.keys(input.baseline.entities)) {
      const previousPath = input.baseline.entityPaths?.[entityKey];
      if (!previousPath) continue;
      const currentPath = fingerprints.entityPaths?.[entityKey];
      if (currentPath === previousPath) continue;
      deleted.push({ entityKey, path: previousPath });
    }

    const deltaManifest: CampaignDeltaManifest = {
      format: CAMPAIGN_DELTA_FORMAT,
      exportKind: input.exportResult.manifest.exportKind,
      exportedAt: input.exportResult.manifest.exportedAt,
      exportId,
      parentExportId: input.parentExportId,
      chainId: input.chainId,
      fingerprintsPath: FINGERPRINTS_PATH,
      campaign: input.exportResult.manifest.campaign,
    };

    const files: SovereignExportFile[] = [
      { path: 'manifest.json', content: JSON.stringify(deltaManifest, null, 2) },
      { path: FINGERPRINTS_PATH, content: JSON.stringify(fingerprints, null, 2) },
      { path: TOMBSTONES_PATH, content: JSON.stringify({ deleted }, null, 2) },
      ...changed.filter((file) => file.path !== FINGERPRINTS_PATH),
    ];

    return {
      frozen,
      files,
      fingerprints,
      manifest: deltaManifest,
      exportId,
      chainId: input.chainId,
      kind: 'delta',
    };
  } catch (error) {
    await frozen.close();
    throw error;
  }
}

export async function readPreparedManifest(files: SovereignExportFile[]): Promise<Record<string, unknown>> {
  const manifest = files.find((file) => file.path === 'manifest.json');
  if (!manifest) throw new Error('Backup manifest.json is missing');
  return JSON.parse(await readFrozenText(manifest)) as Record<string, unknown>;
}
