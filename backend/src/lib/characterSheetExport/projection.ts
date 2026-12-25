import { canViewWikiPage } from '../wikiTree.js';
import { canReadCharacterPageTab, loadCharacterPageAccess } from '../../controllers/characterPagesController.js';
import { prisma } from '../prisma.js';
import type { CampaignScopedRequest } from '../../middleware/campaignScope.js';
import type { Response } from 'express';
import type { CharacterTransfer } from '../../../../shared/characterTransfer.js';
import { parseCharacterMetadata } from '../characterMetadata.js';
import { listEnabledCampaignCharacterPageDefinitions } from '../campaignPlugins.js';
import { ContentPresenceEntityType, ContentRevelationStates } from '../../../../shared/contentPresence.js';
import { buildRevelationViewerContext, isPresenceVisibleToContext } from '../../../../shared/narrativeProjection.js';
import { getContentPresenceStateBySubEntityMap, getContentPresenceStateMap } from '../contentPresenceService.js';
import { CampaignCapabilities } from '../../../../shared/campaignPolicy/capabilities.js';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

async function textBlocks(blocks: unknown, entityId: string, req: CampaignScopedRequest): Promise<string[]> {
  if (!Array.isArray(blocks)) return [];
  const visible = blocks.filter((block) => {
    if (!block || typeof block !== 'object' || (block as any).type !== 'text-tiptap' && (block as any).type !== 'text-biography') return false;
    const row = block as Record<string, unknown>;
    const visibility = row.isPrivate === true ? 'DM_Only' : typeof row.visibility === 'string' ? row.visibility : 'Party';
    return canViewWikiPage(visibility, req.campaign!);
  }) as Array<Record<string, unknown>>;
  const elevated = req.campaign!.capabilities.has(CampaignCapabilities.NARRATIVE_ELEVATED_VIEW);
  const blockState = elevated ? new Map() : await getContentPresenceStateBySubEntityMap(req.campaign!.campaignId,
    visible.filter((block) => typeof block.id === 'string').map((block) => ({ entityType: ContentPresenceEntityType.WIKI_BLOCK, entityId, subEntityId: block.id as string })));
  const revelationViewer = buildRevelationViewerContext({ role: null, canManage: elevated });
  return visible.flatMap((block) => {
    const blockId = typeof block.id === 'string' ? block.id : '';
    const presence = blockState.get(`${ContentPresenceEntityType.WIKI_BLOCK}:${entityId}:${blockId}`) ?? ContentRevelationStates.REVEALED;
    if (!isPresenceVisibleToContext(presence, revelationViewer)) return [];
    const markdown = (block as any).content?.markdown;
    return typeof markdown === 'string' && markdown.trim() ? [markdown.trim()] : [];
  });
}

export async function projectCharacterForSheet(req: CampaignScopedRequest, res: Response, includeCustomFields: boolean): Promise<CharacterTransfer | null> {
  const access = await loadCharacterPageAccess(req, res);
  if (!access) return null;
  if (!access.isCharacter) { res.status(404).json({ error: 'Character not found' }); return null; }
  if (access.preview) { res.status(400).json({ error: 'Character sheet export is unavailable in a preview perspective' }); return null; }

  const campaignId = req.campaign!.campaignId;
  const page = await prisma.wikiPage.findFirst({
    where: { id: access.page.id, campaignId, deletedAt: null },
    select: { id: true, title: true, metadata: true, blocks: true, featuredImageId: true, visibility: true },
  });
  if (!page || !canViewWikiPage(page.visibility, req.campaign!)) { res.status(404).json({ error: 'Character not found' }); return null; }
  const elevated = req.campaign!.capabilities.has(CampaignCapabilities.NARRATIVE_ELEVATED_VIEW);
  const revelationViewer = buildRevelationViewerContext({ role: null, canManage: elevated });
  const pagePresence = elevated ? new Map() : await getContentPresenceStateMap(campaignId, ContentPresenceEntityType.WIKI_PAGE, [page.id]);
  const pageRevealed = isPresenceVisibleToContext(pagePresence.get(page.id) ?? ContentRevelationStates.REVEALED, revelationViewer);
  const metadata = page.metadata && typeof page.metadata === 'object' && !Array.isArray(page.metadata)
    ? page.metadata as Record<string, unknown> : {};
  const identity = parseCharacterMetadata(metadata);
  const narrativeBlocks = pageRevealed ? await textBlocks(page.blocks, page.id, req) : [];
  const transfer: CharacterTransfer = {
    identity: { name: page.title, title: identity.title ?? undefined, profession: identity.profession ?? undefined },
    narrative: { description: pageRevealed ? identity.appearance.summary ?? narrativeBlocks[0] : undefined, backstory: pageRevealed ? text(metadata.backstory) ?? narrativeBlocks.slice(1).join('\n\n') : undefined, sections: [] },
    customFields: [],
  };

  const tabs = await (prisma as any).characterPageTab.findMany({
    where: { campaignId, characterPageId: page.id },
    select: { id: true, title: true, hidden: true, visibility: true, coreKey: true, blocks: true },
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const accessibleTabs = tabs.filter((tab: any) => canReadCharacterPageTab(tab, access as any, req.campaign!.role));
  for (const tab of pageRevealed ? accessibleTabs : []) {
    const content = (await textBlocks(tab.blocks, tab.id, req)).join('\n\n');
    if (content) transfer.narrative.sections.push({ title: tab.title, content });
  }

  if (includeCustomFields && pageRevealed) {
    const fields = await (prisma as any).characterField.findMany({
      where: { campaignId, characterPageId: page.id },
      include: { pageTab: true }, orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const providerStates = await (prisma as any).pluginCharacterPageState.findMany({
      where: { campaignId, characterPageId: page.id },
      select: { pluginId: true, sourceKey: true, providerState: true },
    });
    const availableProviders = new Set(providerStates
      .filter((state: any) => state.providerState === 'AVAILABLE')
      .map((state: any) => `${state.pluginId}:${state.sourceKey}`));
    const removedProviders = new Set(providerStates
      .filter((state: any) => state.providerState === 'REMOVED')
      .map((state: any) => `${state.pluginId}:${state.sourceKey}`));
    for (const entry of await listEnabledCampaignCharacterPageDefinitions(campaignId)) {
      const key = `${entry.pluginId}:${entry.definition.key}`;
      if (!removedProviders.has(key)) availableProviders.add(key);
    }
    transfer.customFields = fields.filter((field: any) => field.value !== null && field.capabilities?.readable !== false
      && (field.origin !== 'PLUGIN' || availableProviders.has(`${field.pluginId}:${field.sourceKey}`))
      && (!field.pageTabId || accessibleTabs.some((tab: any) => tab.id === field.pageTabId)))
      .map((field: any) => ({ key: field.fieldKey, label: field.label, value: typeof field.value === 'string' ? field.value : JSON.stringify(field.value) }));
  }
  // Artwork is resolved by the authorized asset path in the export controller.
  (transfer as CharacterTransfer & { artworkAssetId?: string | null }).artworkAssetId = page.featuredImageId;
  return transfer;
}
