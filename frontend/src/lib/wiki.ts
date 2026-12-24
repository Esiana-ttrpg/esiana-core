import { apiFetch } from './api';
import { announceCampaignTagsChanged } from './campaignTagEvents';
import type {
  CategoryMetadata,
  CharacterMetadata,
  InfoboxField,
  PageShortcut,
  SessionNoteMetadata,
  WikiPageBlock,
  WikiPageLayoutPayload,
  WikiPageParentRef,
  WikiTag,
  WikiTagInput,
  WikiTagAppearanceUpdate,
  TagsHubPayload,
  WikiTreeNode,
  WikiTreePayload,
  QuestHubPayload,
  QuestMetadataFields,
  WikiBacklink,
  WikiBrokenLink,
  WikiOutlink,
  WikiLinkIntegrityPayload,
  SessionNotesIndexPayload,
  SessionNotesAttendancePayload,
  SessionNotePerspectivesPayload,
  CombinedSessionNotesPayload,
} from '@/types/wiki';
import type { DiscoveryStateProjection } from '@shared/discoveryProjection';
import type { PageNarrativeStatusProjection } from '@shared/pageNarrativeStatus';
import type { CharacterFieldDescriptor, CharacterFieldType, CharacterFieldValidation, CharacterPageDescriptor, PluginPageRemovalMode } from '@shared/characterPages';

export type { DiscoveryStateProjection };
export type { PageNarrativeStatusProjection };

export interface CharacterPagesPayload {
  pages: CharacterPageDescriptor[];
  canEdit: boolean;
  canManagePlugins: boolean;
}

export async function fetchCharacterPages(
  campaignHandle: string,
  characterPageId: string,
  shell = 'character',
  options?: { previewAsPlayer?: boolean },
): Promise<CharacterPagesPayload> {
  return apiFetch<CharacterPagesPayload>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/entity-pages?shell=${encodeURIComponent(shell)}${options?.previewAsPlayer ? '&previewAsPlayer=true' : ''}`,
  );
}

export const fetchEntityPages = fetchCharacterPages;
export const fetchEntityFields = fetchCharacterFields;
export const createCustomEntityField = createCustomCharacterField;
export const deleteCustomEntityField = deleteCustomCharacterField;
export const createCustomEntityPage = createCustomCharacterPage;
export const patchEntityPage = patchCharacterPage;
export const reorderEntityPages = reorderCharacterPages;
export const deleteCustomEntityPage = deleteCustomCharacterPage;
export const duplicateEntityPageToCustom = duplicateCharacterPageToCustom;
export const saveEntityPageBlocks = saveCharacterPageBlocks;

export async function fetchCharacterFields(
  campaignHandle: string,
  characterPageId: string,
  options?: { previewAsPlayer?: boolean },
): Promise<CharacterFieldDescriptor[]> {
  const result = await apiFetch<{ fields: CharacterFieldDescriptor[] }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-fields${options?.previewAsPlayer ? '?previewAsPlayer=true' : ''}`,
  );
  return result.fields;
}

export async function updateCharacterField(
  campaignHandle: string,
  characterPageId: string,
  fieldId: string,
  value: unknown,
): Promise<CharacterFieldDescriptor> {
  const result = await apiFetch<{ field: CharacterFieldDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-fields/${fieldId}`,
    { method: 'PUT', body: JSON.stringify({ value }) },
  );
  return result.field;
}

export async function updateEntityField(
  campaignHandle: string,
  entityPageId: string,
  fieldId: string,
  patch: { value?: unknown; label?: string; pageId?: string | null; displayOrder?: number },
): Promise<CharacterFieldDescriptor> {
  const result = await apiFetch<{ field: CharacterFieldDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${entityPageId}/entity-fields/${fieldId}`,
    { method: 'PUT', body: JSON.stringify(patch) },
  );
  return result.field;
}

export async function createCustomCharacterField(
  campaignHandle: string,
  characterPageId: string,
  input: { label: string; type: CharacterFieldType; value?: unknown; validation?: CharacterFieldValidation; pageId?: string | null; defaultSheetName?: string; sourceKey?: string },
): Promise<CharacterFieldDescriptor> {
  const result = await apiFetch<{ field: CharacterFieldDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-fields`,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return result.field;
}

export async function deleteCustomCharacterField(
  campaignHandle: string,
  characterPageId: string,
  fieldId: string,
): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-fields/${fieldId}`, {
    method: 'DELETE',
  });
}

export async function createCustomCharacterPage(
  campaignHandle: string,
  characterPageId: string,
  title: string,
): Promise<CharacterPageDescriptor> {
  const result = await apiFetch<{ page: CharacterPageDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages`,
    { method: 'POST', body: JSON.stringify({ title }) },
  );
  return result.page;
}

export async function materializePluginCharacterPage(
  campaignHandle: string,
  characterPageId: string,
  pluginId: string,
  sourceKey: string,
): Promise<CharacterPageDescriptor> {
  const result = await apiFetch<{ page: CharacterPageDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/materialize`,
    { method: 'POST', body: JSON.stringify({ pluginId, sourceKey }) },
  );
  return result.page;
}

