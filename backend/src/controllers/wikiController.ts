import { projectAdventurePages, projectedWikiTargetIds } from '../lib/adventurePageProjection.js';
import { visibleAdventureSessionIds } from '../lib/adventureSessionAudience.js';
import { hiddenEraIds, redactEraReferences } from '../lib/eraDisclosure.js';
import { isWorkshopInfrastructurePage } from '../lib/workshopDraftService.js';
import { ensureChronologyWikiWorkspaces, ChronologyWorkspaceError } from '../lib/chronologyWikiWorkspace.js';
import { linkChronologyPage } from './chronologyPagesController.js';
import { chronologyCanManage, chronologyCanView } from '../lib/chronologyAccess.js';
import { EraError } from '../lib/chronologyEraService.js';
import { sessionAudioSummaries, type AudioSummary } from '../lib/sessionAudioSummaries.js';
import type { Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CharacterSheetImportConfirmationError, characterSheetImportRequestHash, parseSelectedImportMechanics, persistCharacterSheetImportRows, stripGeneratedTopLevelBlockIds, validateCharacterSheetImportIdempotencyKey } from '../lib/characterSheetImport/confirmation.js';
import { ingestImageBuffer } from '../lib/assetIngest.js';
import { deleteAssetStoragePointers } from '../lib/assetFiles.js';
import mammoth from 'mammoth';
import { prisma } from '../lib/prisma.js';
import { slugifyTagName } from '../lib/tagUtils.js';
import {
  resolveCampaignAppearanceProfile,
  serializeAppearanceProfileForApi,
} from '../lib/appearanceProfile.js';
import {
  buildDefaultBlocks,
  buildEventLoreBlocks,
  buildThreadDefaultBlocks,
} from '../lib/pageTemplates.js';
import {
  loadCalendarEventDescriptionForLorePage,
} from '../lib/eventLoreWiki.js';
import { buildWikiTree, canViewWikiPage } from '../lib/wikiTree.js';
import { filterAdventureAudiencePages, filterAdventurePreviewPages, resolveAdventureAudience } from '../lib/adventureAudience.js';
import { isHubPageVisible } from '../lib/hubVisibility.js';
import { normalizeSidebarConfig, isSidebarConfigBlank } from '../lib/sidebarConfig.js';
import { toInputJsonValue } from '../lib/inputJsonValue.js';
import { Prisma } from '../lib/prismaClient.js';
import { enrichSidebarConfigWithIconUrls } from '../lib/sidebarIconEnrich.js';
import { PLAYER_SESSION_NOTES_TITLE } from '../lib/seedWiki.js';
import {
  SessionAttendanceStatus,
  SessionScheduleStatus,
} from '../lib/notifications/types.js';
import { ensureQuickAccessCategoryTitle } from '../lib/ensureQuickAccessCategoryTitle.js';
import { ensureRemoveLegacyDashboardWikiPage } from '../lib/ensureRemoveLegacyDashboardWikiPage.js';
import { normalizeEntityCategoryKey } from '../lib/entityCategoryKeys.js';
import {
  cleanupNormalizedInlineImages,
  InlineImageNormalizationError,
  normalizeInlineImages,
} from '../lib/inlineImageNormalization.js';
import {
  isActiveStorageUnavailableError,
  storageUnavailableStatusPayload,
} from '../lib/storageUploadErrors.js';
import { readEntityCategoryFromMetadata } from '../../../shared/wikiTemplateType.js';
import { resolveLiveCreateWikiPageKind } from '../lib/resolveLiveCreateWikiPageKind.js';
import {
  buildContentSnippet,
  isCategoryIndexTitle,
} from '../lib/wikiCategories.js';
import { compareWikiTitles } from '../lib/wikiSort.js';
import { mapMemberToIdentityFields } from '../lib/memberIdentity.js';
import { formatPlayerLabel } from '../lib/userDisplay.js';
import {
  AssetTypes,
  CampaignMemberRoles,
  WikiVisibility,
} from '../types/domain.js';
import { env } from '../config/env.js';
import {
  respondAssetReferenceValidationError,
  validateAppearanceAssetReferences,
  validateWikiBlocksAssetReferences,
} from '../lib/assetReferenceValidation.js';
import type { CampaignScopedRequest } from '../middleware/campaignScope.js';
import { parseCampaignIntegrations } from '../../../shared/campaignIntegrations.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { canManageNotebooksFromActor, hasElevatedNarrativeView } from '../lib/acl.js';
import { resolveDefaultPageOwnership } from '../lib/pageOwnershipDefaults.js';
import {
  transformWikiPageInCampaign,
  validateWikiParentModuleScope,
} from '../lib/wikiPageTransformService.js';
import { CampaignCapabilities } from '../../../shared/campaignPolicy/capabilities.js';
import {
  can as policyCan,
  canEditPage,
  resolvePageEditBlock,
  type CampaignActor,
} from '../../../shared/campaignPolicy/policy.js';
import { PageOwnerTypes } from '../../../shared/campaignPolicy/pageOwnership.js';
import { canChangeResourceVisibility } from '../../../shared/campaignPolicy/resourceAccess.js';
import { logCampaignActivity } from '../lib/campaignActivity.js';
import {
  applyWikiPageTemporalData,
  buildTemporalActor,
  extractTemporalFromBody,
  rejectTemporalError,
  resolveTemporalFromRequest,
  validateTemporalEnvelope,
} from '../lib/temporalWikiWrite.js';
import { TemporalMetadataError } from '../lib/temporalProvenance.js';
import { logWikiPageActivity } from '../lib/wikiPageActivity.js';
import {
  CoreDomainEvents,
  dispatchDomainEvent,
  toNotebookArcEventDto,
  toWikiPageDeletedDto,
  toWikiPageEventDto,
} from '../lib/domainEvents/index.js';
import {
  InterceptorPhases,
  InterceptorRejectedError,
  runDataInterceptors,
} from '../lib/pluginRuntime/index.js';
import { applyWikiContentDecorators } from '../lib/plugins/wikiContentDecorators.js';
import { parseMarkdownFrontMatter } from '../lib/markdownFrontMatter.js';
import { buildCreatePageImportPrefill } from '../lib/createPageMarkdownImport.js';
import {
  assertDocumentFile,
  UploadValidationError,
} from '../lib/uploadValidation.js';
import {
  WIKI_PARENT_CHAIN_DEPTH,
  formatWikiParentChainForApi,
  isInvalidWikiParent,
  wikiParentChainArgs,
} from '../lib/wikiHierarchy.js';
import {
  syncWikiPageTags,
  resolveWikiPageTagIds,
  wikiPageVisibilityFilter,
  wikiTagSelect,
  type WikiTagInput,
} from '../lib/wikiTags.js';
import { formatTagsForApiEnriched } from '../lib/tagIconEnrich.js';
import {
  releaseTagIconAsset,
} from '../lib/tagIconAssets.js';
import {
  assertTagIconUploadMeta,
  sanitizeTagIconSvg,
} from '../lib/tagIconSvg.js';
import {
  parseTagIconAssetId,
  parseTagIconValue,
} from '../lib/tagIconValidation.js';
import {
  buildCategoryLocationTrails,
  graphFromWikiPageRows,
} from '../lib/wikiCategoryLocationTrail.js';
import {
  collectDescendantIds,
  executeOrphanDelete,
  executeRecursiveDelete,
  getWikiDeletePreview,
  WikiDeletionError,
  type WikiDeleteMode,
} from '../lib/wikiDeletion.js';
import {
  compilePlayerSummarySections,
  compileSessionNotesForCampaign,
  SessionCompileError,
} from '../lib/sessionNotesCompile.js';
import {
  getSessionNoteAuthorId,
  isLegacyStandaloneSessionNote,
  parseSessionNoteMetadata,
} from '../lib/sessionNoteMetadata.js';
import { extractWikiLinkTargetIdsFromBlocks } from '../lib/wikiLinkExtract.js';
import {
  getContentPresenceStateBySubEntityMap,
  getContentPresenceStateMap,
} from '../lib/contentPresenceService.js';
import {
  buildPageDiscoveryMap,
  buildPageDiscoveryProjectionMap,
  isPageAvailableFromProjection,
  isPageVisibleToParty,
  projectBrowseDiscoverySummary,
} from '../lib/discoveryProjectionService.js';
import {
  buildPageNarrativeStatusProjectionMap,
  ensurePageNarrativeStatusOnCreate,
  getPageNarrativeStatus,
  projectStoredPageNarrativeStatus,
  resolveEffectivePageNarrativeStatus,
} from '../lib/pageNarrativeStatusService.js';
import { buildNarrativeViewerContextFromCampaign } from '../lib/narrativeProjectionContext.js';
import { getMaxUploadSizeBytes } from '../lib/systemSettings.js';
import {
  ContentPresenceEntityType,
  ContentRevelationStates,
} from '../../../shared/contentPresence.js';
import {
  buildRevelationViewerContext,
  isPresenceVisibleToContext,
} from '../../../shared/narrativeProjection.js';
import {
  anchorMetadataForTimeline,
  authorMetadataForSession,
  buildCombinedSessionNotes,
  fetchAuthorPagesForSession,
  loadSessionHeaderContext,
  resolveSessionGroupContext,
} from '../lib/sessionNotesCombined.js';
import { loadKnownEntitiesForAggregation } from '../lib/sessionNoteAggregation/index.js';
import { buildSessionNotesAttendance } from '../lib/sessionNotesAttendance.js';
import {
  getAggregatedReferencesForPages,
  getBrokenLinksForPage,
  getWikiBacklinksForPage,
  getWikiOutlinksForPage,
  propagatePageTitleRename,
  rebuildWikiLinksForCampaign,
  syncWikiLinksForSourcePage,
} from '../lib/wikiLinkService.js';
import {
  buildCategoryIndexWhereClause,
} from '../lib/wikiCategoryEntityIndex.js';
import { ensureNarrativeThreadsSystemCategoryKey } from '../lib/ensureNarrativeThreadsSystemCategoryKey.js';
import { ensureNarrativeScenesSystemCategoryKey } from '../lib/ensureNarrativeScenesSystemCategoryKey.js';
import { ensureQuestsSystemCategoryKey } from '../lib/ensureQuestsSystemCategoryKey.js';
import { ensureDowntimeSystemCategoryKey } from '../lib/ensureDowntimeSystemCategoryKey.js';
import {
  parseQuestMetadata,
  mergeQuestMetadata,
  sanitizeQuestMetadataForRole,
  clearQuestMetadata,
  hasQuestMetadataPatch,
  readCategoryMetadataField,
  resolveQuestMetadataPatchInput,
  isQuestMetadataPresent,
  type QuestMetadataFields,
} from '../lib/questMetadata.js';
import {
  parseOrganizationMetadata,
  mergeOrganizationMetadata,
  resolveOrganizationMetadataPatchInput,
  buildOrganizationMetadataPatch,
  type OrganizationMetadataFields,
} from '../lib/organizationMetadata.js';
import {
  parseFamilyMetadata,
  mergeFamilyMetadata,
  resolveFamilyMetadataPatchInput,
  type FamilyMetadataFields,
} from '../lib/familyMetadata.js';
import {
  parseBestiaryMetadata,
  mergeBestiaryMetadata,
  resolveBestiaryMetadataPatchInput,
  type BestiaryMetadataFields,
} from '../lib/bestiaryMetadata.js';
import {
  mergeAncestryMetadata,
  parseAncestryMetadata,
  resolveAncestryMetadataPatchInput,
  buildAncestryMetadataPatch,
} from '../lib/ancestryMetadata.js';
import {
  mergeObjectMetadata,
  resolveObjectMetadataPatchInput,
  buildObjectMetadataPatch,
} from '../lib/objectMetadata.js';
import {
  mergeLocationMetadata,
  resolveLocationMetadataPatchInput,
  buildLocationMetadataPatch,
} from '../lib/locationMetadata.js';
import {
  mergeRuleResourceMetadata,
  resolveRuleResourceMetadataPatchInput,
  buildRuleResourceMetadataPatch,
} from '../lib/ruleResourceMetadata.js';
import {
  parseCharacterLineageMetadata,
  mergeCharacterLineageMetadata,
  resolveCharacterLineageMetadataPatchInput,
  type CharacterLineageFields,
} from '../lib/characterLineageMetadata.js';
import {
  parseCharacterMetadata,
  mergeCharacterMetadata,
  reconcileCharacterIndexFromMetadata,
  resolveCharacterMetadataPatchInput,
  type CharacterIdentityFields,
} from '../lib/characterMetadata.js';
import { parseQuestTaskProgress } from '../lib/questTaskProgress.js';
import { batchSessionBacklinksForQuests } from '../lib/questHubBacklinks.js';
import {
  buildQuestHubTreePayload,
  collectVisibleQuestSubtreeRows,
  isDescendantOfQuestsRoot,
  type QuestHubPageRow,
} from '../lib/questHubTree.js';
import {
  parseThreadMetadata,
  parseThreadMetadataWithWarnings,
  mergeThreadMetadata,
  sanitizeThreadMetadataForRole,
  hasThreadMetadataPatch,
  resolveThreadMetadataPatchInput,
  isThreadMetadataPresent,
  type ThreadMetadataFields,
} from '../lib/threadMetadata.js';
import { computeThreadSignalsFromMetadata } from '../lib/threadSignals.js';
import {
  bootstrapThreadPageOnCreate,
  isExplicitThreadCreate,
} from '../lib/bootstrapThreadPageOnCreate.js';
import {
  bootstrapScenePageOnCreate,
  isExplicitSceneCreate,
} from '../lib/bootstrapScenePageOnCreate.js';
import {
  buildThreadHubListPayload,
  collectVisibleThreadSubtreeRows,
  isDescendantOfThreadsRoot,
  type ThreadHubPageRow,
} from '../lib/threadHubTree.js';
import {
  isDescendantOfScenesRoot,
} from '../lib/sceneHubTree.js';
import {
  isSceneMetadataPresent,
  mergeSceneMetadata,
  parseSceneMetadata,
  sanitizeSceneMetadataForRole,
  hasSceneMetadataPatch,
  resolveSceneMetadataPatchInput,
} from '../lib/sceneMetadata.js';
import {
  mergeObjectiveMetadata,
  parseObjectiveMetadata,
  resolveObjectiveMetadataPatchInput,
} from '../lib/objectiveMetadata.js';
import { isObjectiveMetadataPresent } from '../../../shared/objectiveMetadata.js';
import {
  mergeArcMetadata,
  parseArcMetadata,
  resolveArcMetadataPatchInput,
} from '../lib/arcMetadata.js';
import { buildSceneDefaultBlocks, buildObjectiveDefaultBlocks, buildQuestDefaultBlocks } from '../lib/pageTemplates.js';
import {
  createDefaultQuestLifecycle,
  createDefaultSceneLifecycle,
  createDefaultThreadLifecycle,
  filterQuestRowsForViewer,
  filterThreadRowsForViewer,
  getLifecycleStates,
  NarrativeLifecycleTransitionError,
  transitionQuestByPublishedStatus,
  transitionThreadByPublishedStatus,
  transitionSceneByPublishedStatus,
  clearQuestLifecycle,
} from '../lib/narrativeLifecycleService.js';
import {
  DEFAULT_QUEST_LIFECYCLE_STATE,
  NarrativeLifecycleSubjectKinds,
  initialQuestLifecycleFromWikiVisibility,
} from '../../../shared/narrativeLifecycle.js';
import { buildNarrativeViewerContextFromRequest } from '../lib/narrativeProjectionContext.js';
import { projectHubPageBlocks } from '../lib/publishedNarrativeHub.js';
import {
  NarrativeLifecycleStates,
  type NarrativeLifecycleState,
} from '../../../shared/narrativeLifecycle.js';
import {
  isNarrativeThreadsCategoryPage,
  isQuestsCategoryPage,
  parseSystemCategoryKey,
} from '../lib/wikiSystemCategory.js';
import { buildWikiPageHref } from '../lib/wikiLinkService.js';
import { wikiPageHrefSelect } from '../lib/wikiPageHrefSelect.js';
import {
  assignPathKeyForNewPage,
  loadCampaignWikiPathKeyRows,
  resolveWikiPageByPathKey,
  syncPathKeyForTitleChange,
} from '../lib/wikiPathKeyService.js';
import { segmentToWorkspace } from '../../../shared/campaignWorkspaceRoutes.js';
import type { CampaignWorkspace } from '../../../shared/campaignWorkspace.js';
import {
  mergeQuestTimeRulesIntoMetadata,
  resolveQuestTimeRulesPatch,
} from '../lib/questTimeSimulationMetadata.js';
import {
  touchQuestsLinkedFromSceneMetadata,
  touchParentQuestFromObjectiveMetadata,
  touchQuestFromStatusChange,
} from '../lib/questTimelineTouchHooks.js';
import {
  computeQuestTimePressureBadges,
  parseQuestTimePayload,
} from '../../../shared/questTimeSimulation.js';

const wikiPageSelect = {
  id: true,
  campaignId: true,
  notebookArcId: true,
  title: true,
  parentId: true,
  visibility: true,
  featuredImageId: true,
  metadata: true,
  blocks: true,
  templateType: true,
  workspace: true,
  pathKey: true,
  createdAt: true,
  updatedAt: true,
} as const;

const trustedCharacterSheetConfirmationRequests = new WeakSet<object>();
const characterSheetImportSyncLocks = new Map<string, Promise<void>>();

async function synchronizeCharacterSheetImportPage(input: {
  campaignId: string;
  pageId: string;
  blocks: unknown;
  userId?: string;
  emitEvents: boolean;
}): Promise<void> {
  const key = `${input.campaignId}:${input.pageId}`;
  const previous = characterSheetImportSyncLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  characterSheetImportSyncLocks.set(key, current);
  await previous;
  try {
    await ensurePageNarrativeStatusOnCreate({ campaignId: input.campaignId, wikiPageId: input.pageId });
    await syncWikiLinksForSourcePage(prisma, {
      campaignId: input.campaignId,
      sourcePageId: input.pageId,
      blocks: Array.isArray(input.blocks) ? input.blocks : [],
      actorUserId: input.userId,
      emitEvents: input.emitEvents,
      suppressSocialNotifications: true,
      isInitialCreate: input.emitEvents,
    });
  } finally {
    release();
    if (characterSheetImportSyncLocks.get(key) === current) characterSheetImportSyncLocks.delete(key);
  }
}

async function sendCharacterSheetImportReplay(
  res: Response,
  page: { id: string; blocks?: unknown; [key: string]: unknown },
  ctx: CampaignScopedRequest['campaign'] & {},
  userId?: string,
): Promise<void> {
  try {
    await synchronizeCharacterSheetImportPage({ campaignId: ctx.campaignId, pageId: page.id, blocks: page.blocks, userId, emitEvents: false });
    const blocks = await redactBlocksForPresence(ctx.campaignId, [{ id: page.id, blocks: page.blocks }], canManageNotebooks(ctx.actor));
    res.status(200).json({ page: { ...page, blocks: blocks.get(page.id) ?? [] } });
  } catch (error) {
    console.error('[character-sheet-import] replay synchronization incomplete', { campaignId: ctx.campaignId, pageId: page.id, error });
    res.status(503).json({ error: 'Character data was committed, but its wiki synchronization is incomplete. Retry confirmation with the same Idempotency-Key.' });
  }
}

function canManageNotebooks(actor: CampaignActor): boolean {
  return canManageNotebooksFromActor(actor);
}

function defaultTagIconForName(name: string): string {
  const slug = name.toLowerCase();
  if (/quest/.test(slug)) return 'scroll-text';
  if (/npc|character|person|player/.test(slug)) return 'user';
  if (/location|place|city|town|region|map/.test(slug)) return 'map-pin';
  if (/item|loot|gear|equipment|treasure/.test(slug)) return 'package';
  if (/session|note|journal|log/.test(slug)) return 'notebook-pen';
  if (/enemy|monster|beast|foe/.test(slug)) return 'skull';
  if (/magic|spell|arcane/.test(slug)) return 'sparkles';
  if (/faction|guild|org/.test(slug)) return 'users';
  if (/lore|history|legend/.test(slug)) return 'book-open';
  return 'tag';
}

const wikiPageDetailSelect = {
  id: true,
  title: true,
  metadata: true,
  parentId: true,
  visibility: true,
  mapAssetId: true,
  blocks: true,
  templateType: true,
  workspace: true,
  pathKey: true,
  ownerType: true,
  ownerUserId: true,
  ownerPartyId: true,
  createdByUserId: true,
  createdAt: true,
  updatedAt: true,
  parent: wikiParentChainArgs(WIKI_PARENT_CHAIN_DEPTH),
  tags: {
    select: wikiTagSelect,
    orderBy: { label: 'asc' as const },
  },
} as const;

