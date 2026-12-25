import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { readdir, rm, stat } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';

if (!process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL) {
  test('character sheet confirmation integration (set CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL)', { skip: 'requires an isolated migrated test database' }, () => {});
} else {
  const testDatabaseProvider = process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL.startsWith('file:') ? 'sqlite' : 'postgresql';
  process.env.DATABASE_PROVIDER = testDatabaseProvider;
  process.env.DATABASE_URL = process.env.CHARACTER_SHEET_IMPORT_TEST_DATABASE_URL;
  process.env.NODE_ENV = 'test';
  const testUploadsDir = path.join(os.tmpdir(), `esiana-character-import-${randomUUID()}`);
  process.env.UPLOADS_DIR = testUploadsDir;

  const [{ prisma }, { buildCampaignContext, invalidateCampaignCapabilityOverrideCache }, { createWikiPage, confirmCharacterSheetImport }, { exportCharacterSheet }, { characterFieldRollbackTriggerStatements }] = await Promise.all([
    import('../prisma.js'), import('../campaignScopeContext.js'), import('../../controllers/wikiController.js'), import('../../controllers/characterSheetExportController.js'),
    import('./rollbackTrigger.js'),
  ]);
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

  async function storageSnapshot(root: string): Promise<string[]> {
    async function visit(directory: string): Promise<string[]> {
      let entries;
      try { entries = await readdir(directory); } catch { return []; }
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(directory, entry);
        const info = await stat(full);
        if (info.isDirectory()) files.push(...await visit(full));
        else files.push(path.relative(root, full).replaceAll('\\', '/'));
      }
      return files.sort();
    }
    return visit(root);
  }

  test('confirmation is permission checked, idempotent, and rejects key reuse with changed content', async (t) => {
    const suffix = randomUUID();
    const owner = await prisma.user.create({ data: { email: `sheet-import-${suffix}@example.test`, passwordHash: 'test' } });
    const campaign = await prisma.campaign.create({ data: { name: 'Sheet import test', handle: `sheet-import-${suffix}`, campaignOwnerUserId: owner.id } });
    bootstrapStorageRegistry(); initializeActiveStorageProvider();
    const gm = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: owner.id, membershipRole: 'GAMEMASTER', partyId: null });
    const root = await prisma.wikiPage.create({ data: { campaignId: campaign.id, title: 'Characters', visibility: 'Party', workspace: 'CHARACTERS', metadata: { systemCategoryKey: 'characters' } } });
    t.after(async () => { await deleteCampaignAssetFiles(campaign.id); await prisma.campaign.deleteMany({ where: { campaignOwnerUserId: owner.id } }); await prisma.user.delete({ where: { id: owner.id } }); await rm(testUploadsDir, { recursive: true, force: true }); });

    const missingMarker = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, `missing-marker-${suffix}`, { title: 'No marker' }), missingMarker as any);
    assert.equal(missingMarker.statusCode, 400);
    const ordinaryMarker = mockResponse();
    await createWikiPage(request(gm, owner.id, root.id, `ordinary-marker-${suffix}`, { title: 'Ordinary marker', characterSheetImport: { mechanics: [] } }), ordinaryMarker as any);
    assert.equal(ordinaryMarker.statusCode, 400);
    const missingKey = mockResponse();
    const missingKeyRequest = request(gm, owner.id, root.id, `missing-key-${suffix}`, { title: 'No key', characterSheetImport: { mechanics: [] } });
    missingKeyRequest.get = () => undefined;
    await confirmCharacterSheetImport(missingKeyRequest, missingKey as any);
    assert.equal(missingKey.statusCode, 400);
    const nonCharacterParent = await prisma.wikiPage.create({ data: { campaignId: campaign.id, title: 'Places', visibility: 'Party', workspace: 'DEFAULT', metadata: {} } });
    const incorrectCategory = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, nonCharacterParent.id, `wrong-category-${suffix}`, { title: 'Wrong category', characterSheetImport: { mechanics: [] } }), incorrectCategory as any);
    assert.equal(incorrectCategory.statusCode, 400);

    const key = `sheet-${suffix}`;
    const body = { title: 'Liora Vale', characterSheetImport: { mechanics: [{ key: 'armor-class', label: 'Armor Class', value: '14' }] } };
    const first = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, key, body), first as any);
    assert.equal(first.statusCode, 201, JSON.stringify(first.body));
    const originalId = first.body.page.id;
    assert.equal(await prisma.characterField.count({ where: { campaignId: campaign.id, characterPageId: originalId } }), 1);

    const concurrentKey = `concurrent-${suffix}`;
    const concurrentBody = { title: 'Concurrent import', characterSheetImport: { mechanics: [] } };
    const firstConcurrent = mockResponse(), secondConcurrent = mockResponse();
    await Promise.all([
      confirmCharacterSheetImport(request(gm, owner.id, root.id, concurrentKey, concurrentBody), firstConcurrent as any),
      confirmCharacterSheetImport(request(gm, owner.id, root.id, concurrentKey, concurrentBody), secondConcurrent as any),
    ]);
    assert.ok([firstConcurrent.statusCode, secondConcurrent.statusCode].every((code) => code === 200 || code === 201));
    assert.equal(firstConcurrent.body.page.id, secondConcurrent.body.page.id);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Concurrent import' } }), 1);

    const differentHashKey = `different-hash-${suffix}`;
    const differentHashResponses = [mockResponse(), mockResponse()];
    await Promise.all([
      confirmCharacterSheetImport(request(gm, owner.id, root.id, differentHashKey, { title: 'One concurrent choice', characterSheetImport: { mechanics: [] } }), differentHashResponses[0] as any),
      confirmCharacterSheetImport(request(gm, owner.id, root.id, differentHashKey, { title: 'Other concurrent choice', characterSheetImport: { mechanics: [] } }), differentHashResponses[1] as any),
    ]);
    assert.deepEqual(differentHashResponses.map((response) => response.statusCode).sort(), [201, 409]);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: { in: ['One concurrent choice', 'Other concurrent choice'] } } }), 1);

    const retry = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, key, body), retry as any);
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.body.page.id, originalId);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Liora Vale' } }), 1);
    assert.equal(await prisma.characterField.count({ where: { campaignId: campaign.id, characterPageId: originalId } }), 1);

    const participantUser = await prisma.user.create({ data: { email: `sheet-participant-${suffix}@example.test`, passwordHash: 'test' } });
    t.after(async () => { await prisma.user.delete({ where: { id: participantUser.id } }); });
    await prisma.campaignMember.create({ data: { campaignId: campaign.id, userId: participantUser.id, role: 'PARTICIPANT' } });
    const participant = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: participantUser.id, membershipRole: 'PARTICIPANT', partyId: null });

    await prisma.campaignRoleCapabilityOverride.create({ data: { campaignId: campaign.id, role: 'PARTICIPANT', capability: 'assets.upload', effect: 'REVOKE' } });
    invalidateCampaignCapabilityOverrideCache(campaign.id);
    const noUploadParticipant = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: participantUser.id, membershipRole: 'PARTICIPANT', partyId: null });
    const selectedPortraitDenied = mockResponse();
    await confirmCharacterSheetImport(request(noUploadParticipant, participantUser.id, root.id, `no-upload-${suffix}`, { title: 'Portrait denied', characterSheetImport: { mechanics: [] }, artworkDataUrl: 'data:image/png;base64,AA==' }), selectedPortraitDenied as any);
    assert.equal(selectedPortraitDenied.statusCode, 403);
    const artworkOptional = mockResponse();
    await confirmCharacterSheetImport(request(noUploadParticipant, participantUser.id, root.id, `no-upload-no-art-${suffix}`, { title: 'No portrait required', characterSheetImport: { mechanics: [] } }), artworkOptional as any);
    assert.equal(artworkOptional.statusCode, 201, JSON.stringify(artworkOptional.body));

    const replayDisclosureKey = `replay-disclosure-${suffix}`;
    const replayDisclosureBody = { title: 'Replay disclosure character', characterSheetImport: { mechanics: [] }, blocks: [{ id: 'restricted-prose', type: 'text-biography', visibility: 'Party', content: { markdown: 'This replay must redact the hidden prose.' } }] };
    const replayDisclosureCreate = mockResponse();
    await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, replayDisclosureKey, replayDisclosureBody), replayDisclosureCreate as any);
    assert.equal(replayDisclosureCreate.statusCode, 201);
    await prisma.contentPresenceState.create({ data: { campaignId: campaign.id, entityType: 'wiki_block', entityId: replayDisclosureCreate.body.page.id, subEntityId: 'restricted-prose', state: 'HIDDEN' } });
    const replayDisclosure = mockResponse();
    await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, replayDisclosureKey, replayDisclosureBody), replayDisclosure as any);
    assert.equal(replayDisclosure.statusCode, 200);
    assert.deepEqual(replayDisclosure.body.page.blocks[0].content, { redacted: true, message: 'This section has not been revealed yet.' });
    assert.ok(!JSON.stringify(replayDisclosure.body).includes('This replay must redact'));

    const setting = await prisma.systemSetting.findUnique({ where: { id: 'GLOBAL_CONFIG' } });
    const originalUploadLimit = setting?.maxUploadSizeMb ?? 10;
    await prisma.systemSetting.upsert({ where: { id: 'GLOBAL_CONFIG' }, create: { id: 'GLOBAL_CONFIG', maxUploadSizeMb: 1 }, update: { maxUploadSizeMb: 1 } });
    try {
      const raw = randomBytes(1024 * 1024 * 2);
      const largePortrait = await sharpModule.default(raw.subarray(0, 1024 * 682 * 3), { raw: { width: 1024, height: 682, channels: 3 } }).png().toBuffer();
      assert.ok(largePortrait.length > 1024 * 1024 && largePortrait.length < 4 * 1024 * 1024);
      const sizeDenied = mockResponse();
      await confirmCharacterSheetImport(request(gm, owner.id, root.id, `small-instance-limit-${suffix}`, { title: 'Over instance cap', characterSheetImport: { mechanics: [] }, artworkDataUrl: `data:image/png;base64,${largePortrait.toString('base64')}` }), sizeDenied as any);
      assert.equal(sizeDenied.statusCode, 413);
    } finally {
      if (setting) await prisma.systemSetting.update({ where: { id: 'GLOBAL_CONFIG' }, data: { maxUploadSizeMb: originalUploadLimit } });
      else await prisma.systemSetting.deleteMany({ where: { id: 'GLOBAL_CONFIG' } });
    }

    const narrativePage = await prisma.wikiPage.create({ data: {
      campaignId: campaign.id, parentId: root.id, title: 'Narrative visibility fixture', workspace: 'CHARACTERS',
      visibility: 'Party', metadata: { entityCategory: 'characters' },
      blocks: [
        { id: 'visible-biography', type: 'text-biography', visibility: 'Party', content: { markdown: 'Visible biography paragraph.' } },
        { id: 'unrevealed-block', type: 'text-tiptap', visibility: 'Party', content: { markdown: 'Hidden until revealed.' } },
        { id: 'dm-only-block', type: 'text-tiptap', visibility: 'DM_Only', content: { markdown: 'Restricted GM notes.' } },
        { id: 'private-block', type: 'text-tiptap', isPrivate: true, content: { markdown: 'Private narrative details.' } },
      ] as any,
    } });
    await prisma.characterField.create({ data: { campaignId: campaign.id, characterPageId: narrativePage.id, fieldKey: 'private-field', origin: 'CUSTOM', label: 'Private field', fieldType: 'STRING', value: 'Supplementary character detail', capabilities: { readable: true, writable: true, deletable: true } } });
    await prisma.contentPresenceState.create({ data: { campaignId: campaign.id, entityType: 'wiki_block', entityId: narrativePage.id, subEntityId: 'unrevealed-block', state: 'HIDDEN' } });
    async function exportFor(context: any, userId: string) {
      const response: { statusCode: number; body?: unknown; headers: Record<string, string>; status(code: number): any; json(value: unknown): any; setHeader(name: string, value: string): void; send(value: Buffer): void } = {
        statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; },
        setHeader(name, value) { this.headers[name] = value; }, send(value) { this.body = value; },
      };
      const req = { ...request(context, userId, root.id, 'narrative-export', {}), params: { pageId: narrativePage.id }, query: { includeCustomFields: 'true' }, method: 'GET' };
      await exportCharacterSheet(req as any, response as any);
      assert.equal(response.statusCode, 200);
      return PDFDocument.load(response.body as Buffer);
    }
    const participantPdf = await exportFor(participant, participantUser.id);
    assert.equal(participantPdf.getPages().length, 2);
    assert.equal(participantPdf.getForm().getTextField('character_description').getText(), 'Visible biography paragraph.');
    assert.equal(participantPdf.getForm().getTextField('character_backstory').getText(), undefined);
    const pageReveal = await prisma.contentPresenceState.create({ data: { campaignId: campaign.id, entityType: 'wiki_page', entityId: narrativePage.id, state: 'HIDDEN' } });
    const hiddenPagePdf = await exportFor(participant, participantUser.id);
    assert.equal(hiddenPagePdf.getPages().length, 1);
    assert.equal(hiddenPagePdf.getForm().getTextField('character_description').getText(), undefined);
    assert.equal(hiddenPagePdf.getForm().getTextField('character_backstory').getText(), undefined);
    await prisma.contentPresenceState.update({ where: { id: pageReveal.id }, data: { state: 'DRAFT' } });
    const scheduledPagePdf = await exportFor(participant, participantUser.id);
    assert.equal(scheduledPagePdf.getPages().length, 1);
    assert.equal(scheduledPagePdf.getForm().getTextField('character_description').getText(), undefined);
    assert.equal(scheduledPagePdf.getForm().getTextField('character_backstory').getText(), undefined);
    const gmPdf = await exportFor(gm, owner.id);
    assert.equal(gmPdf.getPages().length, 2);
    assert.equal(gmPdf.getForm().getTextField('character_backstory').getText(), 'Hidden until revealed.\n\nRestricted GM notes.\n\nPrivate narrative details.');

    const restrictedId = `restricted-${suffix}`;
    const restrictedCreate = mockResponse();
    await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), restrictedCreate as any);
    assert.equal(restrictedCreate.statusCode, 201, JSON.stringify(restrictedCreate.body));
    await prisma.wikiPage.update({ where: { id: restrictedCreate.body.page.id }, data: { visibility: 'DM_Only' } });
    const deniedReceipt = mockResponse();
    await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), deniedReceipt as any);
    assert.equal(deniedReceipt.statusCode, 403);

    // Force the transaction-local recovery after the initial receipt lookup misses.
    const receiptDelegate = prisma.assetOperationIdempotency as any;
    const originalReceiptFind = receiptDelegate.findUnique;
    let initialLookupCount = 0;
    receiptDelegate.findUnique = function (args: any) {
      if (args?.where?.campaignId_userId_operation_key?.key === restrictedId && initialLookupCount++ === 0) return Promise.resolve(null);
      return originalReceiptFind.call(this, args);
    };
    try {
      const transactionRecovery = mockResponse();
      await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), transactionRecovery as any);
      assert.equal(transactionRecovery.statusCode, 403);
    } finally { receiptDelegate.findUnique = originalReceiptFind; }

    // Force the unique-conflict recovery: both the precheck and transaction miss,
    // receipt insertion then conflicts, and the catch path must still honor visibility.
    const originalTransaction = (prisma as any).$transaction;
    let recoveryLookupCount = 0;
    receiptDelegate.findUnique = function (args: any) {
      if (args?.where?.campaignId_userId_operation_key?.key === restrictedId && recoveryLookupCount++ === 0) return Promise.resolve(null);
      return originalReceiptFind.call(this, args);
    };
    (prisma as any).$transaction = function (operation: any, options: any) {
      if (typeof operation !== 'function') return originalTransaction.call(this, operation, options);
      return originalTransaction.call(this, (tx: any) => operation(new Proxy(tx, { get(target, property) {
        if (property !== 'assetOperationIdempotency') return Reflect.get(target, property, target);
        return new Proxy(target.assetOperationIdempotency, { get(delegate, method) {
          if (method === 'findUnique') return async () => null;
          const value = Reflect.get(delegate, method, delegate);
          return typeof value === 'function' ? value.bind(delegate) : value;
        } });
      } })), options);
    };
    try {
      const uniqueRecovery = mockResponse();
      await confirmCharacterSheetImport(request(participant, participantUser.id, root.id, restrictedId, { title: 'Restricted receipt recovery', characterSheetImport: { mechanics: [] } }), uniqueRecovery as any);
      assert.equal(uniqueRecovery.statusCode, 403);
    } finally {
      (prisma as any).$transaction = originalTransaction;
      receiptDelegate.findUnique = originalReceiptFind;
    }

    const conflict = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, key, { ...body, title: 'Different character' }), conflict as any);
    assert.equal(conflict.statusCode, 409);

    const staleKey = `missing-page-${suffix}`;
    const staleBody = { title: 'Deleted receipt target', characterSheetImport: { mechanics: [] } };
    const staleCreate = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, staleKey, staleBody), staleCreate as any);
    assert.equal(staleCreate.statusCode, 201);
    await prisma.wikiPage.delete({ where: { id: staleCreate.body.page.id } });
    const staleRetry = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, staleKey, staleBody), staleRetry as any);
    assert.equal(staleRetry.statusCode, 410);
    assert.equal(await prisma.assetOperationIdempotency.count({ where: { campaignId: campaign.id, userId: owner.id, operation: 'character_sheet_import.create', key: staleKey } }), 1);

    const invalidCharacter = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, `invalid-${suffix}`, { title: ' ', characterSheetImport: { mechanics: [] } }), invalidCharacter as any);
    assert.equal(invalidCharacter.statusCode, 400);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: '' } }), 0);

    const assetsBeforeInvalidPortrait = await prisma.asset.count({ where: { campaignId: campaign.id } });
    const invalidPortrait = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, `bad-art-${suffix}`, {
      title: 'Artwork failure', characterSheetImport: { mechanics: [] }, artworkDataUrl: 'data:image/jpeg;base64,bm90LWEtanBlZw==',
    }), invalidPortrait as any);
    assert.equal(invalidPortrait.statusCode, 400);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Artwork failure' } }), 0);
    assert.equal(await prisma.asset.count({ where: { campaignId: campaign.id } }), assetsBeforeInvalidPortrait);

    const portrait = await sharpModule.default({ create: { width: 32, height: 32, channels: 3, background: { r: 112, g: 82, b: 149 } } }).png().toBuffer();
    const artworkDataUrl = `data:image/png;base64,${portrait.toString('base64')}`;
    const artworkBody = { title: 'Portrait import', characterSheetImport: { mechanics: [] }, artworkDataUrl };
    const artworkKey = `portrait-${suffix}`;
    const artworkResult = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, artworkKey, artworkBody), artworkResult as any);
    assert.equal(artworkResult.statusCode, 201, JSON.stringify(artworkResult.body));
    const featuredAssetId = artworkResult.body.page.featuredImageId;
    assert.ok(featuredAssetId);
    assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: featuredAssetId } })).uploadedByUserId, owner.id);
    const assetCount = await prisma.asset.count({ where: { campaignId: campaign.id } });
    const artworkRetry = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, artworkKey, artworkBody), artworkRetry as any);
    assert.equal(artworkRetry.statusCode, 200);
    assert.equal(artworkRetry.body.page.featuredImageId, featuredAssetId);
    assert.equal(await prisma.asset.count({ where: { campaignId: campaign.id } }), assetCount);

    const interruptedKey = `sync-interrupt-${suffix}`;
    const interruptedBody = { title: 'Recoverable sync import', characterSheetImport: { mechanics: [] }, blocks: [{ type: 'text-tiptap', content: { markdown: 'A recoverable narrative.' } }] };
    const searchDelegate = prisma.searchIndexDocument as any;
    const originalSearchUpsert = searchDelegate.upsert;
    let failSearchOnce = true;
    searchDelegate.upsert = function (...args: any[]) {
      if (failSearchOnce) { failSearchOnce = false; return Promise.reject(new Error('injected post-commit search failure')); }
      return originalSearchUpsert.apply(this, args);
    };
    let interruptedPageId: string | undefined;
    try {
      const interrupted = mockResponse();
      await confirmCharacterSheetImport(request(gm, owner.id, root.id, interruptedKey, interruptedBody), interrupted as any);
      assert.equal(interrupted.statusCode, 503);
      const receipt = await prisma.assetOperationIdempotency.findUniqueOrThrow({ where: { campaignId_userId_operation_key: { campaignId: campaign.id, userId: owner.id, operation: 'character_sheet_import.create', key: interruptedKey } } });
      interruptedPageId = receipt.resourceId;
      assert.ok(await prisma.wikiPage.findUnique({ where: { id: interruptedPageId } }));
      const recovered = mockResponse();
      await confirmCharacterSheetImport(request(gm, owner.id, root.id, interruptedKey, interruptedBody), recovered as any);
      assert.equal(recovered.statusCode, 200);
      assert.equal(recovered.body.page.id, interruptedPageId);
      assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Recoverable sync import' } }), 1);
      assert.ok(await prisma.searchIndexDocument.findFirst({ where: { campaignId: campaign.id, sourceId: interruptedPageId } }));
    } finally { searchDelegate.upsert = originalSearchUpsert; }

    const fieldTrigger = `codex_fail_character_field_${suffix.replaceAll('-', '_')}`;
    const triggerSql = characterFieldRollbackTriggerStatements(testDatabaseProvider, fieldTrigger);
    const filesBeforeRollback = await storageSnapshot(testUploadsDir);
    try {
      for (const statement of triggerSql.create) await prisma.$executeRawUnsafe(statement);
      await assert.rejects(confirmCharacterSheetImport(request(gm, owner.id, root.id, `field-rollback-${suffix}`, {
        title: 'Portrait and field rollback', artworkDataUrl,
        characterSheetImport: { mechanics: [{ key: 'armor-class', label: 'Armor Class', value: '14' }] },
      }), mockResponse() as any));
      assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Portrait and field rollback' } }), 0);
      assert.equal(await prisma.asset.count({ where: { campaignId: campaign.id } }), assetCount);
      assert.deepEqual(await storageSnapshot(testUploadsDir), filesBeforeRollback);
    } finally {
      for (const statement of triggerSql.drop) await prisma.$executeRawUnsafe(statement);
    }

    const inlinePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL6aQAAAABJRU5ErkJggg==';
    const inlineKey = `inline-${suffix}`;
    const inlineBody = { title: 'Inline image import', blocks: [{ type: 'text-tiptap', content: { markdown: `![portrait](data:image/png;base64,${inlinePng})` } }], characterSheetImport: { mechanics: [] } };
    const inlineCreate = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, inlineKey, inlineBody), inlineCreate as any);
    assert.equal(inlineCreate.statusCode, 201, JSON.stringify(inlineCreate.body));
    const inlineAssetCount = await prisma.asset.count({ where: { campaignId: campaign.id } });
    const inlineReplay = mockResponse();
    await confirmCharacterSheetImport(request(gm, owner.id, root.id, inlineKey, inlineBody), inlineReplay as any);
    assert.equal(inlineReplay.statusCode, 200);
    assert.equal(inlineReplay.body.page.id, inlineCreate.body.page.id);
    assert.equal(await prisma.asset.count({ where: { campaignId: campaign.id } }), inlineAssetCount);

    await prisma.campaignMember.update({ where: { userId_campaignId: { campaignId: campaign.id, userId: participantUser.id } }, data: { role: 'OBSERVER' } });
    const denied = await buildCampaignContext({ campaignId: campaign.id, campaignHandle: campaign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: participantUser.id, membershipRole: 'OBSERVER', partyId: null });
    const permissionChanged = mockResponse();
    await confirmCharacterSheetImport(request(denied, participantUser.id, root.id, `revoked-${suffix}`, { title: 'Previewed before access changed', characterSheetImport: { mechanics: [] } }), permissionChanged as any);
    assert.equal(permissionChanged.statusCode, 403);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId: campaign.id, title: 'Previewed before access changed' } }), 0);

    const foreign = await prisma.campaign.create({ data: { name: 'Other campaign', handle: `other-${suffix}`, campaignOwnerUserId: owner.id } });
    const foreignContext = await buildCampaignContext({ campaignId: foreign.id, campaignHandle: foreign.handle, campaignOwnerUserId: owner.id, discoverability: 'PRIVATE', allowPlayerChronologyManagement: false, userId: owner.id, membershipRole: 'GAMEMASTER', partyId: null });
    const crossCampaign = mockResponse();
    await confirmCharacterSheetImport(request(foreignContext, owner.id, root.id, `foreign-${suffix}`, { title: 'Cross campaign', characterSheetImport: { mechanics: [] } }), crossCampaign as any);
    assert.equal(crossCampaign.statusCode, 404);
  });
}