export async function patchCharacterPage(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
  patch: { title?: string; hidden?: boolean; visibility?: string | null },
): Promise<CharacterPageDescriptor> {
  const result = await apiFetch<{ page: CharacterPageDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  );
  return result.page;
}

export async function reorderCharacterPages(
  campaignHandle: string,
  characterPageId: string,
  keys: string[],
): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/order`, {
    method: 'PATCH',
    body: JSON.stringify({ keys }),
  });
}

export async function deleteCustomCharacterPage(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}`, {
    method: 'DELETE',
  });
}

export async function duplicateCharacterPageToCustom(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
): Promise<{ page: CharacterPageDescriptor; conversion: { portable: boolean; omitted: string[] } }> {
  return apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}/duplicate`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function saveCharacterPageBlocks(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
  blocks: WikiPageBlock[],
): Promise<CharacterPageDescriptor> {
  const result = await apiFetch<{ page: CharacterPageDescriptor }>(
    `/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}/blocks`,
    { method: 'PUT', body: JSON.stringify({ blocks }) },
  );
  return result.page;
}

export async function fetchPluginCharacterPageData<T>(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
  options?: { previewAsPlayer?: boolean },
): Promise<{ data: T; schemaVersion: number }> {
  return apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}/plugin-data${options?.previewAsPlayer ? '?previewAsPlayer=true' : ''}`);
}

export async function updatePluginCharacterPageData<T>(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
  data: T,
  schemaVersion: number,
): Promise<{ data: T; schemaVersion: number }> {
  return apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}/plugin-data`, {
    method: 'PUT',
    body: JSON.stringify({ data, schemaVersion }),
  });
}

export async function removePluginCharacterPage(
  campaignHandle: string,
  characterPageId: string,
  tabId: string,
  mode: PluginPageRemovalMode,
): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/${characterPageId}/character-pages/${tabId}/remove-plugin`, {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
}

export async function fetchWikiTreePayload(
  campaignHandle: string,
  options?: { previewAsPlayer?: boolean },
): Promise<WikiTreePayload> {
  const query = options?.previewAsPlayer ? '?previewAsPlayer=true' : '';
  return apiFetch<WikiTreePayload>(`/campaigns/${campaignHandle}/wiki/tree${query}`);
}

export interface CategoryLocationAncestor {
  id: string;
  title: string;
}

export interface CategoryIndexChild {
  id: string;
  title: string;
  parentId: string | null;
  visibility: string;
  updatedAt: string;
  snippet: string;
  type?: string;
  entityCategory?: string | null;
  presenceState?: string;
  discovery?: DiscoveryStateProjection;
  narrativeStatus?: PageNarrativeStatusProjection;
  metadata?: CategoryMetadata | CharacterMetadata;
  isCrossNested?: boolean;
  locationAncestors?: CategoryLocationAncestor[];
  locationTrailLabel?: string | null;
}

export interface CategoryDiscoverySummary {
  discoveredCount: number;
  undiscoveredCount: number;
}

export interface CategoryIndexPayload {
  category: {
    id: string;
    title: string;
    isIndexCategory: boolean;
  };
  children: CategoryIndexChild[];
  discoverySummary?: CategoryDiscoverySummary | null;
}

export async function fetchCategoryIndex(
  campaignHandle: string,
  categoryPageId: string,
): Promise<CategoryIndexPayload> {
  const data = await apiFetch<CategoryIndexPayload>(
    `/campaigns/${campaignHandle}/wiki/index/${categoryPageId}`,
  );

  return data;
}

export async function fetchQuestHub(
  campaignHandle: string,
  options?: { pageId?: string; previewAsPlayer?: boolean },
): Promise<QuestHubPayload> {
  const params = new URLSearchParams();
  if (options?.previewAsPlayer) {
    params.set('previewAsPlayer', 'true');
  }
  const query = params.toString() ? `?${params.toString()}` : '';
  const path = options?.pageId
    ? `/campaigns/${campaignHandle}/wiki/quests-hub/${options.pageId}${query}`
    : `/campaigns/${campaignHandle}/wiki/quests-hub${query}`;
  return apiFetch<QuestHubPayload>(path);
}

export async function fetchThreadHub(
  campaignHandle: string,
  options?: { pageId?: string; previewAsPlayer?: boolean },
): Promise<import('@/types/wiki').ThreadHubPayload> {
  const params = new URLSearchParams();
  if (options?.previewAsPlayer) {
    params.set('previewAsPlayer', 'true');
  }
  const query = params.toString() ? `?${params.toString()}` : '';
  const path = options?.pageId
    ? `/campaigns/${campaignHandle}/wiki/threads-hub/${options.pageId}${query}`
    : `/campaigns/${campaignHandle}/wiki/threads-hub${query}`;
  return apiFetch(path);
}

export async function previewQuestPublish(
  campaignHandle: string,
  pageId: string,
): Promise<{ preview: unknown }> {
  return apiFetch(`/campaigns/${campaignHandle}/narrative-publish/quest/${pageId}/preview`);
}

export async function publishQuestToParty(
  campaignHandle: string,
  pageId: string,
): Promise<{ lifecycleState: string; blocks: unknown[] }> {
  return apiFetch(`/campaigns/${campaignHandle}/narrative-publish/quest/${pageId}`, {
    method: 'POST',
  });
}