function normalizeBlocksWithStableIds(
  blocks: unknown,
): { blocks: Array<Record<string, unknown>>; changed: boolean } {
  if (!Array.isArray(blocks)) return { blocks: [], changed: false };
  const seen = new Set<string>();
  let changed = false;
  const normalized = blocks.map((block) => {
    const entry =
      block && typeof block === 'object'
        ? ({ ...(block as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
    const nextId = rawId && !seen.has(rawId) ? rawId : randomUUID();
    if (!rawId || rawId !== nextId || seen.has(rawId)) changed = true;
    entry.id = nextId;
    seen.add(nextId);
    return entry;
  });
  return { blocks: normalized, changed };
}

function respondInlineImageNormalizationError(res: Response, error: unknown): boolean {
  if (isActiveStorageUnavailableError(error)) {
    const payload = storageUnavailableStatusPayload(error);
    res.status(payload.status).json(payload.body);
    return true;
  }
  if (error instanceof InlineImageNormalizationError) {
    res.status(400).json({ error: error.message });
    return true;
  }
  return false;
}

function redactedBlockPlaceholder(
  block: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...block,
    content: {
      redacted: true,
      message: 'This section has not been revealed yet.',
    },
    isPrivate: false,
    visibility: WikiVisibility.PARTY,
  };
}

async function redactBlocksForPresence(
  campaignId: string,
  rows: Array<{ id: string; blocks: unknown }>,
  canManage: boolean,
): Promise<Map<string, Array<Record<string, unknown>>>> {
  const result = new Map<string, Array<Record<string, unknown>>>();
  if (rows.length === 0) return result;

  const normalizedByPage = new Map<
    string,
    Array<Record<string, unknown>>
  >();
  for (const row of rows) {
    normalizedByPage.set(row.id, normalizeBlocksWithStableIds(row.blocks).blocks);
  }

  if (canManage) {
    for (const [pageId, blocks] of normalizedByPage) result.set(pageId, blocks);
    return result;
  }

  const pageState = await getContentPresenceStateMap(
    campaignId,
    ContentPresenceEntityType.WIKI_PAGE,
    rows.map((row) => row.id),
  );
  const blockRefs: Array<{
    entityType: (typeof ContentPresenceEntityType)['WIKI_BLOCK'];
    entityId: string;
    subEntityId: string;
  }> = [];
  for (const row of rows) {
    const blocks = normalizedByPage.get(row.id) ?? [];
    for (const block of blocks) {
      if (typeof block.id !== 'string') continue;
      blockRefs.push({
        entityType: ContentPresenceEntityType.WIKI_BLOCK,
        entityId: row.id,
        subEntityId: block.id,
      });
    }
  }
  const blockState = await getContentPresenceStateBySubEntityMap(
    campaignId,
    blockRefs,
  );

  const revelationCtx = buildRevelationViewerContext({ role: null, canManage });
  for (const row of rows) {
    const base = normalizedByPage.get(row.id) ?? [];
    const state =
      pageState.get(row.id) ?? ContentRevelationStates.REVEALED;
    if (!isPresenceVisibleToContext(state, revelationCtx)) {
      result.set(row.id, []);
      continue;
    }
    result.set(
      row.id,
      base.map((block) => {
        const blockId = typeof block.id === 'string' ? block.id : '';
        const key = `${ContentPresenceEntityType.WIKI_BLOCK}:${row.id}:${blockId}`;
        const blockPresenceState =
          blockState.get(key) ?? ContentRevelationStates.REVEALED;
        if (!isPresenceVisibleToContext(blockPresenceState, revelationCtx)) {
          return redactedBlockPlaceholder(block);
        }
        return block;
      }),
    );
  }

  return result;
}

async function formatWikiPageDetailResponse(
  page: {
    id: string;
    title: string;
    workspace?: string | null;
    pathKey?: string | null;
    metadata: unknown;
    parentId: string | null;
    visibility: string;
    mapAssetId?: string | null;
    blocks: unknown;
    templateType: string;
    createdAt: Date;
    updatedAt: Date;
    tags: {
      id: string;
      name: string;
      label: string;
      icon: string | null;
      color: string | null;
    }[];
    parent?: Parameters<typeof formatWikiParentChainForApi>[0];
  },
  options?: {
    canManage?: boolean;
    campaignId?: string;
    role?: string | null;
    actor?: CampaignActor;
    ownership?: {
      ownerType: string;
      ownerUserId?: string | null;
      ownerPartyId?: string | null;
      createdByUserId?: string | null;
    };
  },
) {
  const { parent, ...rest } = page;
  const canManage = options?.canManage ?? false;
  const editPayload =
    options?.actor && options?.ownership
      ? resolvePageEditBlock(options.actor, {
          ownerType: options.ownership.ownerType as import('../../../shared/campaignPolicy/pageOwnership.js').PageOwnerType,
          ownerUserId: options.ownership.ownerUserId,
          ownerPartyId: options.ownership.ownerPartyId,
        })
      : { canEdit: canManage };
  let metadata = rest.metadata;
  if (isQuestMetadataPresent(rest.metadata)) {
    const parsed = parseQuestMetadata(rest.metadata);
    const sanitized = sanitizeQuestMetadataForRole(
      parsed,
      options?.actor ? hasElevatedNarrativeView(options.actor) : canManage,
    );
    metadata = mergeQuestMetadata(rest.metadata, sanitized);
  }
  if (isSceneMetadataPresent(rest.metadata)) {
    const parsed = parseSceneMetadata(rest.metadata);
    const sanitized = sanitizeSceneMetadataForRole(parsed, canManage);
    metadata = mergeSceneMetadata(rest.metadata, sanitized);
  }
  if (options?.campaignId && !(options.actor ? hasElevatedNarrativeView(options.actor) : canManage)) {
    const { hiddenEraIds, redactEraReferences } = await import('../lib/eraDisclosure.js');
    metadata = redactEraReferences(metadata, await hiddenEraIds(options.campaignId));
  }
  const normalizedBlocks = normalizeBlocksWithStableIds(rest.blocks);
  let responseBlocks = normalizedBlocks.blocks;

  if (!canManage && options?.campaignId) {
    const pagePresence = await getContentPresenceStateMap(
      options.campaignId,
      ContentPresenceEntityType.WIKI_PAGE,
      [rest.id],
    );
    const pageState =
      pagePresence.get(rest.id) ?? ContentRevelationStates.REVEALED;
    const revelationCtx = buildRevelationViewerContext({
      role: options?.role ?? null,
      canManage: false,
    });
    if (!isPresenceVisibleToContext(pageState, revelationCtx)) {
      responseBlocks = [];
    } else if (responseBlocks.length > 0) {
      const blockRefs = responseBlocks.map((block) => ({
        entityType: ContentPresenceEntityType.WIKI_BLOCK,
        entityId: rest.id,
        subEntityId:
          typeof block.id === 'string' ? block.id : null,
      }));
      const blockPresence = await getContentPresenceStateBySubEntityMap(
        options.campaignId,
        blockRefs,
      );
      responseBlocks = responseBlocks.map((block) => {
        const blockId = typeof block.id === 'string' ? block.id : '';
        const state =
          blockPresence.get(
            `${ContentPresenceEntityType.WIKI_BLOCK}:${rest.id}:${blockId}`,
          ) ?? ContentRevelationStates.REVEALED;
        if (!isPresenceVisibleToContext(state, revelationCtx)) {
          return redactedBlockPlaceholder(block);
        }
        return block;
      });
    }
  }

  const formatted = {
    id: rest.id,
    title: rest.title,
    workspace: rest.workspace ?? null,
    pathKey: rest.pathKey ?? null,
    parentId: rest.parentId,
    visibility: rest.visibility,
    mapAssetId: rest.mapAssetId ?? null,
    metadata,
    blocks: responseBlocks,
    templateType: rest.templateType,
    createdAt: rest.createdAt.toISOString(),
    updatedAt: rest.updatedAt.toISOString(),
    parent: formatWikiParentChainForApi(parent),
    tags: await formatTagsForApiEnriched(rest.tags),
  };

  if (options?.campaignId) {
    const viewerCtx = await buildNarrativeViewerContextFromCampaign(
      options.campaignId,
      (options.role as import('../types/domain.js').CampaignMemberRole | null) ??
        null,
    );
    const stored = await getPageNarrativeStatus(options.campaignId, rest.id);
    const effective = resolveEffectivePageNarrativeStatus({
      stored,
      metadata,
    });
    const withNarrativeStatus = {
      ...formatted,
      narrativeStatus: projectStoredPageNarrativeStatus(
        stored,
        viewerCtx,
        effective,
      ),
      canEdit: editPayload.canEdit,
      ...(editPayload.editBlock ? { editBlock: editPayload.editBlock } : {}),
      ...(options.ownership
        ? {
            ownership: {
              type: options.ownership.ownerType,
              ownerUserId: options.ownership.ownerUserId ?? null,
              ownerPartyId: options.ownership.ownerPartyId ?? null,
              createdByUserId: options.ownership.createdByUserId ?? null,
            },
          }
        : {}),
    };
    return applyWikiContentDecorators(withNarrativeStatus, {
      campaignId: options.campaignId,
      role: options.role ?? null,
    });
  }

  return {
    ...formatted,
    canEdit: editPayload.canEdit,
    ...(editPayload.editBlock ? { editBlock: editPayload.editBlock } : {}),
  };
}

function parseTagColorValue(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'color must be a string or null' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (!/^#[0-9A-Fa-f]{3}([0-9A-Fa-f]{3})?$/.test(trimmed)) {
    return { ok: false, error: 'color must be a hex value like #abc or #aabbcc' };
  }
  return { ok: true, value: trimmed };
}

function canModifySessionNote(
  actor: CampaignActor,
  userId: string | null | undefined,
  metadata: unknown,
): boolean {
  if (policyCan(actor, CampaignCapabilities.NOTES_MODERATE)) {
    return true;
  }
  if (!userId || actor.kind !== 'member') return false;
  if (actor.membershipRole === CampaignMemberRoles.OBSERVER) return false;
  return getSessionNoteAuthorId(metadata) === userId;
}

function extractSessionNoteMarkdown(blocks: unknown): string {
  const rawBlocks: any[] = Array.isArray(blocks) ? (blocks as any[]) : [];
  const textBlock =
    rawBlocks.find((block) => block?.id === 'session-note-body') ??
    rawBlocks.find((block) => block?.type === 'text-tiptap');
  const markdown =
    typeof textBlock?.content?.markdown === 'string'
      ? textBlock.content.markdown
      : '';
  return markdown.trim();
}

function compareSessionNoteTitles(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function sortSessionNotePages<T extends { title: string }>(pages: T[]): T[] {
  return [...pages].sort((a, b) => compareSessionNoteTitles(a.title, b.title));
}

async function expandSessionNoteDeleteIds(
  campaignId: string,
  pageIds: string[],
): Promise<string[]> {
  const pages = await prisma.wikiPage.findMany({
    where: { campaignId, id: { in: pageIds } },
    select: { id: true, metadata: true },
  });

  const expanded = new Set(pageIds);
  for (const page of pages) {
    const meta = parseSessionNoteMetadata(page.metadata);
    if (!meta.isSessionAnchor) continue;

    const groupCtx = await resolveSessionGroupContext(campaignId, {
      pageId: page.id,
    });
    if (!groupCtx) continue;

    const authorPages = await fetchAuthorPagesForSession(
      campaignId,
      groupCtx.sessionGroupId,
      groupCtx.timelinePointId,
    );
    for (const authorPage of authorPages) {
      expanded.add(authorPage.id);
    }
  }

  return [...expanded];
}

async function runWikiDataInterceptors(
  res: Response,
  input: Parameters<typeof runDataInterceptors>[0],
): Promise<Record<string, unknown> | null> {
  try {
    return await runDataInterceptors(input);
  } catch (err) {
    if (err instanceof InterceptorRejectedError) {
      res.status(422).json({ error: err.message });
      return null;
    }
    throw err;
  }
}

export async function getWikiTree(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);

  await ensureQuickAccessCategoryTitle(ctx.campaignId);
  await ensureRemoveLegacyDashboardWikiPage(ctx.campaignId);
  await ensureChronologyWikiWorkspaces(ctx.campaignId);
  await ensureNarrativeThreadsSystemCategoryKey(ctx.campaignId);
  if (audience.preview) await ensureNarrativeScenesSystemCategoryKey(ctx.campaignId);
  await ensureDowntimeSystemCategoryKey(ctx.campaignId);

  const [campaign, pages, members] = await Promise.all([
    prisma.campaign.findUnique({
      where: { id: ctx.campaignId },
      select: {
        id: true,
        name: true,
        handle: true,
        updatedAt: true,
        sidebarConfig: true,
        themePreset: true,
        appearanceProfile: true,
        allowPlayerChronologyManagement: true,
        campaignIntegrations: true,
        discoverability: true,
      },
    }),
    prisma.wikiPage.findMany({
      where: { campaignId: ctx.campaignId, deletedAt: null },
      select: wikiPageSelect,
    }),
    prisma.campaignMember.findMany({
      where: {
        campaignId: ctx.campaignId,
        role: CampaignMemberRoles.PARTICIPANT,
      },
      include: {
        user: { select: { id: true, email: true, displayName: true } },
        identityPage: {
          select: { id: true, title: true, visibility: true },
        },
      },
      orderBy: { user: { email: 'asc' } },
    }),
  ]);

  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }

  let sidebarConfig = normalizeSidebarConfig(campaign.sidebarConfig);
  if (isSidebarConfigBlank(campaign.sidebarConfig)) {
    sidebarConfig = normalizeSidebarConfig(null);
    await prisma.campaign.update({
      where: { id: ctx.campaignId },
      data: { sidebarConfig: toInputJsonValue(sidebarConfig) },
    });
  }

  sidebarConfig = audience.preview ? normalizeSidebarConfig(null) : await enrichSidebarConfigWithIconUrls(sidebarConfig);

  let treePages = pages;
  if (audience.preview) {
    treePages = (await projectAdventurePages(ctx.campaignId,
      pages.filter(page => !isWorkshopInfrastructurePage(page.metadata)), audience.canViewPage))
      .map(page => ({ ...page, featuredImageId: null }));
  }

  if (audience.preview || !hasElevatedNarrativeView(ctx.actor)) {
    const hidden = await hiddenEraIds(ctx.campaignId);
    for (const page of treePages) page.metadata = redactEraReferences(page.metadata, hidden) as typeof page.metadata;
  }
  const tree = buildWikiTree(treePages, audience.visibilityViewer);

  const lastWikiUpdate = treePages.reduce<Date | null>((latest, page) => {
    if (!latest || page.updatedAt > latest) return page.updatedAt;
    return latest;
  }, null);
  const visibleIdentityIds = new Set(filterAdventureAudiencePages(treePages, visibility =>
    canViewWikiPage(visibility, audience.visibilityViewer)).map(page => page.id));

  res.json({
    tree,
    campaign: {
      id: campaign.id,
      slug: campaign.handle,
      name: campaign.name,
      updatedAt: (lastWikiUpdate ?? campaign.updatedAt).toISOString(),
      role: ctx.role,
      isMember: ctx.isMember,
      isCampaignOwner: ctx.isCampaignOwner,
      campaignOwnerUserId: ctx.campaignOwnerUserId,
      sidebarConfig: sidebarConfig,
      themePreset: campaign.themePreset ?? 'dark',
      appearanceProfile: serializeAppearanceProfileForApi(
        resolveCampaignAppearanceProfile(campaign),
      ),
      allowPlayerChronologyManagement: campaign.allowPlayerChronologyManagement,
      discoverability: ctx.discoverability,
      partyId: ctx.partyId,
      chronologyContributor: ctx.chronologyContributor,
      roleCapabilityOverrides: ctx.roleCapabilityOverrides,
      campaignIntegrations: parseCampaignIntegrations(campaign.campaignIntegrations),
    },
    players: members.map((m, index) => {
      const visibleIdentity = !m.identityPage || visibleIdentityIds.has(m.identityPage.id);
      const identity = mapMemberToIdentityFields(visibleIdentity ? m : { ...m, identityPage: null }, index);
      return {
        id: m.userId,
        label: identity.label,
        playerContext: identity.playerContext,
        displayName: identity.displayName,
        identityPageId: identity.identityPageId,
        role: m.role,
      };
    }),
    playerSessionNotesFolderTitle: PLAYER_SESSION_NOTES_TITLE,
  });
}

export async function previewCreatePageMarkdownImport(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;

  if (!policyCan(ctx.actor, CampaignCapabilities.PAGE_CREATE)) {
    res.status(403).json({ error: 'Forbidden: cannot create pages' });
    return;
  }

  const { markdown, categoryTitle, filename } = req.body as {
    markdown?: string;
    categoryTitle?: string;
    filename?: string;
  };

  if (typeof markdown !== 'string' || !markdown.trim()) {
    res.status(400).json({ error: 'markdown is required' });
    return;
  }

  if (typeof categoryTitle !== 'string' || !categoryTitle.trim()) {
    res.status(400).json({ error: 'categoryTitle is required' });
    return;
  }

  try {
    const result = buildCreatePageImportPrefill(markdown, categoryTitle.trim(), {
      filename: typeof filename === 'string' ? filename : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to parse markdown import',
    });
  }
}

export async function confirmCharacterSheetImport(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  if (!Object.prototype.hasOwnProperty.call(body, 'characterSheetImport')) {
    res.status(400).json({ error: 'Character sheet confirmation data is required.' });
    return;
  }
  trustedCharacterSheetConfirmationRequests.add(req);
  try { await createWikiPage(req, res); }
  finally { trustedCharacterSheetConfirmationRequests.delete(req); }
}

export async function createWikiPage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const trustedImportOperation = trustedCharacterSheetConfirmationRequests.has(req);
  const hasImportMarker = Boolean(req.body && typeof req.body === 'object' && Object.prototype.hasOwnProperty.call(req.body, 'characterSheetImport'));
  if (hasImportMarker !== trustedImportOperation) {
    res.status(400).json({ error: trustedImportOperation ? 'Character sheet confirmation data is required.' : 'Character sheet import mode is only available through the confirmation endpoint.' });
    return;
  }
  const { temporal, rest } = extractTemporalFromBody(req.body);
  const {
    id: requestedId,
    title,
    parentId,
    metadata,
    blocks,
    tags,
    visibility,
    initialThreadLifecycle,
    characterSheetImport,
    artworkDataUrl,
  } = rest as {
    id?: string;
    title?: string;
    parentId?: string | null;
    metadata?: Record<string, unknown>;
    blocks?: Array<Record<string, unknown>>;
    tags?: WikiTagInput[];
    visibility?: string;
    initialThreadLifecycle?: string;
    characterSheetImport?: unknown;
    artworkDataUrl?: unknown;
  };

  let selectedImportMechanics: ReturnType<typeof parseSelectedImportMechanics> = [];
  let importedPortraitBuffer: Buffer | undefined;
  let importIdempotencyKey: string | undefined;
  let importRequestHash: string | undefined;
  if (characterSheetImport !== undefined) {
    if (!characterSheetImport || typeof characterSheetImport !== 'object' || Array.isArray(characterSheetImport)) {
      res.status(400).json({ error: 'Character sheet confirmation payload is malformed.' }); return;
    }
    try {
      selectedImportMechanics = parseSelectedImportMechanics((characterSheetImport as Record<string, unknown>).mechanics);
      importIdempotencyKey = validateCharacterSheetImportIdempotencyKey(req.get('Idempotency-Key'));
    } catch (error) {
      if (error instanceof CharacterSheetImportConfirmationError) { res.status(error.status).json({ error: error.message }); return; }
      throw error;
    }
    if (artworkDataUrl !== undefined) {
      if (typeof artworkDataUrl !== 'string' || artworkDataUrl.length > 5_600_000) { res.status(400).json({ error: 'Selected portrait is too large.' }); return; }
      const match = artworkDataUrl.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]*={0,2})$/);
      if (!match) { res.status(400).json({ error: 'Selected portrait must be a PNG or JPEG image.' }); return; }
      importedPortraitBuffer = Buffer.from(match[2]!, 'base64');
      if (importedPortraitBuffer.length > 4 * 1024 * 1024) { res.status(413).json({ error: 'Selected portrait exceeds the 4 MB portrait limit. Remove it or choose a smaller image.' }); return; }
    }
  } else if (artworkDataUrl !== undefined) {
    res.status(400).json({ error: 'Portrait uploads are only accepted with character sheet confirmation.' }); return;
  }

  let resolvedTemporal;
  try {
    resolvedTemporal = resolveTemporalFromRequest(req, temporal);
    if (!validateTemporalEnvelope(res, temporal, resolvedTemporal)) return;
  } catch (err) {
    rejectTemporalError(res, err);
    return;
  }
  const temporalActor = buildTemporalActor(req);
  const temporalProvenance = resolvedTemporal?.provenance ?? 'user';
  const temporalAuthority = resolvedTemporal?.authority;
  let temporalEventAt: Date | undefined;

  if (!title?.trim()) {
    res.status(400).json({ error: 'Page title is required' });
    return;
  }

  if (!policyCan(ctx.actor, CampaignCapabilities.PAGE_CREATE)) {
    res.status(403).json({ error: 'Forbidden: cannot create pages' });
    return;
  }

  const resolvedParentId =
    typeof parentId === 'string' && parentId.trim() ? parentId.trim() : null;

  const lorePageId =
    typeof requestedId === 'string' && requestedId.trim() ? requestedId.trim() : null;
  if (lorePageId && !/^event-[a-zA-Z0-9_-]+$/.test(lorePageId)) {
    res.status(400).json({ error: 'Invalid event lore page id.' });
    return;
  }
  for (const field of ['chronologyEventId', 'chronologyEraId']) {
    if (req.body[field] !== undefined && (typeof req.body[field] !== 'string' || !req.body[field].trim())) {
      res.status(400).json({ error: 'Choose a valid chronology record.' }); return;
    }
  }
  if ((req.body.chronologyEventId || lorePageId) && req.body.chronologyEraId) {
    res.status(400).json({ error: 'Create a page for one chronology record at a time.' }); return;
  }
  const eventId = typeof req.body.chronologyEventId === 'string' ? req.body.chronologyEventId : lorePageId?.slice('event-'.length);
  if (lorePageId && eventId !== lorePageId.slice('event-'.length)) {
    res.status(400).json({ error: 'Event lore page id does not match the chronology event.' }); return;
  }
  if (eventId) {
    if (!chronologyCanManage(ctx)) { res.status(403).json({ error: 'Chronology management is not permitted.' }); return; }
    const event = await prisma.calendarEvent.findFirst({ where: { id: eventId, calendar: { campaignId: ctx.campaignId } }, select: { visibility: true } });
    if (!event || !chronologyCanView(ctx, event.visibility)) { res.status(404).json({ error: 'Chronology record not found.' }); return; }
  }
  if (lorePageId) {
    const existingLorePage = await prisma.wikiPage.findFirst({
      where: { id: lorePageId, campaignId: ctx.campaignId },
      select: { id: true },
    });
    if (existingLorePage) {
      res.status(409).json({ error: 'Event lore page already exists.' });
      return;
    }
  }

  let parent: { id: string; title: string; workspace?: string | null; metadata?: unknown } | null = null;
  if (resolvedParentId) {
    parent = await prisma.wikiPage.findFirst({
      where: {
        id: resolvedParentId,
        campaignId: ctx.campaignId,
      },
      select: { id: true, title: true, workspace: true, metadata: true },
    });

    if (!parent) {
      res.status(404).json({
        error: 'Parent page not found in this campaign',
      });
      return;
    }
    if (characterSheetImport !== undefined) {
      const parentMetadata = parent.metadata && typeof parent.metadata === 'object' ? parent.metadata as Record<string, unknown> : {};
      const isCharacterRoot = parent.workspace === 'CHARACTERS' || parentMetadata.systemCategoryKey === 'characters' || parentMetadata.categoryKey === 'characters';
      if (!isCharacterRoot) { res.status(400).json({ error: 'Character sheet imports must be created in the campaign Characters category.' }); return; }
    }
  } else if (characterSheetImport !== undefined) {
    res.status(400).json({ error: 'Choose the campaign Characters category before confirming this import.' }); return;
  }

  if (characterSheetImport !== undefined) {
    const normalizedRequest = {
      title: title.trim(), parentId: resolvedParentId,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
        blocks: stripGeneratedTopLevelBlockIds(blocks),
      visibility: visibility ?? null,
      mechanics: selectedImportMechanics,
      artwork: importedPortraitBuffer?.toString('base64') ?? null,
    };
    importRequestHash = characterSheetImportRequestHash(normalizedRequest);
    const receipt = await prisma.assetOperationIdempotency.findUnique({ where: {
      campaignId_userId_operation_key: { campaignId: ctx.campaignId, userId: req.user!.id, operation: 'character_sheet_import.create', key: importIdempotencyKey! },
    } });
    if (receipt && receipt.expiresAt > new Date()) {
      if (receipt.requestHash !== importRequestHash) { res.status(409).json({ error: 'This confirmation key was already used for different character data.' }); return; }
      const existingPage = await prisma.wikiPage.findFirst({ where: { id: receipt.resourceId, campaignId: ctx.campaignId, deletedAt: null }, select: wikiPageSelect });
      if (!existingPage) { res.status(410).json({ error: 'The character created by this confirmation no longer exists.' }); return; }
      if (!canViewWikiPage(existingPage.visibility, ctx)) { res.status(403).json({ error: 'Forbidden: page not visible to your role' }); return; }
      await sendCharacterSheetImportReplay(res, existingPage as any, ctx, req.user?.id);
      return;
    }
  }

  if (importedPortraitBuffer) {
    if (!policyCan(ctx.actor, CampaignCapabilities.ASSETS_UPLOAD)) { res.status(403).json({ error: 'You do not have permission to upload character artwork. Remove the selected portrait or ask a campaign manager for upload access.' }); return; }
    const portraitLimit = Math.min(4 * 1024 * 1024, await getMaxUploadSizeBytes());
    if (importedPortraitBuffer.length > portraitLimit) { res.status(413).json({ error: `Selected portrait exceeds the configured ${Math.floor(portraitLimit / (1024 * 1024))} MB upload limit. Remove it or choose a smaller image.` }); return; }
  }

  const createMetadata =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? { ...metadata }
      : {};
  if (characterSheetImport !== undefined) createMetadata.entityCategory = 'characters';
  let resolvedBlocks: Array<Record<string, unknown>> | null =
    Array.isArray(blocks) && blocks.length > 0 ? blocks : null;

  if (!resolvedBlocks) {
    if (lorePageId) {
      const eventDescription = await loadCalendarEventDescriptionForLorePage(
        ctx.campaignId,
        lorePageId,
      );
      resolvedBlocks = buildEventLoreBlocks(eventDescription) as any;
    } else {
      resolvedBlocks = buildDefaultBlocks(
        'DEFAULT',
        readEntityCategoryFromMetadata(createMetadata),
      ) as any;
    }
  }
  const normalizedCreateBlocks = normalizeBlocksWithStableIds(resolvedBlocks);
  resolvedBlocks = normalizedCreateBlocks.blocks;

  if (req.body.chronologyEventId || lorePageId) createMetadata.chronologyDocument = 'event';
  if (req.body.chronologyEraId) createMetadata.chronologyDocument = 'era';
  const baseMetadata = createMetadata;

  const intercepted = await runWikiDataInterceptors(res, {
    entity: 'wikiPage',
    phase: InterceptorPhases.BEFORE_CREATE,
    campaignId: ctx.campaignId,
    payload: {
      title: title.trim(),
      parentId: resolvedParentId,
      visibility:
        visibility === 'Public' ||
        visibility === 'Party' ||
        visibility === 'DM_Only'
          ? visibility
          : WikiVisibility.PARTY,
      templateType: 'DEFAULT',
      metadata: baseMetadata,
    },
  });
  if (!intercepted) return;

  const interceptedTitle =
    typeof intercepted.title === 'string' && intercepted.title.trim()
      ? intercepted.title.trim()
      : title.trim();
  const interceptedVisibility =
    intercepted.visibility === 'Public' ||
    intercepted.visibility === 'Party' ||
    intercepted.visibility === 'DM_Only'
      ? intercepted.visibility
      : WikiVisibility.PARTY;
  let interceptedMetadata =
    intercepted.metadata && typeof intercepted.metadata === 'object' && !Array.isArray(intercepted.metadata)
      ? (intercepted.metadata as Record<string, unknown>)
      : baseMetadata;
  if (characterSheetImport !== undefined) interceptedMetadata = { ...interceptedMetadata, entityCategory: 'characters' };

  let threadCreateInitialLifecycle: NarrativeLifecycleState | null = null;
  let sceneCreateInitialLifecycle: NarrativeLifecycleState | null = null;
  if (isExplicitThreadCreate(interceptedMetadata)) {
    const boot = bootstrapThreadPageOnCreate({
      metadata: interceptedMetadata,
      initialThreadLifecycle,
      blocks: resolvedBlocks,
    });
    if (!boot.ok) {
      res.status(boot.status).json({ error: boot.error });
      return;
    }
    interceptedMetadata = boot.metadata;
    resolvedBlocks = boot.blocks;
    threadCreateInitialLifecycle = boot.initialLifecycle;
  }

  if (isExplicitSceneCreate(interceptedMetadata)) {
    const boot = bootstrapScenePageOnCreate({
      metadata: interceptedMetadata,
      initialSceneLifecycle: (intercepted as Record<string, unknown>).initialSceneLifecycle,
      blocks: resolvedBlocks,
    });
    if (!boot.ok) {
      res.status(boot.status).json({ error: boot.error });
      return;
    }
    interceptedMetadata = boot.metadata;
    resolvedBlocks = boot.blocks;
    sceneCreateInitialLifecycle = boot.initialLifecycle;
  }

  if (isObjectiveMetadataPresent(interceptedMetadata)) {
    interceptedMetadata = mergeObjectiveMetadata(interceptedMetadata, {});
    if (!resolvedBlocks) {
      resolvedBlocks = buildObjectiveDefaultBlocks();
    }
  }

  const campaignRow = await prisma.campaign.findUnique({
    where: { id: ctx.campaignId },
    select: { createdAt: true },
  });

  let temporalPageData: { createdAt?: Date; updatedAt?: Date } = {};
  try {
    const applied = applyWikiPageTemporalData(
      {},
      resolvedTemporal,
      temporalActor,
      { campaignCreatedAt: campaignRow?.createdAt, now: new Date() },
    );
    temporalPageData = applied.data;
    temporalEventAt = applied.data.updatedAt ?? applied.data.createdAt;
  } catch (err) {
    rejectTemporalError(res, err);
    return;
  }

  const interceptedTemplateType = resolveLiveCreateWikiPageKind({
    metadata: interceptedMetadata,
    sceneBootstrapped: sceneCreateInitialLifecycle !== null,
  });

  const existingRows = await loadCampaignWikiPathKeyRows(ctx.campaignId);
  const pathRouting = await assignPathKeyForNewPage(
        ctx.campaignId,
        {
          id: 'pending',
          title: interceptedTitle,
          parentId: resolvedParentId,
          templateType: interceptedTemplateType,
          metadata: interceptedMetadata,
        },
        existingRows,
      );

  const ownershipBody = rest as { ownerType?: string | null };
  const ownership = resolveDefaultPageOwnership({
    creatorUserId: req.user!.id,
    creatorRole: ctx.role,
    defaultPartyId: ctx.partyId,
    requestedOwnerType: ownershipBody.ownerType,
    workspace: pathRouting.workspace,
    templateType: interceptedTemplateType,
  });

  let createdInlineImageAssetIds: string[] = [];
  try {
    const normalizedInlineImages = await normalizeInlineImages({
      campaignId: ctx.campaignId,
      document: resolvedBlocks,
      uploadedByUserId: req.user?.id,
      visibility: interceptedVisibility,
    });
    resolvedBlocks = normalizedInlineImages.document as Array<Record<string, unknown>>;
    createdInlineImageAssetIds = normalizedInlineImages.createdAssetIds;
  } catch (error) {
    if (respondInlineImageNormalizationError(res, error)) return;
    throw error;
  }

  let page;
  let duplicateImport = false;
  let portraitStorageUrls: string[] = [];
  try {
    const creationResult = await prisma.$transaction(async tx => {
      if (importIdempotencyKey && importRequestHash) {
        const receipt = await tx.assetOperationIdempotency.findUnique({ where: {
          campaignId_userId_operation_key: { campaignId: ctx.campaignId, userId: req.user!.id, operation: 'character_sheet_import.create', key: importIdempotencyKey },
        } });
        if (receipt && receipt.expiresAt > new Date()) {
          if (receipt.requestHash !== importRequestHash) throw new CharacterSheetImportConfirmationError('This confirmation key was already used for different character data.', 409);
          const existingPage = await tx.wikiPage.findFirst({ where: { id: receipt.resourceId, campaignId: ctx.campaignId, deletedAt: null }, select: wikiPageSelect });
          if (!existingPage) throw new CharacterSheetImportConfirmationError('The character created by this confirmation no longer exists.', 410);
          if (!canViewWikiPage(existingPage.visibility, ctx)) throw new CharacterSheetImportConfirmationError('Forbidden: page not visible to your role', 403);
          return { page: existingPage, duplicate: true };
        }
        if (receipt) await tx.assetOperationIdempotency.delete({ where: { id: receipt.id } });
      }
      if (req.body.chronologyEventId || req.body.chronologyEraId || lorePageId) await tx.campaign.update({ where: { id: ctx.campaignId }, data: { updatedAt: new Date() } });
      const createdPage = await tx.wikiPage.create({
        data: {
          ...(lorePageId ? { id: lorePageId } : {}),
          campaignId: ctx.campaignId,
          title: interceptedTitle,
          parentId: resolvedParentId,
          visibility: interceptedVisibility,
          metadata: interceptedMetadata as any,
          blocks: resolvedBlocks as any,
          templateType: interceptedTemplateType,
          workspace: pathRouting.workspace,
          pathKey: pathRouting.pathKey,
          ownerType: ownership.ownerType,
          ownerUserId: ownership.ownerUserId,
          ownerPartyId: ownership.ownerPartyId,
          createdByUserId: ownership.createdByUserId,
          ...(temporalPageData.createdAt ? { createdAt: temporalPageData.createdAt } : {}),
          ...(temporalPageData.updatedAt ? { updatedAt: temporalPageData.updatedAt } : {}),
        },
        select: wikiPageSelect,
      });
      if (importedPortraitBuffer) {
        const ingested = await ingestImageBuffer({ campaignId: ctx.campaignId, buffer: importedPortraitBuffer, type: AssetTypes.GENERIC, uploadedByUserId: req.user!.id, visibility: interceptedVisibility, db: tx });
        portraitStorageUrls = [ingested.location.urls.originalUrl, ingested.location.urls.displayUrl, ingested.location.urls.thumbnailUrl].filter((url): url is string => Boolean(url));
        await tx.wikiPage.update({ where: { id: createdPage.id }, data: { featuredImageId: ingested.asset.id } });
      }
      if (importIdempotencyKey && importRequestHash) await persistCharacterSheetImportRows(tx, {
        campaignId: ctx.campaignId, userId: req.user!.id,
        idempotencyKey: importIdempotencyKey, requestHash: importRequestHash,
        page: createdPage, mechanics: selectedImportMechanics,
      });
      const eraId = typeof req.body.chronologyEraId === 'string' ? req.body.chronologyEraId : null;
      if (eventId) await linkChronologyPage(tx, ctx, 'events', eventId, createdPage.id, true);
      if (eraId) await linkChronologyPage(tx, ctx, 'eras', eraId, createdPage.id, true);
      return { page: await tx.wikiPage.findUniqueOrThrow({ where: { id: createdPage.id }, select: wikiPageSelect }), duplicate: false };
    }, { timeout: importedPortraitBuffer ? 30_000 : 5_000 });
    page = creationResult.page;
    duplicateImport = creationResult.duplicate;
  } catch (error) {
    await cleanupNormalizedInlineImages(createdInlineImageAssetIds);
    await deleteAssetStoragePointers(portraitStorageUrls);
    if (error instanceof CharacterSheetImportConfirmationError) { res.status(error.status).json({ error: error.message }); return; }
    if (error instanceof UploadValidationError) { res.status(400).json({ error: error.message }); return; }
    if (importIdempotencyKey && importRequestHash && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const receipt = await prisma.assetOperationIdempotency.findUnique({ where: {
        campaignId_userId_operation_key: { campaignId: ctx.campaignId, userId: req.user!.id, operation: 'character_sheet_import.create', key: importIdempotencyKey },
      } });
      if (receipt && receipt.requestHash !== importRequestHash) {
        res.status(409).json({ error: 'This confirmation key was already used for different character data.' }); return;
      }
      if (receipt?.requestHash === importRequestHash) {
        const existingPage = await prisma.wikiPage.findFirst({ where: { id: receipt.resourceId, campaignId: ctx.campaignId, deletedAt: null }, select: wikiPageSelect });
        if (!existingPage) { res.status(410).json({ error: 'The character created by this confirmation no longer exists.' }); return; }
        if (!canViewWikiPage(existingPage.visibility, ctx)) { res.status(403).json({ error: 'Forbidden: page not visible to your role' }); return; }
        await sendCharacterSheetImportReplay(res, existingPage as any, ctx, req.user?.id); return;
      }
    }
    if (error instanceof EraError || error instanceof ChronologyWorkspaceError) { res.status(error.status).json({ error: error.message }); return; }
    throw error;
  }

  if (duplicateImport) {
    await cleanupNormalizedInlineImages(createdInlineImageAssetIds);
    await sendCharacterSheetImportReplay(res, page, ctx, req.user?.id); return;
  }

  if (importIdempotencyKey) {
    try {
      await synchronizeCharacterSheetImportPage({ campaignId: ctx.campaignId, pageId: page.id, blocks: resolvedBlocks, userId: req.user?.id, emitEvents: true });
    } catch (error) {
      console.error('[character-sheet-import] synchronization incomplete after commit', { campaignId: ctx.campaignId, pageId: page.id, error });
      res.status(503).json({ error: 'Character data was committed, but its wiki synchronization is incomplete. Retry confirmation with the same Idempotency-Key.' });
      return;
    }
  } else {
    await ensurePageNarrativeStatusOnCreate({ campaignId: ctx.campaignId, wikiPageId: page.id });
    await syncWikiLinksForSourcePage(prisma, {
      campaignId: ctx.campaignId,
      sourcePageId: page.id,
      blocks: resolvedBlocks ?? [],
      actorUserId: req.user?.id,
      emitEvents: true,
      suppressSocialNotifications: true,
      narrativeSource: temporalProvenance,
      narrativeAuthority: temporalAuthority,
      eventAt: temporalEventAt ?? page.updatedAt,
      isInitialCreate: true,
    });
  }

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'CREATE',
      entityId: page.id,
      entityName: page.title,
      parentContext: parent?.title ?? null,
      parentId: resolvedParentId,
      newBlocks: resolvedBlocks,
      previousBlocks: null,
      provenance: temporalProvenance !== 'user' ? temporalProvenance : undefined,
    });
  }

  dispatchDomainEvent({
    type: CoreDomainEvents.WIKI_CREATED,
    campaignId: ctx.campaignId,
    actorId: req.user?.id,
    resourceType: 'wiki_page',
    resourceId: page.id,
    payload: toWikiPageEventDto(page),
  });

  const parentRows = await prisma.wikiPage.findMany({
    where: { campaignId: ctx.campaignId },
    select: { id: true, parentId: true },
  });
  const parentById = new Map(
    parentRows.map((row) => [row.id, { parentId: row.parentId }]),
  );

  const questsRootId = await ensureQuestsSystemCategoryKey(ctx.campaignId);
  if (
    questsRootId &&
    resolvedParentId &&
    (interceptedTemplateType === 'QUEST' ||
      resolvedParentId === questsRootId ||
      isDescendantOfQuestsRoot(resolvedParentId, questsRootId, parentById))
  ) {
    const questMeta = parseQuestMetadata(interceptedMetadata);
    const initialState = initialQuestLifecycleFromWikiVisibility({
      visibility: interceptedVisibility,
      questStatus: questMeta.questStatus,
    });
    await createDefaultQuestLifecycle(ctx.campaignId, page.id, {
      initialState,
      actorUserId: req.user?.id,
    });
    const existingBlocks = Array.isArray(page.blocks) ? (page.blocks as { type?: string }[]) : [];
    const questBlockPatch = !existingBlocks.some((block) => block.type === 'entity-quest-properties')
      ? { blocks: buildQuestDefaultBlocks() as never }
      : {};
    if (page.templateType !== 'QUEST' || Object.keys(questBlockPatch).length > 0) {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { templateType: 'QUEST', ...questBlockPatch },
      });
      if (Object.keys(questBlockPatch).length > 0) {
        await cleanupNormalizedInlineImages(createdInlineImageAssetIds);
        createdInlineImageAssetIds = [];
        resolvedBlocks = buildQuestDefaultBlocks() as Array<Record<string, unknown>>;
      }
    }
  }

  const threadsRootId = await ensureNarrativeThreadsSystemCategoryKey(ctx.campaignId);
  if (
    threadsRootId &&
    resolvedParentId &&
    (resolvedParentId === threadsRootId ||
      isDescendantOfThreadsRoot(resolvedParentId, threadsRootId, parentById) ||
      isThreadMetadataPresent(interceptedMetadata))
  ) {
    const lifecycleInitial =
      threadCreateInitialLifecycle ?? DEFAULT_QUEST_LIFECYCLE_STATE;
    await createDefaultThreadLifecycle(ctx.campaignId, page.id, {
      initialState: lifecycleInitial,
      actorUserId: req.user?.id,
    });
    if (!isThreadMetadataPresent(interceptedMetadata)) {
      const merged = mergeThreadMetadata(interceptedMetadata, {});
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { metadata: merged as never },
      });
    }
    const existingBlocks = Array.isArray(page.blocks) ? (page.blocks as { type?: string }[]) : [];
    if (!existingBlocks.some((block) => block.type === 'entity-thread-properties')) {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { blocks: buildThreadDefaultBlocks() as never },
      });
    }
    const { syncEntityRelationsForWikiPage } = await import(
      '../lib/entityRelationSyncService.js'
    );
    await syncEntityRelationsForWikiPage(prisma, ctx.campaignId, page.id);
  }

  const scenesRootId = await ensureNarrativeScenesSystemCategoryKey(ctx.campaignId);
  if (
    scenesRootId &&
    resolvedParentId &&
    (resolvedParentId === scenesRootId ||
      isDescendantOfScenesRoot(resolvedParentId, scenesRootId, parentById) ||
      isSceneMetadataPresent(interceptedMetadata))
  ) {
    const lifecycleInitial =
      sceneCreateInitialLifecycle ?? DEFAULT_QUEST_LIFECYCLE_STATE;
    await createDefaultSceneLifecycle(ctx.campaignId, page.id, {
      initialState: lifecycleInitial,
      actorUserId: req.user?.id,
    });
    if (!isSceneMetadataPresent(interceptedMetadata)) {
      const merged = mergeSceneMetadata(interceptedMetadata, {});
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { metadata: merged as never, templateType: 'SCENE' },
      });
    } else if (page.templateType !== 'SCENE') {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { templateType: 'SCENE' },
      });
    }
    const existingBlocks = Array.isArray(page.blocks) ? (page.blocks as { type?: string }[]) : [];
    if (!existingBlocks.some((block) => block.type === 'entity-scene-properties')) {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { blocks: buildSceneDefaultBlocks() as never },
      });
    }
    const { syncEntityRelationsForWikiPage } = await import(
      '../lib/entityRelationSyncService.js'
    );
    await syncEntityRelationsForWikiPage(prisma, ctx.campaignId, page.id);
  }

  if (
    interceptedTemplateType === 'OBJECTIVE' ||
    isObjectiveMetadataPresent(interceptedMetadata)
  ) {
    if (page.templateType !== 'OBJECTIVE') {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { templateType: 'OBJECTIVE' },
      });
    }
    const existingBlocks = Array.isArray(page.blocks) ? (page.blocks as { type?: string }[]) : [];
    if (!existingBlocks.some((block) => block.type === 'entity-objective-properties')) {
      await prisma.wikiPage.update({
        where: { id: page.id },
        data: { blocks: buildObjectiveDefaultBlocks() as never },
      });
    }
    const { syncEntityRelationsForWikiPage } = await import(
      '../lib/entityRelationSyncService.js'
    );
    await syncEntityRelationsForWikiPage(prisma, ctx.campaignId, page.id);
  }

  if (Array.isArray(tags) && tags.length > 0) {
    try {
      await syncWikiPageTags(page.id, ctx.campaignId, tags);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid tags',
      });
      return;
    }
  }

  const responsePage =
    Array.isArray(tags) && tags.length > 0
      ? await prisma.wikiPage.findFirst({
          where: { id: page.id, campaignId: ctx.campaignId },
          select: wikiPageSelect,
        })
      : page;

  res.status(201).json({ page: responsePage ?? page });
}

