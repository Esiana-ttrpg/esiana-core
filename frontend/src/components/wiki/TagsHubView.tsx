import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hash, FileText } from 'lucide-react';
import { applyImportedTagReconciliation, bulkDeleteWikiTags, createWikiTag, fetchTagsHub, mergeWikiTags, previewImportedTagReconciliation, updateWikiTag, type ImportedTagReconciliationPreview } from '@/lib/wiki';
import { campaignWikiPath } from '@/lib/campaignPaths';
import type { TagsHubPageEntry, WikiTag, WikiTagWithCount } from '@/types/wiki';
import type { WikiBreadcrumb } from '@/lib/wikiHierarchy';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { TagChip } from '@/components/wiki/TagChip';
import { TagAppearanceEditor } from '@/components/wiki/TagAppearanceEditor';
import { useWiki } from '@/contexts/WikiContext';
import { CategoryHubShell } from '@/components/wiki/indexBrowse/CategoryHubShell';
import { CategoryIndexToolbar } from '@/components/wiki/indexBrowse/CategoryIndexToolbar';
import { CategoryIndexRefinePopover } from '@/components/wiki/indexBrowse/CategoryIndexRefinePopover';
import { WikiPageBreadcrumbs } from '@/components/wiki/WikiPageBreadcrumbs';
import { formatWorkspaceHubCountHint } from '@/lib/workspaceHeaderPolicy';
import { slugifyTagName } from '@/lib/tagUtils';
import { effectiveTagIcon } from '@/lib/tagIconDefaults';
import { subscribeCampaignTagsChanged } from '@/lib/campaignTagEvents';

interface TagsHubViewProps {
  campaignHandle: string;
  initialTagId?: string;
}

function filterTags(tags: WikiTagWithCount[], query: string): WikiTagWithCount[] {
  const q = query.trim().toLowerCase();
  if (!q) return tags;
  return tags.filter(
    (tag) =>
      tag.name.toLowerCase().includes(q) || tag.label.toLowerCase().includes(q),
  );
}

function filterPages(pages: TagsHubPageEntry[], query: string): TagsHubPageEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return pages;
  return pages.filter(
    (page) =>
      page.title.toLowerCase().includes(q) ||
      (page.snippet ?? '').toLowerCase().includes(q),
  );
}

