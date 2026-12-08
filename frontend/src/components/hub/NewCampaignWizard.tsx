import { META_SECTION_LABEL_CLASS } from '@/lib/surfaceLayout';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  BookOpen,
  FileArchive,
  FolderTree,
  Map as MapIcon,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { SiObsidian } from 'react-icons/si';
import { FantasyCalendarImportZone } from '@/components/chronology/FantasyCalendarImportZone';
import { createCampaignWithWizard } from '@/lib/campaigns';
import { importCampaignZip, restoreCampaignBackup } from '@/lib/campaignBackup';
import { fetchContentPacks, type ContentPackCard } from '@/lib/contentPacks';
import {
  fetchImportProviders,
  type PluginImportProviderCard,
} from '@/lib/importProviders';
import { fetchSampleDataProfiles, type SampleDataProfileCard } from '@/lib/sampleData';
import { getCampaignFormatLabel } from '@shared/campaignFormat';
import { GameSystemSelect, getGameSystemLabel } from '@/components/campaign/GameSystemSelect';
import {
  CampaignThemeMultiSelect,
  getCampaignThemeLabel,
} from '@/components/campaign/CampaignThemeMultiSelect';
import type { CampaignSummary } from '@/types/campaign';
import { docsLinks } from '@/lib/docsLinks';
import type { UserTemplateResourceKind } from '@/types/userCampaignDefaults';
import { discoverImportFolders, discoverKankaJsonFolders, detectZipImportFormat } from '@shared/importZipStructure';
import { fuzzyMatchImportModule } from '@shared/importModuleSynonyms';
import type { ImportModuleTarget } from '@shared/importSkeletonKeys';
import { KANKA_SKIP_REASON_LABELS } from '@shared/importSkipPolicy';
import type { KankaFolderDiscovery } from '@shared/importZipStructure';
import JSZip from 'jszip';
import { getCampaignNameHandleError } from '@shared/campaignHandle';
import { fetchUserCampaignDefaults } from '@/lib/userCampaignDefaults';
import { PartyStep } from '@/components/hub/newCampaignWizard/PartyStep';
import { LocationStep } from '@/components/hub/newCampaignWizard/LocationStep';
import { SchedulingStep } from '@/components/hub/newCampaignWizard/SchedulingStep';
import { ReviewStep } from '@/components/hub/newCampaignWizard/ReviewStep';
import {
  applyWizardScheduleBestEffort,
  seedCampaignFoundationBestEffort,
} from '@/components/hub/newCampaignWizard/seedCampaignFoundation';
import { TensionStep } from '@/components/hub/newCampaignWizard/TensionStep';
import {
  createInitialPayload,
  INITIAL_FOUNDATION,
  type FolderMapping,
  type NewCampaignWizardPayload,
  type WizardStepId,
} from '@/components/hub/newCampaignWizard/types';
import { WizardCreatedPanel } from '@/components/hub/newCampaignWizard/WizardCreatedPanel';
import { WizardStepNav } from '@/components/hub/newCampaignWizard/WizardStepNav';
import { buildWizardSteps } from '@/components/hub/newCampaignWizard/wizardSteps';

type MappingTarget = ImportModuleTarget;

interface NewCampaignWizardProps {
  open: boolean;
  onClose: () => void;
  onCreated: (campaign: CampaignSummary) => void;
}
const MODULE_TARGETS: MappingTarget[] = [
  'Characters',
  'Bestiary',
  'Ancestries',
  'Organizations',
  'Locations',
  'Maps',
  'Objects',
  'Families (tree)',
  'Game/Rules & Resources',
  'Game/Quests',
  'Game/Session Notes',
  'Game/Journals',
  'Game/Calendars',
  'Game/Timelines',
  'Game/Events',
  'Ignore Folder',
];

const WIKI_IMPORT_SOURCES = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    description: 'Upload a vault export (.zip of Markdown notes).',
    planned: false,
    Icon: SiObsidian,
  },
  {
    id: 'kanka',
    label: 'Kanka.io',
    description: 'Import a Kanka JSON campaign export (.zip).',
    planned: false,
    Icon: MapIcon,
  },
  {
    id: 'esiana-backup',
    label: 'Esiana backup',
    description: 'Restore a prior Esiana campaign backup (.zip).',
    planned: false,
    Icon: Archive,
  },
];

function buildFolderMappingsFromKankaDiscovery(discovery: KankaFolderDiscovery): FolderMapping[] {
  const mappings: FolderMapping[] = discovery.canonicalAutoMapped.map((entry) => ({
    sourceFolderName: entry.folder,
    targetModule: entry.targetModule,
    isAutoMatched: true,
  }));
  for (const folder of discovery.needsMapping) {
    const match = fuzzyMatchImportModule(folder);
    mappings.push({
      sourceFolderName: folder,
      targetModule: match || '',
      isAutoMatched: Boolean(match),
    });
  }
  return mappings;
}

async function buildFolderMappingsFromZip(file: File): Promise<FolderMapping[]> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const discovery = discoverImportFolders(Object.keys(zip.files));
  const mappings: FolderMapping[] = discovery.canonicalAutoMapped.map((entry) => ({
    sourceFolderName: entry.folder,
    targetModule: entry.targetModule,
    isAutoMatched: true,
  }));
  for (const folder of discovery.needsMapping) {
    mappings.push({
      sourceFolderName: folder,
      targetModule: fuzzyMatchImportModule(folder) || '',
      isAutoMatched: Boolean(fuzzyMatchImportModule(folder)),
    });
  }
  return mappings;
}