export async function getWikiPageByWorkspacePath(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  await ensureChronologyWikiWorkspaces(ctx.campaignId);
  const segment = String(req.params.workspaceSegment);
  const pathKey = String(req.params.pathKey);
  const workspace = segmentToWorkspace(segment);

  if (!workspace) {
    res.status(404).json({ error: 'Unknown workspace' });
    return;
  }

  const page = await resolveWikiPageByPathKey(
    ctx.campaignId,
    workspace as CampaignWorkspace,
    pathKey,
  );

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  req.params.pageId = page.id;
  return getWikiPage(req, res);
}

export async function getWikiPage(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  await ensureChronologyWikiWorkspaces(ctx.campaignId);

  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);
  if (audience.preview) {
    const pages = await prisma.wikiPage.findMany({
      where: { campaignId: ctx.campaignId, deletedAt: null }, select: wikiPageDetailSelect,
    });
    const visible = await projectAdventurePages(ctx.campaignId, pages, audience.canViewPage);
    const page = visible.find(row => row.id === pageId);
    if (!page) { res.status(404).json({ error: 'Page not found' }); return; }
    const byId = new Map(visible.map(row => [row.id, row]));
    const parentChain = (id: string | null): unknown => {
      const parent = id ? byId.get(id) : undefined;
      return parent ? { id: parent.id, title: parent.title, parentId: parent.parentId,
        visibility: parent.visibility, parent: parentChain(parent.parentId) } : null;
    };
    res.json({ id: page.id, title: page.title, parentId: page.parentId,
      workspace: page.workspace, pathKey: page.pathKey, visibility: page.visibility,
      templateType: page.templateType,
      metadata: redactEraReferences(page.metadata, await hiddenEraIds(ctx.campaignId)), blocks: page.blocks,
      createdAt: page.createdAt.toISOString(), updatedAt: page.updatedAt.toISOString(),
      parent: parentChain(page.parentId), tags: await formatTagsForApiEnriched(page.tags),
      mapAssetId: null, canEdit: false });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId, deletedAt: null },
    select: wikiPageDetailSelect,
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (!canViewWikiPage(page.visibility, ctx)) {
    res.status(403).json({ error: 'Forbidden: page not visible to your role' });
    return;
  }

  const responsePage = page;

  res.json(
    await formatWikiPageDetailResponse(responsePage, {
      canManage: canManageNotebooks(ctx.actor),
      campaignId: ctx.campaignId,
      role: ctx.role,
      actor: ctx.actor,
      ownership: {
        ownerType: page.ownerType,
        ownerUserId: page.ownerUserId,
        ownerPartyId: page.ownerPartyId,
        createdByUserId: page.createdByUserId,
      },
    }),
  );
}

export async function updateWikiPage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const { parentId, title, tags } = req.body as {
    parentId?: string | null;
    title?: string;
    tags?: WikiTagInput[];
  };

  if (
    parentId === undefined &&
    title === undefined &&
    tags === undefined
  ) {
    res.status(400).json({
      error: 'parentId, title, or tags is required',
    });
    return;
  }

  if (tags !== undefined && !Array.isArray(tags)) {
    res.status(400).json({ error: 'tags must be an array' });
    return;
  }

  if (title !== undefined && (typeof title !== 'string' || !title.trim())) {
    res.status(400).json({ error: 'title must be a non-empty string' });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      workspace: true,
      pathKey: true,
      ownerType: true,
      ownerUserId: true,
      ownerPartyId: true,
    },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (
    !canEditPage(ctx.actor, {
      ownerType: page.ownerType as import('../../../shared/campaignPolicy/pageOwnership.js').PageOwnerType,
      ownerUserId: page.ownerUserId,
      ownerPartyId: page.ownerPartyId,
    })
  ) {
    res.status(403).json({ error: 'Forbidden: cannot edit this page' });
    return;
  }

  const previousTitle = page.title;

  let resolvedParentId: string | null | undefined;
  if (parentId !== undefined) {
    resolvedParentId =
      typeof parentId === 'string' && parentId.trim() ? parentId.trim() : null;

    if (
      await isInvalidWikiParent(ctx.campaignId, page.id, resolvedParentId)
    ) {
      res.status(400).json({
        error:
          'Cannot set parent: would create an invalid or circular hierarchy',
      });
      return;
    }

    try {
      await validateWikiParentModuleScope(
        ctx.campaignId,
        page.id,
        resolvedParentId ?? null,
      );
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Parent must stay within the same module',
      });
      return;
    }
  }

  const nextTitle = title !== undefined ? title.trim() : undefined;
  let nextPathKey: string | null | undefined;

  if (
    nextTitle !== undefined &&
    nextTitle !== previousTitle &&
    page.workspace
  ) {
    nextPathKey = await syncPathKeyForTitleChange(
      ctx.campaignId,
      page.id,
      nextTitle,
      page.workspace as CampaignWorkspace,
      page.pathKey,
    );
  }

  if (nextTitle !== undefined || parentId !== undefined || nextPathKey !== undefined) {
    await prisma.wikiPage.update({
      where: { id: page.id },
      data: {
        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
        ...(parentId !== undefined
          ? { parentId: resolvedParentId ?? null }
          : {}),
        ...(nextPathKey !== undefined ? { pathKey: nextPathKey } : {}),
      },
    });
    const { upsertWikiPageDocument } = await import('../lib/search/index/searchIndexService.js');
    await upsertWikiPageDocument(prisma, ctx.campaignId, page.id);
  }

  if (
    nextTitle !== undefined &&
    nextTitle !== previousTitle
  ) {
    await propagatePageTitleRename({
      campaignId: ctx.campaignId,
      pageId: page.id,
      oldTitle: previousTitle,
      newTitle: nextTitle,
    });
  }

  if (tags !== undefined) {
    try {
      await syncWikiPageTags(page.id, ctx.campaignId, tags);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid tags',
      });
      return;
    }
  }

  const updatedPage = await prisma.wikiPage.findFirstOrThrow({
    where: { id: page.id },
    select: wikiPageDetailSelect,
  });

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'UPDATE',
      entityId: updatedPage.id,
      entityName: updatedPage.title,
      parentId: updatedPage.parentId,
    });
  }

  res.json(
    await formatWikiPageDetailResponse(updatedPage, {
      canManage: canManageNotebooks(ctx.actor),
      campaignId: ctx.campaignId,
      role: ctx.role,
    }),
  );
}

export async function transformWikiPage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const { targetModule } = req.body as { targetModule?: string };

  if (typeof targetModule !== 'string' || !targetModule.trim()) {
    res.status(400).json({ error: 'targetModule is required' });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: {
      id: true,
      ownerType: true,
      ownerUserId: true,
      ownerPartyId: true,
    },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (
    !canEditPage(ctx.actor, {
      ownerType: page.ownerType as import('../../../shared/campaignPolicy/pageOwnership.js').PageOwnerType,
      ownerUserId: page.ownerUserId,
      ownerPartyId: page.ownerPartyId,
    })
  ) {
    res.status(403).json({ error: 'Forbidden: cannot edit this page' });
    return;
  }

  try {
    const result = await transformWikiPageInCampaign({
      campaignId: ctx.campaignId,
      pageId,
      targetModuleKey: targetModule.trim(),
      actorUserId: req.user?.id,
      actorRole: ctx.role,
      partyId: ctx.partyId,
    });

    if (req.user?.id) {
      logWikiPageActivity({
        campaignId: ctx.campaignId,
        userId: req.user.id,
        actionType: 'UPDATE',
        entityId: pageId,
        entityName: 'Transform page module',
      });
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to transform page',
    });
  }
}

export async function listCampaignWikiTags(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;

  const tags = await prisma.tag.findMany({
    where: { campaignId: ctx.campaignId },
    select: wikiTagSelect,
    orderBy: { label: 'asc' },
  });

  res.json({ tags: await formatTagsForApiEnriched(tags) });
}

export async function getTagsHub(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);
  const associationVisibility = hasElevatedNarrativeView(ctx.actor) ? 'full' : 'restricted';
  if (req.query.usage === 'unused' && associationVisibility === 'restricted') {
    res.status(400).json({ error: 'This usage filter is not available' });
    return;
  }
  const pageVisibilityWhere = wikiPageVisibilityFilter(
    hasElevatedNarrativeView(ctx.actor),
  );
  const requestedTagId =
    typeof req.query.tagId === 'string' && req.query.tagId.trim()
      ? req.query.tagId.trim()
      : undefined;

  const allTags = await prisma.tag.findMany({
    where: { campaignId: ctx.campaignId },
    select: {
      ...wikiTagSelect,
      pages: {
        where: pageVisibilityWhere,
        select: { id: true },
      },
    },
    orderBy: { label: 'asc' },
  });

  const enrichedTags = await formatTagsForApiEnriched(
    allTags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      label: tag.label,
      icon: tag.icon,
      color: tag.color,
    })),
  );
  const tags = enrichedTags.map((tag, index) => ({
    ...tag,
    pageCount: allTags[index]!.pages.length,
  }));
  const requestedFilter = req.query.usage === 'in-use' || req.query.usage === 'unused' || req.query.usage === 'no-visible-usage'
    ? req.query.usage
    : 'all';
  const visibleTags = tags.filter((tag) => {
    if (requestedFilter === 'in-use') return tag.pageCount > 0;
    if (requestedFilter === 'unused') return associationVisibility === 'full' && tag.pageCount === 0;
    if (requestedFilter === 'no-visible-usage') return associationVisibility === 'restricted' && tag.pageCount === 0;
    return true;
  });

  let selectedTagId: string | null = null;
  if (requestedTagId && visibleTags.some((tag) => tag.id === requestedTagId)) {
    selectedTagId = requestedTagId;
  } else {
    selectedTagId = requestedFilter === 'all' || requestedFilter === 'in-use'
      ? visibleTags.find((tag) => tag.pageCount > 0)?.id ?? null
      : null;
  }

  let pages: Array<{
    id: string;
    title: string;
    visibility: string;
    updatedAt: string;
    snippet: string;
  }> = [];

  if (selectedTagId) {
    const taggedPages = await prisma.wikiPage.findMany({
      where: {
        campaignId: ctx.campaignId,
        tags: { some: { id: selectedTagId } },
        ...(pageVisibilityWhere ?? {}),
      },
      select: {
        id: true,
        title: true,
        visibility: true,
        blocks: true,
        updatedAt: true,
        metadata: true,
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    });

    pages = taggedPages.map((page) => {
      const metadata = page.metadata as { description?: string } | null;
      const description =
        typeof metadata?.description === 'string'
          ? metadata.description.trim()
          : '';
      const snippet =
        description || buildContentSnippet(page.blocks as Parameters<typeof buildContentSnippet>[0]);

      return {
        id: page.id,
        title: page.title,
        visibility: page.visibility,
        updatedAt: page.updatedAt.toISOString(),
        snippet,
      };
    });
  }

  res.json({ tags: visibleTags, selectedTagId, pages, associationVisibility });
}

