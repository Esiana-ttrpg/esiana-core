import { prisma } from './prisma.js';
import type { CampaignFingerprintInventory } from './campaignExport/types.js';
import { parseFingerprintInventory } from './campaignExport/fingerprints.js';

export interface StoredBackupBaseline {
  campaignId: string;
  exportId: string;
  chainId: string;
  exportedAt: Date;
  snapshotGeneration: number;
  fingerprints: CampaignFingerprintInventory;
}

export interface ResolvedIncrementalBaseline {
  fingerprints: CampaignFingerprintInventory;
  parentExportId: string;
  chainId: string;
}

export async function claimExportSnapshotGeneration(campaignId: string): Promise<number> {
  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: { backupSnapshotGeneration: { increment: 1 } },
    select: { backupSnapshotGeneration: true },
  });
  return updated.backupSnapshotGeneration;
}

export async function readCampaignBackupBaseline(campaignId: string): Promise<StoredBackupBaseline | null> {
  const row = await prisma.campaignBackupBaseline.findUnique({ where: { campaignId } });
  if (!row) return null;
  return {
    campaignId: row.campaignId,
    exportId: row.exportId,
    chainId: row.chainId,
    exportedAt: row.exportedAt,
    snapshotGeneration: row.snapshotGeneration,
    fingerprints: parseFingerprintInventory(row.fingerprints),
  };
}

/**
 * Select the fingerprints and lineage from one baseline snapshot. An uploaded
 * sidecar can only start a lineage when it carries its own chain ID; otherwise
 * it must identify the baseline already stored for the campaign.
 */
export async function resolveIncrementalBaseline(
  campaignId: string,
  uploaded: CampaignFingerprintInventory | undefined,
): Promise<ResolvedIncrementalBaseline> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.campaignBackupBaseline.findUnique({ where: { campaignId } });
    const stored = row
      ? {
          fingerprints: parseFingerprintInventory(row.fingerprints),
          parentExportId: row.exportId,
          chainId: row.chainId,
        }
      : null;

    if (!uploaded) {
      if (!stored) throw new Error('Incremental export requires a stored or uploaded baseline');
      return stored;
    }

    if (stored?.parentExportId === uploaded.exportId) return stored;
    if (!uploaded.chainId) {
      throw new Error('Uploaded fingerprints require lineage metadata unless they match the stored baseline');
    }
    return {
      fingerprints: uploaded,
      parentExportId: uploaded.exportId,
      chainId: uploaded.chainId,
    };
  });
}

/** Publish only when this snapshot is newer than the stored baseline. */
export async function publishCampaignBackupBaseline(input: {
  campaignId: string;
  exportId: string;
  chainId: string;
  exportedAt: Date;
  snapshotGeneration: number;
  fingerprints: CampaignFingerprintInventory;
}): Promise<boolean> {
  const data = {
    exportId: input.exportId,
    chainId: input.chainId,
    exportedAt: input.exportedAt,
    snapshotGeneration: input.snapshotGeneration,
    fingerprints: input.fingerprints as object,
  };
  return prisma.$transaction(async (tx) => {
    // This conditional no-op update locks the campaign row and rejects a snapshot
    // which has been superseded, even before a baseline row has been created.
    const claimed = await tx.campaign.updateMany({
      where: {
        id: input.campaignId,
        backupSnapshotGeneration: input.snapshotGeneration,
      },
      data: { backupSnapshotGeneration: { increment: 0 } },
    });
    if (claimed.count !== 1) return false;

    const existing = await tx.campaignBackupBaseline.findUnique({
      where: { campaignId: input.campaignId },
      select: { snapshotGeneration: true },
    });
    if (!existing) {
      await tx.campaignBackupBaseline.create({
        data: { campaignId: input.campaignId, ...data },
      });
      return true;
    }
    if (existing.snapshotGeneration >= input.snapshotGeneration) return false;

    await tx.campaignBackupBaseline.update({
      where: { campaignId: input.campaignId },
      data,
    });
    return true;
  });
}
