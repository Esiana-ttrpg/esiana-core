import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import { prisma } from './prisma.js';
import { hashApiToken } from './apiToken.js';
import { defaultJsonBody } from '../middleware/jsonBody.js';
import { campaignScopedRouter } from '../routes/campaignScoped.js';
import { CampaignMemberRoles } from '../types/domain.js';

test('unauthorized members cannot export, upload, inspect, or restore backups', async (t) => {
  const stamp = randomUUID().slice(0, 8);
  const owner = await prisma.user.create({ data: { email: `backup-owner-${stamp}@example.invalid` } });
  const player = await prisma.user.create({ data: { email: `backup-player-${stamp}@example.invalid` } });
  const campaign = await prisma.campaign.create({
    data: {
      name: `Backup Auth ${stamp}`,
      handle: `backup-auth-${stamp}`,
      campaignOwnerUserId: owner.id,
      members: {
        create: [
          { userId: owner.id, role: CampaignMemberRoles.GAMEMASTER },
          { userId: player.id, role: CampaignMemberRoles.PARTICIPANT },
        ],
      },
    },
  });
  const ownerToken = randomUUID();
  const playerToken = randomUUID();
  await prisma.userToken.createMany({
    data: [
      {
        userId: owner.id,
        name: 'Backup owner',
        tokenHash: hashApiToken(ownerToken),
        expiresAt: new Date(Date.now() + 3600000),
        scopes: ['campaign:read', 'campaign:write'],
      },
      {
        userId: player.id,
        name: 'Backup player',
        tokenHash: hashApiToken(playerToken),
        expiresAt: new Date(Date.now() + 3600000),
        scopes: ['campaign:read', 'campaign:write'],
      },
    ],
  });

  const app = express();
  app.use(defaultJsonBody);
  app.use(cookieParser());
  app.use('/api/campaigns/:campaignHandle', campaignScopedRouter);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.userToken.deleteMany({ where: { userId: { in: [owner.id, player.id] } } });
    await prisma.campaignMember.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.delete({ where: { id: campaign.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, player.id] } } });
  });

  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/campaigns/${campaign.handle}`;
  const request = (token: string, path: string, method = 'GET', body?: unknown) => fetch(`${origin}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  assert.equal((await request(playerToken, '/backup')).status, 403);
  assert.equal((await request(playerToken, '/backup/baseline')).status, 403);
  assert.equal((await request(playerToken, '/backup/async', 'POST', {})).status, 403);
  assert.equal((await request(playerToken, '/backup/inspect', 'POST', { uploadIds: ['missing'] })).status, 403);
  assert.equal((await request(playerToken, '/backup/restore', 'POST', { uploadId: 'missing' })).status, 403);
  assert.equal((await request(playerToken, '/asset-uploads', 'POST', {
    purpose: 'campaign_backup',
    name: 'world.zip',
    sizeBytes: '128',
  })).status, 403);

  assert.equal((await request(ownerToken, '/backup/baseline')).status, 200);
});