export async function createWikiTag(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const name = slugifyTagName(label);
  if (!name || !label) { res.status(400).json({ error: 'Tag name cannot be empty' }); return; }
  try {
    const tag = await prisma.tag.create({ data: { campaignId: ctx.campaignId, name, label }, select: wikiTagSelect });
    const [enriched] = await formatTagsForApiEnriched([tag]);
    res.status(201).json({ tag: enriched });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') { res.status(409).json({ error: 'A tag with that name already exists' }); return; }
    throw err;
  }
}

export async function deleteWikiTag(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const tagId = String(req.params.tagId).trim();
  const existing = await prisma.tag.findFirst({ where: { id: tagId, campaignId: ctx.campaignId }, select: { id: true, icon: true } });
  if (!existing) { res.status(404).json({ error: 'Tag not found' }); return; }
  await prisma.tag.delete({ where: { id: tagId } });
  await releaseTagIconAsset(ctx.campaignId, existing.icon, tagId);
  res.json({ deleted: true });
}

export async function bulkDeleteWikiTags(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const rawIds: unknown = req.body?.ids;
  const ids: string[] = Array.isArray(rawIds) ? [...new Set(rawIds.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))] : [];
  if (!ids.length) { res.status(400).json({ error: 'Choose at least one tag' }); return; }
  const tags = await prisma.tag.findMany({ where: { campaignId: ctx.campaignId, id: { in: ids } }, select: { id: true, icon: true } });
  if (tags.length !== ids.length) { res.status(404).json({ error: 'One or more tags were not found' }); return; }
  await prisma.tag.deleteMany({ where: { campaignId: ctx.campaignId, id: { in: ids } } });
  for (const tag of tags) await releaseTagIconAsset(ctx.campaignId, tag.icon, tag.id);
  res.json({ deleted: tags.length });
}

export async function mergeWikiTags(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.trim() : '';
  const rawSourceIds: unknown = req.body?.sourceIds;
  const sourceIds: string[] = Array.isArray(rawSourceIds) ? [...new Set(rawSourceIds.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))] : [];
  if (!targetId || sourceIds.length === 0 || sourceIds.includes(targetId)) { res.status(400).json({ error: 'Choose a target and at least one different source tag' }); return; }
  const rows = await prisma.tag.findMany({ where: { campaignId: ctx.campaignId, id: { in: [targetId, ...sourceIds] } }, select: { id: true, icon: true } });
  if (rows.length !== sourceIds.length + 1) { res.status(404).json({ error: 'One or more tags were not found' }); return; }
  await prisma.$transaction(async (tx) => {
    const pages = await tx.wikiPage.findMany({ where: { campaignId: ctx.campaignId, tags: { some: { id: { in: sourceIds } } } }, select: { id: true } });
    for (const page of pages) await tx.wikiPage.update({ where: { id: page.id }, data: { tags: { connect: { id: targetId } } } });
    await tx.tag.deleteMany({ where: { campaignId: ctx.campaignId, id: { in: sourceIds } } });
  });
  for (const row of rows.filter((tag) => sourceIds.includes(tag.id))) await releaseTagIconAsset(ctx.campaignId, row.icon, row.id);
  res.json({ merged: sourceIds.length });
}

async function buildImportedTagReconciliationPreview(
  campaignId: string,
  visiblePagesWhere?: Prisma.WikiPageWhereInput,
) {
  const pages = await prisma.wikiPage.findMany({
    where: { campaignId, deletedAt: null, ...(visiblePagesWhere ?? {}) },
    select: { id: true, title: true, metadata: true, tags: { select: { name: true } } },
  });
  const rows: Array<{ pageId: string; title: string; tags: string[] }> = [];
  for (const page of pages) {
    const metadata = page.metadata as { importMetadata?: { tags?: unknown } } | null;
    const imported = metadata?.importMetadata?.tags;
    if (!Array.isArray(imported)) continue;
    const assigned = new Set(page.tags.map((tag) => tag.name));
    const missing = [...new Set(imported.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())).map((value) => value.trim()))]
      .filter((label) => !assigned.has(slugifyTagName(label)));
    if (missing.length) rows.push({ pageId: page.id, title: page.title, tags: missing });
  }
  return rows;
}

export async function previewImportedTagReconciliation(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const pages = await buildImportedTagReconciliationPreview(
    ctx.campaignId,
    wikiPageVisibilityFilter(hasElevatedNarrativeView(ctx.actor)),
  );
  res.json({ pages, limitation: 'Import metadata does not record later tag removals or renames. Applying this preview may restore a tag that was intentionally removed or recreate its historical name.' });
}

export async function applyImportedTagReconciliation(req: CampaignScopedRequest, res: Response): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const visibleWhere = wikiPageVisibilityFilter(hasElevatedNarrativeView(ctx.actor));
  const preview = await buildImportedTagReconciliationPreview(ctx.campaignId, visibleWhere);
  const result = await prisma.$transaction(async (tx) => {
    let pagesUpdated = 0;
    let associationsCreated = 0;
    for (const page of preview) {
      const current = await tx.wikiPage.findFirst({
        where: { id: page.pageId, campaignId: ctx.campaignId, deletedAt: null, ...(visibleWhere ?? {}) },
        select: { id: true, tags: { select: { name: true } } },
      });
      if (!current) continue;
      const currentNames = new Set(current.tags.map((tag) => tag.name));
      const missingLabels = page.tags.filter((label) => !currentNames.has(slugifyTagName(label)));
      if (!missingLabels.length) continue;
      const tagIds = await resolveWikiPageTagIds(ctx.campaignId, missingLabels.map((label) => ({ label })), tx);
      if (!tagIds.length) continue;
      await tx.wikiPage.update({
        where: { id: current.id },
        data: { tags: { connect: tagIds.map((id) => ({ id })) } },
      });
      pagesUpdated += 1;
      associationsCreated += tagIds.length;
    }
    return { pagesUpdated, associationsCreated };
  });
  res.json(result);
}

export async function patchWikiTag(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const tagId = String(req.params.tagId).trim();
  const body = req.body as {
    name?: string;
    label?: string;
    icon?: string | null;
    color?: string | null;
  };

  const existing = await prisma.tag.findFirst({
    where: { id: tagId, campaignId: ctx.campaignId },
    select: { id: true, name: true, label: true, icon: true },
  });
  if (!existing) {
    res.status(404).json({ error: 'Tag not found' });
    return;
  }

  const data: {
    name?: string;
    label?: string;
    icon?: string | null;
    color?: string | null;
  } = {};

  if (body.name !== undefined || body.label !== undefined) {
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const name = slugifyTagName(typeof body.name === 'string' ? body.name : label);
    if (!name || !label) { res.status(400).json({ error: 'name and label cannot be empty' }); return; }
    data.name = name;
    data.label = label;
    if (existing.name !== name && !existing.icon) {
      data.icon = `lucide:${defaultTagIconForName(existing.name)}`;
    }
  }

  if (body.icon !== undefined) {
    const parsed = parseTagIconValue(body.icon);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (parsed.value?.startsWith('asset:')) {
      const assetId = parseTagIconAssetId(parsed.value);
      const asset = await prisma.asset.findFirst({
        where: {
          id: assetId!,
          campaignId: ctx.campaignId,
          type: AssetTypes.TAG_ICON,
        },
      });
      if (!asset) {
        res.status(400).json({ error: 'Invalid tag icon asset' });
        return;
      }
    }
    data.icon = parsed.value;
  }

  if (body.color !== undefined) {
    const parsedColor = parseTagColorValue(body.color);
    if (!parsedColor.ok) {
      res.status(400).json({ error: parsedColor.error });
      return;
    }
    data.color = parsedColor.value;
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: 'No fields to update' });
    return;
  }

  const previousIcon = existing.icon;
  const nextIcon =
    data.icon !== undefined ? data.icon : previousIcon;

  let updated;
  try {
    updated = await prisma.tag.update({ where: { id: tagId }, data, select: wikiTagSelect });
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002' && data.name) {
      res.status(409).json({ error: 'A tag with that name already exists' });
      return;
    }
    throw err;
  }

  if (
    previousIcon &&
    previousIcon !== nextIcon &&
    previousIcon.startsWith('asset:')
  ) {
    await releaseTagIconAsset(ctx.campaignId, previousIcon, tagId);
  }

  const [enriched] = await formatTagsForApiEnriched([updated]);
  res.json({ tag: enriched });
}

export async function uploadWikiTagIcon(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const tagId = String(req.params.tagId).trim();
  const file = req.file;
  if (!file?.buffer) {
    res.status(400).json({ error: 'SVG file is required' });
    return;
  }

  const existing = await prisma.tag.findFirst({
    where: { id: tagId, campaignId: ctx.campaignId },
    select: { id: true, icon: true },
  });
  if (!existing) {
    res.status(404).json({ error: 'Tag not found' });
    return;
  }

  try {
    assertTagIconUploadMeta(
      file.mimetype,
      file.originalname,
      file.size,
    );
    const sanitized = sanitizeTagIconSvg(file.buffer);
    const { ingestSvgBuffer } = await import('../lib/assetIngest.js');
    const ingested = await ingestSvgBuffer({
      campaignId: ctx.campaignId,
      buffer: sanitized,
      type: AssetTypes.TAG_ICON,
      uploadedByUserId: req.user?.id ?? null,
    });
    const asset = ingested.asset;

    const previousIcon = existing.icon;
    const nextIcon = `asset:${asset.id}`;

    const updated = await prisma.tag.update({
      where: { id: tagId },
      data: { icon: nextIcon },
      select: wikiTagSelect,
    });

    if (
      previousIcon &&
      previousIcon !== nextIcon &&
      previousIcon.startsWith('asset:')
    ) {
      await releaseTagIconAsset(ctx.campaignId, previousIcon, tagId);
    }

    const [enriched] = await formatTagsForApiEnriched([updated]);
    res.status(201).json({ tag: enriched, asset });
  } catch (err) {
    if (err instanceof UploadValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[wiki] Tag icon upload failed', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Tag icon upload failed',
    });
  }
}

export async function updateWikiPageLayout(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const { temporal, rest } = extractTemporalFromBody(req.body);
  const { blocks } = rest as {
    blocks?: Array<Record<string, unknown>>;
  };

  let resolvedTemporal;
  try {
    resolvedTemporal = resolveTemporalFromRequest(req, temporal);
    if (!validateTemporalEnvelope(res, temporal, resolvedTemporal)) return;
  } catch (err) {
    rejectTemporalError(res, err);
    return;
  }
  const temporalActor = buildTemporalActor(req);
  const temporalProvenance = resolvedTemporal?.provenance ?? 'user';
  const temporalAuthority = resolvedTemporal?.authority;

  if (!Array.isArray(blocks)) {
    res.status(400).json({ error: 'Blocks must be an array' });
    return;
  }

  try {
    validateWikiBlocksAssetReferences(blocks);
  } catch (err) {
    if (respondAssetReferenceValidationError(res, err)) return;
    throw err;
  }

  const normalizedLayoutBlocks = normalizeBlocksWithStableIds(blocks);

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: wikiPageSelect,
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  const previousBlocks = page.blocks;

  const intercepted = await runWikiDataInterceptors(res, {
    entity: 'wikiPage',
    phase: InterceptorPhases.BEFORE_UPDATE,
    campaignId: ctx.campaignId,
    payload: {
      id: page.id,
      title: page.title,
      templateType: page.templateType,
    },
  });
  if (!intercepted) return;

  const campaignRow = await prisma.campaign.findUnique({
    where: { id: ctx.campaignId },
    select: { createdAt: true },
  });

  let temporalEventAt: Date | undefined;
  try {
    const applied = applyWikiPageTemporalData(
      { updatedAt: page.updatedAt },
      resolvedTemporal,
      temporalActor,
      { campaignCreatedAt: campaignRow?.createdAt, now: new Date() },
    );
    temporalEventAt = applied.data.updatedAt;
  } catch (err) {
    rejectTemporalError(res, err);
    return;
  }

  let normalizedInlineImages;
  try {
    normalizedInlineImages = await normalizeInlineImages({
      campaignId: ctx.campaignId,
      document: normalizedLayoutBlocks.blocks,
      uploadedByUserId: req.user?.id,
      visibility: page.visibility,
    });
  } catch (error) {
    if (respondInlineImageNormalizationError(res, error)) return;
    throw error;
  }

  let updatedPage;
  try {
    updatedPage = await prisma.wikiPage.update({
      where: { id: page.id },
      data: {
        blocks: normalizedInlineImages.document as any,
      },
      select: {
        blocks: true,
        templateType: true,
        updatedAt: true,
      },
    });
  } catch (error) {
    await cleanupNormalizedInlineImages(normalizedInlineImages.createdAssetIds);
    throw error;
  }

  await syncWikiLinksForSourcePage(prisma, {
    campaignId: ctx.campaignId,
    sourcePageId: page.id,
    blocks: (updatedPage.blocks as any) ?? [],
    actorUserId: req.user?.id,
    emitEvents: true,
    narrativeSource: temporalProvenance,
    narrativeAuthority: temporalAuthority,
    eventAt: temporalEventAt ?? updatedPage.updatedAt,
    previousBlocks,
  });

  let responseBlocks = updatedPage.blocks;
  let responseTemplateType = updatedPage.templateType;

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'UPDATE',
      entityId: page.id,
      entityName: page.title,
      parentId: page.parentId,
      newBlocks: responseBlocks,
      previousBlocks,
      provenance: temporalProvenance !== 'user' ? temporalProvenance : undefined,
    });
  }

  dispatchDomainEvent({
    type: CoreDomainEvents.WIKI_UPDATED,
    campaignId: ctx.campaignId,
    actorId: req.user?.id,
    resourceType: 'wiki_page',
    resourceId: page.id,
    payload: toWikiPageEventDto({
      ...page,
      templateType: responseTemplateType,
      updatedAt: updatedPage.updatedAt,
    }),
  });

  res.json({ blocks: responseBlocks, templateType: responseTemplateType });
}

export async function updateWikiPageVisibility(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const { visibility } = req.body as { visibility?: string };

  if (
    visibility !== 'Public' &&
    visibility !== 'Party' &&
    visibility !== 'DM_Only'
  ) {
    res.status(400).json({ error: 'Invalid visibility' });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      ownerType: true,
      ownerUserId: true,
      ownerPartyId: true,
    },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (
    !canChangeResourceVisibility(
      ctx.actor,
      {
        module: 'wiki',
        visibility: page.visibility,
        ownership: {
          ownerType: page.ownerType as (typeof PageOwnerTypes)[keyof typeof PageOwnerTypes],
          ownerUserId: page.ownerUserId,
          ownerPartyId: page.ownerPartyId,
        },
      },
      visibility,
    )
  ) {
    res.status(403).json({ error: 'Forbidden: cannot change page access' });
    return;
  }

  const intercepted = await runWikiDataInterceptors(res, {
    entity: 'wikiPage',
    phase: InterceptorPhases.BEFORE_UPDATE,
    campaignId: ctx.campaignId,
    payload: {
      id: page.id,
      title: page.title,
      visibility,
    },
  });
  if (!intercepted) return;

  const nextVisibility =
    intercepted.visibility === 'Public' ||
    intercepted.visibility === 'Party' ||
    intercepted.visibility === 'DM_Only'
      ? intercepted.visibility
      : visibility;

  const updated = await prisma.wikiPage.update({
    where: { id: page.id },
    data: { visibility: nextVisibility },
    select: { visibility: true },
  });

  {
    const { upsertWikiPageDocument } = await import('../lib/search/index/searchIndexService.js');
    await upsertWikiPageDocument(prisma, ctx.campaignId, page.id);
  }

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'UPDATE',
      entityId: page.id,
      entityName: page.title,
      parentId: page.parentId,
    });
  }

  const linkedMapObjectCount = await (
    await import('../lib/mapSceneService.js')
  ).countMapObjectsLinkedToWikiPage(ctx.campaignId, page.id);

  res.json({ ...updated, linkedMapObjectCount });
}

async function buildCharacterIndexTitleResolver(
  campaignId: string,
  metadata: unknown,
): Promise<(pageId: string) => string | null> {
  const identity = parseCharacterMetadata(metadata);
  const lineage = parseCharacterLineageMetadata(metadata);
  const linkedIds = new Set<string>();
  if (identity.primaryAffiliationId) linkedIds.add(identity.primaryAffiliationId);
  if (identity.currentLocationId) linkedIds.add(identity.currentLocationId);
  if (lineage.familyId) linkedIds.add(lineage.familyId);
  for (const aff of lineage.orgAffiliations) {
    if (aff.orgId) linkedIds.add(aff.orgId);
  }
  const titleById = new Map<string, string>();
  if (linkedIds.size > 0) {
    const linkedPages = await prisma.wikiPage.findMany({
      where: { campaignId, id: { in: [...linkedIds] } },
      select: { id: true, title: true },
    });
    for (const linked of linkedPages) {
      titleById.set(linked.id, linked.title);
    }
  }
  return (id) => titleById.get(id) ?? null;
}

function isCharacterPageMetadata(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const raw = metadata as Record<string, unknown>;
  if ('firstName' in raw || 'quickInfo' in raw) return true;
  const category = raw.entityCategory;
  return (
    typeof category === 'string' &&
    normalizeEntityCategoryKey(category) === 'characters'
  );
}

