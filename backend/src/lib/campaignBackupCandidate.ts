import fs from 'node:fs';
import { fingerprintStagedExport, parseFingerprintInventory } from './campaignExport/fingerprints.js';
import { FINGERPRINTS_PATH, type CampaignFingerprintInventory } from './campaignExport/types.js';
import {
  inspectBackupFile,
  MAX_STANDALONE_FINGERPRINT_METADATA_BYTES,
} from './campaignBackupInspect.js';
import { stageBackupZip } from './stagedBackupZip.js';
import { hasJsonObjectPrefix } from './campaignBackupJson.js';

export async function loadCandidateBaseline(
  filePath: string,
  campaignId: string,
): Promise<CampaignFingerprintInventory> {
  const handle = await fs.promises.open(filePath, 'r');
  const header = Buffer.alloc(64);
  try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
  if (hasJsonObjectPrefix(header)) {
    const stat = await fs.promises.stat(filePath);
    if (stat.size > MAX_STANDALONE_FINGERPRINT_METADATA_BYTES) {
      throw new Error('Backup metadata is too large');
    }
    const raw = JSON.parse(await fs.promises.readFile(filePath, 'utf8')) as { format?: string };
    if (raw.format) throw new Error('Upload a fingerprints sidecar, not a bundle manifest, as the baseline');
    const inventory = parseFingerprintInventory(raw);
    if (inventory.campaignId !== campaignId) throw new Error('Baseline fingerprints belong to another campaign');
    return inventory;
  }

  const inspected = await inspectBackupFile(filePath);
  if (inspected.kind === 'bundle' || inspected.kind === 'shard') {
    throw new Error('Upload a full backup, delta backup, or fingerprints sidecar as the baseline');
  }
  if (
    inspected.kind === 'full'
    && (!inspected.manifest.campaign
      || typeof inspected.manifest.campaign !== 'object'
      || (inspected.manifest.campaign as { id?: unknown }).id !== campaignId)
  ) {
    throw new Error('Baseline backup belongs to another campaign');
  }

  if (inspected.kind === 'delta') {
    const staged = await stageBackupZip(filePath);
    try {
      const fingerprintFile = staged.file(FINGERPRINTS_PATH);
      if (!fingerprintFile) throw new Error('Delta baseline is missing fingerprints');
      if (fingerprintFile.size > MAX_STANDALONE_FINGERPRINT_METADATA_BYTES) {
        throw new Error('Backup metadata is too large');
      }
      const inventory = parseFingerprintInventory(JSON.parse(await fingerprintFile.async('string')));
      if (inventory.campaignId !== campaignId) throw new Error('Baseline backup belongs to another campaign');
      if (
        inventory.exportId !== inspected.manifest.exportId
        || inventory.chainId !== inspected.manifest.chainId
        || inventory.campaignId !== (inspected.manifest.campaign as { id?: unknown } | undefined)?.id
      ) {
        throw new Error('Delta fingerprints do not match backup manifest');
      }
      return inventory;
    } finally {
      await staged.close();
    }
  }

  const staged = await stageBackupZip(filePath);
  try {
    const fingerprintFile = staged.file(FINGERPRINTS_PATH);
    if (fingerprintFile) {
      if (fingerprintFile.size > MAX_STANDALONE_FINGERPRINT_METADATA_BYTES) {
        throw new Error('Backup metadata is too large');
      }
      const inventory = parseFingerprintInventory(JSON.parse(await fingerprintFile.async('string')));
      if (inventory.campaignId !== campaignId) throw new Error('Baseline backup belongs to another campaign');
      if (inspected.kind === 'full') {
        const exportId = typeof inspected.manifest.exportId === 'string'
          ? inspected.manifest.exportId
          : 'legacy-full';
        const chainId = typeof inspected.manifest.chainId === 'string'
          ? inspected.manifest.chainId
          : 'legacy-full';
        // The archive manifest, not an embedded sidecar, defines the parent
        // archive and lineage for an uploaded full baseline.
        return { ...inventory, exportId, chainId };
      }
      return inventory;
    }
    const files = Object.values(staged.files).map((entry) => ({
      path: entry.name,
      content: '',
      sourcePath: entry.sourcePath,
    }));
    return await fingerprintStagedExport(files, { exportId: 'legacy-full', campaignId });
  } finally {
    await staged.close();
  }
}
