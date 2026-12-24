import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

test('campaign tag routes preserve identity, enforce scope, and respect visible associations', async (t) => {
  if (!process.env.TEST_DATABASE_URL) { t.skip('TEST_DATABASE_URL is required'); return; }
  const { env } = await import('../config/env.js');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.DATABASE_PROVIDER = process.env.TEST_DATABASE_URL.startsWith('file:') ? 'sqlite' : 'postgresql';
  const [{ prisma }, { signAuthTokenForUser }, { PLAYER_SESSION_NOTES_TITLE }, domain, { campaignScopedRouter }] = await Promise.all([
    import('../lib/prisma.js'), import('../middleware/auth.js'), import('../lib/seedWiki.js'),
    import('../types/domain.js'), import('./campaignScoped.js'),
  ]);
  const { CampaignMemberRoles, WikiVisibility } = domain;
  const suffix = `${process.pid}-${Date.now()}`;
  const ownerId = `tag-owner-${suffix}`;
  const playerId = `tag-player-${suffix}`;
  const campaignId = `tag-campaign-${suffix}`;
  const secondCampaignId = `tag-campaign-b-${suffix}`;
  const handle = `tag-${suffix}`;
  const secondHandle = `tag-b-${suffix}`;
  const visibleId = `tag-visible-${suffix}`;
  const hiddenId = `tag-hidden-${suffix}`;
  const recoveryId = `tag-recovery-${suffix}`;
  let server: ReturnType<typeof createServer> | undefined;

  try {
    await prisma.user.createMany({ data: [
      { id: ownerId, email: `${ownerId}@example.invalid` },
      { id: playerId, email: `${playerId}@example.invalid` },
    ] });
    for (const [id, campaignHandle] of [[campaignId, handle], [secondCampaignId, secondHandle]]) {
      await prisma.campaign.create({
        data: {
          id, name: 'Tag route regression', handle: campaignHandle, campaignOwnerUserId: ownerId,
          members: { create: [
            { userId: ownerId, role: CampaignMemberRoles.GAMEMASTER },
            ...(id === campaignId ? [{ userId: playerId, role: CampaignMemberRoles.PARTICIPANT }] : []),
          ] },
        },
      });
    }
    await prisma.wikiPage.createMany({ data: [
      { id: visibleId, campaignId, title: 'Visible Tag Page', visibility: WikiVisibility.PUBLIC, blocks: [], metadata: {} },
      { id: hiddenId, campaignId, title: 'Hidden Tag Page', visibility: WikiVisibility.DM_ONLY, blocks: [], metadata: {} },
      { id: recoveryId, campaignId, title: 'Recoverable Page', visibility: WikiVisibility.PUBLIC, blocks: [], metadata: { importMetadata: { tags: ['Recovered Lore'] } } },
    ] });
    await prisma.wikiPage.create({ data: {
      campaignId, title: PLAYER_SESSION_NOTES_TITLE, visibility: WikiVisibility.PARTY, blocks: [], metadata: {},
    } });

    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    const player = await prisma.user.findUniqueOrThrow({ where: { id: playerId } });
    const ownerHeaders = { cookie: `${env.cookieName}=${await signAuthTokenForUser(owner)}`, 'content-type': 'application/json' };
    const playerHeaders = { cookie: `${env.cookieName}=${await signAuthTokenForUser(player)}`, 'content-type': 'application/json' };
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/campaigns/:campaignHandle', campaignScopedRouter);
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/campaigns`;

    const createTag = async (campaignHandle: string, label: string) => {
      const response = await fetch(`${base}/${campaignHandle}/wiki/tags`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ label }) });
      assert.equal(response.status, 201, await response.clone().text());
      return (await response.json() as { tag: { id: string; name: string } }).tag;
    };
    const history = await createTag(handle, 'History');
    const source = await createTag(handle, 'Old Lore');
    const hiddenOnly = await createTag(handle, 'Hidden Thread');
    const disposable = await createTag(handle, 'Disposable');
    const otherCampaignTag = await createTag(secondHandle, 'History');
    await prisma.wikiPage.update({ where: { id: visibleId }, data: { tags: { connect: [{ id: history.id }, { id: source.id }] } } });
    await prisma.wikiPage.update({ where: { id: hiddenId }, data: { tags: { connect: [{ id: source.id }, { id: hiddenOnly.id }] } } });

    const deniedCreate = await fetch(`${base}/${handle}/wiki/tags`, { method: 'POST', headers: playerHeaders, body: JSON.stringify({ label: 'No Permission' }) });
    assert.equal(deniedCreate.status, 403);
    const crossCampaignRename = await fetch(`${base}/${handle}/wiki/tags/${otherCampaignTag.id}`, { method: 'PATCH', headers: ownerHeaders, body: JSON.stringify({ name: 'elsewhere', label: 'Elsewhere' }) });
    assert.equal(crossCampaignRename.status, 404);
    const duplicateRename = await fetch(`${base}/${handle}/wiki/tags/${source.id}`, { method: 'PATCH', headers: ownerHeaders, body: JSON.stringify({ name: 'history', label: 'History' }) });
    assert.equal(duplicateRename.status, 409);

    const rename = await fetch(`${base}/${handle}/wiki/tags/${history.id}`, { method: 'PATCH', headers: ownerHeaders, body: JSON.stringify({ name: 'historical', label: 'Historical' }) });
    assert.equal(rename.status, 200, await rename.clone().text());
    const renamed = (await rename.json() as { tag: { id: string; name: string; icon: string | null } }).tag;
    assert.equal(renamed.id, history.id);
    assert.equal(renamed.name, 'historical');
    assert.equal(renamed.icon, 'lucide:book-open');
    assert.equal(await prisma.wikiPage.count({ where: { id: visibleId, tags: { some: { id: history.id } } } }), 1);

    const merged = await fetch(`${base}/${handle}/wiki/tags/merge`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ targetId: history.id, sourceIds: [source.id] }) });
    assert.equal(merged.status, 200, await merged.text());
    const mergedPages = await prisma.wikiPage.findMany({ where: { campaignId, tags: { some: { id: history.id } } }, select: { id: true } });
    assert.deepEqual(new Set(mergedPages.map((page) => page.id)), new Set([visibleId, hiddenId]));
    assert.equal(await prisma.tag.count({ where: { id: source.id, campaignId } }), 0);

    const visibleHubResponse = await fetch(`${base}/${handle}/wiki/tags-hub?usage=in-use`, { headers: playerHeaders });
    assert.equal(visibleHubResponse.status, 200);
    const visibleHub = await visibleHubResponse.json() as { associationVisibility: string; tags: Array<{ id: string; pageCount: number }> };
    assert.equal(visibleHub.associationVisibility, 'restricted');
    assert.equal(visibleHub.tags.find((tag) => tag.id === history.id)?.pageCount, 1);
    assert.equal(visibleHub.tags.some((tag) => tag.id === hiddenOnly.id), false);
    const noVisibleHub = await fetch(`${base}/${handle}/wiki/tags-hub?usage=no-visible-usage`, { headers: playerHeaders });
    const noVisible = await noVisibleHub.json() as { tags: Array<{ id: string; pageCount: number }> };
    assert.equal(noVisible.tags.find((tag) => tag.id === hiddenOnly.id)?.pageCount, 0);
    const forbiddenUnused = await fetch(`${base}/${handle}/wiki/tags-hub?usage=unused`, { headers: playerHeaders });
    assert.equal(forbiddenUnused.status, 400);

    const deniedDelete = await fetch(`${base}/${handle}/wiki/tags/${history.id}`, { method: 'DELETE', headers: playerHeaders });
    assert.equal(deniedDelete.status, 403);
    const deniedMerge = await fetch(`${base}/${handle}/wiki/tags/merge`, { method: 'POST', headers: playerHeaders, body: JSON.stringify({ targetId: history.id, sourceIds: [hiddenOnly.id] }) });
    assert.equal(deniedMerge.status, 403);
    const playerRecovery = await fetch(`${base}/${handle}/wiki/tags/reconcile/preview`, { method: 'POST', headers: playerHeaders });
    assert.equal(playerRecovery.status, 403);

    const previewResponse = await fetch(`${base}/${handle}/wiki/tags/reconcile/preview`, { method: 'POST', headers: ownerHeaders });
    const preview = await previewResponse.json() as { pages: Array<{ pageId: string; title: string; tags: string[] }> };
    assert.ok(preview.pages.some((page) => page.pageId === recoveryId && page.tags.includes('Recovered Lore')));
    const applyOnce = await fetch(`${base}/${handle}/wiki/tags/reconcile/apply`, { method: 'POST', headers: ownerHeaders });
    assert.equal((await applyOnce.json() as { associationsCreated: number }).associationsCreated, 1);
    const applyTwice = await fetch(`${base}/${handle}/wiki/tags/reconcile/apply`, { method: 'POST', headers: ownerHeaders });
    assert.equal((await applyTwice.json() as { associationsCreated: number }).associationsCreated, 0);

    const deletedBulk = await fetch(`${base}/${handle}/wiki/tags`, { method: 'DELETE', headers: ownerHeaders, body: JSON.stringify({ ids: [disposable.id] }) });
    assert.equal(deletedBulk.status, 200);
    assert.equal(await prisma.wikiPage.count({ where: { campaignId } }), 4);
    assert.equal(await prisma.tag.count({ where: { id: otherCampaignTag.id, campaignId: secondCampaignId } }), 1);

    const searchTags = await fetch(`${base}/${handle}/search?q=${encodeURIComponent('tags: historical')}`, { headers: ownerHeaders });
    const tagSearch = await searchTags.json() as { results: Array<{ type: { key: string }; entityId: string }> };
    assert.ok(tagSearch.results.some((result) => result.type.key === 'tag' && result.entityId === history.id));
    const excludedTagSearch = await fetch(`${base}/${handle}/search?q=${encodeURIComponent('tags:hist -historical')}`, { headers: ownerHeaders });
    const excludedTagResults = await excludedTagSearch.json() as { results: Array<{ type: { key: string } }> };
    assert.equal(excludedTagResults.results.some((result) => result.type.key === 'tag'), false);
    const attributedTagSearch = await fetch(`${base}/${handle}/search?q=${encodeURIComponent('tags:hist from:no-such-member')}`, { headers: ownerHeaders });
    const attributedTagResults = await attributedTagSearch.json() as { results: Array<{ type: { key: string } }> };
    assert.equal(attributedTagResults.results.some((result) => result.type.key === 'tag'), false);
    const datedTagSearch = await fetch(`${base}/${handle}/search?q=${encodeURIComponent('tags:hist after:2026-01-01')}`, { headers: ownerHeaders });
    const datedTagResults = await datedTagSearch.json() as { results: Array<{ type: { key: string } }> };
    assert.equal(datedTagResults.results.some((result) => result.type.key === 'tag'), false);
    const searchAssociated = await fetch(`${base}/${handle}/search?q=${encodeURIComponent('tag: historical')}`, { headers: playerHeaders });
    const associated = await searchAssociated.json() as { results: Array<{ entityId: string }> };
    assert.ok(associated.results.some((result) => result.entityId === visibleId));
    assert.equal(associated.results.some((result) => result.entityId === hiddenId), false);

    const form = new FormData();
    form.append('document', new Blob(['---\ntitle: Tagged Session\ntags: [Foreshadowing, unresolved]\n---\nNotes.'], { type: 'text/markdown' }), 'session.md');
    const sessionResponse = await fetch(`${base}/${handle}/wiki-pages/upload`, {
      method: 'POST', headers: { cookie: playerHeaders.cookie }, body: form,
    });
    assert.equal(sessionResponse.status, 201, await sessionResponse.clone().text());
    const session = await sessionResponse.json() as { page: { id: string } };
    const sessionTags = await prisma.wikiPage.findUniqueOrThrow({ where: { id: session.page.id }, select: { tags: { select: { name: true } } } });
    assert.deepEqual(sessionTags.tags.map((tag) => tag.name).sort(), ['foreshadowing', 'unresolved']);
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    await prisma.campaign.deleteMany({ where: { id: { in: [campaignId, secondCampaignId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, playerId] } } });
  }
});
