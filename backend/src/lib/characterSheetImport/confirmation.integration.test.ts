import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { rm } from 'node:fs/promises';

if (!process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL) {
  test('character sheet confirmation integration (set CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL)', { skip: 'requires an isolated migrated test database' }, () => {});
} else {
  process.env.DATABASE_PROVIDER = process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL.startsWith('file:') ? 'sqlite' : 'postgresql';
  process.env.DATABASE_URL = process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL;
  process.env.NODE_ENV = 'test';
  const testUploadsDir = path.join(os.tmpdir(), `esiana-character-import-${randomUUID()}`);
  process.env.UPLOADS_DIR = testUploadsDir;

  const [{ prisma }, { buildCampaignContext }, { createWikiPage }] = await Promise.all([
    import('../prisma.js'), import('../campaignScopeContext.js'), import('../../controllers/wikiController.js'),
  ]);
  const { CampaignCapabilities } = await import('../../../../shared/campaignPolicy/capabilities.js');
  const [{ bootstrapStorageRegistry, initializeActiveStorageProvider }, { deleteCampaignAssetFiles }, sharpModule] = await Promise.all([
    import('../storage/storageRegistry.js'), import('../assetFiles.js'), import('sharp'),
  ]);

  function mockResponse() {
    const response: { statusCode: number; body?: any; status(code: number): any; json(body: unknown): any } = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    return response;
  }

  function request(context: any, userId: string, parentId: string, key: string, body: Record<string, unknown>) {
    return { campaign: context, user: { id: userId }, body: { parentId, visibility: 'Party', blocks: [], metadata: {}, ...body }, params: {}, query: {}, get: (name: string) => name.toLowerCase() === 'idempotency-key' ? key : undefined } as any;
  }

  test('confirmation is permission checked, idempotent, and rejects key reuse with changed content', async (t) => {
    const suffix = randomUUID();
    const owner = await prisma.user.create({ data: { email: `sheet-import-${suffix}@example.test`, passwordHash: 'test' } });
    const campaign = await prisma.campaign.create({ data: { name: 'Sheet import test', handle: `sheet-import-${suffix}`, campaignOwnerUserId: owner.id } });
    bootstrapStorageRegistry(); initializeActiveStorageProvider();
    const gm = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: owner.id, membershipRole: 'GAMEMASTER', partyId: null });
    const root = await prisma.wikiPage.create({ data: { campaignId: campaign.id, title: 'Characters', visibility: 'Party', workspace: 'CHARACTERS', metadata: { systemCategoryKey: 'characters' } } });
    t.after(async () => { await deleteCampaignAssetFiles(campaign.id); await prisma.campaign.delete({ where: { id: campaign.id } }); await prisma.user.delete({ where: { id: owner.id } }); await rm(testUploadsDir, { recursive: true, force: true }); });

    const key = `sheet-${suffix}`;
    const body = { title: 'Liora Vale', characterSheetImport: { mechanics: [{ key: 'armor-class', label: 'Armor Class', value: '14' }] } };
    const first = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, key, body), first as any);
    assert.equal(first.statusCode, 201, JSON.stringify(first.body));
    const originalId = first.body.page.id;
    assert.equal(await prisma.characterField.count({ where: { campaignId: campaign.id, characterPageId: originalId } }), 1);

    const concurrentKey = `concurrent-${suffix}`;
    const concurrentBody = { title: 'Concurrent import', characterSheetImport: { mechanics: [] } };
    const firstConcurrent = mockResponse(), secondConcurrent = mockResponse();
    await Promise.all([
      createWikiPage(request(gm, owner.id, root.id, concurrentKey, concurrentBody), firstConcurrent as any),
      createWikiPage(request(gm, owner.id, root.id, concurrentKey, concurrentBody), secondConcurrent as any),
    ]);
    assert.ok([firstConcurrent.statusCode, secondConcurrent.statusCode].every((code) => code === 200 || code === 201));
    assert.equal(firstConcurrent.body.page.id, secondConcurrent.body.page.id);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Concurrent import' } }), 1);

    const differentHashKey = `different-hash-${suffix}`;
    const differentHashResponses = [mockResponse(), mockResponse()];
    await Promise.all([
      createWikiPage(request(gm, owner.id, root.id, differentHashKey, { title: 'One concurrent choice', characterSheetImport: { mechanics: [] } }), differentHashResponses[0] as any),
      createWikiPage(request(gm, owner.id, root.id, differentHashKey, { title: 'Other concurrent choice', characterSheetImport: { mechanics: [] } }), differentHashResponses[1] as any),
    ]);
    assert.deepEqual(differentHashResponses.map((response) => response.statusCode).sort(), [201, 409]);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: { in: ['One concurrent choice', 'Other concurrent choice'] } } }), 1);

    const retry = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, key, body), retry as any);
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.body.page.id, originalId);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Liora Vale' } }), 1);
    assert.equal(await prisma.characterField.count({ where: { campaignId: campaign.id, characterPageId: originalId } }), 1);

    const participantUser = await prisma.user.create({ data: { email: `sheet-participant-${suffix}@example.test`, passwordHash: 'test' } });
    await prisma.campaignMember.create({ data: { campaignId: campaign.id, userId: participantUser.id, role: 'PARTICIPANT' } });
    const participant = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: participantUser.id, membershipRole: 'PARTICIPANT', partyId: null });
    const restrictedId = `restricted-${suffix}`;
    const restrictedCreate = mockResponse();
    await createWikiPage(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), restrictedCreate as any);
    assert.equal(restrictedCreate.statusCode, 201, JSON.stringify(restrictedCreate.body));
    await prisma.wikiPage.update({ where: { id: restrictedCreate.body.page.id }, data: { visibility: 'DM_Only' } });
    const deniedReceipt = mockResponse();
    await createWikiPage(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), deniedReceipt as any);
    assert.equal(deniedReceipt.statusCode, 403);
    await prisma.user.delete({ where: { id: participantUser.id } });

    const conflict = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, key, { ...body, title: 'Different character' }), conflict as any);
    assert.equal(conflict.statusCode, 409);

    const invalidCharacter = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, `invalid-${suffix}`, { title: ' ', characterSheetImport: { mechanics: [] } }), invalidCharacter as any);
    assert.equal(invalidCharacter.statusCode, 400);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: '' } }), 0);

    await assert.rejects(createWikiPage(request(gm, owner.id, root.id, `bad-art-${suffix}`, {
      title: 'Artwork failure', characterSheetImport: { mechanics: [] }, artworkDataUrl: 'data:image/jpeg;base64,bm90LWEtanBlZw==',
    }), mockResponse() as any));
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Artwork failure' } }), 0);

    const portrait = await sharpModule.default({ create: { width: 32, height: 32, channels: 3, background: { r: 112, g: 82, b: 149 } } }).png().toBuffer();
    const artworkDataUrl = `data:image/png;base64,${portrait.toString('base64')}`;
    const artworkBody = { title: 'Portrait import', characterSheetImport: { mechanics: [] }, artworkDataUrl };
    const artworkKey = `portrait-${suffix}`;
    const artworkResult = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, artworkKey, artworkBody), artworkResult as any);
    assert.equal(artworkResult.statusCode, 201, JSON.stringify(artworkResult.body));
    const featuredAssetId = artworkResult.body.page.featuredImageId;
    assert.ok(featuredAssetId);
    assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: featuredAssetId } })).uploadedByUserId, owner.id);
    const assetCount = await prisma.asset.count({ where: { campaignId: campaign.id } });
    const artworkRetry = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, artworkKey, artworkBody), artworkRetry as any);
    assert.equal(artworkRetry.statusCode, 200);
    assert.equal(artworkRetry.body.page.featuredImageId, featuredAssetId);
    assert.equal(await prisma.asset.count({ where: { campaignId: campaign.id } }), assetCount);

    const denied = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: 'revoked-player', membershipRole: 'PARTICIPANT', partyId: null, roleCapabilityOverrides: [{ role: 'PARTICIPANT', capability: CampaignCapabilities.PAGE_CREATE, effect: 'DENY' }] });
    const permissionChanged = mockResponse();
    await createWikiPage(request(denied, 'revoked-player', root.id, `revoked-${suffix}`, { title: 'Previewed before access changed', characterSheetImport: { mechanics: [] } }), permissionChanged as any);
    assert.equal(permissionChanged.statusCode, 403);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Previewed before access changed' } }), 0);

    const foreign = await prisma.campaign.create({ data: { name: 'Other campaign', handle: `other-${suffix}`, campaignOwnerUserId: owner.id } });
    t.after(async () => { await prisma.campaign.delete({ where: { id: foreign.id } }); });
    const foreignContext = await buildCampaignContext({ campaignId: foreign.id, campaignHandle: foreign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: owner.id, membershipRole: 'GAMEMASTER', partyId: null });
    const crossCampaign = mockResponse();
    await createWikiPage(request(foreignContext, owner.id, root.id, `foreign-${suffix}`, { title: 'Cross campaign', characterSheetImport: { mechanics: [] } }), crossCampaign as any);
    assert.equal(crossCampaign.statusCode, 404);
  });
}
