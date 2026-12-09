import fs from 'node:fs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { buildSovereignExport } from './campaignExport/buildSovereignExport.js';
import { buildFullCampaignBundle } from './campaignBackup.js';
import { streamCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';
import { prepareDeltaBackupArchive, prepareFullBackupArchive } from './campaignExport/prepareBackupArchive.js';
import { writeShardBundle } from './campaignExport/shardBackup.js';
import {
  claimExportSnapshotGeneration,
  publishCampaignBackupBaseline,
  resolveIncrementalBaseline,
} from './campaignBackupBaseline.js';
import { loadCandidateBaseline } from './campaignBackupCandidate.js';
import type { CampaignBackupExportKind, CampaignFingerprintInventory } from './campaignExport/types.js';
import { env } from '../config/env.js';

export interface CampaignExportJobResult {
  filesWritten: string[];
  downloadNames: string[];
  exportId: string;
  campaignName: string;
  baselinePublished: boolean;
  pendingBaseline: {
    campaignId: string;
    exportId: string;
    chainId: string;
    exportedAt: Date;
    snapshotGeneration: number;
    fingerprints: CampaignFingerprintInventory;
  };
}

function buildBackupBasename(handle: string, exportId: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeSlug = handle.replace(/[^a-z0-9-]+/gi, '-');
  return `esiana-campaign-${safeSlug}-${stamp}-${exportId}`;
}

export async function runCampaignExportJob(input: {
  campaignId: string;
  handle: string;
  exportKind?: CampaignBackupExportKind;
  mode?: 'full' | 'incremental';
  shard?: boolean;
  baselinePath?: string;
  publishBaseline?: boolean;
  /** Claim a generation when baseline publication is deferred to the caller. */
  claimBaseline?: boolean;
}): Promise<CampaignExportJobResult> {
  const exportKind = input.exportKind ?? 'sovereign';
  const mode = input.mode ?? 'full';
  const shouldClaimBaseline = input.publishBaseline !== false || input.claimBaseline === true;
  const snapshotGeneration = shouldClaimBaseline
    ? await claimExportSnapshotGeneration(input.campaignId)
    : 0;
  const exportResult = await buildSovereignExport(input.campaignId, exportKind);
  if (!exportResult) throw new Error('Campaign not found');

  if (exportKind === 'full') {
    const fullBundle = await buildFullCampaignBundle(input.campaignId);
    if (!fullBundle) throw new Error('Campaign not found');
    exportResult.files.push({
      path: 'esiana/campaign.json',
      content: JSON.stringify(fullBundle, null, 2),
    });
  }

  let prepared;
  if (mode === 'incremental') {
    const candidate = input.baselinePath
      ? await loadCandidateBaseline(input.baselinePath, input.campaignId)
      : undefined;
    const baseline = await resolveIncrementalBaseline(input.campaignId, candidate);
    prepared = await prepareDeltaBackupArchive({
      exportResult,
      baseline: baseline.fingerprints,
      parentExportId: baseline.parentExportId,
      chainId: baseline.chainId,
    });
  } else {
    prepared = await prepareFullBackupArchive(exportResult);
  }

  const basename = buildBackupBasename(input.handle, prepared.exportId);
  const written: string[] = [];
  try {
    if (input.shard) {
      const bundle = await writeShardBundle({
        files: prepared.files,
        outputDir: env.uploadsDir,
        basename,
        exportId: prepared.exportId,
        campaignId: input.campaignId,
        chainId: prepared.chainId,
        kind: prepared.kind,
      });
      written.push(bundle.bundlePath, ...bundle.shardPaths);
    } else {
      const zipPath = path.join(env.uploadsDir, `${basename}.zip`);
      written.push(zipPath);
      await pipeline(streamCampaignBackupZip(prepared.files), createWriteStream(zipPath));
    }

    const pendingBaseline = {
      campaignId: input.campaignId,
      exportId: prepared.exportId,
      chainId: prepared.chainId,
      exportedAt: new Date(exportResult.manifest.exportedAt),
      snapshotGeneration,
      fingerprints: prepared.fingerprints,
    };
    const published = input.publishBaseline === false
      ? false
      : await publishCampaignBackupBaseline(pendingBaseline);

    return {
      filesWritten: written,
      downloadNames: written.map((filePath) => path.basename(filePath)),
      exportId: prepared.exportId,
      campaignName: exportResult.manifest.campaign.name,
      baselinePublished: published,
      pendingBaseline,
    };
  } catch (error) {
    await Promise.all(written.map((filePath) => fs.promises.unlink(filePath).catch(() => {})));
    throw error;
  } finally {
    await prepared.frozen.close().catch(() => {});
  }
}
