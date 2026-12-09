import type { IngestImageResult } from './assetIngest.js';
import { AssetTypes } from '../types/domain.js';

const DATA_IMAGE_PATTERN = /data:([^;,]+);base64,([^\s)"'>]+)/g;

export class InlineImageNormalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InlineImageNormalizationError';
  }
}

type Ingest = (input: {
  campaignId: string;
  buffer: Buffer;
  type: string;
  uploadedByUserId?: string | null;
}) => Promise<IngestImageResult>;

export interface NormalizeInlineImagesInput {
  campaignId: string;
  document: unknown;
  uploadedByUserId?: string | null;
  /** Test seam; production always uses the established campaign asset ingest path. */
  ingest?: Ingest;
  maxBytes?: number;
}

export interface NormalizeInlineImagesResult<T> {
  document: T;
  createdAssetIds: string[];
}

function decodeDataImage(mimeType: string, encoded: string, maxBytes: number): Buffer {
  if (!mimeType.toLowerCase().startsWith('image/')) {
    throw new InlineImageNormalizationError('Only embedded image data can be saved.');
  }
  if (encoded.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw new InlineImageNormalizationError('Embedded image data is malformed.');
  }

  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length || buffer.toString('base64') !== encoded) {
    throw new InlineImageNormalizationError('Embedded image data is malformed.');
  }
  if (buffer.length > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new InlineImageNormalizationError(
      `Embedded image exceeds the maximum upload size of ${maxMb} MB.`,
    );
  }
  return buffer;
}

/**
 * Promotes data-image URLs in the persisted wiki block shape. The product currently
 * stores TipTap content as Markdown, while imported/custom content can also contain
 * TipTap JSON nodes; both representations are supported without changing unknown data.
 */
export async function normalizeInlineImages<T>(
  input: NormalizeInlineImagesInput,
): Promise<NormalizeInlineImagesResult<T>> {
  const maxBytes = input.maxBytes ?? await (await import('./systemSettings.js')).getMaxUploadSizeBytes();
  const ingest = input.ingest ?? (await import('./assetIngest.js')).ingestImageBuffer;
  const references = new Map<string, string>();
  const createdAssetIds: string[] = [];

  const promote = async (value: string): Promise<string> => {
    const existing = references.get(value);
    if (existing) return existing;
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) throw new InlineImageNormalizationError('Embedded image data is malformed.');
    const buffer = decodeDataImage(match[1]!, match[2]!, maxBytes);
    try {
      const result = await ingest({
        campaignId: input.campaignId,
        buffer,
        type: AssetTypes.GENERIC,
        uploadedByUserId: input.uploadedByUserId,
      });
      references.set(value, result.referenceUrl);
      createdAssetIds.push(result.asset.id);
      return result.referenceUrl;
    } catch (error) {
      throw error instanceof InlineImageNormalizationError
        ? error
        : new InlineImageNormalizationError(
          error instanceof Error ? error.message : 'Unable to store embedded image.',
        );
    }
  };

  const visit = async (value: unknown, key?: string): Promise<unknown> => {
    if (typeof value === 'string') {
      if (key !== 'markdown') return value;
      const matches = [...value.matchAll(DATA_IMAGE_PATTERN)];
      if (!matches.length) return value;
      let next = value;
      for (const match of matches) {
        const source = match[0];
        const replacement = await promote(source);
        next = next.replace(source, replacement);
      }
      return next;
    }
    if (Array.isArray(value)) return Promise.all(value.map((entry) => visit(entry)));
    if (!value || typeof value !== 'object') return value;

    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(source)) {
      if (source.type === 'image' && childKey === 'attrs' && child && typeof child === 'object') {
        const attrs = { ...(child as Record<string, unknown>) };
        if (typeof attrs.src === 'string' && attrs.src.startsWith('data:')) {
          attrs.src = await promote(attrs.src);
        }
        result[childKey] = attrs;
      } else {
        result[childKey] = await visit(child, childKey);
      }
    }
    return result;
  };

  try {
    return { document: await visit(input.document) as T, createdAssetIds };
  } catch (error) {
    await cleanupNormalizedInlineImages(createdAssetIds);
    throw error;
  }
}

/** Best-effort cleanup for assets created before a later page-write failure. */
export async function cleanupNormalizedInlineImages(assetIds: readonly string[]): Promise<void> {
  if (!assetIds.length) return;
  const [{ prisma }, { deleteAssetRecordFiles }] = await Promise.all([
    import('./prisma.js'),
    import('./assetFiles.js'),
  ]);
  const assets = await prisma.asset.findMany({
    where: { id: { in: [...new Set(assetIds)] } },
    select: { id: true, url: true, displayUrl: true, thumbnailUrl: true },
  });
  for (const asset of assets) deleteAssetRecordFiles(asset);
  await prisma.asset.deleteMany({ where: { id: { in: assets.map((asset) => asset.id) } } });
}
