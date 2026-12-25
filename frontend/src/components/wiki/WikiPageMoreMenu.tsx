import { AddToPortfolioButton } from '@/components/portfolio/AddToPortfolioButton';
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { addCampaignCharacterToPortfolio } from '@/lib/portfolio';
import { MoreHorizontal, Pin, Settings, Trash2, FileDown } from 'lucide-react';
import { useElevatedNarrativeView } from '@/hooks/useWikiCampaignPolicy';
import { PluginPageActions } from '@/components/plugins/PluginPageActions';
import {
  listPageActions,
  meetsPluginRequires,
  type PluginPageTarget,
} from '@/lib/pluginContributions';
import { usePluginRuntime } from '@/plugins/PluginRuntimeProvider';
import { useAuth } from '@/contexts/AuthContext';
import { useOptionalWiki } from '@/contexts/WikiContext';

function menuItemClass(danger = false): string {
  return `flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors ${
    danger
      ? 'text-red-500 hover:bg-red-500/10'
      : 'text-foreground hover:bg-surface/80'
  }`;
}

interface WikiPageMoreMenuProps {
  portfolioCharacter?: { pageId: string; characterName: string };
  isDMUser?: boolean;
  isTagsHub: boolean;
  isPinned: boolean;
  canDeleteWikiPage: boolean;
  onTogglePin: () => void;
  onOpenPageSettings?: () => void;
  onDeletePage?: () => void;
  /** When set, plugin page actions for this target appear in the menu. */
  pageTarget?: PluginPageTarget;
}