export async function updateQuestMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Partial<QuestMetadataFields>,
): Promise<{ metadata: Record<string, unknown> }> {
  return apiFetch<{ metadata: Record<string, unknown> }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ metadata: patch }),
    },
  );
}

export async function clearQuestMetadata(
  campaignHandle: string,
  pageId: string,
): Promise<{ metadata: Record<string, unknown> }> {
  return apiFetch<{ metadata: Record<string, unknown> }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ clearQuest: true }),
    },
  );
}

export async function updateThreadMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Partial<import('@/types/wiki').ThreadMetadataFields>,
): Promise<{ metadata: Record<string, unknown>; metadataWarnings?: string[] }> {
  return apiFetch<{ metadata: Record<string, unknown>; metadataWarnings?: string[] }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ metadata: patch }),
    },
  );
}

export async function updateSceneMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Partial<import('@/lib/sceneMetadata').SceneMetadataFields>,
): Promise<{ metadata: Record<string, unknown>; metadataWarnings?: string[] }> {
  return apiFetch<{ metadata: Record<string, unknown>; metadataWarnings?: string[] }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ metadata: patch }),
    },
  );
}

export async function updateObjectiveMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Partial<import('@/lib/objectiveMetadata').ObjectiveMetadataFields>,
): Promise<{ metadata: Record<string, unknown> }> {
  return apiFetch(`/campaigns/${campaignHandle}/wiki/${pageId}/metadata`, {
    method: 'PATCH',
    body: JSON.stringify({ metadata: patch }),
  });
}

export async function updateArcMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Partial<import('@/lib/arcMetadata').ArcMetadataFields>,
): Promise<{ metadata: Record<string, unknown> }> {
  return apiFetch(`/campaigns/${campaignHandle}/wiki/${pageId}/metadata`, {
    method: 'PATCH',
    body: JSON.stringify({ metadata: patch }),
  });
}

export async function patchSceneLifecycle(
  campaignHandle: string,
  pageId: string,
  lifecycleState: string,
  entityName?: string,
): Promise<{
  lifecycleState: string;
  sceneStatus: string | null;
}> {
  return apiFetch(`/campaigns/${campaignHandle}/narrative-lifecycle/scene/${pageId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      lifecycleState,
      ...(entityName ? { entityName } : {}),
    }),
  });
}

export async function fetchSceneLifecycleStates(
  campaignHandle: string,
  pageIds: string[],
): Promise<{
  items: Array<{
    subjectId: string;
    lifecycleState: string | null;
    visible: string | null;
  }>;
}> {
  const params = new URLSearchParams({
    subjectKind: 'scene',
    subjectIds: pageIds.join(','),
  });
  const data = await apiFetch<{
    items: Array<{
      subjectId: string;
      lifecycleState: string | null;
      visible: string | null;
    }>;
  }>(`/campaigns/${campaignHandle}/narrative-lifecycle?${params.toString()}`);
  return data;
}

export async function patchThreadLifecycle(
  campaignHandle: string,
  pageId: string,
  lifecycleState: string,
  entityName?: string,
): Promise<{
  lifecycleState: string;
  threadStatus: string | null;
}> {
  return apiFetch(`/campaigns/${campaignHandle}/narrative-lifecycle/open_thread/${pageId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      lifecycleState,
      ...(entityName ? { entityName } : {}),
    }),
  });
}