export function NewCampaignWizard({
  open,
  onClose,
  onCreated,
}: NewCampaignWizardProps) {
  const [step, setStep] = useState(0);
  const [maxReachedIndex, setMaxReachedIndex] = useState(0);
  const [createdCampaign, setCreatedCampaign] = useState<CampaignSummary | null>(null);
  const [scheduleWarning, setScheduleWarning] = useState<Extract<
    import('@/components/hub/newCampaignWizard/seedCampaignFoundation').WizardScheduleOutcome,
    { ok: false }
  > | null>(null);
  const [payload, setPayload] = useState<NewCampaignWizardPayload>(() => createInitialPayload());
  const [coverDragOver, setCoverDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const markdownZipInputRef = useRef<HTMLInputElement | null>(null);
  const markdownZipSourceRef = useRef<'obsidian' | 'kanka'>('obsidian');
  const backupZipInputRef = useRef<HTMLInputElement | null>(null);
  const [defaultsAvailable, setDefaultsAvailable] = useState({
    tableExpectations: false,
    safetyGuidelines: false,
    sessionZero: false,
    houseRules: false,
    recruitmentPreferences: false,
  });
  const [contentPackCards, setContentPackCards] = useState<ContentPackCard[]>([]);
  const [sampleDataProfiles, setSampleDataProfiles] = useState<SampleDataProfileCard[]>([]);
  const [pluginImportProviders, setPluginImportProviders] = useState<PluginImportProviderCard[]>(
    [],
  );
  const [kankaSkippedSummary, setKankaSkippedSummary] = useState<
    Array<{ folder: string; entityCount: number; reason: string }>
  >([]);
  const [importFormatDetected, setImportFormatDetected] = useState<string | null>(null);

  const steps = useMemo(
    () => buildWizardSteps(payload.imports.campaignSource),
    [payload.imports.campaignSource],
  );
  const currentStepId: WizardStepId = steps[step]?.id ?? 'identity';
  const reviewStepIndex = steps.findIndex((s) => s.id === 'review');

  useEffect(() => {
    setStep((current) => Math.min(current, Math.max(steps.length - 1, 0)));
    setMaxReachedIndex((current) => Math.min(current, Math.max(steps.length - 1, 0)));
  }, [steps.length]);

  function patchImports(
    imports: NewCampaignWizardPayload['imports'],
  ): Partial<NewCampaignWizardPayload> {
    const resetFoundation = imports.campaignSource !== 'blank';
    return {
      imports,
      ...(resetFoundation ? { foundation: { ...INITIAL_FOUNDATION } } : {}),
    };
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([fetchContentPacks(), fetchSampleDataProfiles(), fetchImportProviders()])
      .then(([packs, profiles, importProviders]) => {
        if (cancelled) return;
        setContentPackCards(packs);
        setSampleDataProfiles(profiles);
        setPluginImportProviders(importProviders.plugins ?? []);
      })
      .catch(() => {
        /* optional — blank/import still work */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchUserCampaignDefaults()
      .then((bundle) => {
        if (cancelled) return;
        const byKind = new Map(bundle.templateResources.map((row) => [row.kind, row]));
        const hasSafety = byKind.get('safetyGuidelines')?.hasContent ?? false;
        const hasSessionZero = byKind.get('sessionZero')?.hasContent ?? false;
        const hasRules = byKind.get('rules')?.hasContent ?? false;
        const hasTableExpectations = byKind.get('tableExpectations')?.hasContent ?? false;
        const hasRecruitmentPrefs =
          (bundle.prefs.recruitmentPrefs?.genreThemes?.length ?? 0) > 0 ||
          Object.values(bundle.prefs.safetyDefaults ?? {}).some(Boolean) ||
          Boolean(bundle.prefs.recruitmentPrefs?.safetyToolsText?.trim()) ||
          Boolean(bundle.defaultPitch?.trim());

        setDefaultsAvailable({
          tableExpectations: hasTableExpectations,
          safetyGuidelines: hasSafety,
          sessionZero: hasSessionZero,
          houseRules: hasRules,
          recruitmentPreferences: hasRecruitmentPrefs,
        });

        setPayload((current) => ({
          ...current,
          importDefaults: {
            tableExpectations: hasTableExpectations,
            safetyGuidelines: hasSafety,
            sessionZero: hasSessionZero,
            houseRules: hasRules,
            recruitmentPreferences: hasRecruitmentPrefs,
          },
        }));
      })
      .catch(() => {
        /* optional — wizard works without saved defaults */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const titleMissing = !payload.identity.title.trim();
  const titleHandleError = payload.identity.title.trim()
    ? getCampaignNameHandleError(payload.identity.title)
    : null;
  const customGameSystemMissing =
    payload.identity.gameSystem === 'other' &&
    !payload.identity.customGameSystemName?.trim();
  const hasUnmappedFolders =
    (payload.imports.importSource === 'obsidian' || payload.imports.importSource === 'kanka') &&
    payload.imports.folderMappings.some((mapping) => !mapping.targetModule);
  const wizardErrors = {
    titleMissing,
    titleHandleError,
    customGameSystemMissing,
    hasUnmappedFolders,
  };

  function isStepComplete(stepId: WizardStepId): boolean {
    switch (stepId) {
      case 'identity':
        return (
          !wizardErrors.titleMissing &&
          !wizardErrors.titleHandleError &&
          !wizardErrors.customGameSystemMissing
        );
      case 'source':
        return true;
      case 'party':
        return (
          payload.foundation.partySkipped ||
          payload.foundation.party.some((row) => row.name.trim().length > 0)
        );
      case 'location': {
        if (payload.foundation.locationSkipped) return true;
        const loc = payload.foundation.startingLocation;
        if (loc?.mode === 'later') return true;
        if (loc?.mode === 'new') return Boolean(loc.title?.trim());
        return false;
      }
      case 'tension':
        return (
          payload.foundation.tensionSkipped ||
          Boolean(payload.foundation.tension?.title.trim())
        );
      case 'scheduling':
        return payload.schedulingSkipped || payload.schedule !== null;
      case 'review':
        return true;
      default:
        return false;
    }
  }

  function goToStep(index: number) {
    setStep(index);
    setError(null);
  }

  function navigateToStepId(stepId: WizardStepId) {
    const index = steps.findIndex((s) => s.id === stepId);
    if (index >= 0 && index <= maxReachedIndex) {
      goToStep(index);
    }
  }

  if (!open) return null;

  function handleResetAndClose() {
    setPayload(createInitialPayload());
    setStep(0);
    setMaxReachedIndex(0);
    setCreatedCampaign(null);
    setScheduleWarning(null);
    setError(null);
    setTitleTouched(false);
    setKankaSkippedSummary([]);
    setImportFormatDetected(null);
    markdownZipSourceRef.current = 'obsidian';
    onClose();
  }

  function handleCreatedDone() {
    if (createdCampaign) {
      onCreated(createdCampaign);
    }
    handleResetAndClose();
  }

  function resizeDescriptionArea() {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }

  function setGenreThemes(genreThemes: string[]) {
    setPayload((current) => ({
      ...current,
      identity: {
        ...current.identity,
        genreThemes,
      },
    }));
  }

  function setCoverImage(file: File | null) {
    setPayload((current) => ({
      ...current,
      identity: {
        ...current.identity,
        coverImage: file,
      },
    }));
  }

  async function setMarkdownZip(file: File | null, source: 'obsidian' | 'kanka' = 'obsidian') {
    let mappings: FolderMapping[] = [];
    let skipped: Array<{ folder: string; entityCount: number; reason: string }> = [];
    let detected: string | null = null;

    if (file) {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const zipPaths = Object.keys(zip.files);
      const format = detectZipImportFormat(zipPaths);
      detected =
        format.format === 'kanka-json'
          ? 'Kanka JSON export'
          : format.format === 'obsidian'
            ? 'Obsidian vault'
            : null;
      if (source === 'kanka' || format.format === 'kanka-json') {
        const discovery = discoverKankaJsonFolders(zipPaths);
        mappings = buildFolderMappingsFromKankaDiscovery(discovery);
        skipped = discovery.skippedFolders.map((row) => ({
          folder: row.folder,
          entityCount: row.entityCount,
          reason: KANKA_SKIP_REASON_LABELS[row.reason],
        }));
        source = 'kanka';
      } else {
        mappings = await buildFolderMappingsFromZip(file);
      }

      if (source === 'kanka' && !payload.identity.title.trim()) {
        const campaignFile = zip.file('campaign.json');
        if (campaignFile) {
          try {
            const campaignJson = JSON.parse(await campaignFile.async('string')) as {
              name?: string;
            };
            if (campaignJson.name?.trim()) {
              setPayload((current) => ({
                ...current,
                identity: { ...current.identity, title: campaignJson.name!.trim() },
              }));
            }
          } catch {
            /* ignore */
          }
        }
      }
    }

    setKankaSkippedSummary(skipped);
    setImportFormatDetected(detected);

    setPayload((current) => ({
      ...current,
      ...patchImports({
        ...current.imports,
        campaignSource: file ? source : current.imports.campaignSource,
        contentPack: file ? null : current.imports.contentPack,
        sampleDataProfile: file ? null : current.imports.sampleDataProfile,
        importSource: file ? source : 'none',
        importFormat: file ? (source === 'kanka' ? 'kanka-json' : 'obsidian') : null,
        markdownZipFile: file,
        backupZipFile: null,
        backupChainFiles: [],
        folderMappings: mappings,
      }),
    }));
  }

  function setBackupZip(files: File[] | File | null) {
    const list = Array.isArray(files) ? files : files ? [files] : [];
    setPayload((current) => ({
      ...current,
      ...patchImports({
        ...current.imports,
        campaignSource: list.length ? 'esiana-backup' : current.imports.campaignSource,
        contentPack: list.length ? null : current.imports.contentPack,
        sampleDataProfile: list.length ? null : current.imports.sampleDataProfile,
        importSource: list.length ? 'esiana-backup' : 'none',
        backupZipFile: list[0] ?? null,
        backupChainFiles: list,
        markdownZipFile: null,
        folderMappings: [],
      }),
    }));
  }

  function setCalendarConfig(file: File | null) {
    setPayload((current) => ({
      ...current,
      imports: {
        ...current.imports,
        calendarConfigFile: file,
      },
    }));
  }

  function updateMappingTarget(index: number, targetModule: FolderMapping['targetModule']) {
    setPayload((current) => {
      const nextMappings = current.imports.folderMappings.map((mapping, idx) => {
        if (idx !== index) return mapping;
        return {
          ...mapping,
          targetModule,
          isAutoMatched: mapping.isAutoMatched && mapping.targetModule === targetModule,
        };
      });
      return {
        ...current,
        imports: {
          ...current.imports,
          folderMappings: nextMappings,
        },
      };
    });
  }

  function onDropSingleFile(
    event: DragEvent<HTMLDivElement>,
    setter: (file: File | null) => void,
    setDragState: (dragState: boolean) => void,
  ) {
    event.preventDefault();
    event.stopPropagation();
    setDragState(false);
    const file = event.dataTransfer.files[0] ?? null;
    setter(file);
  }

  function handleNext() {
    if (currentStepId === 'identity') {
      setTitleTouched(true);
      if (titleMissing) return;
    }
    if (step < steps.length - 1) {
      const next = step + 1;
      setStep(next);
      setMaxReachedIndex((value) => Math.max(value, next));
      setError(null);
    }
  }

  function handleSkipOptionalStep() {
    if (currentStepId === 'party') {
      setPayload((current) => ({
        ...current,
        foundation: { ...current.foundation, partySkipped: true },
      }));
    } else if (currentStepId === 'location') {
      setPayload((current) => ({
        ...current,
        foundation: { ...current.foundation, locationSkipped: true },
      }));
    } else if (currentStepId === 'tension') {
      setPayload((current) => ({
        ...current,
        foundation: { ...current.foundation, tensionSkipped: true },
      }));
    } else if (currentStepId === 'scheduling') {
      setPayload((current) => ({
        ...current,
        schedulingSkipped: true,
      }));
    }
    handleNext();
  }

  function handleBack() {
    setError(null);
    if (step > 0) goToStep(step - 1);
  }

  async function handleCreateCampaign() {
    if (currentStepId !== 'review' || reviewStepIndex < 0) return;
    setTitleTouched(true);
    if (titleMissing) {
      setError('A campaign title is required before creating your campaign.');
      return;
    }
    if (titleHandleError) {
      setError(titleHandleError);
      return;
    }
    if (hasUnmappedFolders) {
      setError('Please map all imported folders before creating your campaign.');
      return;
    }
    if (customGameSystemMissing) {
      setError('Enter a custom game system name when selecting Other.');
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const docs: UserTemplateResourceKind[] = [];
      if (payload.importDefaults.tableExpectations && defaultsAvailable.tableExpectations) {
        docs.push('tableExpectations');
      }
      if (payload.importDefaults.houseRules && defaultsAvailable.houseRules) docs.push('rules');
      if (payload.importDefaults.sessionZero && defaultsAvailable.sessionZero) {
        docs.push('sessionZero');
      }
      if (payload.importDefaults.safetyGuidelines && defaultsAvailable.safetyGuidelines) {
        docs.push('safetyGuidelines');
      }

      const userDefaults =
        docs.length > 0 || payload.importDefaults.recruitmentPreferences
          ? {
              ...(docs.length > 0 ? { docs } : {}),
              ...(payload.importDefaults.recruitmentPreferences
                ? { recruitmentPreferences: true }
                : {}),
            }
          : undefined;

      const bootstrapSelection =
        payload.imports.campaignSource === 'contentPack' && payload.imports.contentPack
          ? {
              kind: 'contentPack' as const,
              pluginId: payload.imports.contentPack.pluginId,
              packId: payload.imports.contentPack.packId,
            }
          : payload.imports.campaignSource === 'sampleData' &&
              payload.imports.sampleDataProfile
            ? {
                kind: 'sampleData' as const,
                profileId: payload.imports.sampleDataProfile.profileId,
                ...(payload.imports.sampleDataSeed.trim()
                  ? { seed: payload.imports.sampleDataSeed.trim() }
                  : {}),
                density: payload.imports.sampleDataDensity,
              }
            : undefined;

      const campaign = await createCampaignWithWizard({
        name: payload.identity.title.trim(),
        description: payload.identity.description.trim() || undefined,
        discoverability: payload.access.discoverability,
        gameSystem: payload.identity.gameSystem,
        customGameSystemName: payload.identity.customGameSystemName ?? undefined,
        importManifest: {
          genreThemes: payload.identity.genreThemes,
          folderMappings: payload.imports.folderMappings,
          ...(payload.imports.importFormat
            ? { importFormat: payload.imports.importFormat }
            : {}),
          ...(userDefaults ? { userDefaults } : {}),
          ...(bootstrapSelection ? { bootstrap: bootstrapSelection } : {}),
        },
        coverImage: payload.identity.coverImage ?? undefined,
        calendarConfigFile: payload.imports.calendarConfigFile ?? undefined,
      });
      // Imports are submitted after campaign creation. Keep the created
      // campaign reachable if an upload or restore request fails.
      setCreatedCampaign(campaign);
      setMaxReachedIndex(steps.length - 1);

      if (payload.imports.markdownZipFile) {
        await importCampaignZip(campaign.handle, payload.imports.markdownZipFile);
      }
      if (payload.imports.backupChainFiles.length || payload.imports.backupZipFile) {
        await restoreCampaignBackup(
          campaign.handle,
          payload.imports.backupChainFiles.length
            ? payload.imports.backupChainFiles
            : payload.imports.backupZipFile!,
        );
      }

      if (payload.imports.campaignSource === 'blank') {
        await seedCampaignFoundationBestEffort(campaign.handle, payload.foundation);
      }
      const scheduleOutcome = await applyWizardScheduleBestEffort(
        campaign.id,
        campaign.handle,
        payload.schedule,
        payload.schedulingSkipped,
      );
      setScheduleWarning(scheduleOutcome.ok ? null : scheduleOutcome);
    } catch (submitError) {
      const message =
        submitError instanceof Error ? submitError.message : 'Failed to create campaign';
      const isNetworkFailure =
        submitError instanceof TypeError &&
        /failed to fetch|networkerror/i.test(message);
      setError(
        isNetworkFailure
          ? 'Could not reach the server. The upload may exceed the server size limit, or the backend may be unavailable.'
          : message,
      );
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-campaign-wizard-title"
    >
      <div className="flex min-h-full items-stretch justify-center sm:items-center sm:p-4">
      <div className="flex h-[100dvh] max-h-[100dvh] w-full max-w-5xl flex-col overflow-hidden border-0 border-border bg-surface shadow-2xl sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl sm:border">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0 pr-3">
            <h2
              id="new-campaign-wizard-title"
              className="flex items-center gap-2 text-lg font-semibold text-foreground sm:text-xl"
            >
              <Plus className="size-5 shrink-0 text-primary" />
              <span className="truncate">New Campaign Wizard</span>
            </h2>
            <p className="mt-1 hidden text-sm text-muted sm:block">
              Build a campaign foundation, import your lore, and launch access controls.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            className="shrink-0 rounded-lg p-1.5 text-muted transition-colors hover:bg-elevated hover:text-foreground"
            aria-label="Close new campaign wizard"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="shrink-0 border-b border-border px-4 py-3 sm:px-6 sm:py-4">
          {!createdCampaign ? (
            <WizardStepNav
              steps={steps}
              stepIndex={step}
              maxReachedIndex={maxReachedIndex}
              isStepComplete={isStepComplete}
              onGoToStep={(index) => {
                if (index <= maxReachedIndex) goToStep(index);
              }}
            />
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {createdCampaign ? (
            <>
              {error && (
                <p className="mb-4 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-sm text-red-300">
                  {error}
                </p>
              )}
              <WizardCreatedPanel
                campaign={createdCampaign}
                onDone={handleCreatedDone}
                scheduleWarning={scheduleWarning}
                setupPending={submitting}
              />
            </>
          ) : (
            <>
          {error && (
            <p className="mb-4 rounded-lg border border-red-900/50 bg-red-950/40 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          )}

          {currentStepId === 'identity' && (
            <section className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-foreground">
                      Campaign Title <span className="text-primary">*</span>
                    </span>
                    <input
                      value={payload.identity.title}
                      onBlur={() => setTitleTouched(true)}
                      onChange={(event) => {
                        setPayload((current) => ({
                          ...current,
                          identity: { ...current.identity, title: event.target.value },
                        }));
                      }}
                      placeholder="Shards of the Astral Crown"
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-none transition-colors focus:border-primary/60"
                      required
                    />
                    {titleTouched && titleMissing && (
                      <span className="text-xs text-red-300">
                        A campaign title is required to continue.
                      </span>
                    )}
                    {titleTouched && !titleMissing && titleHandleError && (
                      <span className="text-xs text-red-300">{titleHandleError}</span>
                    )}
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-foreground">
                      Description / Blurb
                    </span>
                    <textarea
                      ref={textareaRef}
                      rows={3}
                      value={payload.identity.description}
                      onInput={resizeDescriptionArea}
                      onChange={(event) =>
                        setPayload((current) => ({
                          ...current,
                          identity: {
                            ...current.identity,
                            description: event.target.value,
                          },
                        }))
                      }
                      placeholder="A relic-hunt campaign spanning haunted jungles and shattered floating citadels."
                      className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-none transition-colors focus:border-primary/60"
                    />
                  </label>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <span className="text-sm font-medium text-foreground">Game System</span>
                    <GameSystemSelect
                      gameSystem={payload.identity.gameSystem}
                      customGameSystemName={payload.identity.customGameSystemName}
                      onGameSystemChange={(slug) =>
                        setPayload((current) => ({
                          ...current,
                          identity: {
                            ...current.identity,
                            gameSystem: slug ?? current.identity.gameSystem,
                            customGameSystemName:
                              slug === 'other' ? current.identity.customGameSystemName : null,
                          },
                        }))
                      }
                      onCustomNameChange={(name) =>
                        setPayload((current) => ({
                          ...current,
                          identity: {
                            ...current.identity,
                            customGameSystemName: name,
                          },
                        }))
                      }
                      selectClassName="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-none transition-colors focus:border-primary/60"
                      inputClassName="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-none transition-colors focus:border-primary/60"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-sm font-medium text-foreground">
                      Cover Banner (Optional)
                    </span>
                    <div
                      onDragOver={(event) => {
                        event.preventDefault();
                        setCoverDragOver(true);
                      }}
                      onDragLeave={() => setCoverDragOver(false)}
                      onDrop={(event) =>
                        onDropSingleFile(event, setCoverImage, setCoverDragOver)
                      }
                      className={`rounded-lg border border-dashed p-5 text-center transition-colors ${
                        coverDragOver
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-background/70'
                      }`}
                    >
                      <Upload className="mx-auto mb-2 size-5 text-muted" />
                      <p className="text-sm text-foreground">
                        Drag and drop an image, or{' '}
                        <button
                          type="button"
                          onClick={() => coverInputRef.current?.click()}
                          className="text-primary underline underline-offset-2"
                        >
                          browse
                        </button>
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        PNG, JPG, WEBP accepted. Recommended wide aspect ratio.
                      </p>
                      {payload.identity.coverImage && (
                        <p className="mt-2 text-xs text-emerald-300">
                          Selected: {payload.identity.coverImage.name}
                        </p>
                      )}
                    </div>
                    <input
                      ref={coverInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(event) => setCoverImage(event.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">Genre themes</p>
                <p className="text-xs text-muted">
                  Optional tags for discovery and recruitment. You can refine these later in
                  Recruitment settings.
                </p>
                <CampaignThemeMultiSelect
                  values={payload.identity.genreThemes}
                  onChange={setGenreThemes}
                />
              </div>
            </section>
          )}

          {currentStepId === 'source' && (
            <section className="space-y-6">
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Campaign source</h3>
                  <p className="mt-1 text-xs text-muted">
                    Start blank, import a content pack from an installed plugin, or use developer
                    sample data fixtures.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <button
                    type="button"
                    onClick={() =>
                      setPayload((current) => ({
                        ...current,
                        ...patchImports({
                          ...current.imports,
                          campaignSource: 'blank',
                          contentPack: null,
                          sampleDataProfile: null,
                          importSource: 'none',
                          markdownZipFile: null,
                          backupZipFile: null,
                          backupChainFiles: [],
                          folderMappings: [],
                        }),
                      }))
                    }
                    className={`flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors ${
                      payload.imports.campaignSource === 'blank'
                        ? 'border-primary/60 bg-primary/10'
                        : 'border-border bg-background/40 hover:border-primary/40 hover:bg-elevated/50'
                    }`}
                    aria-pressed={payload.imports.campaignSource === 'blank'}
                  >
                    <div className="flex items-center gap-2">
                      <Plus className="size-5 shrink-0 text-primary" />
                      <p className="text-sm font-medium text-foreground">Blank Campaign</p>
                    </div>
                    <p className="text-xs text-muted">
                      Default wiki skeleton only — populate content yourself.
                    </p>
                  </button>
                </div>

                {contentPackCards.length > 0 && (
                  <div className="space-y-3">
                    <h4 className={META_SECTION_LABEL_CLASS}>
                      Content Packs
                    </h4>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {contentPackCards.map((card) => {
                        const isSelected =
                          payload.imports.campaignSource === 'contentPack' &&
                          payload.imports.contentPack?.packId === card.packId &&
                          payload.imports.contentPack?.pluginId === card.pluginId;
                        const subtitle = [
                          getCampaignFormatLabel(card.campaignFormat),
                          card.gameSystem
                            ? getGameSystemLabel(card.gameSystem)
                            : 'System neutral',
                          ...(card.genreThemes?.map(getCampaignThemeLabel) ?? []),
                        ].join(' · ');
                        return (
                          <button
                            key={`${card.pluginId}:${card.packId}`}
                            type="button"
                            onClick={() =>
                              setPayload((current) => ({
                                ...current,
                                identity: {
                                  ...current.identity,
                                  ...(card.gameSystem ? { gameSystem: card.gameSystem } : {}),
                                  ...(card.genreThemes?.length
                                    ? { genreThemes: card.genreThemes }
                                    : {}),
                                },
                                ...patchImports({
                                  ...current.imports,
                                  campaignSource: 'contentPack',
                                  importSource: 'none',
                                  markdownZipFile: null,
                                  backupZipFile: null,
                                backupChainFiles: [],
                                  folderMappings: [],
                                  contentPack: {
                                    pluginId: card.pluginId,
                                    packId: card.packId,
                                  },
                                  sampleDataProfile: null,
                                }),
                              }))
                            }
                            className={`flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors ${
                              isSelected
                                ? 'border-primary/60 bg-primary/10'
                                : 'border-border bg-background/40 hover:border-primary/40 hover:bg-elevated/50'
                            }`}
                            aria-pressed={isSelected}
                          >
                            <div className="flex items-center gap-2">
                              <BookOpen className="size-5 shrink-0 text-primary" />
                              <p className="text-sm font-medium text-foreground">{card.name}</p>
                            </div>
                            {card.author && (
                              <p className="text-xs text-muted">
                                by{' '}
                                {card.authorUrl ? (
                                  <a
                                    href={card.authorUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-primary hover:underline"
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    {card.author}
                                  </a>
                                ) : (
                                  card.author
                                )}
                              </p>
                            )}
                            <p className="text-xs text-muted">{subtitle}</p>
                            <p className="text-xs text-muted">{card.description}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {sampleDataProfiles.length > 0 && (
                  <div className="space-y-3 rounded-xl border border-dashed border-border/80 bg-background/30 p-4">
                    <div className="flex items-center gap-2">
                      <h4 className={META_SECTION_LABEL_CLASS}>
                        Sample Data
                      </h4>
                      <span className="rounded-full border border-border bg-elevated px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                        Dev
                      </span>
                    </div>
                    <p className="text-xs text-muted">
                      Deterministic test fixtures for QA and development — not authored adventures.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {sampleDataProfiles.map((profile) => {
                        const isSelected =
                          payload.imports.campaignSource === 'sampleData' &&
                          payload.imports.sampleDataProfile?.profileId === profile.profileId;
                        return (
                          <button
                            key={profile.profileId}
                            type="button"
                            onClick={() =>
                              setPayload((current) => ({
                                ...current,
                                ...patchImports({
                                  ...current.imports,
                                  campaignSource: 'sampleData',
                                  importSource: 'none',
                                  markdownZipFile: null,
                                  backupZipFile: null,
                                backupChainFiles: [],
                                  folderMappings: [],
                                  contentPack: null,
                                  sampleDataProfile: { profileId: profile.profileId },
                                  sampleDataSeed:
                                    current.imports.sampleDataSeed || profile.defaultSeed,
                                  sampleDataDensity: profile.defaultDensity,
                                }),
                              }))
                            }
                            className={`flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors ${
                              isSelected
                                ? 'border-primary/60 bg-primary/10'
                                : 'border-border bg-background/40 hover:border-primary/40 hover:bg-elevated/50'
                            }`}
                            aria-pressed={isSelected}
                          >
                            <p className="text-sm font-medium text-foreground">{profile.label}</p>
                            <p className="text-xs text-muted">{profile.description}</p>
                          </button>
                        );
                      })}
                    </div>

                    {payload.imports.campaignSource === 'sampleData' &&
                      payload.imports.sampleDataProfile && (
                        <div className="space-y-3 pt-2">
                          <div className="space-y-1.5">
                            <label
                              className="text-xs font-medium text-muted"
                              htmlFor="sample-data-seed"
                            >
                              Seed string (optional)
                            </label>
                            <input
                              id="sample-data-seed"
                              type="text"
                              value={payload.imports.sampleDataSeed}
                              onChange={(event) =>
                                setPayload((current) => ({
                                  ...current,
                                  imports: {
                                    ...current.imports,
                                    sampleDataSeed: event.target.value,
                                  },
                                }))
                              }
                              placeholder="Leave blank for profile default"
                              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label
                              className="text-xs font-medium text-muted"
                              htmlFor="sample-data-density"
                            >
                              Activity density
                            </label>
                            <select
                              id="sample-data-density"
                              value={payload.imports.sampleDataDensity}
                              onChange={(event) =>
                                setPayload((current) => ({
                                  ...current,
                                  imports: {
                                    ...current.imports,
                                    sampleDataDensity: event.target.value as
                                      | 'quiet'
                                      | 'active'
                                      | 'obsessive',
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60"
                            >
                              <option value="quiet">Quiet</option>
                              <option value="active">Active</option>
                              <option value="obsessive">Obsessive</option>
                            </select>
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-border bg-background/50 p-4">
                <a
                  href={docsLinks.importFormats}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:text-primary"
                >
                  📄 View template format guide to optimize your markdown import structure
                </a>
                <p className="mt-2 text-xs text-muted">
                  For best results, name your export folders to match our core modules:
                  folders like &apos;Characters&apos; or &apos;NPCs&apos; map to Characters,
                  &apos;Monsters&apos; or &apos;Creatures&apos; map to your Bestiary, and
                  &apos;Session Notes&apos; or &apos;Logs&apos; go straight to Session Notes.
                </p>
              </div>

              {pluginImportProviders.length > 0 && (
                <div className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Plugin import providers</h3>
                    <p className="mt-1 text-xs text-muted">
                      Installed plugins can register additional import flows. Enable the plugin in
                      Campaign Settings after creation to run these imports.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {pluginImportProviders.map((provider) => (
                      <div
                        key={provider.id}
                        className="flex flex-col gap-2 rounded-xl border border-border bg-background/40 p-4"
                      >
                        <p className="text-sm font-medium text-foreground">{provider.label}</p>
                        {provider.description && (
                          <p className="text-xs text-muted">{provider.description}</p>
                        )}
                        <p className={META_SECTION_LABEL_CLASS}>
                          {provider.pluginId}
                          {provider.requiresFile ? ' · file required' : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Wiki import</h3>
                  <p className="mt-1 text-xs text-muted">
                    Import pages, folders, and wiki structure from another tool or a
                    previous Esiana export.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {WIKI_IMPORT_SOURCES.map((source) => {
                    const SourceIcon = source.Icon;
                    const isObsidian = source.id === 'obsidian';
                    const isKanka = source.id === 'kanka';
                    const isEsianaBackup = source.id === 'esiana-backup';
                    const hasWikiZip = Boolean(payload.imports.markdownZipFile);
                    const hasBackupZip = payload.imports.backupChainFiles.length > 0 || Boolean(payload.imports.backupZipFile);
                    const isSelected =
                      (isObsidian &&
                        hasWikiZip &&
                        payload.imports.importSource === 'obsidian') ||
                      (isKanka && hasWikiZip && payload.imports.importSource === 'kanka') ||
                      (isEsianaBackup && hasBackupZip);

                    if (source.planned) {
                      return (
                        <div
                          key={source.id}
                          aria-disabled="true"
                          className="flex flex-col gap-2 rounded-xl border border-border bg-background/30 p-4 opacity-60"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <SourceIcon className="size-5 shrink-0 text-muted" />
                              <p className="text-sm font-medium text-foreground">
                                {source.label}
                              </p>
                            </div>
                            <span className="shrink-0 rounded-full border border-border bg-elevated px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                              Planned
                            </span>
                          </div>
                          <p className="text-xs text-muted">{source.description}</p>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={source.id}
                        type="button"
                        onClick={() => {
                          if (isEsianaBackup) {
                            backupZipInputRef.current?.click();
                            setPayload((current) => ({
                              ...current,
                              ...patchImports({
                                ...current.imports,
                                campaignSource: 'esiana-backup',
                                contentPack: null,
                                sampleDataProfile: null,
                                importSource: 'esiana-backup',
                                markdownZipFile: null,
                                folderMappings: [],
                              }),
                            }));
                          } else {
                            markdownZipSourceRef.current = isKanka ? 'kanka' : 'obsidian';
                            markdownZipInputRef.current?.click();
                            setPayload((current) => ({
                              ...current,
                              ...patchImports({
                                ...current.imports,
                                campaignSource: isKanka ? 'kanka' : 'obsidian',
                                contentPack: null,
                                sampleDataProfile: null,
                                importSource: isKanka ? 'kanka' : 'obsidian',
                                backupZipFile: null,
                                backupChainFiles: [],
                              }),
                            }));
                          }
                        }}
                        className={`flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors ${
                          isSelected
                            ? 'border-primary/60 bg-primary/10'
                            : 'border-border bg-background/40 hover:border-primary/40 hover:bg-elevated/50'
                        }`}
                        aria-pressed={isSelected}
                      >
                        <div className="flex items-center gap-2">
                          <SourceIcon className="size-5 shrink-0 text-primary" />
                          <p className="text-sm font-medium text-foreground">
                            {source.label}
                          </p>
                        </div>
                        <p className="text-xs text-muted">{source.description}</p>
                        <span className="inline-flex w-fit items-center gap-2 rounded-lg border border-border bg-background/80 px-3 py-1.5 text-xs text-foreground">
                          <FileArchive className="size-3.5" />
                          Choose .zip file
                        </span>
                        {isObsidian && isSelected && (
                          <p className="text-xs text-emerald-300">
                            Selected: {payload.imports.markdownZipFile?.name}
                          </p>
                        )}
                        {isKanka && isSelected && (
                          <p className="text-xs text-emerald-300">
                            Selected: {payload.imports.markdownZipFile?.name}
                          </p>
                        )}
                        {isEsianaBackup && hasBackupZip && (
                          <p className="text-xs text-emerald-300">
                            Selected: {(payload.imports.backupChainFiles.length
                              ? payload.imports.backupChainFiles
                              : payload.imports.backupZipFile
                                ? [payload.imports.backupZipFile]
                                : []
                            ).map((file) => file.name).join(', ')}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>

                {importFormatDetected && (
                  <p className="text-xs text-muted">
                    Detected format: <span className="text-foreground">{importFormatDetected}</span>
                  </p>
                )}

                <input
                  ref={markdownZipInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(event) =>
                    setMarkdownZip(
                      event.target.files?.[0] ?? null,
                      markdownZipSourceRef.current,
                    )
                  }
                />
                <input
                  ref={backupZipInputRef}
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  multiple
                  className="hidden"
                  onChange={(event) => setBackupZip(Array.from(event.target.files ?? []))}
                />

                {payload.imports.importSource === 'kanka' && kankaSkippedSummary.length > 0 && (
                  <details className="rounded-xl border border-border bg-background/40 px-4 py-3">
                    <summary className="cursor-pointer text-sm font-medium text-foreground">
                      Skipped Kanka modules ({kankaSkippedSummary.length})
                    </summary>
                    <ul className="mt-3 space-y-1 text-xs text-muted">
                      {kankaSkippedSummary.map((row) => (
                        <li key={row.folder}>
                          <span className="text-foreground">{row.folder}</span> — {row.entityCount}{' '}
                          {row.entityCount === 1 ? 'entity' : 'entities'} ({row.reason})
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {(payload.imports.importSource === 'obsidian' ||
                  payload.imports.importSource === 'kanka') &&
                  payload.imports.folderMappings.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-border">
                  <div className="border-b border-border bg-surface/90 px-4 py-3">
                    <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <FolderTree className="size-4 text-primary" />
                      Source Folder Mapping
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      Auto-matches are pre-selected. Review each folder before proceeding.
                    </p>
                  </div>
                  <div className="overflow-x-auto bg-background/60">
                    <table className="min-w-full divide-y divide-border text-sm">
                      <thead className="bg-surface/80 text-left META_SECTION_LABEL_CLASS">
                        <tr>
                          <th className="px-4 py-3">Source Folder Name</th>
                          <th className="px-4 py-3">Target Module</th>
                          <th className="px-4 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-foreground">
                        {payload.imports.folderMappings.map((mapping, index) => (
                          <tr key={`${mapping.sourceFolderName}-${index}`}>
                            <td className="px-4 py-3">{mapping.sourceFolderName}</td>
                            <td className="px-4 py-3">
                              <select
                                value={mapping.targetModule}
                                onChange={(event) =>
                                  updateMappingTarget(
                                    index,
                                    event.target.value as FolderMapping['targetModule'],
                                  )
                                }
                                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary/60"
                              >
                                <option value="">Select destination…</option>
                                {MODULE_TARGETS.map((target) => (
                                  <option key={target} value={target}>
                                    {target}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-4 py-3">
                              {mapping.isAutoMatched && mapping.targetModule ? (
                                <span className="inline-flex rounded-full border border-emerald-500/50 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-200">
                                  Auto-Matched
                                </span>
                              ) : mapping.targetModule ? (
                                <span className="inline-flex rounded-full border border-border bg-elevated px-2 py-1 text-xs text-foreground">
                                  Manually Mapped
                                </span>
                              ) : (
                                <span className="inline-flex rounded-full border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-200">
                                  Mapping Required
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                )}
              </div>

              <div className="space-y-4 border-t border-border pt-6">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Timelines</h3>
                  <p className="mt-1 text-xs text-muted">
                    Import calendar and timeline configuration.
                  </p>
                </div>
                <FantasyCalendarImportZone
                  mode="preview"
                  selectedFile={payload.imports.calendarConfigFile}
                  onFileSelected={setCalendarConfig}
                  className="text-left"
                />
              </div>
            </section>
          )}

          {currentStepId === 'party' && (
            <PartyStep
              rows={payload.foundation.party}
              onChange={(party) =>
                setPayload((current) => ({
                  ...current,
                  foundation: {
                    ...current.foundation,
                    party,
                    partySkipped: false,
                  },
                }))
              }
            />
          )}

          {currentStepId === 'location' && (
            <LocationStep
              startingLocation={payload.foundation.startingLocation}
              onChange={(startingLocation) =>
                setPayload((current) => ({
                  ...current,
                  foundation: {
                    ...current.foundation,
                    startingLocation,
                    locationSkipped: false,
                  },
                }))
              }
            />
          )}

          {currentStepId === 'tension' && (
            <TensionStep
              tension={payload.foundation.tension}
              onChange={(tension) =>
                setPayload((current) => ({
                  ...current,
                  foundation: {
                    ...current.foundation,
                    tension,
                    tensionSkipped: false,
                  },
                }))
              }
            />
          )}

          {currentStepId === 'scheduling' && (
            <SchedulingStep
              schedule={payload.schedule}
              onChange={(schedule) =>
                setPayload((current) => ({
                  ...current,
                  schedule,
                  schedulingSkipped: false,
                }))
              }
            />
          )}

          {currentStepId === 'review' && (
            <ReviewStep
              payload={payload}
              setPayload={setPayload}
              onNavigate={navigateToStepId}
              defaultsAvailable={defaultsAvailable}
              hasUnmappedFolders={hasUnmappedFolders}
            />
          )}
            </>
          )}
        </div>

        {!createdCampaign ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 sm:px-6 sm:py-4">
          <button
            type="button"
            onClick={step === 0 ? handleResetAndClose : handleBack}
            className="rounded-lg border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-elevated"
          >
            {step === 0 ? 'Cancel' : 'Back'}
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {steps[step]?.optional ? (
              <button
                type="button"
                onClick={handleSkipOptionalStep}
                className="rounded-lg border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-elevated"
              >
                Skip
              </button>
            ) : null}
          <button
            type="button"
            onClick={
              currentStepId === 'review'
                ? () => {
                    void handleCreateCampaign();
                  }
                : handleNext
            }
            disabled={submitting}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {currentStepId === 'review'
              ? submitting
                ? 'Creating…'
                : 'Create Campaign'
              : 'Next'}
          </button>
          </div>
        </div>
        ) : null}
      </div>
      </div>
    </div>,
    document.body,
  );
}
