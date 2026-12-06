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

/** Publish only when this snapshot is newer than the stored baseline. */
export async function publishCampaignBackupBaseline(input: {
  campaignId: string;
  exportId: string;
  chainId: string;
  exportedAt: Date;
  snapshotGeneration: number;
  fingerprints: CampaignFingerprintInventory;
}): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.campaignBackupBaseline.findUnique({
      where: { campaignId: input.campaignId },
      select: { snapshotGeneration: true },
    });
    if (current && current.snapshotGeneration >= input.snapshotGeneration) return false;

    if (!current) {
      try {
        await tx.campaignBackupBaseline.create({
          data: {
            campaignId: input.campaignId,
            exportId: input.exportId,
            chainId: input.chainId,
            exportedAt: input.exportedAt,
            snapshotGeneration: input.snapshotGeneration,
            fingerprints: input.fingerprints as object,
          },
        });
        return true;
      } catch {
        const raced = await tx.campaignBackupBaseline.updateMany({
          where: {
            campaignId: input.campaignId,
            snapshotGeneration: { lt: input.snapshotGeneration },
          },
          data: {
            exportId: input.exportId,
            chainId: input.chainId,
            exportedAt: input.exportedAt,
            snapshotGeneration: input.snapshotGeneration,
            fingerprints: input.fingerprints as object,
          },
        });
        return raced.count === 1;
      }
    }

    const updated = await tx.campaignBackupBaseline.updateMany({
      where: {
        campaignId: input.campaignId,
        snapshotGeneration: { lt: input.snapshotGeneration },
      },
      data: {
        exportId: input.exportId,
        chainId: input.chainId,
        exportedAt: input.exportedAt,
        snapshotGeneration: input.snapshotGeneration,
        fingerprints: input.fingerprints as object,
      },
    });
    return updated.count === 1;
  });
}