export async function updateWikiPageMetadata(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const body = req.body as Record<string, unknown> & {
    key?: string;
    value?: string;
    clearQuest?: boolean;
  };
  const { key, value, clearQuest } = body;
  const questPatchInput = resolveQuestMetadataPatchInput(body);
  const questTimeRulesPatch = resolveQuestTimeRulesPatch(body);
  const threadPatchInput = resolveThreadMetadataPatchInput(body);
  const scenePatchInput = resolveSceneMetadataPatchInput(body);
  const objectivePatchInput = resolveObjectiveMetadataPatchInput(body);
  const arcPatchInput = resolveArcMetadataPatchInput(body);
  const orgPatchInput = resolveOrganizationMetadataPatchInput(body);
  const familyPatchInput = resolveFamilyMetadataPatchInput(body);
  const bestiaryPatchInput = resolveBestiaryMetadataPatchInput(body);
  const ancestryPatchInput = resolveAncestryMetadataPatchInput(body);
  const objectPatchInput = resolveObjectMetadataPatchInput(body);
  const locationPatchInput = resolveLocationMetadataPatchInput(body);
  const ruleResourcePatchInput = resolveRuleResourceMetadataPatchInput(body);
  const characterPatchInput = resolveCharacterMetadataPatchInput(body);
  const lineagePatchInput = resolveCharacterLineageMetadataPatchInput(body);

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: { id: true, title: true, parentId: true, metadata: true, visibility: true, deletedAt: true, ownerType: true, ownerUserId: true, ownerPartyId: true },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  try {
    if (characterPatchInput?.appearance) {
      validateAppearanceAssetReferences(characterPatchInput.appearance);
    }
    if (bestiaryPatchInput?.appearance) {
      validateAppearanceAssetReferences(bestiaryPatchInput.appearance);
    }
    if (ancestryPatchInput && 'appearance' in ancestryPatchInput) {
      validateAppearanceAssetReferences(ancestryPatchInput.appearance);
    }
    if (objectPatchInput && 'appearance' in objectPatchInput) {
      validateAppearanceAssetReferences(objectPatchInput.appearance);
    }
  } catch (err) {
    if (respondAssetReferenceValidationError(res, err)) return;
    throw err;
  }

  const canManage = canManageNotebooks(ctx.actor);

  if (clearQuest === true) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const updatedPage = await prisma.wikiPage.update({
      where: { id: page.id },
      data: { metadata: clearQuestMetadata(page.metadata) as never },
      select: { metadata: true },
    });
    await clearQuestLifecycle(ctx.campaignId, page.id);
    {
      const { upsertWikiPageDocument } = await import('../lib/search/index/searchIndexService.js');
      await upsertWikiPageDocument(prisma, ctx.campaignId, page.id);
    }
    const parsed = parseQuestMetadata(updatedPage.metadata);
    res.json({
      metadata: mergeQuestMetadata(
        updatedPage.metadata,
        sanitizeQuestMetadataForRole(parsed, canManage),
      ),
    });
    return;
  }

  let updatedMetadata: any = page.metadata ?? {};

  if (questPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if ('dmRewardsText' in questPatchInput && !canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if ('gmNotes' in questPatchInput && !canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<QuestMetadataFields> = {};
    if ('questStatus' in questPatchInput) {
      const targetStatus = parseQuestMetadata({
        questStatus: questPatchInput.questStatus,
      }).questStatus;
      const actorUserId = req.user?.id;
      if (!actorUserId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      try {
        await transitionQuestByPublishedStatus({
          campaignId: ctx.campaignId,
          questPageId: page.id,
          targetQuestStatus: targetStatus,
          actorUserId,
          canManage,
          entityName: page.title,
        });
        const campaign = await prisma.campaign.findUnique({
          where: { id: ctx.campaignId },
          select: { currentEpochMinute: true },
        });
        await touchQuestFromStatusChange(prisma, {
          campaignId: ctx.campaignId,
          questPageId: page.id,
          targetQuestStatus: targetStatus,
          epochMinute: campaign?.currentEpochMinute ?? 0n,
          actorUserId,
        });
      } catch (err) {
        if (err instanceof NarrativeLifecycleTransitionError) {
          res.status(409).json({
            error: err.message,
            code: err.code,
            fromState: err.fromState,
            toState: err.toState,
            allowedTargets: err.allowedTargets,
          });
          return;
        }
        throw err;
      }
      const refreshed = await prisma.wikiPage.findFirst({
        where: { id: page.id, campaignId: ctx.campaignId },
        select: { metadata: true },
      });
      updatedMetadata = refreshed?.metadata ?? page.metadata ?? {};
    }
    if ('boardOrder' in questPatchInput) {
      patch.boardOrder = parseQuestMetadata({
        boardOrder: questPatchInput.boardOrder,
      }).boardOrder;
    }
    if ('questGiverId' in questPatchInput) {
      patch.questGiverId = parseQuestMetadata({
        questGiverId: questPatchInput.questGiverId,
      }).questGiverId;
    }
    if ('factionId' in questPatchInput) {
      patch.factionId = parseQuestMetadata({
        factionId: questPatchInput.factionId,
      }).factionId;
    }
    if ('rewardsText' in questPatchInput) {
      patch.rewardsText = parseQuestMetadata({
        rewardsText: questPatchInput.rewardsText,
      }).rewardsText;
    }
    if ('dmRewardsText' in questPatchInput) {
      patch.dmRewardsText = parseQuestMetadata({
        dmRewardsText: questPatchInput.dmRewardsText,
      }).dmRewardsText;
    }
    if ('questType' in questPatchInput) {
      patch.questType =
        questPatchInput.questType === null
          ? null
          : parseQuestMetadata({ questType: questPatchInput.questType }).questType;
    }
    if ('questDate' in questPatchInput) {
      patch.questDate =
        questPatchInput.questDate === null
          ? null
          : parseQuestMetadata({ questDate: questPatchInput.questDate }).questDate;
    }
    if ('summary' in questPatchInput) {
      patch.summary = parseQuestMetadata({ summary: questPatchInput.summary }).summary;
    }
    if ('gmNotes' in questPatchInput) {
      patch.gmNotes = parseQuestMetadata({ gmNotes: questPatchInput.gmNotes }).gmNotes;
    }
    if (Object.keys(patch).length > 0) {
      updatedMetadata = mergeQuestMetadata(updatedMetadata, patch);
    }
  }

  if (questTimeRulesPatch && canManage) {
    updatedMetadata = mergeQuestTimeRulesIntoMetadata(updatedMetadata, questTimeRulesPatch);
  }

  if (threadPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<ThreadMetadataFields> = {};
    if ('threadStatus' in threadPatchInput) {
      const targetStatus = parseThreadMetadata({
        threadStatus: threadPatchInput.threadStatus,
      }).threadStatus;
      const actorUserId = req.user?.id;
      if (!actorUserId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      try {
        await transitionThreadByPublishedStatus({
          campaignId: ctx.campaignId,
          threadPageId: page.id,
          targetThreadStatus: targetStatus,
          actorUserId,
          canManage,
          entityName: page.title,
        });
      } catch (err) {
        if (err instanceof NarrativeLifecycleTransitionError) {
          res.status(409).json({
            error: err.message,
            code: err.code,
            fromState: err.fromState,
            toState: err.toState,
            allowedTargets: err.allowedTargets,
          });
          return;
        }
        if (err instanceof Error && err.message.startsWith('THREAD_STATUS_NOT_ALLOWED')) {
          res.status(409).json({ error: err.message });
          return;
        }
        throw err;
      }
      const refreshed = await prisma.wikiPage.findFirst({
        where: { id: page.id, campaignId: ctx.campaignId },
        select: { metadata: true },
      });
      updatedMetadata = refreshed?.metadata ?? page.metadata ?? {};
    }
    if ('lastAdvancedSessionId' in threadPatchInput) {
      patch.lastAdvancedSessionId = parseThreadMetadata({
        lastAdvancedSessionId: threadPatchInput.lastAdvancedSessionId,
      }).lastAdvancedSessionId;
    }
    if ('resolvedSessionId' in threadPatchInput) {
      patch.resolvedSessionId = parseThreadMetadata({
        resolvedSessionId: threadPatchInput.resolvedSessionId,
      }).resolvedSessionId;
    }
    if ('threadKind' in threadPatchInput) {
      patch.threadKind = parseThreadMetadata({
        threadKind: threadPatchInput.threadKind,
      }).threadKind;
    }
    if ('narrativeWeight' in threadPatchInput) {
      patch.narrativeWeight = parseThreadMetadata({
        narrativeWeight: threadPatchInput.narrativeWeight,
      }).narrativeWeight;
    }
    if ('relatedPageIds' in threadPatchInput) {
      patch.relatedPageIds = parseThreadMetadata({
        relatedPageIds: threadPatchInput.relatedPageIds,
      }).relatedPageIds;
    }
    if ('introducedSessionId' in threadPatchInput) {
      patch.introducedSessionId = parseThreadMetadata({
        introducedSessionId: threadPatchInput.introducedSessionId,
      }).introducedSessionId;
    }
    if ('payoffPageId' in threadPatchInput) {
      patch.payoffPageId = parseThreadMetadata({
        payoffPageId: threadPatchInput.payoffPageId,
      }).payoffPageId;
    }
    if ('playerSubmitted' in threadPatchInput) {
      patch.playerSubmitted = parseThreadMetadata({
        playerSubmitted: threadPatchInput.playerSubmitted,
      }).playerSubmitted;
    }
    if ('sortOrder' in threadPatchInput) {
      patch.sortOrder = parseThreadMetadata({
        sortOrder: threadPatchInput.sortOrder,
      }).sortOrder;
    }
    if (Object.keys(patch).length > 0) {
      updatedMetadata = mergeThreadMetadata(updatedMetadata, patch);
    }
  }

  if (scenePatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if ('sceneStatus' in scenePatchInput) {
      const targetStatus = parseSceneMetadata({
        sceneStatus: scenePatchInput.sceneStatus,
      }).sceneStatus;
      const actorUserId = req.user?.id;
      if (!actorUserId) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      try {
        await transitionSceneByPublishedStatus({
          campaignId: ctx.campaignId,
          scenePageId: page.id,
          targetSceneStatus: targetStatus,
          actorUserId,
          canManage,
          entityName: page.title,
        });
      } catch (err) {
        if (err instanceof NarrativeLifecycleTransitionError) {
          res.status(409).json({
            error: err.message,
            code: err.code,
            fromState: err.fromState,
            toState: err.toState,
            allowedTargets: err.allowedTargets,
          });
          return;
        }
        if (err instanceof Error && err.message.startsWith('SCENE_STATUS_NOT_ALLOWED')) {
          res.status(409).json({ error: err.message });
          return;
        }
        throw err;
      }
      const refreshed = await prisma.wikiPage.findFirst({
        where: { id: page.id, campaignId: ctx.campaignId },
        select: { metadata: true },
      });
      updatedMetadata = refreshed?.metadata ?? updatedMetadata;
    } else {
      const patch = parseSceneMetadata(scenePatchInput);
      updatedMetadata = mergeSceneMetadata(updatedMetadata, patch);
    }
  }

  if (objectivePatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch = parseObjectiveMetadata(objectivePatchInput);
    updatedMetadata = mergeObjectiveMetadata(updatedMetadata, patch);
  }

  if (arcPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch = parseArcMetadata(arcPatchInput);
    updatedMetadata = mergeArcMetadata(updatedMetadata, patch);
  }

  if (orgPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch = buildOrganizationMetadataPatch(orgPatchInput);
    const mergedPreview = {
      ...parseOrganizationMetadata(updatedMetadata),
      ...patch,
    };
    if (mergedPreview.parentOrgId === pageId) {
      res.status(400).json({ error: 'An organization cannot be its own parent.' });
      return;
    }
    if (mergedPreview.parentOrgId) {
      const visited = new Set<string>([pageId]);
      let current: string | null = mergedPreview.parentOrgId;
      while (current) {
        if (visited.has(current)) {
          res.status(400).json({ error: 'Organization parent chain would create a cycle.' });
          return;
        }
        visited.add(current);
        const parentRow: { metadata: Prisma.JsonValue } | null =
          await prisma.wikiPage.findFirst({
            where: { campaignId: ctx.campaignId, id: current },
            select: { metadata: true },
          });
        if (!parentRow) break;
        current = parseOrganizationMetadata(parentRow.metadata).parentOrgId;
      }
    }
    const linkedPageIds = [
      mergedPreview.parentOrgId,
      mergedPreview.leaderId,
      mergedPreview.headquartersId,
      ...mergedPreview.strongholdLocationIds,
      ...mergedPreview.influenceRegionIds,
      ...mergedPreview.activeTerritoryIds,
      ...mergedPreview.hiddenEnclaveIds,
      ...mergedPreview.tradeReachRegionIds,
      ...mergedPreview.contestedZoneIds,
    ].filter((id): id is string => Boolean(id));
    const titleById = new Map<string, string>();
    if (linkedPageIds.length > 0) {
      const linkedPages = await prisma.wikiPage.findMany({
        where: { campaignId: ctx.campaignId, id: { in: linkedPageIds } },
        select: { id: true, title: true },
      });
      for (const linked of linkedPages) {
        titleById.set(linked.id, linked.title);
      }
    }
    updatedMetadata = mergeOrganizationMetadata(updatedMetadata, patch, {
      resolvePageTitle: (id) => titleById.get(id) ?? null,
    });
  }

  if (familyPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<FamilyMetadataFields> = {};
    if ('familyType' in familyPatchInput) {
      patch.familyType = parseFamilyMetadata({
        familyType: familyPatchInput.familyType,
      }).familyType;
    }
    if ('status' in familyPatchInput) {
      patch.status = parseFamilyMetadata({ status: familyPatchInput.status }).status;
    }
    if ('headCharacterId' in familyPatchInput) {
      patch.headCharacterId = parseFamilyMetadata({
        headCharacterId: familyPatchInput.headCharacterId,
      }).headCharacterId;
    }
    if ('seatLocationId' in familyPatchInput) {
      patch.seatLocationId = parseFamilyMetadata({
        seatLocationId: familyPatchInput.seatLocationId,
      }).seatLocationId;
    }
    if ('region' in familyPatchInput) {
      patch.region = parseFamilyMetadata({ region: familyPatchInput.region }).region;
    }
    if ('coatOfArms' in familyPatchInput) {
      patch.coatOfArms = parseFamilyMetadata({
        coatOfArms: familyPatchInput.coatOfArms,
      }).coatOfArms;
    }
    if ('inheritedTraits' in familyPatchInput) {
      patch.inheritedTraits = parseFamilyMetadata({
        inheritedTraits: familyPatchInput.inheritedTraits,
      }).inheritedTraits;
    }
    if ('houseBranch' in familyPatchInput) {
      patch.houseBranch = parseFamilyMetadata({
        houseBranch: familyPatchInput.houseBranch,
      }).houseBranch;
    }
    updatedMetadata = mergeFamilyMetadata(updatedMetadata, patch);
  }

  if (bestiaryPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<BestiaryMetadataFields> = {};
    if ('creatureType' in bestiaryPatchInput) {
      patch.creatureType = parseBestiaryMetadata({
        creatureType: bestiaryPatchInput.creatureType,
      }).creatureType;
    }
    if ('habitat' in bestiaryPatchInput) {
      patch.habitat = parseBestiaryMetadata({ habitat: bestiaryPatchInput.habitat }).habitat;
    }
    if ('threatLevel' in bestiaryPatchInput) {
      patch.threatLevel = parseBestiaryMetadata({
        threatLevel: bestiaryPatchInput.threatLevel,
      }).threatLevel;
    }
    if ('region' in bestiaryPatchInput) {
      patch.region = parseBestiaryMetadata({ region: bestiaryPatchInput.region }).region;
    }
    if ('intelligence' in bestiaryPatchInput) {
      patch.intelligence = parseBestiaryMetadata({
        intelligence: bestiaryPatchInput.intelligence,
      }).intelligence;
    }
    if ('knownFor' in bestiaryPatchInput) {
      patch.knownFor = parseBestiaryMetadata({
        knownFor: bestiaryPatchInput.knownFor,
      }).knownFor;
    }
    if ('behaviorSummary' in bestiaryPatchInput) {
      patch.behaviorSummary = parseBestiaryMetadata({
        behaviorSummary: bestiaryPatchInput.behaviorSummary,
      }).behaviorSummary;
    }
    if ('appearance' in bestiaryPatchInput) {
      patch.appearance = parseBestiaryMetadata({
        appearance: bestiaryPatchInput.appearance,
      }).appearance;
    }
    if ('relatedCreatureIds' in bestiaryPatchInput) {
      patch.relatedCreatureIds = parseBestiaryMetadata({
        relatedCreatureIds: bestiaryPatchInput.relatedCreatureIds,
      }).relatedCreatureIds;
    }
    if ('relatedLocationIds' in bestiaryPatchInput) {
      patch.relatedLocationIds = parseBestiaryMetadata({
        relatedLocationIds: bestiaryPatchInput.relatedLocationIds,
      }).relatedLocationIds;
    }
    updatedMetadata = mergeBestiaryMetadata(updatedMetadata, patch);
  }

  if (ancestryPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch = buildAncestryMetadataPatch(ancestryPatchInput);
    const mergedPreview = {
      ...parseAncestryMetadata(updatedMetadata),
      ...patch,
    };
    if (mergedPreview.parentAncestryId === pageId) {
      res.status(400).json({ error: 'An ancestry page cannot be its own parent.' });
      return;
    }
    if (mergedPreview.parentAncestryId) {
      const visited = new Set<string>([pageId]);
      let current: string | null = mergedPreview.parentAncestryId;
      while (current) {
        if (visited.has(current)) {
          res.status(400).json({ error: 'Ancestry parent chain would create a cycle.' });
          return;
        }
        visited.add(current);
        const parentRow: { metadata: Prisma.JsonValue } | null =
          await prisma.wikiPage.findFirst({
            where: { campaignId: ctx.campaignId, id: current },
            select: { metadata: true },
          });
        if (!parentRow) break;
        current = parseAncestryMetadata(parentRow.metadata).parentAncestryId;
      }
    }
    const linkedPageIds = [
      mergedPreview.parentAncestryId,
      mergedPreview.secondaryParentAncestryId,
      ...mergedPreview.homelandRegionIds,
      ...mergedPreview.communityRegionIds,
      ...mergedPreview.diasporaRegionIds,
      ...mergedPreview.languageIds,
      ...mergedPreview.relatedOrganizationIds,
    ].filter((id): id is string => Boolean(id));
    const titleById = new Map<string, string>();
    if (linkedPageIds.length > 0) {
      const linkedPages = await prisma.wikiPage.findMany({
        where: { campaignId: ctx.campaignId, id: { in: linkedPageIds } },
        select: { id: true, title: true },
      });
      for (const linked of linkedPages) {
        titleById.set(linked.id, linked.title);
      }
    }
    updatedMetadata = mergeAncestryMetadata(updatedMetadata, patch, {
      resolvePageTitle: (id) => titleById.get(id) ?? null,
    });
  }

  if (objectPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch = buildObjectMetadataPatch(objectPatchInput);
    const holderId = patch.currentHolderId;
    let resolvePageTitle: ((id: string) => string | null) | undefined;
    if (holderId) {
      const linked = await prisma.wikiPage.findFirst({
        where: { campaignId: ctx.campaignId, id: holderId },
        select: { title: true },
      });
      if (linked) {
        resolvePageTitle = () => linked.title;
      }
    }
    updatedMetadata = mergeObjectMetadata(updatedMetadata, patch, { resolvePageTitle });
  }

  if (locationPatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    updatedMetadata = mergeLocationMetadata(
      updatedMetadata,
      buildLocationMetadataPatch(locationPatchInput),
    );
  }

  if (ruleResourcePatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    updatedMetadata = mergeRuleResourceMetadata(
      updatedMetadata,
      buildRuleResourceMetadataPatch(ruleResourcePatchInput),
    );
  }

  if (characterPatchInput) {
    const ownerType = page.ownerType === PageOwnerTypes.USER || page.ownerType === PageOwnerTypes.PARTY
      ? page.ownerType : PageOwnerTypes.STAFF;
    if (page.deletedAt != null || !canViewWikiPage(page.visibility, ctx) ||
        !canEditPage(ctx.actor, { ownerType, ownerUserId: page.ownerUserId, ownerPartyId: page.ownerPartyId })) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<CharacterIdentityFields> = {};
    if ('profession' in characterPatchInput) {
      patch.profession = parseCharacterMetadata({
        profession: characterPatchInput.profession,
      }).profession;
    }
    if ('title' in characterPatchInput) {
      patch.title = parseCharacterMetadata({ title: characterPatchInput.title }).title;
    }
    if ('primaryAffiliationId' in characterPatchInput) {
      patch.primaryAffiliationId = parseCharacterMetadata({
        primaryAffiliationId: characterPatchInput.primaryAffiliationId,
      }).primaryAffiliationId;
    }
    if ('ancestry' in characterPatchInput) {
      patch.ancestry = parseCharacterMetadata({
        ancestry: characterPatchInput.ancestry,
      }).ancestry;
    }
    if ('ancestryId' in characterPatchInput) {
      patch.ancestryId = parseCharacterMetadata({
        ancestryId: characterPatchInput.ancestryId,
      }).ancestryId;
    }
    if ('lineageId' in characterPatchInput) {
      patch.lineageId = parseCharacterMetadata({
        lineageId: characterPatchInput.lineageId,
      }).lineageId;
    }
    if ('currentLocationId' in characterPatchInput) {
      patch.currentLocationId = parseCharacterMetadata({
        currentLocationId: characterPatchInput.currentLocationId,
      }).currentLocationId;
    }
    if ('status' in characterPatchInput) {
      patch.status = parseCharacterMetadata({ status: characterPatchInput.status }).status;
    }
    if ('gender' in characterPatchInput) {
      const genderValue = characterPatchInput.gender;
      patch.appearance = {
        ...(patch.appearance ?? {}),
        gender:
          typeof genderValue === 'string' ? genderValue.trim() || null : null,
      } as Partial<CharacterIdentityFields['appearance']> as CharacterIdentityFields['appearance'];
    }
    if ('pronouns' in characterPatchInput) {
      const pronounsValue = characterPatchInput.pronouns;
      patch.appearance = {
        ...(patch.appearance ?? {}),
        pronouns:
          typeof pronounsValue === 'string' ? pronounsValue.trim() || null : null,
      } as Partial<CharacterIdentityFields['appearance']> as CharacterIdentityFields['appearance'];
    }
    if ('knownFor' in characterPatchInput) {
      patch.knownFor = parseCharacterMetadata({
        knownFor: characterPatchInput.knownFor,
      }).knownFor;
    }
    if ('activeArc' in characterPatchInput) {
      patch.activeArc = parseCharacterMetadata({
        activeArc: characterPatchInput.activeArc,
      }).activeArc;
    }
    if ('motivation' in characterPatchInput) {
      patch.motivation = parseCharacterMetadata({
        motivation: characterPatchInput.motivation,
      }).motivation;
    }
    if ('partyParticipation' in characterPatchInput) {
      patch.partyParticipation = parseCharacterMetadata({
        partyParticipation: characterPatchInput.partyParticipation,
      }).partyParticipation;
    }
    if ('eraTrajectories' in characterPatchInput) {
      patch.eraTrajectories = parseCharacterMetadata({
        eraTrajectories: characterPatchInput.eraTrajectories,
      }).eraTrajectories;
    }
    if ('appearance' in characterPatchInput) {
      const appearanceInput = characterPatchInput.appearance;
      if (
        appearanceInput &&
        typeof appearanceInput === 'object' &&
        !Array.isArray(appearanceInput)
      ) {
        patch.appearance = {
          ...(patch.appearance ?? {}),
          ...(appearanceInput as Partial<CharacterIdentityFields['appearance']>),
        } as CharacterIdentityFields['appearance'];
      }
    }
    const resolvePageTitle = await buildCharacterIndexTitleResolver(
      ctx.campaignId,
      updatedMetadata,
    );
    updatedMetadata = mergeCharacterMetadata(updatedMetadata, patch, {
      resolvePageTitle,
    });
  }

  if (lineagePatchInput) {
    if (!canManage) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const patch: Partial<CharacterLineageFields> = {};
    if ('familyId' in lineagePatchInput) {
      patch.familyId = parseCharacterLineageMetadata({
        familyId: lineagePatchInput.familyId,
      }).familyId;
    }
    if ('parentLinks' in lineagePatchInput) {
      patch.parentLinks = parseCharacterLineageMetadata({
        parentLinks: lineagePatchInput.parentLinks,
      }).parentLinks;
    }
    if ('spouseLinks' in lineagePatchInput) {
      patch.spouseLinks = parseCharacterLineageMetadata({
        spouseLinks: lineagePatchInput.spouseLinks,
      }).spouseLinks;
    }
    if ('birthDate' in lineagePatchInput) {
      patch.birthDate = parseCharacterLineageMetadata({
        birthDate: lineagePatchInput.birthDate,
      }).birthDate;
    }
    if ('deathDate' in lineagePatchInput) {
      patch.deathDate = parseCharacterLineageMetadata({
        deathDate: lineagePatchInput.deathDate,
      }).deathDate;
    }
    if ('successionStart' in lineagePatchInput) {
      patch.successionStart = parseCharacterLineageMetadata({
        successionStart: lineagePatchInput.successionStart,
      }).successionStart;
    }
    if ('successionEnd' in lineagePatchInput) {
      patch.successionEnd = parseCharacterLineageMetadata({
        successionEnd: lineagePatchInput.successionEnd,
      }).successionEnd;
    }
    if ('lineageRole' in lineagePatchInput) {
      patch.lineageRole = parseCharacterLineageMetadata({
        lineageRole: lineagePatchInput.lineageRole,
      }).lineageRole;
    }
    if ('houseBranch' in lineagePatchInput) {
      patch.houseBranch = parseCharacterLineageMetadata({
        houseBranch: lineagePatchInput.houseBranch,
      }).houseBranch;
    }
    if ('bloodlineStatus' in lineagePatchInput) {
      patch.bloodlineStatus = parseCharacterLineageMetadata({
        bloodlineStatus: lineagePatchInput.bloodlineStatus,
      }).bloodlineStatus;
    }
    if ('legitimacy' in lineagePatchInput) {
      patch.legitimacy = parseCharacterLineageMetadata({
        legitimacy: lineagePatchInput.legitimacy,
      }).legitimacy;
    }
    if ('orgAffiliations' in lineagePatchInput) {
      patch.orgAffiliations = parseCharacterLineageMetadata({
        orgAffiliations: lineagePatchInput.orgAffiliations,
      }).orgAffiliations;
    }
    updatedMetadata = mergeCharacterLineageMetadata(updatedMetadata, patch);
    if (isCharacterPageMetadata(updatedMetadata)) {
      const resolvePageTitle = await buildCharacterIndexTitleResolver(
        ctx.campaignId,
        updatedMetadata,
      );
      updatedMetadata = reconcileCharacterIndexFromMetadata(
        updatedMetadata as Record<string, unknown>,
        { resolvePageTitle },
      );
    }
  }

  // If updating a single field (key-value pair), handle it appropriately
  if (
    !questPatchInput &&
    !orgPatchInput &&
    !familyPatchInput &&
    !bestiaryPatchInput &&
    !ancestryPatchInput &&
    !objectPatchInput &&
    !locationPatchInput &&
    !ruleResourcePatchInput &&
    !characterPatchInput &&
    !lineagePatchInput &&
    typeof key === 'string'
  ) {
    const pageMetadata = page.metadata as Record<string, unknown> | null;
    
    // Check if this is old-style CategoryMetadata (with 'fields' array)
    if (pageMetadata && 'fields' in pageMetadata && Array.isArray(pageMetadata.fields)) {
      const existingFields = pageMetadata.fields as Array<{ key: string; value: string }>;
      const nextFields = existingFields.filter((field) => field.key !== key);
      nextFields.push({ key, value: value ?? '' });
      updatedMetadata = { fields: nextFields };
    } else if (pageMetadata && 'quickInfo' in pageMetadata) {
      // New-style CharacterMetadata with quickInfo
      const quickInfo = pageMetadata.quickInfo as Array<{ key: string; value: string }> | undefined ?? [];
      const nextFields = quickInfo.filter((field) => field.key !== key);
      nextFields.push({ key, value: value ?? '' });
      updatedMetadata = { ...pageMetadata, quickInfo: nextFields };
    } else {
      // Default: assume old-style CategoryMetadata
      const existingFields = (pageMetadata as Record<string, unknown>)?.fields ?? [];
      const nextFields = Array.isArray(existingFields)
        ? existingFields.filter((f: any) => f.key !== key)
        : [];
      nextFields.push({ key, value: value ?? '' });
      updatedMetadata = { fields: nextFields };
    }
  }

  const updatedPage = await prisma.wikiPage.update({
    where: { id: page.id },
    data: { metadata: updatedMetadata as any },
    select: { metadata: true, parentId: true },
  });

  {
    const { upsertWikiPageDocument } = await import('../lib/search/index/searchIndexService.js');
    await upsertWikiPageDocument(prisma, ctx.campaignId, page.id);
  }

  const campaignEpoch = (
    await prisma.campaign.findUnique({
      where: { id: ctx.campaignId },
      select: { currentEpochMinute: true },
    })
  )?.currentEpochMinute ?? 0n;

  if (scenePatchInput) {
    await touchQuestsLinkedFromSceneMetadata(prisma, {
      campaignId: ctx.campaignId,
      metadata: updatedPage.metadata,
      epochMinute: campaignEpoch,
      actorUserId: req.user?.id ?? null,
    });
  }

  if (objectivePatchInput) {
    await touchParentQuestFromObjectiveMetadata(prisma, {
      campaignId: ctx.campaignId,
      objectivePageId: page.id,
      parentId: updatedPage.parentId,
      metadata: updatedPage.metadata,
      epochMinute: campaignEpoch,
      actorUserId: req.user?.id ?? null,
    });
  }

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'UPDATE',
      entityId: page.id,
      entityName: page.title,
      parentId: page.parentId,
      newBlocks: undefined,
    });
  }

  const parsed = parseQuestMetadata(updatedPage.metadata);
  const threadParse = parseThreadMetadataWithWarnings(updatedPage.metadata);
  let responseMetadata = isQuestMetadataPresent(updatedPage.metadata)
    ? mergeQuestMetadata(
        updatedPage.metadata,
        sanitizeQuestMetadataForRole(parsed, canManage),
      )
    : isThreadMetadataPresent(updatedPage.metadata)
      ? mergeThreadMetadata(updatedPage.metadata, threadParse.fields)
      : updatedPage.metadata;
  if (!hasElevatedNarrativeView(ctx.actor)) {
    const { hiddenEraIds, redactEraReferences } = await import('../lib/eraDisclosure.js');
    responseMetadata = redactEraReferences(
      responseMetadata,
      await hiddenEraIds(ctx.campaignId),
    ) as typeof responseMetadata;
  }
  res.json({
    metadata: responseMetadata,
    ...(canManage && threadParse.warnings.length > 0
      ? { metadataWarnings: threadParse.warnings }
      : {}),
  });
}

