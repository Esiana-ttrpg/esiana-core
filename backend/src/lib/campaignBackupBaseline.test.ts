import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { prisma } from './prisma.js';
import {
  publishCampaignBackupBaseline,
  readCampaignBackupBaseline,
  resolveIncrementalBaseline,
} from './campaignBackupBaseline.js';
import { loadCandidateBaseline } from './campaignBackupCandidate.js';
import { runCampaignExportJob } from './campaignExportJob.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('older snapshot generation cannot replace a newer stored baseline', async (t) => {
  const owner = await prisma.user.create({
    data: { email: `baseline-${randomUUID()}@example.test` },
    select: { id: true },
  });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Baseline ${stamp}`, handle: `baseline-${stamp}`, campaignOwnerUserId: owner.id },
  });
  await prisma.campaign.update({
    where: { id: campaign.id },
    data: { backupSnapshotGeneration: 2 },
  });
  t.after(async () => {
    await prisma.campaignBackupBaseline.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.delete({ where: { id: owner.id } });
  });

  const newer = await publishCampaignBackupBaseline({
    campaignId: campaign.id,
    exportId: 'new-export',
    chainId: 'chain',
    exportedAt: new Date(),
    snapshotGeneration: 2,
    fingerprints: { version: 1, exportId: 'new-export', campaignId: campaign.id, entities: {}, paths: {} },
  });
  const older = await publishCampaignBackupBaseline({
    campaignId: campaign.id,
    exportId: 'old-export',
    chainId: 'chain',
    exportedAt: new Date(),
    snapshotGeneration: 1,
    fingerprints: { version: 1, exportId: 'old-export', campaignId: campaign.id, entities: {}, paths: {} },
  });
  assert.equal(newer, true);
  assert.equal(older, false);
  const stored = await readCampaignBackupBaseline(campaign.id);
  assert.equal(stored?.exportId, 'new-export');
});

test('concurrent first baseline publications do not reuse an aborted transaction', async (t) => {
  const owner = await prisma.user.create({
    data: { email: `baseline-race-${randomUUID()}@example.test` },
    select: { id: true },
  });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Baseline race ${stamp}`, handle: `baseline-race-${stamp}`, campaignOwnerUserId: owner.id },
  });
  await prisma.campaign.update({
    where: { id: campaign.id },
    data: { backupSnapshotGeneration: 2 },
  });
  t.after(async () => {
    await prisma.campaignBackupBaseline.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.delete({ where: { id: owner.id } });
  });

  const results = await Promise.all([
    publishCampaignBackupBaseline({
      campaignId: campaign.id, exportId: 'race-old', chainId: 'chain', exportedAt: new Date(),
      snapshotGeneration: 1,
      fingerprints: { version: 1, exportId: 'race-old', campaignId: campaign.id, entities: {}, paths: {} },
    }),
    publishCampaignBackupBaseline({
      campaignId: campaign.id, exportId: 'race-new', chainId: 'chain', exportedAt: new Date(),
      snapshotGeneration: 2,
      fingerprints: { version: 1, exportId: 'race-new', campaignId: campaign.id, entities: {}, paths: {} },
    }),
  ]);
  assert.ok(results.some(Boolean));
  assert.equal((await readCampaignBackupBaseline(campaign.id))?.exportId, 'race-new');
});

test('uploaded fingerprints stay a candidate until a successful export publishes', async (t) => {
  const owner = await prisma.user.create({
    data: { email: `candidate-${randomUUID()}@example.test` },
    select: { id: true },
  });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Candidate ${stamp}`, handle: `candidate-${stamp}`, campaignOwnerUserId: owner.id },
  });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'esiana-candidate-'));
  const sidecar = path.join(dir, 'fingerprints.json');
  await fs.writeFile(sidecar, JSON.stringify({
    version: 1,
    exportId: 'uploaded-export',
    chainId: 'uploaded-chain',
    campaignId: campaign.id,
    entities: {},
    paths: {},
  }));
  t.after(async () => {
    await prisma.campaignBackupBaseline.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.delete({ where: { id: owner.id } });
    await fs.rm(dir, { recursive: true, force: true });
  });

  const candidate = await loadCandidateBaseline(sidecar, campaign.id);
  assert.equal(candidate.exportId, 'uploaded-export');
  assert.equal(await readCampaignBackupBaseline(campaign.id), null);

  await assert.rejects(
    () => runCampaignExportJob({ campaignId: campaign.id, handle: campaign.handle, mode: 'incremental' }),
    /baseline/,
  );
  assert.equal(await readCampaignBackupBaseline(campaign.id), null);

  const exported = await runCampaignExportJob({
    campaignId: campaign.id,
    handle: campaign.handle,
    mode: 'incremental',
    baselinePath: sidecar,
  });
  try {
    const stored = await readCampaignBackupBaseline(campaign.id);
    assert.equal(stored?.exportId, exported.exportId);
  } finally {
    await Promise.all(exported.filesWritten.map((filePath) => fs.unlink(filePath).catch(() => {})));
  }
});

test('baseline publication rejects a stale generation when no baseline exists', async (t) => {
  const owner = await prisma.user.create({
    data: { email: `baseline-stale-${randomUUID()}@example.test` },
    select: { id: true },
  });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: {
      name: `Baseline stale ${stamp}`,
      handle: `baseline-stale-${stamp}`,
      campaignOwnerUserId: owner.id,
      backupSnapshotGeneration: 2,
    },
  });
  t.after(async () => {
    await prisma.campaignBackupBaseline.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.delete({ where: { id: owner.id } });
  });

  const published = await publishCampaignBackupBaseline({
    campaignId: campaign.id,
    exportId: 'stale-export',
    chainId: 'stale-chain',
    exportedAt: new Date(),
    snapshotGeneration: 1,
    fingerprints: {
      version: 1,
      exportId: 'stale-export',
      campaignId: campaign.id,
      entities: {},
      paths: {},
    },
  });
  assert.equal(published, false);
  assert.equal(await readCampaignBackupBaseline(campaign.id), null);
});

test('uploaded sidecars require lineage unless they match the stored baseline', async (t) => {
  const owner = await prisma.user.create({
    data: { email: `baseline-lineage-${randomUUID()}@example.test` },
    select: { id: true },
  });
  const stamp = randomUUID().slice(0, 8);
  const campaign = await prisma.campaign.create({
    data: { name: `Baseline lineage ${stamp}`, handle: `baseline-lineage-${stamp}`, campaignOwnerUserId: owner.id },
  });
  t.after(async () => {
    await prisma.campaignBackupBaseline.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.delete({ where: { id: owner.id } });
  });

  await assert.rejects(
    () => resolveIncrementalBaseline(campaign.id, {
      version: 1, exportId: 'uploaded-export', campaignId: campaign.id, entities: {}, paths: {},
    }),
    /lineage metadata/,
  );

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: { backupSnapshotGeneration: 1 },
  });
  await publishCampaignBackupBaseline({
    campaignId: campaign.id,
    exportId: 'stored-export',
    chainId: 'stored-chain',
    exportedAt: new Date(),
    snapshotGeneration: 1,
    fingerprints: {
      version: 1, exportId: 'stored-export', campaignId: campaign.id, entities: { stored: 'hash' }, paths: {},
    },
  });
  const resolved = await resolveIncrementalBaseline(campaign.id, {
    version: 1, exportId: 'stored-export', campaignId: campaign.id, entities: {}, paths: {},
  });
  assert.equal(resolved.parentExportId, 'stored-export');
  assert.equal(resolved.chainId, 'stored-chain');
  assert.deepEqual(resolved.fingerprints.entities, { stored: 'hash' });
});