export function WikiPageMoreMenu({
  isDMUser: isDMUserProp,
  isTagsHub,
  isPinned,
  canDeleteWikiPage,
  onTogglePin,
  onOpenPageSettings,
  onDeletePage,
  pageTarget,
  portfolioCharacter,
}: WikiPageMoreMenuProps) {
  const isDMUser = useElevatedNarrativeView(isDMUserProp);
  const [open, setOpen] = useState(false);
  const [portfolioBusy, setPortfolioBusy] = useState(false);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [includeCustomFields, setIncludeCustomFields] = useState(false);
  const [sheetSystem, setSheetSystem] = useState('dnd5e');
  const [sheetTemplate, setSheetTemplate] = useState('esiana-dnd5e-narrative');
  const portfolioPending = useRef(false);
  const { campaignHandle = '' } = useParams<{ campaignHandle: string }>();
  const navigate = useNavigate();
  const { plugins } = usePluginRuntime();
  const { isAuthenticated } = useAuth();
  const wiki = useOptionalWiki();

  const hasPluginActions = useMemo(() => {
    if (!pageTarget) return false;
    return listPageActions(pageTarget).some((action) =>
      meetsPluginRequires(action.requires, {
        isAuthenticated,
        campaignRole: wiki?.campaign?.role,
      }),
    );
  }, [pageTarget, plugins, isAuthenticated, wiki?.campaign?.role]);

  async function handleAddToPortfolio() {
    if (!campaignHandle || !portfolioCharacter || portfolioPending.current) return;
    portfolioPending.current = true;
    setPortfolioBusy(true);
    setPortfolioError(null);
    try {
      const result = await addCampaignCharacterToPortfolio(campaignHandle, portfolioCharacter.pageId);
      navigate(`/characters/${result.portfolioCharacter.id}`);
    } catch (error) {
      setPortfolioError(error instanceof Error ? error.message : 'Could not add to portfolio.');
    } finally {
      portfolioPending.current = false;
      setPortfolioBusy(false);
    }
  }

  async function handleCharacterSheetExport() {
    if (!campaignHandle || !portfolioCharacter || sheetBusy) return;
    setSheetBusy(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      const params = new URLSearchParams({ system: sheetSystem, template: sheetTemplate });
      if (includeCustomFields) params.set('includeCustomFields', 'true');
      const query = `?${params.toString()}`;
      const response = await fetch(`/api/campaigns/${campaignHandle}/wiki/${portfolioCharacter.pageId}/character-sheet/export${query}`, { credentials: 'include' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'Could not export character sheet.');
      }
      const blob = await response.blob();
      const warnings = response.headers.get('X-Character-Sheet-Warnings');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${portfolioCharacter.characterName.replace(/[^a-z0-9_-]+/gi, '-')}-dnd5e.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
      if (warnings) setSheetNotice(decodeURIComponent(warnings));
      setOpen(false);
    } catch (error) {
      setSheetError(error instanceof Error ? error.message : 'Could not export character sheet.');
    } finally {
      setSheetBusy(false);
    }
  }

  if (isTagsHub) return null;
  if (!isDMUser && !hasPluginActions && !portfolioCharacter) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="More actions"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-transparent px-2 text-xs font-medium text-muted transition-all hover:border-border/60 hover:bg-surface/60 hover:text-foreground"
      >
        <MoreHorizontal className="size-3.5 shrink-0" aria-hidden />
        <span className="sr-only sm:not-sr-only">More</span>
      </button>

      {open ? (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
          />
          <div
            className="absolute right-0 top-full z-50 mt-1 min-w-[11rem] rounded-lg border border-border bg-surface p-1 shadow-lg"
            role="menu"
          >
            {portfolioCharacter ? (
              <>
                <AddToPortfolioButton
                  characterName={portfolioCharacter.characterName}
                  busy={portfolioBusy}
                  onAdd={() => void handleAddToPortfolio()}
                  menuItem
                />
                <label className="flex items-center gap-2 px-3 py-2 text-xs text-muted">
                  System
                  <select aria-label="Character sheet system" value={sheetSystem} onChange={(event) => setSheetSystem(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-surface px-1.5 py-1 text-foreground">
                    <option value="dnd5e">D&amp;D 5e</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 text-xs text-muted">
                  Template
                  <select aria-label="Character sheet template" value={sheetTemplate} onChange={(event) => setSheetTemplate(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-surface px-1.5 py-1 text-foreground">
                    <option value="esiana-dnd5e-narrative">Esiana Narrative · v1</option>
                  </select>
                </label>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-xs text-foreground">
                  <input type="checkbox" checked={includeCustomFields} onChange={(event) => setIncludeCustomFields(event.target.checked)} />
                  Include supplementary fields
                </label>
                <button type="button" role="menuitem" disabled={sheetBusy} className={`${menuItemClass()} disabled:opacity-50`} onClick={() => void handleCharacterSheetExport()}>
                  <FileDown className="size-3.5" />
                  {sheetBusy ? 'Preparing sheet…' : 'Export D&D 5e sheet'}
                </button>
              </>
            ) : null}
            {isDMUser ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  disabled={wiki?.pinsLoading ?? true}
                  className={`${menuItemClass()} disabled:cursor-not-allowed disabled:opacity-50`}
                  onClick={() => {
                    onTogglePin();
                    setOpen(false);
                  }}
                >
                  <Pin className="size-3.5" />
                  {isPinned ? 'Unpin from home' : 'Pin to home'}
                </button>
                {onOpenPageSettings ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass()}
                    onClick={() => {
                      onOpenPageSettings();
                      setOpen(false);
                    }}
                  >
                    <Settings className="size-3.5" />
                    Page settings
                  </button>
                ) : null}
                {canDeleteWikiPage && onDeletePage ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass(true)}
                    onClick={() => {
                      onDeletePage();
                      setOpen(false);
                    }}
                  >
                    <Trash2 className="size-3.5" />
                    Delete page
                  </button>
                ) : null}
              </>
            ) : null}
            {pageTarget ? (
              <PluginPageActions target={pageTarget} onSelect={() => setOpen(false)} />
            ) : null}
          </div>
        </>
      ) : null}
      {portfolioBusy ? <p role="status" className="mt-1 max-w-[14rem] text-right text-xs text-muted">Adding to Portfolio…</p> : null}
      {portfolioError ? <p role="alert" className="mt-1 max-w-[14rem] text-right text-xs text-destructive">{portfolioError}</p> : null}
      {sheetError ? <p role="alert" className="mt-1 max-w-[14rem] text-right text-xs text-destructive">{sheetError}</p> : null}
      {sheetNotice ? <p role="status" className="mt-1 max-w-[18rem] text-right text-xs text-muted">Export note: {sheetNotice}</p> : null}
    </div>
  );
}
