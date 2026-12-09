export const CAMPAIGN_BACKUP_FORMAT = 'esiana-campaign-backup-v2' as const;
export const CAMPAIGN_DELTA_FORMAT = 'esiana-campaign-delta-v1' as const;
export const CAMPAIGN_BUNDLE_FORMAT = 'esiana-campaign-bundle-v1' as const;
export const CAMPAIGN_SHARD_FORMAT = 'esiana-campaign-shard-v1' as const;
export const FINGERPRINTS_PATH = 'sovereign/fingerprints.json' as const;
export const TOMBSTONES_PATH = 'sovereign/tombstones.json' as const;
export const SHARD_HEADER_PATH = 'shard.json' as const;
export const SHARD_TARGET_BYTES = 256 * 1024 * 1024;

export type CampaignBackupExportKind = 'sovereign' | 'full';

export interface CampaignBackupManifest {
  format: typeof CAMPAIGN_BACKUP_FORMAT;
  exportKind: CampaignBackupExportKind;
  exportedAt: string;
  exportId?: string;
  parentExportId?: string | null;
  chainId?: string;
  fingerprintsPath?: typeof FINGERPRINTS_PATH;
  campaign: {
    id: string;
    name: string;
    handle: string;
    gameSystem: string | null;
    customGameSystemName?: string | null;
    language: string | null;
    version: number;
  };
  /** Present on full exports for manual member re-invite after restore. */
  exportedMemberEmails?: string[];
}

export interface CampaignDeltaManifest {
  format: typeof CAMPAIGN_DELTA_FORMAT;
  exportKind: CampaignBackupExportKind;
  exportedAt: string;
  exportId: string;
  parentExportId: string;
  chainId: string;
  fingerprintsPath: typeof FINGERPRINTS_PATH;
  campaign: CampaignBackupManifest['campaign'];
}

export interface CampaignFingerprintInventory {
  version: 1;
  exportId: string;
  /** Required to continue an uploaded export lineage. */
  chainId?: string;
  campaignId: string;
  entities: Record<string, string>;
  paths: Record<string, string>;
  /** Stable entity identity mapped to its exported path. */
  entityPaths?: Record<string, string>;
}

export interface CampaignDeltaTombstone {
  entityKey: string;
  path?: string;
}

export interface CampaignDeltaTombstones {
  deleted: CampaignDeltaTombstone[];
}

export interface CampaignShardHeader {
  format: typeof CAMPAIGN_SHARD_FORMAT;
  exportId: string;
  campaignId: string;
  chainId: string;
  kind: 'full' | 'delta';
  index: number;
  total: number;
}

export interface CampaignBundleShard {
  index: number;
  filename: string;
  sizeBytes: number;
  sha256: string;
}

export interface CampaignBundleManifest {
  format: typeof CAMPAIGN_BUNDLE_FORMAT;
  exportId: string;
  campaignId: string;
  chainId: string;
  kind: 'full' | 'delta';
  shards: CampaignBundleShard[];
}

export interface SovereignMediaAssetEntry {
  id: string;
  filename: string;
  type: string;
  originalUrl: string;
}

export interface SovereignMediaManifest {
  assets: SovereignMediaAssetEntry[];
}

export interface SovereignRelationsLink {
  sourcePageId: string;
  targetPageId: string;
  sourceTitle: string;
  targetTitle: string;
}

export interface SovereignRelationsTag {
  pageId: string;
  tagName: string;
  tagLabel: string;
  tagIcon?: string | null;
  tagColor?: string | null;
}

export interface SovereignRelationsTreeNode {
  pageId: string;
  parentId: string | null;
  title: string;
  path: string;
  mapAssetId?: string | null;
}

export interface SovereignMapPinEntry {
  id: string;
  assetId: string;
  targetPageId: string | null;
  targetAssetId: string | null;
  label: string | null;
  pinType: string;
  x_coordinate: number;
  y_coordinate: number;
}

export interface SovereignRelations {
  links: SovereignRelationsLink[];
  tags: SovereignRelationsTag[];
  tree: SovereignRelationsTreeNode[];
  mapPins?: SovereignMapPinEntry[];
}

/** Lore claims and historical aliases in sovereign/knowledge.json (optional in older zips). */
export type SovereignKnowledge = import('../packKnowledgeImporter.js').PackKnowledge;

/** Wiki-linked operational state in sovereign/operational.json (optional in older zips). */
export interface SovereignOperational {
  campaignAnnouncements?: Array<Record<string, unknown>>;
  chronologyRoutes?: Array<Record<string, unknown>>;
  campaignEras?: Array<Record<string, unknown>>;
  eraRecurrenceHistory?: import('../eraOccurrenceHistory.js').EraHistory;
  downtimeHavens: Array<Record<string, unknown>>;
  downtimeProjects: Array<Record<string, unknown>>;
  pluginData: Array<Record<string, unknown>>;
  pluginSettings?: Array<Record<string, unknown>>;
  characterPageTabs?: Array<Record<string, unknown>>;
  pluginCharacterPageStates?: Array<Record<string, unknown>>;
  characterFields?: Array<Record<string, unknown>>;
}

export interface SovereignExportFile {
  path: string;
  content: string | Buffer;
  /** Stream this local file instead of buffering media into content. */
  sourcePath?: string;
  openStream?: () => Promise<import('node:stream').Readable>;
}

export interface SovereignExportResult {
  manifest: CampaignBackupManifest;
  files: SovereignExportFile[];
  snapshotGeneration?: number;
}
