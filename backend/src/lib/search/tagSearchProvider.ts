import { prisma } from '../prisma.js';
import { campaignWorkspaceIndexPath } from '../../../../shared/campaignWorkspaceRoutes.js';
import type { SearchProvider } from './searchProviderRegistry.js';
import { providerOwnsRequestedTypes } from './searchTypes.js';

export const tagSearchProvider: SearchProvider = {
  id: 'campaign-tags',
  typeKeys: ['tag'],
  async search(ctx) {
    if (!providerOwnsRequestedTypes(['tag'], ctx.types)) return { results: [] };
    if (/(?:^|\s)tag:/i.test(ctx.query.raw) && !/(?:^|\s)tags:/i.test(ctx.query.raw)) return { results: [] };
    const candidates = await prisma.tag.findMany({
      where: { campaignId: ctx.campaignId },
      select: { id: true, name: true, label: true },
      orderBy: { label: 'asc' },
    });
    const tokens = ctx.query.tokens.map((token) => token.toLocaleLowerCase());
    const results = candidates.filter((tag) => {
      const haystack = `${tag.name} ${tag.label}`.toLocaleLowerCase();
      return tokens.length === 0 || tokens.every((token) => haystack.includes(token));
    }).slice(0, ctx.limit).map((tag, index) => ({
      id: `tag:${tag.id}`,
      entityId: tag.id,
      campaignId: ctx.campaignId,
      type: { key: 'tag', label: 'Tag' },
      title: tag.label,
      subtitle: `Tag · ${tag.name}`,
      fallbackIcon: 'hash',
      href: `${campaignWorkspaceIndexPath(ctx.campaignHandle, 'tags')}?tagId=${encodeURIComponent(tag.id)}`,
      matchedOn: 'title' as const,
      score: 1000 - index,
    }));
    return { results };
  },
};
