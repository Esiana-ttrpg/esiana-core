import { canViewWikiPage } from '../wikiTree.js';
import { canReadCharacterPageTab, loadCharacterPageAccess } from '../../controllers/characterPagesController.js';
import { prisma } from '../prisma.js';
import type { CampaignScopedRequest } from '../../middleware/campaignScope.js';
import type { Response } from 'express';
import type { CharacterTransfer } from '../../../../shared/characterTransfer.js';
import { parseCharacterMetadata } from '../characterMetadata.js';
import { listEnabledCampaignCharacterPageDefinitions } from '../campaignPlugins.js';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function textBlocks(blocks: unknown): string[] {
  if (!Array.isArray(blocks)) return [];
  return blocks.flatMap((block) => {
    if (!block || typeof block !== 'object' || (block as any).type !== 'text-tiptap') return [];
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
  const metadata = page.metadata && typeof page.metadata === 'object' && !Array.isArray(page.metadata)
    ? page.metadata as Record<string, unknown> : {};
  const identity = parseCharacterMetadata(metadata);
  const narrativeBlocks = textBlocks(page.blocks);
  const transfer: CharacterTransfer = {
    identity: { name: page.title, title: identity.title ?? undefined, profession: identity.profession ?? undefined },
    narrative: { description: identity.appearance.summary ?? narrativeBlocks[0], backstory: text(metadata.backstory) ?? narrativeBlocks.slice(1).join('\n\n'), sections: [] },
    customFields: [],
  };

  const tabs = await (prisma as any).characterPageTab.findMany({
    where: { campaignId, characterPageId: page.id },
    select: { id: true, title: true, hidden: true, visibility: true, coreKey: true, blocks: true },
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const accessibleTabs = tabs.filter((tab: any) => canReadCharacterPageTab(tab, access as any, req.campaign!.role));
  transfer.narrative.sections = accessibleTabs.flatMap((tab: any) => {
    const content = textBlocks(tab.blocks).join('\n\n');
    return content ? [{ title: tab.title, content }] : [];
  });

  if (includeCustomFields) {
    const fields = await (prisma as any).characterField.findMany({
      where: { campaignId, characterPageId: page.id, NOT: { value: null } },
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
    transfer.customFields = fields.filter((field: any) => field.capabilities?.readable !== false
      && (field.origin !== 'PLUGIN' || availableProviders.has(`${field.pluginId}:${field.sourceKey}`))
      && (!field.pageTabId || accessibleTabs.some((tab: any) => tab.id === field.pageTabId)))
      .map((field: any) => ({ key: field.fieldKey, label: field.label, value: typeof field.value === 'string' ? field.value : JSON.stringify(field.value) }));
  }
  // Artwork is resolved by the authorized asset path in the export controller.
  (transfer as CharacterTransfer & { artworkAssetId?: string | null }).artworkAssetId = page.featuredImageId;
  return transfer;
}
