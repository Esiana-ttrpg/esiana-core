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
  const data = {
    exportId: input.exportId,
    chainId: input.chainId,
    exportedAt: input.exportedAt,
    snapshotGeneration: input.snapshotGeneration,
    fingerprints: input.fingerprints as object,
  };
  const updateNewer = () => prisma.campaignBackupBaseline.updateMany({
    where: {
      campaignId: input.campaignId,
      snapshotGeneration: { lt: input.snapshotGeneration },
    },
    data,
  });

  const updated = await updateNewer();
  if (updated.count === 1) return true;

  try {
    await prisma.campaignBackupBaseline.create({
      data: { campaignId: input.campaignId, ...data },
    });
    return true;
  } catch {
    // A competing first publication may have won. This is outside a transaction
    // so Postgres can safely issue the conditional update after the unique conflict.
    const raced = await updateNewer();
    return raced.count === 1;
  }
}