export async function patchQuestLifecycle(
  campaignHandle: string,
  pageId: string,
  lifecycleState: string,
  entityName?: string,
): Promise<{
  lifecycleState: string;
  questStatus: string | null;
}> {
  return apiFetch(`/campaigns/${campaignHandle}/narrative-lifecycle/quest/${pageId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      lifecycleState,
      ...(entityName ? { entityName } : {}),
    }),
  });
}

export async function fetchQuestLifecycleStates(
  campaignHandle: string,
  pageIds: string[],
): Promise<{
  items: Array<{
    subjectId: string;
    lifecycleState: string | null;
    visible: string | null;
  }>;
}> {
  const params = new URLSearchParams({
    subjectKind: 'quest',
    subjectIds: pageIds.join(','),
  });
  const data = await apiFetch<{
    items: Array<{
      subjectId: string;
      lifecycleState: string | null;
      visible: string | null;
    }>;
  }>(`/campaigns/${campaignHandle}/narrative-lifecycle?${params.toString()}`);
  return data;
}

export async function fetchThreadLifecycleStates(
  campaignHandle: string,
  pageIds: string[],
): Promise<{
  items: Array<{
    subjectId: string;
    lifecycleState: string | null;
    visible: string | null;
  }>;
}> {
  const params = new URLSearchParams({
    subjectKind: 'open_thread',
    subjectIds: pageIds.join(','),
  });
  const data = await apiFetch<{
    items: Array<{
      subjectId: string;
      lifecycleState: string | null;
      visible: string | null;
    }>;
  }>(`/campaigns/${campaignHandle}/narrative-lifecycle?${params.toString()}`);
  return data;
}

async function patchEntityMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return apiFetch<{ metadata: Record<string, unknown> }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ metadata: patch }),
    },
  );
}

export async function updateOrganizationMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateFamilyMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateBestiaryMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateAncestryMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateObjectMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateLocationMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateRuleResourceMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateCharacterLineageMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export async function updateCharacterMetadata(
  campaignHandle: string,
  pageId: string,
  patch: Record<string, unknown>,
): Promise<{ metadata: Record<string, unknown> }> {
  return patchEntityMetadata(campaignHandle, pageId, patch);
}

export interface SessionCompileResult {
  title: string;
  compiledMarkdown: string;
  pageCount: number;
  sourcePageIds: string[];
  warnings?: string[];
  truncated?: boolean;
  skippedPageIds?: string[];
}

export type WikiDeleteMode = 'orphan' | 'recursive';

export type OrphanRuleApplied =
  | 'geographical'
  | 'contained'
  | 'structural'
  | 'fallback';

export interface ChildReparentPlanEntry {
  childId: string;
  childTitle: string;
  proposedParentId: string | null;
  proposedParentTitle: string | null;
  ruleApplied: OrphanRuleApplied;
  rationale: string;
}

export interface WikiDeletePreview {
  page: { id: string; title: string; parentId: string | null };
  directChildCount: number;
  descendantCount: number;
  descendantTitlesSample: string[];
  hasReservedInSubtree: boolean;
  reservedPageIds: string[];
  childReparentPlan: ChildReparentPlanEntry[];
}

export interface WikiDeletePayload {
  mode: WikiDeleteMode;
  confirm: true;
  confirmPhrase?: string;
}

export interface WikiDeleteResult {
  ok: boolean;
  mode: WikiDeleteMode;
  deletedPageIds: string[];
  orphanedChildIds?: string[];
}

export async function compileSessionNotes(
  campaignHandle: string,
  sessionPageId?: string,
): Promise<SessionCompileResult> {
  const query = sessionPageId ? `?sessionPageId=${sessionPageId}` : '';
  return apiFetch<SessionCompileResult>(
    `/campaigns/${campaignHandle}/wiki/session-notes/compile${query}`,
  );
}

export interface PlayerSessionSummary {
  player: { id: string; label: string; email: string };
  compiledMarkdown: string;
  sandboxNoteCount: number;
  wikiPageCount: number;
}

export async function fetchPlayerSessionSummary(
  campaignHandle: string,
  playerId: string,
): Promise<PlayerSessionSummary> {
  return apiFetch<PlayerSessionSummary>(
    `/campaigns/${campaignHandle}/wiki/session-notes/player/${playerId}`,
  );
}

export async function fetchSessionNotesIndex(
  campaignHandle: string,
): Promise<SessionNotesIndexPayload> {
  return apiFetch<SessionNotesIndexPayload>(
    `/campaigns/${campaignHandle}/wiki/session-notes/index`,
  );
}

export async function fetchSessionNotesAttendance(
  campaignHandle: string,
): Promise<SessionNotesAttendancePayload> {
  return apiFetch<SessionNotesAttendancePayload>(
    `/campaigns/${campaignHandle}/wiki/session-notes/attendance`,
  );
}

export interface CreateSessionTimelineResult {
  success: boolean;
  timelinePointId: string;
  wikiPageId: string;
  title: string;
  sequenceOrder: number;
}

export async function createNewSessionTimeline(
  campaignHandle: string,
): Promise<CreateSessionTimelineResult> {
  return apiFetch<CreateSessionTimelineResult>(
    `/campaigns/${campaignHandle}/session-timeline/new`,
    { method: 'POST' },
  );
}

export interface SessionTimelinePointPayload {
  timelinePointId: string;
  wikiPageId: string;
  sessionGroupId?: string;
  authorId: string;
  sequenceOrder: number;
  page: WikiPageLayoutPayload;
}

export async function fetchSessionTimelinePoint(
  campaignHandle: string,
  timelinePointId: string,
): Promise<SessionTimelinePointPayload> {
  return apiFetch<SessionTimelinePointPayload>(
    `/campaigns/${campaignHandle}/session-timeline/${timelinePointId}`,
  );
}

export async function ensureSessionAuthorNote(
  campaignHandle: string,
  timelinePointId: string,
): Promise<import('@/types/wiki').EnsureSessionAuthorNoteResult> {
  return apiFetch<import('@/types/wiki').EnsureSessionAuthorNoteResult>(
    `/campaigns/${campaignHandle}/session-timeline/${timelinePointId}/notes/me`,
    { method: 'POST' },
  );
}

export async function fetchCombinedSessionNotes(
  campaignHandle: string,
  params: { timelinePointId?: string; sessionGroupId?: string; pageId?: string; previewAsPlayer?: boolean },
): Promise<CombinedSessionNotesPayload> {
  const query = new URLSearchParams();
  if (params.timelinePointId) {
    query.set('timelinePointId', params.timelinePointId);
  }
  if (params.sessionGroupId) {
    query.set('sessionGroupId', params.sessionGroupId);
  }
  if (params.pageId) query.set('pageId', params.pageId);
  if (params.previewAsPlayer) query.set('previewAsPlayer', 'true');
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return apiFetch<CombinedSessionNotesPayload>(
    `/campaigns/${campaignHandle}/wiki/session-notes/combined${suffix}`,
  );
}

export async function createNotebookArc(
  campaignHandle: string,
  input: { title?: string },
): Promise<{ id: string; title: string; displayOrder: number }> {
  const data = await apiFetch<{
    notebook: { id: string; title: string; displayOrder: number };
  }>(`/campaigns/${campaignHandle}/notebooks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.notebook;
}

export async function updateNotebookArc(
  campaignHandle: string,
  notebookId: string,
  title: string,
): Promise<{ id: string; title: string; displayOrder: number }> {
  const data = await apiFetch<{
    notebook: { id: string; title: string; displayOrder: number };
  }>(`/campaigns/${campaignHandle}/notebooks/${notebookId}`, {
    method: 'PUT',
    body: JSON.stringify({ title }),
  });
  return data.notebook;
}

export async function assignNotebookToWikiPage(
  campaignHandle: string,
  pageId: string,
  notebookArcId: string | null,
): Promise<{ id: string; notebookArcId: string | null }> {
  const data = await apiFetch<{
    page: { id: string; notebookArcId: string | null };
  }>(`/campaigns/${campaignHandle}/wiki-pages/assign-notebook`, {
    method: 'PATCH',
    body: JSON.stringify({ pageId, notebookArcId }),
  });
  return data.page;
}

export async function bulkMoveNotebookPages(
  campaignHandle: string,
  noteIds: string[],
  destinationBookId: string | null,
): Promise<{ updatedCount: number }> {
  return apiFetch<{ updatedCount: number }>(
    `/campaigns/${campaignHandle}/wiki-pages/bulk-move`,
    {
      method: 'PATCH',
      body: JSON.stringify({ noteIds, destinationBookId }),
    },
  );
}

export async function bulkDeleteSessionNotes(
  campaignHandle: string,
  noteIds: string[],
): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>(
    `/campaigns/${campaignHandle}/wiki-pages/bulk-delete`,
    {
      method: 'POST',
      body: JSON.stringify({ noteIds }),
    },
  );
}