export async function getCategoryIndex(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const categoryPageId = String(req.params.pageId);
  const canManage = canManageNotebooks(ctx.actor);
  const visibilityWhere = wikiPageVisibilityFilter(
    hasElevatedNarrativeView(ctx.actor),
  );

  const category = await prisma.wikiPage.findFirst({
    where: { id: categoryPageId, campaignId: ctx.campaignId },
    select: wikiPageSelect,
  });

  if (!category) {
    res.status(404).json({ error: 'Category page not found' });
    return;
  }

  const children = await prisma.wikiPage.findMany({
    where: {
      campaignId: ctx.campaignId,
      id: { not: categoryPageId },
      ...buildCategoryIndexWhereClause(category.title, categoryPageId),
      ...(visibilityWhere ?? {}),
    },
    select: {
      ...wikiPageSelect,
    },
  });

  children.sort((a, b) =>
    compareWikiTitles(a.title, b.title, category.title),
  );

  const graph = graphFromWikiPageRows(
    await prisma.wikiPage.findMany({
      where: { campaignId: ctx.campaignId },
      select: {
        id: true,
        title: true,
        parentId: true,
        templateType: true,
        metadata: true,
      },
    }),
  );
  const locationTrails = buildCategoryLocationTrails(
    children,
    category.id,
    graph,
  );
  const visibleBlocksByPage = await redactBlocksForPresence(
    ctx.campaignId,
    children.map((child) => ({ id: child.id, blocks: child.blocks })),
    canManage,
  );

  const presenceMap = await buildPageDiscoveryMap(
    ctx.campaignId,
    children.map((child) => child.id),
  );
  const discoveryProjectionMap = await buildPageDiscoveryProjectionMap(
    ctx.campaignId,
    children.map((child) => child.id),
    { role: ctx.role ?? null },
  );
  const narrativeStatusMap = await buildPageNarrativeStatusProjectionMap({
    campaignId: ctx.campaignId,
    pageIds: children.map((child) => child.id),
    ctx: await buildNarrativeViewerContextFromCampaign(
      ctx.campaignId,
      ctx.role ?? null,
    ),
    pages: children.map((child) => ({
      id: child.id,
      templateType: child.templateType,
      metadata: child.metadata,
    })),
  });
  const discoverySummary = canManage
    ? projectBrowseDiscoverySummary(children, presenceMap, canManage)
    : {
        discoveredCount: children.filter(
          (child) => discoveryProjectionMap.get(child.id)?.available,
        ).length,
        undiscoveredCount: children.filter(
          (child) => !discoveryProjectionMap.get(child.id)?.available,
        ).length,
        visibleChildCount: children.filter(
          (child) => discoveryProjectionMap.get(child.id)?.available,
        ).length,
      };
  const visibleChildren = canManage
    ? children
    : children.filter((child) =>
        isPageAvailableFromProjection(
          discoveryProjectionMap.get(child.id),
          presenceMap,
          child.id,
          ctx.role ?? null,
        ),
      );

  res.json({
    category: {
      id: category.id,
      title: category.title,
      parentId: category.parentId,
      visibility: category.visibility,
      updatedAt: category.updatedAt.toISOString(),
      isIndexCategory: isCategoryIndexTitle(category.title),
    },
    discoverySummary: canManage
      ? null
      : {
          discoveredCount: discoverySummary.discoveredCount,
          undiscoveredCount: discoverySummary.undiscoveredCount,
        },
    children: visibleChildren.map((child) => {
      const trail = locationTrails.get(child.id);
      const presenceState =
        presenceMap.get(child.id) ?? ContentRevelationStates.REVEALED;
      return {
        id: child.id,
        title: child.title,
        parentId: child.parentId,
        visibility: child.visibility,
        updatedAt: child.updatedAt.toISOString(),
        type: child.templateType,
        entityCategory: readEntityCategoryFromMetadata(child.metadata),
        presenceState: canManage ? presenceState : undefined,
        discovery: discoveryProjectionMap.get(child.id),
        narrativeStatus: narrativeStatusMap.get(child.id),
        snippet: buildContentSnippet(
          (visibleBlocksByPage.get(child.id) ?? []) as unknown as Parameters<
            typeof buildContentSnippet
          >[0],
        ),
        metadata: child.metadata ?? undefined,
        isCrossNested: trail?.isCrossNested ?? false,
        locationAncestors: trail?.locationAncestors ?? [],
        locationTrailLabel: trail?.locationTrailLabel ?? null,
      };
    }),
  });
}

async function buildQuestHubResponse(
  req: CampaignScopedRequest,
  res: Response,
  questsRootId: string,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);
  const previewAsPlayer =
    req.query.previewAsPlayer === 'true' || req.query.previewAsPlayer === '1';
  const effectiveCanManage = canManage && !previewAsPlayer;

  const category = await prisma.wikiPage.findFirst({
    where: { id: questsRootId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      metadata: true,
      updatedAt: true,
    },
  });

  if (!category || !isQuestsCategoryPage(category.metadata)) {
    res.status(404).json({ error: 'Quests category page not found' });
    return;
  }

  const allRows = await prisma.wikiPage.findMany({
    where: { campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      metadata: true,
      blocks: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
    },
  });

  let questRows: QuestHubPageRow[] = allRows.map((row) => ({
    id: row.id,
    title: row.title,
    parentId: row.parentId,
    visibility: row.visibility,
    metadata: row.metadata,
    blocks: row.blocks,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  const viewerCtx = await buildNarrativeViewerContextFromRequest(req);
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, viewerCtx);
  if (audience.preview) {
    const safeRows = await projectAdventurePages(ctx.campaignId, allRows.filter(row => !row.deletedAt), audience.canViewPage);
    if (!safeRows.some(row => row.id === category.id)) {
      res.status(404).json({ error: 'Quests category page not found' });
      return;
    }
    questRows = safeRows;
  }
  const effectiveViewerCtx = audience.narrativeViewer;
  const visibilityViewer = audience.preview ? audience.visibilityViewer : effectiveViewerCtx ?? ctx.role;

  const visibleRows = collectVisibleQuestSubtreeRows(
    questRows,
    questsRootId,
    visibilityViewer,
  );

  const lifecycleViewerCtx = effectiveViewerCtx;
  const lifecycleMap = await getLifecycleStates(
    ctx.campaignId,
    NarrativeLifecycleSubjectKinds.QUEST,
    visibleRows.map((row) => row.id),
  );
  const lifecycleFilteredRows =
    lifecycleViewerCtx != null
      ? filterQuestRowsForViewer(visibleRows, lifecycleMap, lifecycleViewerCtx)
      : visibleRows;

  const visibleBlocksByPage = await redactBlocksForPresence(
    ctx.campaignId,
    lifecycleFilteredRows.map((row) => ({ id: row.id, blocks: row.blocks })),
    effectiveCanManage,
  );

  const refIds = new Set<string>();
  for (const row of lifecycleFilteredRows) {
    const quest = parseQuestMetadata(row.metadata);
    if (quest.questGiverId) refIds.add(quest.questGiverId);
    if (quest.factionId) refIds.add(quest.factionId);
  }

  const refPages =
    refIds.size > 0
      ? await prisma.wikiPage.findMany({
          where: { campaignId: ctx.campaignId, id: { in: [...refIds] } },
          select: { ...wikiPageHrefSelect, visibility: true },
        })
      : [];

  const refById = new Map(
    refPages
      .filter((page) => isHubPageVisible(page.visibility, visibilityViewer))
      .map((page) => [page.id, page]),
  );

  const campaignHandle = ctx.campaignHandle ?? ctx.campaignId;
  const visibleIds = lifecycleFilteredRows.map((row) => row.id);
  const campaignEpoch = (
    await prisma.campaign.findUnique({
      where: { id: ctx.campaignId },
      select: { currentEpochMinute: true },
    })
  )?.currentEpochMinute ?? 0n;
  const backlinkMap = await batchSessionBacklinksForQuests({
    campaignId: ctx.campaignId,
    campaignHandle,
    targetPageIds: visibleIds,
    role: audience.preview ? null : ctx.role,
    canViewPage: audience.preview ? audience.canViewPage : undefined,
  });

  const pagesWithTags =
    visibleIds.length > 0
      ? await prisma.wikiPage.findMany({
          where: {
            campaignId: ctx.campaignId,
            id: { in: visibleIds },
          },
          select: {
            id: true,
            tags: {
              select: wikiTagSelect,
              orderBy: { label: 'asc' as const },
            },
          },
        })
      : [];

  const tagsByPageId = new Map<string, Awaited<ReturnType<typeof formatTagsForApiEnriched>>>();
  for (const page of pagesWithTags) {
    tagsByPageId.set(page.id, await formatTagsForApiEnriched(page.tags));
  }

  const tree = buildQuestHubTreePayload(
    lifecycleFilteredRows,
    questsRootId,
    (row) => {
      const parsedQuest = sanitizeQuestMetadataForRole(
        parseQuestMetadata(row.metadata),
        hasElevatedNarrativeView(ctx.actor) && !previewAsPlayer,
      );
      const quest = audience.preview ? {
        ...parsedQuest,
        questGiverId: parsedQuest.questGiverId,
        factionId: parsedQuest.factionId,
      } : parsedQuest;
      const lifecycleState = lifecycleMap.get(row.id) ?? null;
      const questGiver = quest.questGiverId
        ? refById.get(quest.questGiverId)
        : undefined;
      const faction = quest.factionId ? refById.get(quest.factionId) : undefined;
      const questTime = parseQuestTimePayload(row.metadata);
      const timePressure =
        effectiveCanManage && questTime && lifecycleState
          ? computeQuestTimePressureBadges({
              rules: questTime.rules,
              state: questTime.state,
              lifecycleState,
              currentEpochMinute: campaignEpoch,
            })
          : undefined;

      return {
        id: row.id,
        title: row.title,
        parentId: row.parentId,
        visibility: row.visibility,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        snippet:
          parseQuestMetadata(row.metadata).summary?.trim() ||
          buildContentSnippet(
            (visibleBlocksByPage.get(row.id) ?? []) as unknown as Parameters<
              typeof buildContentSnippet
            >[0],
          ),
        quest,
        ...(effectiveCanManage && lifecycleState
          ? { lifecycleState }
          : {}),
        location: readCategoryMetadataField(row.metadata, 'Location'),
        progressNote: readCategoryMetadataField(row.metadata, 'Progress'),
        tags: (tagsByPageId.get(row.id) ?? []).map((tag) => ({
          id: tag.id,
          name: tag.name,
          label: tag.label,
          icon: tag.icon,
          color: tag.color,
          iconAssetUrl: tag.iconAssetUrl,
        })),
        progress: parseQuestTaskProgress(visibleBlocksByPage.get(row.id) ?? [], {
          includeDmOnlyBlocks: effectiveCanManage,
        }),
        ...(timePressure?.length ? { timePressure } : {}),
        recentActivity: backlinkMap.get(row.id) ?? [],
        references: {
          questGiver: questGiver
            ? {
                id: questGiver.id,
                title: questGiver.title,
                href: buildWikiPageHref(campaignHandle, questGiver),
              }
            : null,
          faction: faction
            ? {
                id: faction.id,
                title: faction.title,
                href: buildWikiPageHref(campaignHandle, faction),
              }
            : null,
        },
      };
    },
  );

  res.json({
    category: {
      id: category.id,
      title: category.title,
      parentId: category.parentId,
      visibility: category.visibility,
      updatedAt: category.updatedAt.toISOString(),
      systemCategoryKey: parseSystemCategoryKey(category.metadata),
    },
    previewAsPlayer: audience.preview,
    quests: tree,
  });
}

export async function getQuestHubBySystemKey(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const questsRootId = await ensureQuestsSystemCategoryKey(ctx.campaignId);
  if (!questsRootId) {
    res.status(404).json({ error: 'Quests category page not found' });
    return;
  }
  await buildQuestHubResponse(req, res, questsRootId);
}

export async function getQuestHubIndex(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  await ensureQuestsSystemCategoryKey(ctx.campaignId);
  await buildQuestHubResponse(req, res, pageId);
}

async function buildThreadHubResponse(
  req: CampaignScopedRequest,
  res: Response,
  threadsRootId: string,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);
  const previewAsPlayer =
    req.query.previewAsPlayer === 'true' || req.query.previewAsPlayer === '1';
  const effectiveCanManage = canManage && !previewAsPlayer;

  const category = await prisma.wikiPage.findFirst({
    where: { id: threadsRootId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      metadata: true,
      updatedAt: true,
    },
  });

  if (!category || !isNarrativeThreadsCategoryPage(category.metadata)) {
    res.status(404).json({ error: 'Narrative threads category page not found' });
    return;
  }

  const allRows = await prisma.wikiPage.findMany({
    where: { campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      metadata: true,
      blocks: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
    },
  });

  let threadRows: ThreadHubPageRow[] = allRows.map((row) => ({
    id: row.id,
    title: row.title,
    parentId: row.parentId,
    visibility: row.visibility,
    metadata: row.metadata,
    blocks: row.blocks,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  const viewerCtx = await buildNarrativeViewerContextFromRequest(req);
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, viewerCtx);
  if (audience.preview) {
    const safeRows = await projectAdventurePages(ctx.campaignId, allRows.filter(row => !row.deletedAt), audience.canViewPage);
    if (!safeRows.some(row => row.id === category.id)) {
      res.status(404).json({ error: 'Narrative threads category page not found' });
      return;
    }
    threadRows = safeRows;
  }
  const effectiveViewerCtx = audience.narrativeViewer;
  const visibilityViewer = audience.preview ? audience.visibilityViewer : effectiveViewerCtx ?? ctx.role;

  const visibleRows = collectVisibleThreadSubtreeRows(
    threadRows,
    threadsRootId,
    visibilityViewer,
  );

  const lifecycleViewerCtx = effectiveViewerCtx;
  const lifecycleMap = await getLifecycleStates(
    ctx.campaignId,
    NarrativeLifecycleSubjectKinds.OPEN_THREAD,
    visibleRows.map((row) => row.id),
  );
  const lifecycleFilteredRows =
    lifecycleViewerCtx != null
      ? filterThreadRowsForViewer(visibleRows, lifecycleMap, lifecycleViewerCtx)
      : visibleRows;

  const visibleBlocksByPage = new Map<string, unknown[]>();
  for (const row of lifecycleFilteredRows) {
    const lifecycleState =
      lifecycleMap.get(row.id) ?? NarrativeLifecycleStates.DISCOVERED;
    const projected =
      lifecycleViewerCtx != null
        ? projectHubPageBlocks({
            subjectKind: 'open_thread',
            blocks: row.blocks,
            metadata: row.metadata,
            visibility: row.visibility,
            lifecycleState,
            viewerContext: lifecycleViewerCtx,
          })
        : (row.blocks as unknown[]);
    const redacted = await redactBlocksForPresence(
      ctx.campaignId,
      [{ id: row.id, blocks: projected }],
      effectiveCanManage,
    );
    visibleBlocksByPage.set(row.id, redacted.get(row.id) ?? []);
  }

  const refIds = new Set<string>();
  for (const row of lifecycleFilteredRows) {
    const thread = parseThreadMetadata(row.metadata);
    for (const id of thread.relatedPageIds) refIds.add(id);
    if (thread.payoffPageId) refIds.add(thread.payoffPageId);
  }

  const refPages =
    refIds.size > 0
      ? await prisma.wikiPage.findMany({
          where: { campaignId: ctx.campaignId, id: { in: [...refIds] } },
          select: { ...wikiPageHrefSelect, visibility: true },
        })
      : [];

  const refById = new Map(
    refPages
      .filter((page) => isHubPageVisible(page.visibility, visibilityViewer))
      .map((page) => [page.id, page]),
  );

  const campaignHandle = ctx.campaignHandle ?? ctx.campaignId;

  const threads = buildThreadHubListPayload(
    lifecycleFilteredRows,
    threadsRootId,
    (row) => {
      const parsedThread = parseThreadMetadataWithWarnings(row.metadata);
      const parsedFields = sanitizeThreadMetadataForRole(
        parsedThread.fields,
        effectiveCanManage,
      );
      // Page visibility alone does not establish lifecycle/discovery access to related records.
      const thread = parsedFields;
      const lifecycleState = lifecycleMap.get(row.id) ?? null;
      const related = thread.relatedPageIds
        .map((id) => refById.get(id))
        .filter((page): page is NonNullable<typeof page> => page != null)
        .map((page) => ({
          id: page.id,
          title: page.title,
          href: buildWikiPageHref(campaignHandle, page),
        }));
      const payoffPage = thread.payoffPageId
        ? refById.get(thread.payoffPageId)
        : undefined;

      return {
        id: row.id,
        title: row.title,
        parentId: row.parentId,
        visibility: row.visibility,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        snippet: buildContentSnippet(
          (visibleBlocksByPage.get(row.id) ?? []) as Parameters<
            typeof buildContentSnippet
          >[0],
        ),
        thread,
        ...(effectiveCanManage && lifecycleState ? { lifecycleState } : {}),
        ...(effectiveCanManage && parsedThread.warnings.length > 0
          ? { metadataWarnings: parsedThread.warnings }
          : {}),
        ...(effectiveCanManage
          ? {
              threadSignals: computeThreadSignalsFromMetadata(
                thread,
                row.updatedAt,
              ),
            }
          : {}),
        references: {
          related,
          payoff: payoffPage
            ? {
                id: payoffPage.id,
                title: payoffPage.title,
                href: buildWikiPageHref(campaignHandle, payoffPage),
              }
            : null,
        },
      };
    },
  );

  res.json({
    category: {
      id: category.id,
      title: category.title,
      parentId: category.parentId,
      visibility: category.visibility,
      updatedAt: category.updatedAt.toISOString(),
      systemCategoryKey: parseSystemCategoryKey(category.metadata),
    },
    previewAsPlayer: audience.preview,
    threads,
  });
}

export async function getThreadHubBySystemKey(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const threadsRootId = await ensureNarrativeThreadsSystemCategoryKey(ctx.campaignId);
  if (!threadsRootId) {
    res.status(404).json({ error: 'Narrative threads category page not found' });
    return;
  }
  await buildThreadHubResponse(req, res, threadsRootId);
}

export async function getThreadHubIndex(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  await ensureNarrativeThreadsSystemCategoryKey(ctx.campaignId);
  await buildThreadHubResponse(req, res, pageId);
}

type SessionNotesIndexPageShape = {
  audio?: AudioSummary;
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  visibility: string;
  canEdit: boolean;
  canDelete: boolean;
  timelinePointId?: string;
  sequenceOrder?: number;
  fantasyEpochMinute?: string | null;
};

export async function getSessionNotesIndex(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);
  const userId = req.user?.id;

  const [arcs, timelineRows, legacyPages] = await Promise.all([
    (prisma as any).noteBookArc.findMany({
      where: { campaignId: ctx.campaignId },
      orderBy: [{ displayOrder: 'asc' }, { title: 'asc' }, { id: 'asc' }],
      select: { id: true, title: true, displayOrder: true },
    }),
    (prisma as any).campaignSessionTimeline.findMany({
      where: { campaignId: ctx.campaignId },
      orderBy: [{ sequenceOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        authorId: true,
        sequenceOrder: true,
        wikiPage: {
          select: {
            id: true,
            title: true,
            metadata: true,
            blocks: true,
            updatedAt: true,
            visibility: true,
            notebookArcId: true,
          },
        },
      },
    }),
    prisma.wikiPage.findMany({
      where: {
        campaignId: ctx.campaignId,
        OR: [
          { templateType: 'SESSION_NOTE' },
          { notebookArcId: { not: null } },
        ],
        ...(canManage
          ? {}
          : {
              visibility: {
                in: [WikiVisibility.PUBLIC, WikiVisibility.PARTY],
              },
            }),
      },
      select: {
        id: true,
        title: true,
        notebookArcId: true,
        metadata: true,
        blocks: true,
        updatedAt: true,
        visibility: true,
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    }),
  ]);

  const pagesByArc = new Map<string, SessionNotesIndexPageShape[]>();
  const audioSummaries = await sessionAudioSummaries(ctx, userId);
  const uncategorized: SessionNotesIndexPageShape[] = [];

  for (const row of timelineRows as Array<{
    id: string;
    authorId: string;
    sequenceOrder: number;
    wikiPage: {
      id: string;
      title: string;
      metadata: unknown;
      blocks: unknown;
      updatedAt: Date;
      visibility: string;
      notebookArcId: string | null;
    } | null;
  }>) {
    const anchor = row.wikiPage;
    if (!anchor) continue;
    if (
      !canManage &&
      anchor.visibility !== WikiVisibility.PUBLIC &&
      anchor.visibility !== WikiVisibility.PARTY
    ) {
      continue;
    }

    const anchorMeta = parseSessionNoteMetadata(anchor.metadata);
    const sessionGroupId = anchorMeta.sessionGroupId ?? row.id;
    const authorPages = await fetchAuthorPagesForSession(
      ctx.campaignId,
      sessionGroupId,
      row.id,
    );
    const authorBlocks = await redactBlocksForPresence(
      ctx.campaignId,
      authorPages.map((page) => ({ id: page.id, blocks: page.blocks })),
      canManage,
    );

    let latestUpdated = anchor.updatedAt;
    const contentParts: string[] = [];
    for (const authorPage of authorPages) {
      if (authorPage.updatedAt > latestUpdated) {
        latestUpdated = authorPage.updatedAt;
      }
      const markdown = extractSessionNoteMarkdown(
        authorBlocks.get(authorPage.id) ?? [],
      );
      if (markdown) contentParts.push(markdown);
    }

    const canEditSession =
      canManage || (userId != null && row.authorId === userId);
    const shape: SessionNotesIndexPageShape = {
      id: anchor.id,
      title: anchor.title,
      content: contentParts.join('\n\n').trim(),
      updatedAt: latestUpdated.toISOString(),
      visibility: anchor.visibility,
      canEdit: canEditSession,
      canDelete: canManage,
      timelinePointId: row.id,
      sequenceOrder: row.sequenceOrder,
      fantasyEpochMinute: anchorMeta.fantasyEpochMinute ?? null,
      audio: audioSummaries.get(row.id),
    };

    if (anchor.notebookArcId) {
      const bucket = pagesByArc.get(anchor.notebookArcId) ?? [];
      bucket.push(shape);
      pagesByArc.set(anchor.notebookArcId, bucket);
    } else {
      uncategorized.push(shape);
    }
  }

  const legacyBlocks = await redactBlocksForPresence(
    ctx.campaignId,
    legacyPages.map((page) => ({ id: page.id, blocks: page.blocks })),
    canManage,
  );
  for (const page of legacyPages) {
    if (!isLegacyStandaloneSessionNote(page.metadata)) continue;

    const canEditPage = canModifySessionNote(ctx.actor, userId, page.metadata);
    const shape: SessionNotesIndexPageShape = {
      id: page.id,
      title: page.title,
      content: extractSessionNoteMarkdown(legacyBlocks.get(page.id) ?? []),
      updatedAt: page.updatedAt.toISOString(),
      visibility: page.visibility,
      canEdit: canEditPage,
      canDelete: canEditPage,
    };
    if (!page.notebookArcId) {
      uncategorized.push(shape);
      continue;
    }
    const bucket = pagesByArc.get(page.notebookArcId) ?? [];
    bucket.push(shape);
    pagesByArc.set(page.notebookArcId, bucket);
  }

  res.json({
    canManage,
    notebooks: (arcs as Array<{ id: string; title: string; displayOrder: number }>).map(
      (arc) => ({
        id: arc.id,
        title: arc.title,
        displayOrder: arc.displayOrder,
        pages: sortSessionNotePages(pagesByArc.get(arc.id) ?? []),
      }),
    ),
    uncategorized: sortSessionNotePages(uncategorized),
  });
}

function buildSessionNoteBlocks(markdown = ''): Array<Record<string, unknown>> {
  return [
    {
      id: 'session-note-body',
      type: 'text-tiptap',
      x: 0,
      y: 0,
      w: 12,
      h: 10,
      isPrivate: false,
      visibility: WikiVisibility.PARTY,
      content: { markdown },
    },
  ];
}

export async function createNewSessionTimeline(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const authorId = req.user?.id;

  if (!authorId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const sessionRoot = await prisma.wikiPage.findFirst({
    where: {
      campaignId: ctx.campaignId,
      title: PLAYER_SESSION_NOTES_TITLE,
    },
    select: { id: true },
  });

  if (!sessionRoot) {
    res.status(404).json({ error: 'Player Session Notes folder not found' });
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingCount = await (tx as any).campaignSessionTimeline.count({
      where: { campaignId: ctx.campaignId },
    });
    const sequenceOrder = existingCount + 1;
    const title = `Session ${sequenceOrder}`;

    const anchorPage = await tx.wikiPage.create({
      data: {
        campaignId: ctx.campaignId,
        parentId: sessionRoot.id,
        title,
        visibility: WikiVisibility.PARTY,
        templateType: 'SESSION_NOTE',
        metadata: {
          sessionNoteAuthorId: authorId,
          isSessionAnchor: true,
        } as any,
        blocks: buildSessionNoteBlocks() as any,
      },
      select: { id: true, title: true },
    });

    const timelinePoint = await (tx as any).campaignSessionTimeline.create({
      data: {
        campaignId: ctx.campaignId,
        wikiPageId: anchorPage.id,
        authorId,
        sequenceOrder,
      },
      select: { id: true, wikiPageId: true, sequenceOrder: true },
    });

    const campaign = await tx.campaign.findUnique({
      where: { id: ctx.campaignId },
      select: { currentEpochMinute: true },
    });
    const fantasyEpochMinute = campaign?.currentEpochMinute?.toString() ?? null;

    const anchorMeta = anchorMetadataForTimeline(
      timelinePoint.id,
      authorId,
      fantasyEpochMinute,
    );
    await tx.wikiPage.update({
      where: { id: anchorPage.id },
      data: { metadata: anchorMeta as any },
    });

    const authorTitle = `${title} — Notes`;
    const authorMeta = authorMetadataForSession(
      timelinePoint.id,
      timelinePoint.id,
      authorId,
      fantasyEpochMinute,
    );
    const authorPage = await tx.wikiPage.create({
      data: {
        campaignId: ctx.campaignId,
        parentId: sessionRoot.id,
        title: authorTitle.slice(0, 120),
        visibility: WikiVisibility.PARTY,
        templateType: 'SESSION_NOTE',
        metadata: authorMeta as any,
        blocks: buildSessionNoteBlocks() as any,
      },
      select: { id: true, title: true },
    });

    return { wikiPage: anchorPage, timelinePoint, authorPage };
  });

  res.status(201).json({
    success: true,
    timelinePointId: result.timelinePoint.id,
    wikiPageId: result.wikiPage.id,
    title: result.wikiPage.title,
    sequenceOrder: result.timelinePoint.sequenceOrder,
  });
}

export async function getSessionTimelinePoint(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const timelinePointId = String(req.params.timelinePointId);

  const timelinePoint = await (prisma as any).campaignSessionTimeline.findFirst({
    where: {
      id: timelinePointId,
      campaignId: ctx.campaignId,
    },
    select: {
      id: true,
      wikiPageId: true,
      authorId: true,
      sequenceOrder: true,
      wikiPage: {
        select: {
          id: true,
          title: true,
          visibility: true,
          templateType: true,
          metadata: true,
          blocks: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!timelinePoint?.wikiPage) {
    res.status(404).json({ error: 'Session timeline point not found' });
    return;
  }

  let page = timelinePoint.wikiPage;
  if (
    page.visibility === WikiVisibility.DM_ONLY &&
    !canManageNotebooks(ctx.actor)
  ) {
    res.status(403).json({ error: 'Forbidden: no access to this session note' });
    return;
  }

  const anchorMeta = parseSessionNoteMetadata(page.metadata);
  if (!anchorMeta.sessionGroupId || !anchorMeta.fantasyEpochMinute) {
    const campaignRow = await prisma.campaign.findUnique({
      where: { id: ctx.campaignId },
      select: { currentEpochMinute: true },
    });
    const fantasyEpochMinute =
      anchorMeta.fantasyEpochMinute ??
      campaignRow?.currentEpochMinute?.toString() ??
      null;
    const backfill = anchorMetadataForTimeline(
      timelinePoint.id,
      timelinePoint.authorId,
      fantasyEpochMinute,
    );
    await prisma.wikiPage.update({
      where: { id: page.id },
      data: { metadata: backfill as any },
    });
    page = { ...page, metadata: backfill };
  }

  res.json({
    timelinePointId: timelinePoint.id,
    wikiPageId: timelinePoint.wikiPageId,
    sessionGroupId:
      parseSessionNoteMetadata(page.metadata).sessionGroupId ?? timelinePoint.id,
    authorId: timelinePoint.authorId,
    sequenceOrder: timelinePoint.sequenceOrder,
    page: {
      id: page.id,
      title: page.title,
      visibility: page.visibility,
      metadata: page.metadata,
      blocks: page.blocks,
      templateType: page.templateType,
      createdAt: page.createdAt.toISOString(),
      updatedAt: page.updatedAt.toISOString(),
    },
  });
}

export async function createNotebookArc(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const titleRaw = String((req.body as { title?: string }).title ?? '').trim();
  const title = titleRaw.length > 0 ? titleRaw.slice(0, 80) : 'New Arc';

  const max = await (prisma as any).noteBookArc.aggregate({
    where: { campaignId: ctx.campaignId },
    _max: { displayOrder: true },
  });
  const displayOrder = (max?._max?.displayOrder ?? -1) + 1;

  const intercepted = await runWikiDataInterceptors(res, {
    entity: 'notebookArc',
    phase: InterceptorPhases.BEFORE_CREATE,
    campaignId: ctx.campaignId,
    payload: { title, displayOrder },
  });
  if (!intercepted) return;

  const nextTitle =
    typeof intercepted.title === 'string' && intercepted.title.trim()
      ? intercepted.title.trim().slice(0, 80)
      : title;

  const notebook = await (prisma as any).noteBookArc.create({
    data: { campaignId: ctx.campaignId, title: nextTitle, displayOrder },
    select: { id: true, title: true, displayOrder: true },
  });

  dispatchDomainEvent({
    type: CoreDomainEvents.NOTEBOOK_ARC_CREATED,
    campaignId: ctx.campaignId,
    actorId: req.user?.id,
    resourceType: 'notebook_arc',
    resourceId: notebook.id,
    payload: toNotebookArcEventDto({
      ...notebook,
      campaignId: ctx.campaignId,
    }),
  });

  res.status(201).json({ notebook });
}

export async function deleteNotebookArc(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const notebookId = String(req.params.notebookId);
  const notebook = await (prisma as any).noteBookArc.findFirst({
    where: { id: notebookId, campaignId: ctx.campaignId },
    select: { id: true, title: true, displayOrder: true },
  });
  if (!notebook) {
    res.status(404).json({ error: 'Notebook not found' });
    return;
  }

  await prisma.$transaction([
    prisma.wikiPage.updateMany({
      where: { campaignId: ctx.campaignId, notebookArcId: notebook.id },
      data: { notebookArcId: null },
    }),
    (prisma as any).noteBookArc.delete({ where: { id: notebook.id } }),
  ]);

  dispatchDomainEvent({
    type: CoreDomainEvents.NOTEBOOK_ARC_DELETED,
    campaignId: ctx.campaignId,
    actorId: req.user?.id,
    resourceType: 'notebook_arc',
    resourceId: notebook.id,
    payload: toNotebookArcEventDto({
      ...notebook,
      campaignId: ctx.campaignId,
    }),
  });

  res.json({ ok: true });
}

export async function updateNotebookArc(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const notebookId = String(req.params.notebookId);
  const { title } = req.body as { title?: string };
  if (typeof title !== 'string' || !title.trim()) {
    res.status(400).json({ error: 'title is required' });
    return;
  }

  const notebook = await (prisma as any).noteBookArc.findFirst({
    where: { id: notebookId, campaignId: ctx.campaignId },
    select: { id: true },
  });
  if (!notebook) {
    res.status(404).json({ error: 'Notebook not found' });
    return;
  }

  const updated = await (prisma as any).noteBookArc.update({
    where: { id: notebook.id },
    data: { title: title.trim().slice(0, 80) },
    select: { id: true, title: true, displayOrder: true },
  });

  dispatchDomainEvent({
    type: CoreDomainEvents.NOTEBOOK_ARC_UPDATED,
    campaignId: ctx.campaignId,
    actorId: req.user?.id,
    resourceType: 'notebook_arc',
    resourceId: updated.id,
    payload: toNotebookArcEventDto({
      ...updated,
      campaignId: ctx.campaignId,
    }),
  });

  res.json({ notebook: updated });
}

export async function assignWikiPageNotebookArc(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const { pageId, notebookArcId } = req.body as {
    pageId?: string;
    notebookArcId?: string | null;
  };

  if (!pageId || typeof pageId !== 'string') {
    res.status(400).json({ error: 'pageId is required' });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: { id: true },
  });
  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (notebookArcId !== null && notebookArcId !== undefined) {
    const notebook = await (prisma as any).noteBookArc.findFirst({
      where: { id: notebookArcId, campaignId: ctx.campaignId },
      select: { id: true },
    });
    if (!notebook) {
      res.status(404).json({ error: 'Notebook not found' });
      return;
    }
  }

  const updated = await prisma.wikiPage.update({
    where: { id: page.id },
    data: { notebookArcId: notebookArcId ?? null },
    select: { id: true, notebookArcId: true },
  });

  res.json({ page: updated });
}

export async function bulkMoveWikiPages(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const { noteIds, destinationBookId } = req.body as {
    noteIds?: string[];
    destinationBookId?: string | null;
  };

  if (!Array.isArray(noteIds) || noteIds.length === 0) {
    res.status(400).json({ error: 'noteIds must be a non-empty string array' });
    return;
  }

  const normalizedIds = noteIds
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map((id) => id.trim());

  if (normalizedIds.length === 0) {
    res.status(400).json({ error: 'noteIds must include at least one valid id' });
    return;
  }

  if (destinationBookId !== null && destinationBookId !== undefined) {
    const notebook = await (prisma as any).noteBookArc.findFirst({
      where: { id: destinationBookId, campaignId: ctx.campaignId },
      select: { id: true },
    });
    if (!notebook) {
      res.status(404).json({ error: 'Destination notebook not found' });
      return;
    }
  }

  const result = await prisma.wikiPage.updateMany({
    where: {
      campaignId: ctx.campaignId,
      id: { in: normalizedIds },
      OR: [{ templateType: 'SESSION_NOTE' }, { notebookArcId: { not: null } }],
    },
    data: { notebookArcId: destinationBookId ?? null },
  });

  res.json({ updatedCount: result.count });
}

export async function bulkDeleteSessionNotes(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!canManageNotebooks(ctx.actor)) {
    res.status(403).json({ error: 'Forbidden: DM or Co-DM required' });
    return;
  }

  const { noteIds } = req.body as { noteIds?: string[] };

  if (!Array.isArray(noteIds) || noteIds.length === 0) {
    res.status(400).json({ error: 'noteIds must be a non-empty string array' });
    return;
  }

  const normalizedIds = noteIds
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map((id) => id.trim());

  if (normalizedIds.length === 0) {
    res.status(400).json({ error: 'noteIds must include at least one valid id' });
    return;
  }

  const pages = await prisma.wikiPage.findMany({
    where: {
      campaignId: ctx.campaignId,
      id: { in: normalizedIds },
      OR: [{ templateType: 'SESSION_NOTE' }, { notebookArcId: { not: null } }],
    },
    select: { id: true },
  });

  const deletableIds = await expandSessionNoteDeleteIds(
    ctx.campaignId,
    pages.map((page) => page.id),
  );
  if (deletableIds.length === 0) {
    res.status(404).json({ error: 'No matching session notes found to delete' });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await (tx as any).campaignSessionTimeline.deleteMany({
      where: {
        campaignId: ctx.campaignId,
        wikiPageId: { in: deletableIds },
      },
    });
    await tx.wikiPage.deleteMany({
      where: {
        campaignId: ctx.campaignId,
        id: { in: deletableIds },
      },
    });
  });

  if (req.user?.id) {
    logCampaignActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'DELETE',
      entityType: 'WIKI_PAGE',
      entityId: 'bulk',
      entityName: `Deleted ${deletableIds.length} session note(s)`,
    });
  }

  res.json({ deletedCount: deletableIds.length });
}

export async function updateSessionNotePage(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const { title, content } = req.body as { title?: string; content?: string };

  if (title === undefined && content === undefined) {
    res.status(400).json({ error: 'title or content is required' });
    return;
  }
  if (title !== undefined && (typeof title !== 'string' || !title.trim())) {
    res.status(400).json({ error: 'title must be a non-empty string' });
    return;
  }
  if (content !== undefined && typeof content !== 'string') {
    res.status(400).json({ error: 'content must be a string' });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      metadata: true,
      blocks: true,
      visibility: true,
      templateType: true,
      notebookArcId: true,
    },
  });
  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }
  if (page.templateType !== 'SESSION_NOTE' && !page.notebookArcId) {
    res.status(400).json({ error: 'Only session notes can be edited here' });
    return;
  }
  if (!canModifySessionNote(ctx.actor, req.user?.id, page.metadata)) {
    res.status(403).json({ error: 'Forbidden: cannot edit this session note' });
    return;
  }

  const nextBlocks: Array<Record<string, unknown>> =
    content === undefined
      ? ((Array.isArray(page.blocks) ? page.blocks : []) as any)
      : [
          {
            id: 'session-note-body',
            type: 'text-tiptap',
            x: 0,
            y: 0,
            w: 12,
            h: 10,
            isPrivate: false,
            visibility: WikiVisibility.PARTY,
            content: { markdown: content },
          },
        ];

  let normalizedInlineImages;
  if (content !== undefined) {
    try {
      normalizedInlineImages = await normalizeInlineImages({
        campaignId: ctx.campaignId,
        document: nextBlocks,
        uploadedByUserId: (req as AuthenticatedRequest).user?.id,
        visibility: page.visibility,
      });
    } catch (error) {
      if (respondInlineImageNormalizationError(res, error)) return;
      throw error;
    }
  }
  const persistedBlocks = normalizedInlineImages?.document as Array<Record<string, unknown>> | undefined;
  let updated;
  try {
    updated = await prisma.wikiPage.update({
      where: { id: page.id },
      data: {
        ...(title !== undefined ? { title: title.trim().slice(0, 120) } : {}),
        ...(persistedBlocks ? { blocks: persistedBlocks as any } : {}),
      },
      select: { id: true, title: true, updatedAt: true },
    });
  } catch (error) {
    await cleanupNormalizedInlineImages(normalizedInlineImages?.createdAssetIds ?? []);
    throw error;
  }

  if (content !== undefined) {
    await syncWikiLinksForSourcePage(prisma, {
      campaignId: ctx.campaignId,
      sourcePageId: page.id,
      blocks: persistedBlocks ?? nextBlocks,
      actorUserId: (req as AuthenticatedRequest).user?.id,
      emitEvents: true,
      previousBlocks: page.blocks,
      writingSourceId: 'session_note',
    });
  } else if (title !== undefined) {
    const { upsertWikiPageDocument } = await import('../lib/search/index/searchIndexService.js');
    await upsertWikiPageDocument(prisma, ctx.campaignId, page.id);
  }

  if (
    title !== undefined &&
    title.trim() !== page.title
  ) {
    await propagatePageTitleRename({
      campaignId: ctx.campaignId,
      pageId: page.id,
      oldTitle: page.title,
      newTitle: title.trim().slice(0, 120),
    });
  }

  const actorId = (req as any).user?.id as string | undefined;
  if (actorId) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: actorId,
      actionType: 'UPDATE',
      entityId: updated.id,
      entityName: updated.title,
      parentId: page.parentId,
      newBlocks: persistedBlocks ?? nextBlocks,
      previousBlocks: page.blocks,
    });
  }

  res.json({
    page: {
      id: updated.id,
      title: updated.title,
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
}

export async function uploadSessionNotePage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'A document file is required' });
    return;
  }

  const ext = path.extname(file.originalname).toLowerCase();
  if (!['.txt', '.docx', '.md'].includes(ext)) {
    res.status(400).json({
      error:
        'Only .txt, .docx, and .md are allowed. Convert legacy .doc files to .docx before uploading.',
    });
    return;
  }

  try {
    assertDocumentFile(file.buffer, ext);
  } catch (err) {
    if (err instanceof UploadValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }

  let content = '';
  let parsedFrontMatter: ReturnType<typeof parseMarkdownFrontMatter> | null = null;
  if (ext === '.docx') {
    const parsed = await mammoth.extractRawText({ buffer: file.buffer });
    content = parsed.value ?? '';
  } else {
    content = file.buffer.toString('utf8');
    if (ext === '.md') {
      parsedFrontMatter = parseMarkdownFrontMatter(content);
      content = parsedFrontMatter.bodyMarkdown;
    }
  }

  const sessionRoot = await prisma.wikiPage.findFirst({
    where: {
      campaignId: ctx.campaignId,
      title: PLAYER_SESSION_NOTES_TITLE,
    },
    select: { id: true },
  });

  if (!sessionRoot) {
    res.status(404).json({ error: 'Player Session Notes folder not found' });
    return;
  }

  const fallbackTitle = path.basename(file.originalname, ext).trim() || 'Imported Session Note';
  const frontMatterTitle = parsedFrontMatter?.frontMatter.title?.trim();
  const resolvedTitle = frontMatterTitle || fallbackTitle;
  const importMetadata =
    parsedFrontMatter && (
      parsedFrontMatter.frontMatter.tags.length > 0 ||
      Object.keys(parsedFrontMatter.frontMatter.customFields).length > 0 ||
      Boolean(parsedFrontMatter.frontMatter.blurb)
    )
      ? {
          // Reserved platform taxonomy; intentionally separate from customFields.
          tags: parsedFrontMatter.frontMatter.tags,
          ...(parsedFrontMatter.frontMatter.blurb
            ? { blurb: parsedFrontMatter.frontMatter.blurb }
            : {}),
          customFields: parsedFrontMatter.frontMatter.customFields,
        }
      : null;
  const page = await prisma.$transaction(async (tx) => {
    const tagIds = parsedFrontMatter
      ? await resolveWikiPageTagIds(ctx.campaignId, parsedFrontMatter.frontMatter.tags.map((label) => ({ label })), tx)
      : [];
    return tx.wikiPage.create({
      data: {
        campaignId: ctx.campaignId,
        parentId: sessionRoot.id,
        title: resolvedTitle.slice(0, 120),
        visibility: WikiVisibility.PARTY,
        templateType: 'SESSION_NOTE',
        metadata:
          req.user?.id || importMetadata
            ? ({
                ...(req.user?.id ? { sessionNoteAuthorId: req.user.id } : {}),
                ...(importMetadata ? { importMetadata } : {}),
              } as any)
            : undefined,
        blocks: [
          {
            id: 'session-note-body',
            type: 'text-tiptap',
            x: 0,
            y: 0,
            w: 12,
            h: 10,
            isPrivate: false,
            visibility: WikiVisibility.PARTY,
            content: { markdown: content.trim() },
          },
        ] as any,
        ...(tagIds.length ? { tags: { connect: tagIds.map((id) => ({ id })) } } : {}),
      },
      select: { id: true, title: true, updatedAt: true },
    });
  });

  const noteBlocks = [
    {
      id: 'session-note-body',
      type: 'text-tiptap',
      content: { markdown: content.trim() },
    },
  ];

  if (req.user?.id) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: req.user.id,
      actionType: 'CREATE',
      entityId: page.id,
      entityName: page.title,
      parentContext: PLAYER_SESSION_NOTES_TITLE,
      parentId: sessionRoot.id,
      newBlocks: noteBlocks,
      previousBlocks: null,
    });
  }

  res.status(201).json({
    page: {
      id: page.id,
      title: page.title,
      updatedAt: page.updatedAt.toISOString(),
    },
  });
}

