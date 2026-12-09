import type { Prisma } from './prismaClient.js';
import { prisma } from './prisma.js';
import type { CampaignActor } from '../../../shared/campaignPolicy/policy.js';
import {
  canCreateDowntimeResource,
  canDeleteDowntimeResource,
  canEditDowntimePerson,
  canEditDowntimeResource,
  canManageDowntime,
  canChangeDowntimeVisibility,
  type DowntimeResourceAccess,
} from '../../../shared/campaignPolicy/downtimeAccess.js';
import { PageOwnerTypes } from '../../../shared/campaignPolicy/pageOwnership.js';

export {
  canCreateDowntimeResource,
  canDeleteDowntimeResource,
  canEditDowntimePerson,
  canEditDowntimeResource,
  canManageDowntime,
  canChangeDowntimeVisibility,
  type DowntimeResourceAccess,
};

export function ownershipFromWiki(page: {
  visibility: string;
  deletedAt: Date | null;
  ownerType: string;
  ownerUserId: string | null;
  ownerPartyId: string | null;
}): DowntimeResourceAccess {
  const ownerType =
    page.ownerType === PageOwnerTypes.USER ||
    page.ownerType === PageOwnerTypes.PARTY ||
    page.ownerType === PageOwnerTypes.STAFF
      ? page.ownerType
      : PageOwnerTypes.STAFF;
  return {
    visibility: page.visibility,
    deletedAt: page.deletedAt,
    ownerType,
    ownerUserId: page.ownerUserId,
    ownerPartyId: page.ownerPartyId,
  };
}

export async function loadHavenWikiOwnership(
  campaignId: string,
  havenId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<DowntimeResourceAccess | null> {
  const row = await db.downtimeHaven.findFirst({
    where: { id: havenId, campaignId },
    select: {
      wikiPage: {
        select: { visibility: true, deletedAt: true, ownerType: true, ownerUserId: true, ownerPartyId: true },
      },
    },
  });
  if (!row?.wikiPage) return null;
  return ownershipFromWiki(row.wikiPage);
}

export async function loadProjectWikiOwnership(
  campaignId: string,
  projectId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<DowntimeResourceAccess | null> {
  const row = await db.downtimeProject.findFirst({
    where: { id: projectId, campaignId },
    select: {
      wikiPage: {
        select: { visibility: true, deletedAt: true, ownerType: true, ownerUserId: true, ownerPartyId: true },
      },
    },
  });
  if (!row?.wikiPage) return null;
  return ownershipFromWiki(row.wikiPage);
}

export async function loadPersonCharacterOwnership(
  campaignId: string,
  personId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<DowntimeResourceAccess | null> {
  const row = await db.downtimePersonRelationship.findFirst({
    where: { id: personId, campaignId },
    select: {
      characterPage: {
        select: { visibility: true, deletedAt: true, ownerType: true, ownerUserId: true, ownerPartyId: true },
      },
    },
  });
  if (!row?.characterPage) return null;
  return ownershipFromWiki(row.characterPage);
}

export async function loadCharacterPageOwnership(
  campaignId: string,
  characterPageId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<DowntimeResourceAccess | null> {
  const page = await db.wikiPage.findFirst({
    where: { id: characterPageId, campaignId, deletedAt: null },
    select: { visibility: true, deletedAt: true, ownerType: true, ownerUserId: true, ownerPartyId: true },
  });
  if (!page) return null;
  return ownershipFromWiki(page);
}

export function actorCanEditHaven(
  actor: CampaignActor,
  ownership: DowntimeResourceAccess,
): boolean {
  return canEditDowntimeResource(actor, ownership);
}

export function actorCanDeleteHaven(
  actor: CampaignActor,
  ownership: DowntimeResourceAccess,
): boolean {
  return canDeleteDowntimeResource(actor, ownership);
}

/** Authorize both ends of a reassignment; campaign-scoped lookups fail closed. */
export async function canAssignDowntimePerson(
  actor: CampaignActor,
  campaignId: string,
  patch: Record<string, unknown>,
  current?: { havenId: string | null; projectId: string | null },
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  const id = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 100) : null;
  const havenIds = new Set([current?.havenId, id(patch.havenId)].filter((value): value is string => Boolean(value)));
  const projectIds = new Set([current?.projectId, id(patch.projectId)].filter((value): value is string => Boolean(value)));
  for (const havenId of havenIds) {
    const resource = await loadHavenWikiOwnership(campaignId, havenId, db);
    if (!resource || !canEditDowntimeResource(actor, resource)) return false;
  }
  for (const projectId of projectIds) {
    const resource = await loadProjectWikiOwnership(campaignId, projectId, db);
    if (!resource || !canEditDowntimeResource(actor, resource)) return false;
  }
  return actor.kind === 'member';
}

export class DowntimeAuthorizationError extends Error {
  readonly status = 403;
}

/**
 * Portable write locks on canonical wiki rows. Ordinary visibility/ownership UPDATEs
 * (including generic wiki endpoints) acquire these same database locks. SQLite
 * does not consistently acquire a writer lock for a value-preserving UPDATE, so
 * temporarily advance and restore updatedAt inside the transaction. Sorted IDs
 * keep multi-page lock order stable without exposing a timestamp change.
 * PostgreSQL holds row locks; SQLite serializes database writers.
 */
export async function lockDowntimeWikiPages(tx: Prisma.TransactionClient, campaignId: string, pageIds: string[]) {
  const pages = await tx.wikiPage.findMany({
    where: { campaignId, id: { in: [...new Set(pageIds)] } },
    select: { id: true, updatedAt: true },
    orderBy: { id: 'asc' },
  });
  for (const page of pages) {
    // This must be an actual value change; a self-assignment is optimized away
    // by newer SQLite builds and does not protect the authorization interval.
    await tx.wikiPage.update({
      where: { id: page.id },
      data: { updatedAt: new Date(page.updatedAt.getTime() + 1) },
    });
    await tx.wikiPage.update({ where: { id: page.id }, data: { updatedAt: page.updatedAt } });
  }
}

export async function authorizeDowntimePersonWrite(
  tx: Prisma.TransactionClient,
  actor: CampaignActor,
  campaignId: string,
  characterPageId: string,
  patch: Record<string, unknown>,
  current?: { havenId: string | null; projectId: string | null },
) {
  const id = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 100) : '';
  const [havens, projects] = await Promise.all([
    tx.downtimeHaven.findMany({ where: { campaignId, id: { in: [current?.havenId, id(patch.havenId)].filter((value): value is string => Boolean(value)) } }, select: { wikiPageId: true } }),
    tx.downtimeProject.findMany({ where: { campaignId, id: { in: [current?.projectId, id(patch.projectId)].filter((value): value is string => Boolean(value)) } }, select: { wikiPageId: true } }),
  ]);
  await lockDowntimeWikiPages(tx, campaignId, [characterPageId, ...havens.map((row) => row.wikiPageId), ...projects.map((row) => row.wikiPageId)]);
  // These reads occur after acquiring the same locks used by visibility writes.
  const character = await loadCharacterPageOwnership(campaignId, characterPageId, tx);
  if (!character || !canEditDowntimePerson(actor, character) ||
      !(await canAssignDowntimePerson(actor, campaignId, patch, current, tx))) {
    throw new DowntimeAuthorizationError('Forbidden: hireling or assignment not permitted');
  }
}