export async function fetchSessionNotePerspectives(
  campaignHandle: string,
  pageId: string,
): Promise<SessionNotePerspectivesPayload> {
  return apiFetch<SessionNotePerspectivesPayload>(
    `/campaigns/${campaignHandle}/wiki/session-notes/${pageId}/perspectives`,
  );
}

export async function updateSessionNotePage(
  campaignHandle: string,
  pageId: string,
  input: { title?: string; content?: string },
): Promise<{ id: string; title: string; updatedAt: string }> {
  const data = await apiFetch<{
    page: { id: string; title: string; updatedAt: string };
  }>(`/campaigns/${campaignHandle}/wiki-pages/${pageId}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return data.page;
}

export async function fetchWikiDeletePreview(
  campaignHandle: string,
  pageId: string,
): Promise<WikiDeletePreview> {
  return apiFetch<WikiDeletePreview>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/delete-preview`,
  );
}

export async function deleteWikiPage(
  campaignHandle: string,
  pageId: string,
  payload: WikiDeletePayload,
): Promise<WikiDeleteResult> {
  return apiFetch<WikiDeleteResult>(`/campaigns/${campaignHandle}/wiki/${pageId}`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  });
}

export async function deleteSessionNotePage(
  campaignHandle: string,
  pageId: string,
  payload?: WikiDeletePayload,
): Promise<WikiDeleteResult> {
  return apiFetch<WikiDeleteResult>(`/campaigns/${campaignHandle}/wiki-pages/${pageId}`, {
    method: 'DELETE',
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
}

export async function uploadSessionNotePage(
  campaignHandle: string,
  file: File,
): Promise<{ id: string; title: string; updatedAt: string }> {
  const formData = new FormData();
  formData.append('document', file);
  const data = await apiFetch<{
    page: { id: string; title: string; updatedAt: string };
  }>(`/campaigns/${campaignHandle}/wiki-pages/upload`, {
    method: 'POST',
    body: formData,
  });
  return data.page;
}

export async function deleteNotebookArc(
  campaignHandle: string,
  notebookId: string,
): Promise<void> {
  await apiFetch<{ ok: boolean }>(`/campaigns/${campaignHandle}/notebooks/${notebookId}`, {
    method: 'DELETE',
  });
}

export function resolveEventsWikiParentId(
  flatPages: Array<{ id: string; title: string }>,
): string | null {
  const eventsPage = flatPages.find(
    (page) => page.title.trim().toLowerCase() === 'events',
  );
  return eventsPage?.id ?? null;
}

export function isEventLorePageId(pageId: string): boolean {
  return /^event-[a-zA-Z0-9_-]+$/.test(pageId);
}

export async function createWikiPage(
  campaignHandle: string,
  input: {
    id?: string;
    title: string;
    parentId: string | null;
    metadata?: CategoryMetadata | CharacterMetadata | Record<string, unknown>;
    blocks?: WikiPageBlock[];
    templateType?: string;
    visibility?: 'Public' | 'Party' | 'DM_Only';
    chronologyEventId?: string;
    chronologyEraId?: string;
    initialThreadLifecycle?: string;
    tags?: WikiTagInput[];
  },
): Promise<WikiTreeNode> {
  const data = await apiFetch<{ page: WikiTreeNode }>(
    `/campaigns/${campaignHandle}/wiki`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
  return data.page;
}

export type CreateThreadPageInput = {
  title: string;
  threadKind: import('@/types/wiki').ThreadKind;
  narrativeWeight?: import('@/types/wiki').ThreadNarrativeWeight;
  initialLifecycle: string;
  threadStatus?: import('@/types/wiki').ThreadStatus;
  relatedPageIds?: string[];
  payoffPageId?: string | null;
  introducedSessionId?: string | null;
  playerSubmitted?: boolean;
};

export async function createThreadPage(
  campaignHandle: string,
  threadsRootId: string,
  input: CreateThreadPageInput,
): Promise<WikiTreeNode> {
  const { buildThreadBodyMarkdown } = await import('@/lib/threadCreate');
  const { buildThreadDefaultBlocks } = await import('@/utils/pageTemplates');
  const markdown = buildThreadBodyMarkdown(input.threadKind);
  const blocks = buildThreadDefaultBlocks({ markdown });
  const metadata: Record<string, unknown> = {
    threadKind: input.threadKind,
    threadStatus: input.threadStatus ?? 'OPEN',
    narrativeWeight: input.narrativeWeight ?? 'major',
    relatedPageIds: input.relatedPageIds ?? [],
    payoffPageId: input.payoffPageId ?? null,
    introducedSessionId: input.introducedSessionId ?? null,
    playerSubmitted: input.playerSubmitted ?? input.threadKind === 'theory',
  };
  return createWikiPage(campaignHandle, {
    title: input.title.trim(),
    parentId: threadsRootId,
    metadata,
    blocks,
    templateType: 'DEFAULT',
    initialThreadLifecycle: input.initialLifecycle,
  });
}

export type CreateQuestPageInput = {
  title: string;
  questType?: string | null;
  visibility?: 'Public' | 'Party' | 'DM_Only';
};

export async function createQuestPage(
  campaignHandle: string,
  questsRootId: string,
  input: CreateQuestPageInput,
): Promise<WikiTreeNode> {
  const { buildQuestDefaultBlocks } = await import('@/utils/pageTemplates');
  const { DEFAULT_QUEST_STATUS } = await import('@/lib/questMetadata');
  const blocks = buildQuestDefaultBlocks();
  const metadata: Record<string, unknown> = {
    entityCategory: 'quests',
    questStatus: DEFAULT_QUEST_STATUS,
  };
  const questType = input.questType?.trim();
  if (questType) {
    metadata.questType = questType;
  }
  return createWikiPage(campaignHandle, {
    title: input.title.trim(),
    parentId: questsRootId,
    metadata,
    blocks,
    templateType: 'QUEST',
    visibility: input.visibility,
  });
}

export type CreateArcPageInput = {
  title: string;
  arcKind?: import('@/lib/arcMetadata').ArcKind;
  pacingTarget?: string | null;
  visibility?: 'Public' | 'Party' | 'DM_Only';
};

export async function createArcPage(
  campaignHandle: string,
  parentId: string,
  input: CreateArcPageInput,
): Promise<WikiTreeNode> {
  const { mergeArcMetadata } = await import('@/lib/arcMetadata');
  const { buildDefaultBlocks } = await import('@/utils/pageTemplates');
  const bodyMarkdown = '## Premise\n\nDescribe the arc scope and stakes.\n';
  const blocks = buildDefaultBlocks('default').map((block) =>
    block.type === 'text-tiptap'
      ? {
          ...block,
          content: {
            ...(block.content ?? {}),
            markdown: bodyMarkdown,
          },
        }
      : block,
  );
  const metadata = mergeArcMetadata({}, {
    arcKind: input.arcKind ?? 'campaign_arc',
    containedPageIds: [],
    actIndex: null,
    pacingTarget: input.pacingTarget?.trim() || null,
  });
  return createWikiPage(campaignHandle, {
    title: input.title.trim(),
    parentId,
    metadata,
    blocks,
    templateType: 'DEFAULT',
    visibility: input.visibility,
  });
}

export async function fetchWikiPageLayout(
  campaignHandle: string,
  pageId: string,
  options?: { previewAsPlayer?: boolean },
): Promise<WikiPageLayoutPayload> {
  const query = options?.previewAsPlayer ? '?previewAsPlayer=true' : '';
  return apiFetch<WikiPageLayoutPayload>(`/campaigns/${campaignHandle}/wiki/${pageId}${query}`);
}

export async function updateWikiPage(
  campaignHandle: string,
  pageId: string,
  input: {
    parentId?: string | null;
    title?: string;
    tags?: WikiTagInput[];
  },
): Promise<WikiPageLayoutPayload> {
  const result = await apiFetch<WikiPageLayoutPayload>(`/campaigns/${campaignHandle}/wiki/${pageId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  if (input.tags !== undefined) notifyCampaignTagsChanged(campaignHandle);
  return result;
}

export interface WikiTransformResult {
  pageId: string;
  promotedQuestPageId?: string;
  workspace: string | null;
  pathKey: string | null;
}

export async function transformWikiPage(
  campaignHandle: string,
  pageId: string,
  targetModule: string,
): Promise<WikiTransformResult> {
  return apiFetch<WikiTransformResult>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/transform`,
    {
      method: 'POST',
      body: JSON.stringify({ targetModule }),
    },
  );
}

export async function fetchCampaignTags(
  campaignHandle: string,
): Promise<WikiTag[]> {
  const data = await apiFetch<{ tags: WikiTag[] }>(
    `/campaigns/${campaignHandle}/wiki/tags`,
  );
  return data.tags ?? [];
}

export async function fetchTagsHub(
  campaignHandle: string,
  tagId?: string,
  usage?: 'all' | 'in-use' | 'unused' | 'no-visible-usage',
): Promise<TagsHubPayload> {
  const params = new URLSearchParams();
  if (tagId) params.set('tagId', tagId);
  if (usage && usage !== 'all') params.set('usage', usage);
  const query = params.size ? `?${params.toString()}` : '';
  return apiFetch<TagsHubPayload>(
    `/campaigns/${campaignHandle}/wiki/tags-hub${query}`,
  );
}

function notifyCampaignTagsChanged(campaignHandle: string): void {
  announceCampaignTagsChanged(campaignHandle);
}

export async function createWikiTag(campaignHandle: string, label: string): Promise<WikiTag> {
  const data = await apiFetch<{ tag: WikiTag }>(`/campaigns/${campaignHandle}/wiki/tags`, {
    method: 'POST', body: JSON.stringify({ label }),
  });
  notifyCampaignTagsChanged(campaignHandle);
  return data.tag;
}

export async function deleteWikiTag(campaignHandle: string, tagId: string): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/tags/${tagId}`, { method: 'DELETE' });
  notifyCampaignTagsChanged(campaignHandle);
}

export async function bulkDeleteWikiTags(campaignHandle: string, ids: string[]): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/tags`, { method: 'DELETE', body: JSON.stringify({ ids }) });
  notifyCampaignTagsChanged(campaignHandle);
}

export async function mergeWikiTags(campaignHandle: string, targetId: string, sourceIds: string[]): Promise<void> {
  await apiFetch(`/campaigns/${campaignHandle}/wiki/tags/merge`, {
    method: 'POST', body: JSON.stringify({ targetId, sourceIds }),
  });
  notifyCampaignTagsChanged(campaignHandle);
}

export interface ImportedTagReconciliationPreview {
  pages: Array<{ pageId: string; title: string; tags: string[] }>;
  limitation: string;
}

export async function previewImportedTagReconciliation(campaignHandle: string): Promise<ImportedTagReconciliationPreview> {
  return apiFetch<ImportedTagReconciliationPreview>(`/campaigns/${campaignHandle}/wiki/tags/reconcile/preview`, { method: 'POST' });
}

export async function applyImportedTagReconciliation(campaignHandle: string): Promise<{ pagesUpdated: number; associationsCreated: number }> {
  const result = await apiFetch<{ pagesUpdated: number; associationsCreated: number }>(`/campaigns/${campaignHandle}/wiki/tags/reconcile/apply`, { method: 'POST' });
  notifyCampaignTagsChanged(campaignHandle);
  return result;
}

export async function updateWikiTag(
  campaignHandle: string,
  tagId: string,
  input: WikiTagAppearanceUpdate,
): Promise<WikiTag> {
  const data = await apiFetch<{ tag: WikiTag }>(
    `/campaigns/${campaignHandle}/wiki/tags/${tagId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  notifyCampaignTagsChanged(campaignHandle);
  return data.tag;
}

export async function uploadWikiTagIcon(
  campaignHandle: string,
  tagId: string,
  file: File,
): Promise<WikiTag> {
  const form = new FormData();
  form.append('file', file);
  const data = await apiFetch<{ tag: WikiTag }>(
    `/campaigns/${campaignHandle}/wiki/tags/${tagId}/icon`,
    {
      method: 'POST',
      body: form,
    },
  );
  notifyCampaignTagsChanged(campaignHandle);
  return data.tag;
}

export type { WikiPageParentRef };
export {
  buildParentChainFromFlatPages,
  buildWikiBreadcrumbs,
  buildWikiNavBreadcrumbs,
  buildWikiPageLookup,
  collectDescendantIds,
  formatParentOptionLabel,
  isExcludedParentCandidate,
  resolveWikiParentChain,
  formatIndexLocationTrail,
} from './wikiHierarchy';

export async function fetchWikiBacklinks(
  campaignHandle: string,
  pageId: string,
  options?: { previewAsPlayer?: boolean },
): Promise<WikiBacklink[]> {
  const query = options?.previewAsPlayer ? '?previewAsPlayer=true' : '';
  const data = await apiFetch<{ backlinks: WikiBacklink[]; total?: number }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/backlinks${query}`,
  );
  return data.backlinks ?? [];
}

export interface WikiOutlinksPayload {
  outlinks: WikiOutlink[];
  brokenOutlinks: WikiBrokenLink[];
  total: number;
}

export async function fetchWikiOutlinks(
  campaignHandle: string,
  pageId: string,
  options?: { previewAsPlayer?: boolean },
): Promise<WikiOutlinksPayload> {
  const query = options?.previewAsPlayer ? '?previewAsPlayer=true' : '';
  return apiFetch<WikiOutlinksPayload>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/outlinks${query}`,
  );
}

export async function fetchWikiLinkIntegrity(
  campaignHandle: string,
  pageId: string,
): Promise<WikiLinkIntegrityPayload> {
  return apiFetch<WikiLinkIntegrityPayload>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/link-integrity`,
  );
}