function parseWikiDeleteBody(body: unknown):
  | { ok: true; mode: WikiDeleteMode; confirmPhrase?: string }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body required' };
  }
  const { mode, confirm, confirmPhrase } = body as {
    mode?: string;
    confirm?: boolean;
    confirmPhrase?: string;
  };
  if (mode !== 'orphan' && mode !== 'recursive') {
    return { ok: false, error: 'mode must be orphan or recursive' };
  }
  if (confirm !== true) {
    return { ok: false, error: 'confirm must be true' };
  }
  return {
    ok: true,
    mode,
    confirmPhrase: typeof confirmPhrase === 'string' ? confirmPhrase : undefined,
  };
}

function handleWikiDeletionError(res: Response, err: unknown): void {
  if (err instanceof WikiDeletionError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...err.details,
    });
    return;
  }
  throw err;
}

export async function getWikiPageDeletePreview(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const preview = await getWikiDeletePreview(ctx.campaignId, pageId);
  if (!preview) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }
  res.json(preview);
}

export async function deleteWikiPage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const parsed = parseWikiDeleteBody(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const preview = await getWikiDeletePreview(ctx.campaignId, pageId);
  if (!preview) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  if (
    parsed.mode === 'recursive' &&
    preview.descendantCount > 0 &&
    parsed.confirmPhrase?.trim() !== preview.page.title.trim()
  ) {
    res.status(422).json({
      error: 'confirmPhrase must match the page title for recursive delete',
    });
    return;
  }

  const actorId = req.user?.id;

  try {
    const { detachAdventuresForDeletedPage } = await import('../lib/portfolio/transform.js');

    if (parsed.mode === 'orphan') {
      const result = await executeOrphanDelete(ctx.campaignId, pageId, actorId);
      if (!result) {
        res.status(404).json({ error: 'Page not found' });
        return;
      }
      await detachAdventuresForDeletedPage([pageId]);
      dispatchDomainEvent({
        type: CoreDomainEvents.WIKI_DELETED,
        campaignId: ctx.campaignId,
        actorId,
        resourceType: 'wiki_page',
        resourceId: pageId,
        payload: toWikiPageDeletedDto({
          id: preview.page.id,
          campaignId: ctx.campaignId,
          title: preview.page.title,
          parentId: preview.page.parentId,
          visibility: preview.page.visibility ?? WikiVisibility.DM_ONLY,
          deletedPageIds: [pageId],
        }),
      });
      res.json({
        ok: true,
        mode: parsed.mode,
        deletedPageIds: [pageId],
        orphanedChildIds: result.orphanedChildIds,
      });
      return;
    }

    const result = await executeRecursiveDelete(ctx.campaignId, pageId, actorId);
    if (!result) {
      res.status(404).json({ error: 'Page not found' });
      return;
    }
    await detachAdventuresForDeletedPage(result.deletedPageIds);
    dispatchDomainEvent({
      type: CoreDomainEvents.WIKI_DELETED,
      campaignId: ctx.campaignId,
      actorId,
      resourceType: 'wiki_page',
      resourceId: pageId,
      payload: toWikiPageDeletedDto({
        id: preview.page.id,
        campaignId: ctx.campaignId,
        title: preview.page.title,
        parentId: preview.page.parentId,
        visibility: preview.page.visibility ?? WikiVisibility.DM_ONLY,
        deletedPageIds: result.deletedPageIds,
      }),
    });
    res.json({
      ok: true,
      mode: parsed.mode,
      deletedPageIds: result.deletedPageIds,
    });
  } catch (err) {
    handleWikiDeletionError(res, err);
  }
}

export async function deleteSessionNotePage(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: {
      id: true,
      title: true,
      parentId: true,
      visibility: true,
      blocks: true,
      metadata: true,
      templateType: true,
      notebookArcId: true,
    },
  });
  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }
  if (page.templateType !== 'SESSION_NOTE' && !page.notebookArcId) {
    res.status(400).json({ error: 'Only session notes can be deleted here' });
    return;
  }
  if (!canModifySessionNote(ctx.actor, req.user?.id, page.metadata)) {
    res.status(403).json({ error: 'Forbidden: cannot delete this session note' });
    return;
  }

  const descendants = await collectDescendantIds(ctx.campaignId, pageId);
  if (descendants.length > 0) {
    const parsed = parseWikiDeleteBody(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        error: parsed.error,
        descendantCount: descendants.length,
        requiresMode: true,
      });
      return;
    }

    const preview = await getWikiDeletePreview(ctx.campaignId, pageId);
    if (
      parsed.mode === 'recursive' &&
      preview &&
      preview.descendantCount > 0 &&
      parsed.confirmPhrase?.trim() !== preview.page.title.trim()
    ) {
      res.status(422).json({
        error: 'confirmPhrase must match the page title for recursive delete',
      });
      return;
    }

    const actorId = req.user?.id;
    try {
      if (parsed.mode === 'orphan') {
        const result = await executeOrphanDelete(ctx.campaignId, pageId, actorId);
        if (!result) {
          res.status(404).json({ error: 'Page not found' });
          return;
        }
        dispatchDomainEvent({
          type: CoreDomainEvents.WIKI_DELETED,
          campaignId: ctx.campaignId,
          actorId,
          resourceType: 'wiki_page',
          resourceId: pageId,
          payload: toWikiPageDeletedDto({
            id: page.id,
            campaignId: ctx.campaignId,
            title: page.title,
            parentId: page.parentId,
            visibility: page.visibility,
            deletedPageIds: [pageId],
          }),
        });
        res.json({
          ok: true,
          mode: parsed.mode,
          deletedPageIds: [pageId],
          orphanedChildIds: result.orphanedChildIds,
        });
        return;
      }

      const result = await executeRecursiveDelete(ctx.campaignId, pageId, actorId);
      if (!result) {
        res.status(404).json({ error: 'Page not found' });
        return;
      }
      dispatchDomainEvent({
        type: CoreDomainEvents.WIKI_DELETED,
        campaignId: ctx.campaignId,
        actorId,
        resourceType: 'wiki_page',
        resourceId: pageId,
        payload: toWikiPageDeletedDto({
          id: page.id,
          campaignId: ctx.campaignId,
          title: page.title,
          parentId: page.parentId,
          visibility: page.visibility,
          deletedPageIds: result.deletedPageIds,
        }),
      });
      res.json({
        ok: true,
        mode: parsed.mode,
        deletedPageIds: result.deletedPageIds,
      });
    } catch (err) {
      handleWikiDeletionError(res, err);
    }
    return;
  }

  const anchorMeta = parseSessionNoteMetadata(page.metadata);
  const idsToDelete = anchorMeta.isSessionAnchor
    ? await expandSessionNoteDeleteIds(ctx.campaignId, [page.id])
    : [page.id];

  const previousBlocks = page.blocks;

  await prisma.$transaction(async (tx) => {
    await (tx as any).campaignSessionTimeline.deleteMany({
      where: {
        campaignId: ctx.campaignId,
        wikiPageId: { in: idsToDelete },
      },
    });
    await tx.wikiPage.deleteMany({
      where: {
        campaignId: ctx.campaignId,
        id: { in: idsToDelete },
      },
    });
  });

  const actorId = req.user?.id;
  if (actorId) {
    logWikiPageActivity({
      campaignId: ctx.campaignId,
      userId: actorId,
      actionType: 'DELETE',
      entityId: page.id,
      entityName: page.title,
      parentId: page.parentId,
      newBlocks: [],
      previousBlocks,
    });
  }

  dispatchDomainEvent({
    type: CoreDomainEvents.WIKI_DELETED,
    campaignId: ctx.campaignId,
    actorId,
    resourceType: 'wiki_page',
    resourceId: pageId,
    payload: toWikiPageDeletedDto({
      id: page.id,
      campaignId: ctx.campaignId,
      title: page.title,
      parentId: page.parentId,
      visibility: page.visibility,
      deletedPageIds: idsToDelete,
    }),
  });

  res.json({ ok: true });
}