export function TagsHubView({ campaignHandle, initialTagId }: TagsHubViewProps) {
  const { campaign, flatPages } = useWiki();
  const canManage =
    campaign?.role === 'GAMEMASTER' || campaign?.role === 'WRITER';

  const [tags, setTags] = useState<WikiTagWithCount[]>([]);
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [pages, setPages] = useState<TagsHubPageEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [usage, setUsage] = useState<'all' | 'in-use' | 'unused' | 'no-visible-usage'>('all');
  const [sort, setSort] = useState<'name' | 'usage'>('name');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [associationVisibility, setAssociationVisibility] = useState<'full' | 'restricted'>('restricted');
  const [reconciliation, setReconciliation] = useState<ImportedTagReconciliationPreview | null>(null);
  const lastRequestedTagId = useRef<string | undefined>(initialTagId);
  const requestId = useRef(0);
  const loadedCampaign = useRef(campaignHandle);
  const usageRef = useRef(usage);
  usageRef.current = usage;

  const loadHub = useCallback(
    async (tagId?: string, options: { blocking?: boolean } = {}) => {
      const blocking = options.blocking ?? false;
      const currentRequest = ++requestId.current;
      if (loadedCampaign.current !== campaignHandle) {
        loadedCampaign.current = campaignHandle;
        setTags([]);
        setSelectedTagId(null);
      }
      lastRequestedTagId.current = tagId;
      if (blocking) {
        setLoading(true);
        setError(null);
        setPages([]);
      }
      try {
        const data = await fetchTagsHub(campaignHandle, tagId, usageRef.current);
        if (currentRequest !== requestId.current) return;
        setError(null);
        setTags(data.tags ?? []);
        setAssociationVisibility(data.associationVisibility ?? 'restricted');
        setSelectedTagId(data.selectedTagId);
        setPages(data.pages ?? []);
      } catch (err) {
        if (currentRequest !== requestId.current) return;
        if (blocking) setError(err instanceof Error ? err.message : 'Failed to load tags');
      } finally {
        if (blocking && currentRequest === requestId.current) setLoading(false);
      }
    },
    [campaignHandle],
  );

  useEffect(() => {
    void loadHub(initialTagId, { blocking: true });
    const refreshOnFocus = () => void loadHub(lastRequestedTagId.current);
    const unsubscribe = subscribeCampaignTagsChanged(campaignHandle, refreshOnFocus);
    window.addEventListener('focus', refreshOnFocus);
    const refreshInterval = window.setInterval(refreshOnFocus, 15_000);
    return () => {
      requestId.current += 1;
      unsubscribe();
      window.removeEventListener('focus', refreshOnFocus);
      window.clearInterval(refreshInterval);
    };
  }, [loadHub, initialTagId]);

  const previousUsage = useRef(usage);
  useEffect(() => {
    if (previousUsage.current === usage) return;
    previousUsage.current = usage;
    void loadHub(lastRequestedTagId.current);
  }, [loadHub, usage]);

  function handleSelectTag(tagId: string) {
    setSelectedTagId(tagId);
    setSearchQuery('');
    void loadHub(tagId, { blocking: true });
  }

  function handleTagUpdated(updated: WikiTag) {
    setTags((prev) =>
      prev.map((tag) =>
        tag.id === updated.id
          ? { ...tag, ...updated, pageCount: tag.pageCount }
          : tag,
      ),
    );
  }

  async function handleCreate() {
    const label = window.prompt('Tag name');
    if (!label?.trim()) return;
    try { const tag = await createWikiTag(campaignHandle, label.trim()); await loadHub(tag.id); }
    catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to create tag'); }
  }

  async function handleRename(tag: WikiTag) {
    const label = window.prompt('Tag name', tag.label);
    if (!label?.trim() || label.trim() === tag.label) return;
    const icon = tag.icon ?? effectiveTagIcon(null, tag.name);
    try {
      const updated = await updateWikiTag(campaignHandle, tag.id, { label: label.trim(), name: slugifyTagName(label.trim()), icon });
      handleTagUpdated(updated);
    } catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to rename tag'); }
  }

  async function handleDelete(ids: string[]) {
    if (!ids.length || !window.confirm(`Delete ${ids.length} tag${ids.length === 1 ? '' : 's'}? Associated pages will remain.`)) return;
    try { await bulkDeleteWikiTags(campaignHandle, ids); setSelectedIds([]); setSelectedTagId(null); await loadHub(); }
    catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to delete tags'); }
  }

  async function handleMerge() {
    if (selectedIds.length < 2) return;
    const target = tags.find((tag) => tag.id === selectedIds[0]);
    if (!target || !window.confirm(`Merge ${selectedIds.length - 1} tags into “${target.label}”?`)) return;
    try { await mergeWikiTags(campaignHandle, target.id, selectedIds.slice(1)); setSelectedIds([]); await loadHub(target.id); }
    catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to merge tags'); }
  }

  async function handlePreviewRecovery() {
    try { setReconciliation(await previewImportedTagReconciliation(campaignHandle)); }
    catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to preview imported tags'); }
  }

  async function handleApplyRecovery() {
    if (!reconciliation || !window.confirm(`Apply tag recovery to ${reconciliation.pages.length} pages? ${reconciliation.limitation}`)) return;
    try {
      const result = await applyImportedTagReconciliation(campaignHandle);
      setReconciliation(null);
      window.alert(`Recovered ${result.associationsCreated} tag associations across ${result.pagesUpdated} pages.`);
      await loadHub();
    } catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to recover imported tags'); }
  }

  const selectedTag = tags.find((tag) => tag.id === selectedTagId);
  const filteredTags = useMemo(
    () => [...filterTags(tags, searchQuery)].sort((a, b) => sort === 'usage' ? b.pageCount - a.pageCount || a.label.localeCompare(b.label) : a.label.localeCompare(b.label)),
    [tags, searchQuery, sort],
  );
  const filteredPages = useMemo(
    () => filterPages(pages, searchQuery),
    [pages, searchQuery],
  );

  const breadcrumbCrumbs = useMemo((): WikiBreadcrumb[] => {
    if (!selectedTag) {
      return [{ id: 'tags', title: 'Tags' }];
    }
    return [
      { id: 'tags', title: 'Tags' },
      { id: selectedTag.id, title: selectedTag.label },
    ];
  }, [selectedTag]);

  const resultCountLabel = formatWorkspaceHubCountHint({
    total: selectedTagId ? pages.length : tags.length,
    matching: selectedTagId ? filteredPages.length : filteredTags.length,
    singular: selectedTagId ? 'page' : 'tag',
    plural: selectedTagId ? 'pages' : 'tags',
    searchQuery,
    hasActiveRefine: searchQuery.trim().length > 0,
  });

  if (loading && tags.length === 0) {
    return <LoadingSpinner label="Loading tags…" />;
  }

  return (
    <CategoryHubShell
      headerDensity="compact"
      breadcrumbCrumbs={breadcrumbCrumbs}
      breadcrumbs={
        <WikiPageBreadcrumbs crumbs={breadcrumbCrumbs} campaignHandle={campaignHandle} />
      }
      title={
        <>
          <Hash className="size-4 text-primary" strokeWidth={1.25} />
          Tags
        </>
      }
      actions={
        <CategoryIndexToolbar
          createLabel="Create tag"
          onCreate={() => void handleCreate()}
          createAction={canManage ? undefined : null}
          resultCountLabel={resultCountLabel}
          refineControl={
            <CategoryIndexRefinePopover
              facetDefs={[]}
              refineState={{}}
              children={[]}
              categoryTitle="Tags"
              onRefineChange={() => {}}
              customBody={<div />}
              activeCount={searchQuery.trim() ? 1 : undefined}
              onResetRefine={() => setSearchQuery('')}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              searchPlaceholder={
                selectedTagId ? 'Filter tagged pages…' : 'Filter tags…'
              }
            />
          }
        />
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
          <label className="text-sm">Usage
            <select className="ml-2 rounded border border-border bg-surface px-2 py-1" value={usage} onChange={(event) => { setUsage(event.target.value as typeof usage); setSelectedIds([]); }}>
              <option value="all">All</option><option value="in-use">In use</option>
              <option value={associationVisibility === 'full' ? 'unused' : 'no-visible-usage'}>{associationVisibility === 'full' ? 'Unused' : 'No visible usage'}</option>
            </select>
          </label>
          <label className="text-sm">Sort
            <select className="ml-2 rounded border border-border bg-surface px-2 py-1" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="name">Name</option><option value="usage">Usage</option></select>
          </label>
          {canManage && selectedIds.length > 0 ? <><button type="button" className="rounded border border-border px-2 py-1 text-sm" disabled={selectedIds.length < 2} onClick={() => void handleMerge()}>Merge into first selected</button><button type="button" className="rounded border border-border px-2 py-1 text-sm" onClick={() => void handleDelete(selectedIds)}>Delete selected</button></> : null}
          {canManage ? <button type="button" className="rounded border border-border px-2 py-1 text-sm" onClick={() => void handlePreviewRecovery()}>Preview imported tag recovery</button> : null}
      </div>
      {canManage && reconciliation ? <section className="mb-4 rounded-md border border-border p-3">
        <h2 className="font-medium">Imported tag recovery preview</h2>
        <p className="mt-1 text-sm text-muted">{reconciliation.limitation}</p>
        {reconciliation.pages.length ? <ul className="mt-2 max-h-48 list-inside list-disc overflow-y-auto text-sm">
          {reconciliation.pages.map((page) => <li key={page.pageId}>{page.title}: {page.tags.join(', ')}</li>)}
        </ul> : <p className="mt-2 text-sm">No missing imported tag associations found.</p>}
        {reconciliation.pages.length ? <button type="button" className="mt-3 rounded border border-border px-2 py-1 text-sm" onClick={() => void handleApplyRecovery()}>Apply recovery</button> : null}
        <button type="button" className="ml-2 mt-3 text-sm underline" onClick={() => setReconciliation(null)}>Close</button>
      </section> : null}
      {tags.length > 0 ? (
        <section>
          <div className="flex flex-wrap gap-2">
            {filteredTags.map((tag) => (
              <div key={tag.id} className="flex items-center gap-1">
                {canManage ? <input aria-label={`Select ${tag.label}`} type="checkbox" checked={selectedIds.includes(tag.id)} onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, tag.id] : ids.filter((id) => id !== tag.id))} /> : null}
                <TagChip name={tag.name} label={tag.label} icon={tag.icon}
                  iconAssetUrl={tag.iconAssetUrl} color={tag.color} count={tag.pageCount}
                  selected={tag.id === selectedTagId} onClick={() => handleSelectTag(tag.id)} />
                {canManage ? <><button type="button" className="text-xs underline" onClick={() => void handleRename(tag)}>Rename</button><button type="button" className="text-xs underline" onClick={() => void handleDelete([tag.id])}>Delete</button></> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
          <p>{error}</p>
          <button type="button" className="mt-2 underline" onClick={() => void loadHub(lastRequestedTagId.current, { blocking: true })}>
            Try again
          </button>
          {lastRequestedTagId.current ? (
            <button type="button" className="ml-4 mt-2 underline" onClick={() => {
              setSelectedTagId(null);
              setSearchQuery('');
              void loadHub();
            }}>
              All tags
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <section>
            {tags.length === 0 ? (
              <p className="text-sm text-muted">
                No tags yet. Assign tags from any wiki page using the wrench menu.
              </p>
            ) : null}
          </section>

          {canManage && selectedTag && !loading ? (
            <TagAppearanceEditor
              campaignHandle={campaignHandle}
              tag={selectedTag}
              onUpdated={handleTagUpdated}
            />
          ) : null}

          <section>
            {loading ? (
              <LoadingSpinner label="Loading pages…" />
            ) : !selectedTagId ? (
              <EmptyState
                icon={Hash}
                title="Select a tag"
                description="Choose a tag above to browse connected wiki pages."
              />
            ) : filteredPages.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={searchQuery.trim() ? 'No pages match' : 'No pages'}
                description={
                  searchQuery.trim()
                    ? 'Try a different filter or clear refine.'
                    : 'No wiki pages are assigned this tag yet.'
                }
              />
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredPages.map((page) => (
                  <li key={page.id}>
                    <Link
                      to={campaignWikiPath(campaignHandle, page.id, flatPages)}
                      className="region-depth-3 block rounded-md p-4 transition-colors hover:bg-focal-elevated"
                    >
                      <h3 className="font-medium text-focal-foreground">{page.title}</h3>
                      {page.snippet ? (
                        <p className="mt-1.5 line-clamp-3 text-sm text-muted">
                          {page.snippet}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-sm italic text-muted">
                          No description yet.
                        </p>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </CategoryHubShell>
  );
}