export async function saveWikiPageLayout(
  campaignHandle: string,
  pageId: string,
  blocks: WikiPageBlock[],
  templateType: string,
): Promise<{ blocks: WikiPageBlock[]; templateType: string }> {
  return apiFetch<{ blocks: WikiPageBlock[]; templateType: string }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/layout`,
    {
      method: 'PATCH',
      body: JSON.stringify({ blocks, templateType }),
    },
  );
}

export async function updateWikiPageVisibility(
  campaignHandle: string,
  pageId: string,
  visibility: 'Public' | 'Party' | 'DM_Only',
): Promise<{ visibility: string; linkedMapObjectCount?: number }> {
  return apiFetch<{ visibility: string; linkedMapObjectCount?: number }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/visibility`,
    {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    },
  );
}

export async function fetchWikiPageMetadata(
  campaignHandle: string,
  pageId: string,
): Promise<{ metadata?: CategoryMetadata | CharacterMetadata | SessionNoteMetadata }> {
  return apiFetch<{
    metadata?: CategoryMetadata | CharacterMetadata | SessionNoteMetadata;
  }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}`,
  );
}

export async function saveWikiPageMetadata(
  campaignHandle: string,
  pageId: string,
  metadata: CategoryMetadata | CharacterMetadata | SessionNoteMetadata,
): Promise<{
  metadata: CategoryMetadata | CharacterMetadata | SessionNoteMetadata;
}> {
  return apiFetch<{
    metadata: CategoryMetadata | CharacterMetadata | SessionNoteMetadata;
  }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ metadata }),
    },
  );
}

export async function updateWikiPageMetadataField(
  campaignHandle: string,
  pageId: string,
  key: string,
  value: string,
): Promise<{ metadata: CategoryMetadata | CharacterMetadata }> {
  return apiFetch<{ metadata: CategoryMetadata | CharacterMetadata }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify({ key, value }),
    },
  );
}

export function flattenWikiTree(
  nodes: WikiTreeNode[],
): WikiTreeNode[] {
  const result: WikiTreeNode[] = [];
  function walk(list: WikiTreeNode[]) {
    for (const node of list) {
      result.push(node);
      if (node.children?.length) walk(node.children);
    }
  }
  walk(nodes);
  return result;
}

export function findWikiNode(
  tree: WikiTreeNode[],
  pageId: string,
): WikiTreeNode | undefined {
  return flattenWikiTree(tree).find((n) => n.id === pageId);
}

function contentStorageKey(campaignHandle: string, pageId: string): string {
  return `esiana-wiki-content-${campaignHandle}-${pageId}`;
}

export function loadWikiPageContent(
  campaignHandle: string,
  pageId: string,
): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(contentStorageKey(campaignHandle, pageId));
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    /* ignore */
  }
  return {};
}

export function saveWikiPageContent(
  campaignHandle: string,
  pageId: string,
  content: Record<string, unknown>,
): void {
  localStorage.setItem(
    contentStorageKey(campaignHandle, pageId),
    JSON.stringify(content),
  );
}

export async function fetchPersonalPins(
  campaignHandle: string,
): Promise<PageShortcut[]> {
  try {
    const data = await apiFetch<{ shortcuts: PageShortcut[] }>(
      `/campaigns/${campaignHandle}/wiki/pins`,
    );
    return data.shortcuts ?? [];
  } catch {
    return [];
  }
}

export async function togglePinnedShortcut(
  campaignHandle: string,
  pageId: string,
): Promise<PageShortcut[]> {
  const data = await apiFetch<{ shortcuts: PageShortcut[] }>(
    `/campaigns/${campaignHandle}/wiki/${pageId}/pin`,
    { method: 'PATCH' },
  );
  return data.shortcuts ?? [];
}

function infoboxStorageKey(campaignHandle: string, pageId: string): string {
  return `esiana-wiki-infobox-${campaignHandle}-${pageId}`;
}

const DEFAULT_INFOBOX: InfoboxField[] = [
  { key: 'Location', value: 'Waterdeep' },
  { key: 'Status', value: 'Active' },
  { key: 'Type', value: 'Settlement' },
];

export function loadInfoboxFields(
  campaignHandle: string,
  pageId: string,
): InfoboxField[] {
  try {
    const raw = localStorage.getItem(infoboxStorageKey(campaignHandle, pageId));
    if (raw) {
      const parsed = JSON.parse(raw) as InfoboxField[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    /* ignore */
  }
  return [...DEFAULT_INFOBOX];
}

export function saveInfoboxFields(
  campaignHandle: string,
  pageId: string,
  fields: InfoboxField[],
): void {
  localStorage.setItem(
    infoboxStorageKey(campaignHandle, pageId),
    JSON.stringify(fields),
  );
}