async function loadSessionRosterMembers(campaignId: string) {
  return prisma.campaignMember.findMany({
    where: { campaignId },
    include: {
      user: { select: { id: true, email: true, displayName: true } },
      identityPage: {
        select: { id: true, title: true, visibility: true },
      },
    },
    orderBy: [{ role: 'asc' }, { user: { email: 'asc' } }],
  });
}

function mapSessionRosterMember(
  member: Awaited<ReturnType<typeof loadSessionRosterMembers>>[number],
  index: number,
) {
  return mapMemberToIdentityFields(member, index);
}

function rosterRolesForPerspectives(role: string): boolean {
  return (
    role === CampaignMemberRoles.GAMEMASTER ||
    role === CampaignMemberRoles.WRITER ||
    role === CampaignMemberRoles.PARTICIPANT ||
    role === CampaignMemberRoles.PARTICIPANT
  );
}

export async function getSessionNotePerspectives(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const canManage = canManageNotebooks(ctx.actor);

  const groupCtx = await resolveSessionGroupContext(ctx.campaignId, { pageId });
  if (!groupCtx) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  const [members, authorPages] = await Promise.all([
    loadSessionRosterMembers(ctx.campaignId),
    fetchAuthorPagesForSession(
      ctx.campaignId,
      groupCtx.sessionGroupId,
      groupCtx.timelinePointId,
    ),
  ]);

  const notesByAuthor = new Map<
    string,
    { pageId: string; markdown: string; hasNotes: boolean; visibility: string }
  >();

  for (const authorPage of authorPages) {
    const authorId = getSessionNoteAuthorId(authorPage.metadata);
    if (!authorId) continue;
    const visibility = authorPage.visibility;
    if (
      visibility === WikiVisibility.DM_ONLY &&
      !canManage
    ) {
      notesByAuthor.set(authorId, {
        pageId: authorPage.id,
        markdown: '',
        hasNotes: false,
        visibility,
      });
      continue;
    }
    const markdown = extractSessionNoteMarkdown(authorPage.blocks);
    notesByAuthor.set(authorId, {
      pageId: authorPage.id,
      markdown,
      hasNotes: markdown.length > 0,
      visibility,
    });
  }

  const rosterMembers = members.filter((m) => rosterRolesForPerspectives(m.role));

  res.json({
    sessionGroupId: groupCtx.sessionGroupId,
    timelinePointId: groupCtx.timelinePointId,
    roster: rosterMembers.map((member, index) => {
      const entry = notesByAuthor.get(member.userId);
      const isDmRole =
        member.role === CampaignMemberRoles.GAMEMASTER ||
        member.role === CampaignMemberRoles.WRITER;
      const masked =
        entry?.visibility === WikiVisibility.DM_ONLY && !canManage;
      const identity = mapSessionRosterMember(member, index);
      return {
        id: member.userId,
        label: identity.label,
        displayName: identity.displayName,
        playerContext: identity.playerContext,
        identityPageId: identity.identityPageId,
        role: member.role,
        isDmRole,
        masked: masked ?? false,
        hasNotes: entry?.hasNotes ?? false,
        pageId: entry?.pageId ?? null,
        markdown: masked ? '' : (entry?.markdown ?? ''),
      };
    }),
  });
}

export async function getSessionNotesAttendance(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);

  const [timelineRows, authorPages, members] = await Promise.all([
    (prisma as any).campaignSessionTimeline.findMany({
      where: { campaignId: ctx.campaignId },
      orderBy: [{ sequenceOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        sequenceOrder: true,
        wikiPage: {
          select: {
            id: true,
            title: true,
            metadata: true,
            visibility: true,
          },
        },
      },
    }),
    prisma.wikiPage.findMany({
      where: {
        campaignId: ctx.campaignId,
        templateType: 'SESSION_NOTE',
      },
      select: {
        id: true,
        metadata: true,
        blocks: true,
        visibility: true,
      },
    }),
    prisma.campaignMember.findMany({
      where: { campaignId: ctx.campaignId },
      include: {
        user: { select: { id: true, email: true, displayName: true } },
        identityPage: {
          select: { id: true, title: true, visibility: true, metadata: true },
        },
      },
      orderBy: [{ role: 'asc' }, { user: { email: 'asc' } }],
    }),
  ]);

  const rosterMembers = (members as Array<{
    userId: string;
    role: string;
    user: { id: string; email: string; displayName: string | null };
    identityPage: {
      id: string;
      title: string;
      visibility: string;
      metadata: unknown;
    } | null;
  }>).filter((m) => rosterRolesForPerspectives(m.role));

  res.json(
    buildSessionNotesAttendance({
      timelineRows,
      authorPages,
      members: rosterMembers,
      canManage,
    }),
  );
}

export async function ensureSessionAuthorNote(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const timelinePointId = String(req.params.timelinePointId);
  const userId = req.user?.id;

  if (!userId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const groupCtx = await resolveSessionGroupContext(ctx.campaignId, {
    timelinePointId,
  });
  if (!groupCtx) {
    res.status(404).json({ error: 'Session timeline point not found' });
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const existingPages = await fetchAuthorPagesForSession(
      ctx.campaignId,
      groupCtx.sessionGroupId,
      groupCtx.timelinePointId,
      tx,
    );

    const existing = existingPages.find(
      (p) => getSessionNoteAuthorId(p.metadata) === userId,
    );

    if (existing) {
      const page = await tx.wikiPage.findFirst({
        where: { id: existing.id, campaignId: ctx.campaignId },
        select: wikiPageDetailSelect,
      });
      if (!page) {
        return { kind: 'not_found' as const };
      }
      return { kind: 'existing' as const, page };
    }

    const sessionRoot = await tx.wikiPage.findFirst({
      where: {
        campaignId: ctx.campaignId,
        title: PLAYER_SESSION_NOTES_TITLE,
      },
      select: { id: true },
    });

    if (!sessionRoot) {
      return { kind: 'no_root' as const };
    }

    const timelinePoint = await (tx as any).campaignSessionTimeline.findFirst({
      where: { id: timelinePointId, campaignId: ctx.campaignId },
      select: { sequenceOrder: true, wikiPage: { select: { title: true } } },
    });

    const sessionTitle =
      timelinePoint?.wikiPage?.title ??
      `Session ${timelinePoint?.sequenceOrder ?? ''}`;
    const authorTitle = `${sessionTitle} — Notes`;

    const anchorPage = groupCtx.anchorPageId
      ? await tx.wikiPage.findFirst({
          where: { id: groupCtx.anchorPageId, campaignId: ctx.campaignId },
          select: { metadata: true },
        })
      : null;
    const sessionFantasy = parseSessionNoteMetadata(anchorPage?.metadata)
      .fantasyEpochMinute;

    const authorMeta = authorMetadataForSession(
      groupCtx.sessionGroupId,
      groupCtx.timelinePointId ?? timelinePointId,
      userId,
      sessionFantasy ?? null,
    );

    const created = await tx.wikiPage.create({
      data: {
        campaignId: ctx.campaignId,
        parentId: sessionRoot.id,
        title: authorTitle.slice(0, 120),
        visibility: WikiVisibility.PARTY,
        templateType: 'SESSION_NOTE',
        metadata: authorMeta as any,
        blocks: buildSessionNoteBlocks() as any,
      },
      select: wikiPageDetailSelect,
    });

    return { kind: 'created' as const, page: created };
  });

  if (result.kind === 'not_found') {
    res.status(404).json({ error: 'Author page not found' });
    return;
  }
  if (result.kind === 'no_root') {
    res.status(404).json({ error: 'Player Session Notes folder not found' });
    return;
  }

  // Check-in on note access: create ATTENDING only when no RSVP exists yet.
  // Never overwrite ABSENT / LATE / MAYBE on subsequent opens.
  const schedule = await prisma.campaignSessionSchedule.findUnique({
    where: { timelinePointId },
    select: { status: true },
  });
  if (schedule?.status !== SessionScheduleStatus.SKIPPED) {
    const existingAttendance = await prisma.sessionAttendance.findUnique({
      where: {
        timelinePointId_userId: { timelinePointId, userId },
      },
      select: { userId: true },
    });
    if (!existingAttendance) {
      await prisma.sessionAttendance.create({
        data: {
          timelinePointId,
          userId,
          status: SessionAttendanceStatus.ATTENDING,
        },
      });
    }
  }

  if (result.kind === 'existing') {
    res.json({
      created: false,
      page: await formatWikiPageDetailResponse(result.page, {
        canManage: canManageNotebooks(ctx.actor),
        campaignId: ctx.campaignId,
        role: ctx.role,
      }),
    });
    return;
  }

  res.status(201).json({
    created: true,
    page: await formatWikiPageDetailResponse(result.page, {
      canManage: canManageNotebooks(ctx.actor),
      campaignId: ctx.campaignId,
      role: ctx.role,
    }),
  });
}

export async function getCombinedSessionNotes(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);
  const canManage = !audience.preview && canManageNotebooks(ctx.actor);

  const timelinePointId =
    typeof req.query.timelinePointId === 'string'
      ? req.query.timelinePointId
      : undefined;
  const sessionGroupId =
    typeof req.query.sessionGroupId === 'string'
      ? req.query.sessionGroupId
      : undefined;
  const pageId =
    typeof req.query.pageId === 'string' ? req.query.pageId : undefined;

  const groupCtx = await resolveSessionGroupContext(ctx.campaignId, {
    timelinePointId,
    sessionGroupId,
    pageId,
  });

  if (!groupCtx) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  const projectedPages = audience.preview ? await projectAdventurePages(ctx.campaignId,
    await prisma.wikiPage.findMany({ where: { campaignId: ctx.campaignId, deletedAt: null } }), audience.canViewPage) : null;
  const projectedById = projectedPages ? new Map(projectedPages.map(row => [row.id, row])) : null;
  if (projectedById && ((pageId && !projectedById.has(pageId)) ||
    (groupCtx.anchorPageId && !projectedById.has(groupCtx.anchorPageId)))) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  if (projectedById && groupCtx.timelinePointId) {
    const sessionIds = await visibleAdventureSessionIds(ctx.campaignId, new Set(projectedById.keys()));
    if (!sessionIds.has(groupCtx.timelinePointId)) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
  }

  const campaignRow = await prisma.campaign.findUnique({
    where: { id: ctx.campaignId },
    select: {
      handle: true,
      fantasyCalendars: {
        where: { isMasterTime: true },
        take: 1,
      },
    },
  });
  const primaryCalendar = campaignRow?.fantasyCalendars[0] ?? null;

  const [members, authorPageRows, rawSessionHeader, rawKnownEntities] = await Promise.all([
    loadSessionRosterMembers(ctx.campaignId),
    fetchAuthorPagesForSession(
      ctx.campaignId,
      groupCtx.sessionGroupId,
      groupCtx.timelinePointId,
    ),
    loadSessionHeaderContext(
      ctx.campaignId,
      groupCtx,
      primaryCalendar,
    ),
    loadKnownEntitiesForAggregation({
      campaignId: ctx.campaignId,
      role: ctx.role,
    }),
  ]);

  const authorPages = projectedById ? authorPageRows.flatMap(page => {
    const projected = projectedById.get(page.id);
    if (!projected) return [];
    const metadata = parseSessionNoteMetadata(page.metadata);
    return [{ ...page, blocks: projected.blocks, metadata: {
      sessionNoteAuthorId: metadata.sessionNoteAuthorId,
      fantasyEpochMinute: metadata.fantasyEpochMinute,
    } }];
  }) : authorPageRows;
  if (projectedById && authorPages.length === 0 && !groupCtx.anchorPageId) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const sessionHeader = projectedById && rawSessionHeader.locationPageId &&
    !projectedById.has(rawSessionHeader.locationPageId)
    ? { ...rawSessionHeader, locationPageId: null, locationTitle: null } : rawSessionHeader;
  const knownEntities = projectedById ? rawKnownEntities.filter(row => projectedById.has(row.pageId)) : rawKnownEntities;

  const rosterMembers = members
    .filter((m) => rosterRolesForPerspectives(m.role))
    .map((member, index) => {
      const visibleIdentity = !projectedById || !member.identityPage ||
        projectedById.has(member.identityPage.id);
      return mapSessionRosterMember(visibleIdentity ? member : { ...member, identityPage: null }, index);
    });

  const entityIdSet = new Set<string>();
  for (const page of authorPages) {
    // Party-visible corpus only: DM_Only never contributes wiki-link entity chips
    // tied to aggregate (even for managers).
    if (page.visibility === WikiVisibility.DM_ONLY) continue;
    const blocks = Array.isArray(page.blocks)
      ? (page.blocks as Array<Record<string, unknown>>)
      : [];
    for (const id of extractWikiLinkTargetIdsFromBlocks(blocks)) {
      entityIdSet.add(id);
    }
  }

  const titlePages =
    entityIdSet.size > 0
      ? await prisma.wikiPage.findMany({
          where: {
            campaignId: ctx.campaignId,
            id: { in: [...entityIdSet].filter(id => !projectedById || projectedById.has(id)) },
          },
          select: { id: true, title: true },
        })
      : [];

  const pageTitlesById = new Map(titlePages.map((p) => [p.id, p.title] as const));
  for (const entity of knownEntities) {
    if (!pageTitlesById.has(entity.pageId)) {
      pageTitlesById.set(entity.pageId, entity.title);
    }
  }

  const built = buildCombinedSessionNotes({
    session: sessionHeader,
    canManage,
    members: rosterMembers,
    authorPages,
    pageTitlesById,
    knownEntities,
  });

  const blocksByPageId = new Map<string, Array<Record<string, unknown>>>();
  for (const page of authorPages) {
    if (!built.referenceSourcePageIds.includes(page.id)) continue;
    blocksByPageId.set(
      page.id,
      Array.isArray(page.blocks)
        ? (page.blocks as Array<Record<string, unknown>>)
        : [],
    );
  }

  const references = projectedById ? (() => {
    const byId = new Map(projectedPages!.map(page => [page.id, page]));
    const links = new Map(projectedPages!.map(page => [page.id,
      new Set(projectedWikiTargetIds(page.blocks).filter(id => byId.has(id)))]));
    const row = (page: NonNullable<typeof projectedPages>[number]) => ({ id: page.id, title: page.title,
      parentId: page.parentId, visibility: page.visibility, updatedAt: page.updatedAt.toISOString(),
      breadcrumbLabel: page.title, href: buildWikiPageHref(campaignRow?.handle ?? ctx.campaignHandle ?? '', page) });
    const sourceIds = new Set(built.referenceSourcePageIds);
    return { backlinks: projectedPages!.filter(page =>
      [...(links.get(page.id) ?? [])].some(id => sourceIds.has(id))).map(row),
      outlinks: [...new Set([...sourceIds].flatMap(id => [...(links.get(id) ?? [])]))]
        .map(id => row(byId.get(id)!)), brokenOutlinks: [] };
  })() : await getAggregatedReferencesForPages({
    campaignId: ctx.campaignId,
    campaignHandle: campaignRow?.handle ?? ctx.campaignHandle ?? '',
    sourcePageIds: built.referenceSourcePageIds,
    role: ctx.role,
    blocksByPageId,
  });

  res.json({
    ...built,
    references,
  });
}

function parseCompileSessionNotesQuery(
  query: CampaignScopedRequest['query'],
): {
  sessionPageId?: string;
  notebookArcId?: string;
  timelineFrom?: number;
  timelineTo?: number;
  orderBy?: 'timeline' | 'updated';
} {
  const sessionPageId =
    typeof query.sessionPageId === 'string' ? query.sessionPageId : undefined;
  const notebookArcId =
    typeof query.notebookArcId === 'string' ? query.notebookArcId : undefined;
  const orderByRaw =
    typeof query.orderBy === 'string' ? query.orderBy : undefined;
  const orderBy =
    orderByRaw === 'updated' || orderByRaw === 'timeline' ? orderByRaw : undefined;

  const timelineFrom =
    typeof query.timelineFrom === 'string' && query.timelineFrom.trim()
      ? Number.parseInt(query.timelineFrom, 10)
      : undefined;
  const timelineTo =
    typeof query.timelineTo === 'string' && query.timelineTo.trim()
      ? Number.parseInt(query.timelineTo, 10)
      : undefined;

  return {
    sessionPageId,
    notebookArcId,
    timelineFrom: Number.isFinite(timelineFrom) ? timelineFrom : undefined,
    timelineTo: Number.isFinite(timelineTo) ? timelineTo : undefined,
    orderBy,
  };
}

export async function compileSessionNotes(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const canManage = canManageNotebooks(ctx.actor);

  try {
    const result = await compileSessionNotesForCampaign(
      ctx.campaignId,
      hasElevatedNarrativeView(ctx.actor),
      parseCompileSessionNotesQuery(req.query),
    );
    res.json(result);
  } catch (err) {
    if (err instanceof SessionCompileError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        ...err.details,
      });
      return;
    }
    console.error('compileSessionNotes failed', err);
    res.status(500).json({
      error: 'Compile failed',
      code: 'COMPILE_INTERNAL',
    });
  }
}

/** Derive references from the same projected blocks returned by direct navigation. */
async function buildPreviewWikiLinks(ctx: CampaignScopedRequest['campaign'], pageId: string) {
  if (!ctx) return null;
  const audience = resolveAdventureAudience(ctx, 'true', null);
  if (!audience.preview) return null;
  const pages = await prisma.wikiPage.findMany({ where: { campaignId: ctx.campaignId, deletedAt: null },
    select: { id: true, title: true, parentId: true, visibility: true, metadata: true, blocks: true,
      templateType: true, workspace: true, pathKey: true, updatedAt: true } });
  const visible = await projectAdventurePages(ctx.campaignId, pages, audience.canViewPage);
  const byId = new Map(visible.map(page => [page.id, page]));
  if (!byId.has(pageId)) return null;
  const links = new Map(visible.map(page => [page.id, new Set(projectedWikiTargetIds(page.blocks).filter(id => byId.has(id)))]));
  const campaignHandle = ctx.campaignHandle ?? ctx.campaignId;
  const row = (page: typeof visible[number]) => {
    const ancestors: string[] = [];
    let parent = page.parentId;
    while (parent) {
      const ancestor = byId.get(parent);
      if (!ancestor) break;
      ancestors.unshift(ancestor.title);
      parent = ancestor.parentId;
    }
    return { id: page.id, title: page.title, type: page.templateType, parentId: page.parentId,
      visibility: page.visibility, updatedAt: page.updatedAt.toISOString(),
      breadcrumbLabel: [...ancestors, page.title].join(' › '), href: buildWikiPageHref(campaignHandle, page) };
  };
  const backlinks = visible.filter(page => links.get(page.id)?.has(pageId)).map(row);
  const outlinks = [...(links.get(pageId) ?? [])].map(id => row(byId.get(id)!));
  return { backlinks, outlinks };
}

export async function getWikiBacklinks(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);
  if (audience.preview) {
    const links = await buildPreviewWikiLinks(ctx, pageId);
    if (!links) { res.status(404).json({ error: 'Page not found' }); return; }
    res.json({ backlinks: links.backlinks, total: links.backlinks.length });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: { id: true },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  const backlinks = await getWikiBacklinksForPage({
    campaignId: ctx.campaignId,
    campaignHandle: ctx.campaignHandle ?? ctx.campaignId,
    targetPageId: page.id,
    role: ctx.role,
  });

  res.json({ backlinks, total: backlinks.length });
}

export async function getWikiOutlinks(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);
  if (audience.preview) {
    const links = await buildPreviewWikiLinks(ctx, pageId);
    if (!links) { res.status(404).json({ error: 'Page not found' }); return; }
    res.json({ outlinks: links.outlinks, brokenOutlinks: [], total: links.outlinks.length });
    return;
  }

  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: { id: true, blocks: true },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  const blocks = (Array.isArray(page.blocks) ? page.blocks : []) as Array<
    Record<string, unknown>
  >;

  const payload = await getWikiOutlinksForPage({
    campaignId: ctx.campaignId,
    campaignHandle: ctx.campaignHandle ?? ctx.campaignId,
    sourcePageId: page.id,
    role: ctx.role,
    blocks,
  });

  res.json(payload);
}

export async function getWikiLinkIntegrity(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const pageId = String(req.params.pageId);
  const audience = resolveAdventureAudience(ctx, req.query.previewAsPlayer, null);
  if (audience.preview) {
    const pages = await prisma.wikiPage.findMany({ where: { campaignId: ctx.campaignId, deletedAt: null } });
    const visible = await projectAdventurePages(ctx.campaignId, pages, audience.canViewPage);
    const page = visible.find(row => row.id === pageId);
    if (!page) { res.status(404).json({ error: 'Page not found' }); return; }
    res.json(await getBrokenLinksForPage({ campaignId: ctx.campaignId, pageId,
      blocks: page.blocks as Array<Record<string, unknown>> }));
    return;
  }


  const page = await prisma.wikiPage.findFirst({
    where: { id: pageId, campaignId: ctx.campaignId },
    select: { id: true, blocks: true },
  });

  if (!page) {
    res.status(404).json({ error: 'Page not found' });
    return;
  }

  const blocks = (Array.isArray(page.blocks) ? page.blocks : []) as Array<
    Record<string, unknown>
  >;
  const integrity = await getBrokenLinksForPage({
    campaignId: ctx.campaignId,
    pageId: page.id,
    blocks,
  });

  res.json(integrity);
}

export async function getPlayerSessionSummary(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  const userId = String(req.params.playerId);

  const member = await prisma.campaignMember.findUnique({
    where: {
      userId_campaignId: { userId, campaignId: ctx.campaignId },
    },
    include: { user: { select: { id: true, email: true, displayName: true } } },
  });

  if (!member) {
    res.status(404).json({ error: 'Player not found in this campaign' });
    return;
  }

  const sandboxNotes = await prisma.playerSandboxNote.findMany({
    where: { userId, campaignId: ctx.campaignId },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  });

  const sessionRoot = await prisma.wikiPage.findFirst({
    where: {
      campaignId: ctx.campaignId,
      title: PLAYER_SESSION_NOTES_TITLE,
    },
  });

  const wikiNotes = sessionRoot
    ? await prisma.wikiPage.findMany({
        where: {
          campaignId: ctx.campaignId,
          parentId: sessionRoot.id,
          title: {
            contains:
              member.user.displayName?.trim() ||
              member.user.email.split('@')[0] ||
              '',
          },
        },
        select: {
          id: true,
          title: true,
          blocks: true,
          updatedAt: true,
        },
      })
    : [];

  const compiledMarkdown = compilePlayerSummarySections({
    sandboxNotes,
    wikiPages: wikiNotes,
  });

  res.json({
    player: {
      id: member.userId,
      label: formatPlayerLabel(member.user, 0),
      email: member.user.email,
    },
    compiledMarkdown,
    sandboxNoteCount: sandboxNotes.length,
    wikiPageCount: wikiNotes.length,
  });
}

export async function getPersonalPins(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!req.user || !ctx.isMember) {
    res.json({ shortcuts: [] });
    return;
  }

  const shortcuts = await prisma.pageShortcut.findMany({
    where: { userId: req.user.id, campaignId: ctx.campaignId },
    include: {
      page: { select: { id: true, title: true } },
    },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });

  res.json({
    shortcuts: shortcuts.map((s) => ({
      pageId: s.pageId,
      title: s.page.title,
      sortOrder: s.sortOrder,
    })),
  });
}

export async function togglePinnedPageShortcut(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const ctx = req.campaign!;
  if (!req.user || !ctx.isMember) {
    res.status(403).json({ error: 'Forbidden: campaign member required' });
    return;
  }

  const pageId = String(req.params.pageId);
  const userId = req.user.id;
  const campaignId = ctx.campaignId;

  const existing = await prisma.pageShortcut.findUnique({
    where: {
      userId_campaignId_pageId: { userId, campaignId, pageId },
    },
  });

  if (existing) {
    await prisma.pageShortcut.delete({ where: { id: existing.id } });
  } else {
    const page = await prisma.wikiPage.findFirst({
      where: { id: pageId, campaignId },
      select: { id: true },
    });
    if (!page) {
      res.status(404).json({ error: 'Wiki page not found in this campaign' });
      return;
    }

    const max = await prisma.pageShortcut.aggregate({
      _max: { sortOrder: true },
      where: { userId, campaignId },
    });

    const sortOrder = (max._max.sortOrder ?? -1) + 1;

    await prisma.pageShortcut.create({
      data: { userId, campaignId, pageId, sortOrder },
    });
  }

  const shortcuts = await prisma.pageShortcut.findMany({
    where: { userId, campaignId },
    include: { page: { select: { id: true, title: true } } },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });

  res.json({
    shortcuts: shortcuts.map((s) => ({
      pageId: s.pageId,
      title: s.page.title,
      sortOrder: s.sortOrder,
    })),
  });
}
