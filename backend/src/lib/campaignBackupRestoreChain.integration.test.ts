import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { prisma } from './prisma.js';
import { env } from '../config/env.js';
import { buildSovereignExport } from './campaignExport/buildSovereignExport.js';
import { prepareDeltaBackupArchive, prepareFullBackupArchive } from './campaignExport/prepareBackupArchive.js';
import { streamCampaignBackupZip } from './campaignExport/buildCampaignBackupZip.js';
import { inspectBackupChain, reconstructBackupChain } from './campaignBackupChain.js';
import { processCampaignBackupRestore } from './campaignBackupRestore.js';
import { buildImportStagingAssetData } from './importStagingRetention.js';

test('full then delta restore reproduces the later campaign wiki', async (t) => {
  const owner = await prisma.user.findFirst({ select: { id: true } })
    ?? await prisma.user.create({ data: { email: `chain-${randomUUID()}@example.test` }, select: { id: true } });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Chain ${stamp}`, handle: `chain-${stamp}`, campaignOwnerUserId: owner.id },
  });
  t.after(async () => {
    await prisma.wikiPage.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
  });

  const page = await prisma.wikiPage.create({
    data: {
      campaignId: campaign.id,
      title: 'First Draft',
      visibility: 'Party',
      blocks: [{ id: 'b1', type: 'text-tiptap', x: 0, y: 0, w: 12, h: 4, content: { markdown: 'Original' } }],
    },
  });

  const firstExport = await buildSovereignExport(campaign.id, 'sovereign');
  assert.ok(firstExport);
  const full = await prepareFullBackupArchive(firstExport);
  const fullPath = path.join(env.uploadsDir, `chain-full-${stamp}.zip`);
  await pipeline(streamCampaignBackupZip(full.files), createWriteStream(fullPath));

  await prisma.wikiPage.update({
    where: { id: page.id },
    data: {
      title: 'Revised Draft',
      blocks: [{ id: 'b1', type: 'text-tiptap', x: 0, y: 0, w: 12, h: 4, content: { markdown: 'Revised' } }],
    },
  });
  const secondExport = await buildSovereignExport(campaign.id, 'sovereign');
  assert.ok(secondExport);
  const delta = await prepareDeltaBackupArchive({
    exportResult: secondExport,
    baseline: full.fingerprints,
    parentExportId: full.exportId,
    chainId: full.chainId,
  });
  const deltaPath = path.join(env.uploadsDir, `chain-delta-${stamp}.zip`);
  await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaPath));

  await prisma.wikiPage.update({
    where: { id: page.id },
    data: { title: 'Live Drift' },
  });

  const reconstructed = await reconstructBackupChain([fullPath, deltaPath]);
  const restoreName = `campaign-${campaign.id}-backup-chain.zip`;
  const restorePath = path.join(env.uploadsDir, restoreName);
  await fs.copyFile(reconstructed.zipPath, restorePath);
  await prisma.asset.create({
    data: buildImportStagingAssetData({
      campaignId: campaign.id,
      url: `/uploads/${restoreName}`,
      type: 'campaign-backup-zip',
    }) as never,
  });

  try {
    await processCampaignBackupRestore(campaign.id);
    const restored = await prisma.wikiPage.findFirst({ where: { id: page.id, campaignId: campaign.id } });
    assert.ok(restored);
    assert.equal(restored.title, 'Revised Draft');
    const blocks = restored.blocks as unknown as Array<{ content: { markdown: string } }>;
    assert.equal(blocks[0]?.content.markdown, 'Revised');
  } finally {
    await reconstructed.close();
    await full.frozen.close();
    await delta.frozen.close();
    await fs.unlink(fullPath).catch(() => {});
    await fs.unlink(deltaPath).catch(() => {});
    await fs.unlink(restorePath).catch(() => {});
    await fs.unlink(reconstructed.zipPath).catch(() => {});
  }
});

test('incomplete chain inspection does not restore or wipe the campaign', async (t) => {
  const owner = await prisma.user.findFirst({ select: { id: true } })
    ?? await prisma.user.create({ data: { email: `chain-fail-${randomUUID()}@example.test` }, select: { id: true } });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Chain Fail ${stamp}`, handle: `chain-fail-${stamp}`, campaignOwnerUserId: owner.id },
  });
  t.after(async () => {
    await prisma.wikiPage.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
  });

  const page = await prisma.wikiPage.create({
    data: {
      campaignId: campaign.id,
      title: 'Keep Me',
      visibility: 'Party',
      blocks: [{ id: 'b1', type: 'text-tiptap', x: 0, y: 0, w: 12, h: 4, content: { markdown: 'Stay' } }],
    },
  });

  const firstExport = await buildSovereignExport(campaign.id, 'sovereign');
  assert.ok(firstExport);
  const full = await prepareFullBackupArchive(firstExport);
  await prisma.wikiPage.update({
    where: { id: page.id },
    data: { title: 'Changed' },
  });
  const secondExport = await buildSovereignExport(campaign.id, 'sovereign');
  assert.ok(secondExport);
  const delta = await prepareDeltaBackupArchive({
    exportResult: secondExport,
    baseline: full.fingerprints,
    parentExportId: full.exportId,
    chainId: full.chainId,
  });
  const deltaPath = path.join(env.uploadsDir, `chain-only-delta-${stamp}.zip`);
  await pipeline(streamCampaignBackupZip(delta.files), createWriteStream(deltaPath));
  try {
    await assert.rejects(() => inspectBackupChain([deltaPath]), /full backup/i);
    const live = await prisma.wikiPage.findFirst({ where: { id: page.id, campaignId: campaign.id } });
    assert.equal(live?.title, 'Changed');
  } finally {
    await full.frozen.close();
    await delta.frozen.close();
    await fs.unlink(deltaPath).catch(() => {});
  }
});
