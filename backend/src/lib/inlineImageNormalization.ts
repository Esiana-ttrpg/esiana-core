import type { IngestImageResult } from './assetIngest.js';
import { AssetTypes } from '../types/domain.js';

const MAX_DATA_IMAGE_MIME_LENGTH = 128;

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
  visibility?: string;
}) => Promise<IngestImageResult>;

export interface NormalizeInlineImagesInput {
  campaignId: string;
  document: unknown;
  uploadedByUserId?: string | null;
  visibility?: string;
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

function isMarkdownDataUrlBoundary(char: string): boolean {
  return char <= ' ' || char === ')' || char === '"' || char === "'" || char === '>';
}

/**
 * Locates data URLs in linear time. Regex-based scanning here is unsafe because this
 * input is authored content and may contain deliberately repetitive `data:` sequences.
 */
function isMarkdownImageDestination(markdown: string, start: number): boolean {
  const before = markdown.slice(Math.max(0, start - 2), start);
  if (before === '](') {
    const altStart = markdown.lastIndexOf('[', start);
    return altStart > 0 && markdown[altStart - 1] === '!';
  }

  const imageTagStart = markdown.toLowerCase().lastIndexOf('<img', start);
  return imageTagStart > markdown.lastIndexOf('>', start);
}

function findMarkdownDataUrls(markdown: string, maxBytes: number): string[] {
  const urls: string[] = [];
  const maxEncodedBytes = Math.ceil(maxBytes / 3) * 4 + 4;
  let cursor = 0;
  let scannedTo = 0;
  let fencedCode = false;
  let inlineCode = false;

  const scanContext = (end: number): void => {
    while (scannedTo < end) {
      if (!inlineCode && markdown.startsWith('```', scannedTo)) {
        fencedCode = !fencedCode;
        scannedTo += 3;
      } else if (!fencedCode && markdown[scannedTo] === '`') {
        inlineCode = !inlineCode;
        scannedTo += 1;
      } else {
        scannedTo += 1;
      }
    }
  };

  while (cursor < markdown.length) {
    const start = markdown.indexOf('data:', cursor);
    if (start === -1) break;
    scanContext(start);

    const mimeStart = start + 'data:'.length;
    const mimeLimit = Math.min(markdown.length, mimeStart + MAX_DATA_IMAGE_MIME_LENGTH);
    let semicolon = -1;
    for (let index = mimeStart; index < mimeLimit; index += 1) {
      if (markdown[index] === ';') {
        semicolon = index;
        break;
      }
    }
    if (semicolon === -1 || !markdown.startsWith(';base64,', semicolon)) {
      cursor = mimeStart;
      continue;
    }

    const payloadStart = semicolon + ';base64,'.length;
    let payloadEnd = payloadStart;
    while (
      payloadEnd < markdown.length &&
      !isMarkdownDataUrlBoundary(markdown[payloadEnd]!)
    ) {
      if (payloadEnd - payloadStart > maxEncodedBytes) {
        const maxMb = Math.round(maxBytes / (1024 * 1024));
        throw new InlineImageNormalizationError(
          `Embedded image exceeds the maximum upload size of ${maxMb} MB.`,
        );
      }
      payloadEnd += 1;
    }

    const mimeType = markdown.slice(mimeStart, semicolon).toLowerCase();
    const recentMarkup = markdown.slice(Math.max(0, start - 512), start).toLowerCase();
    const isImageDestination = isMarkdownImageDestination(markdown, start)
      || (recentMarkup.lastIndexOf('<img') > recentMarkup.lastIndexOf('>'));
    if (!fencedCode && !inlineCode && mimeType.startsWith('image/') && isImageDestination) {
      urls.push(markdown.slice(start, payloadEnd));
    }
    scannedTo = payloadEnd;
    cursor = payloadEnd;
  }

  return urls;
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
  const references = new Map<string, Promise<string>>();
  const createdAssetIds: string[] = [];

  const promote = async (value: string, visibility: string): Promise<string> => {
    const key = `${visibility}\0${value}`;
    const existing = references.get(key);
    if (existing) return existing;
    const pending = (async () => {
      const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
      if (!match) throw new InlineImageNormalizationError('Embedded image data is malformed.');
      const buffer = decodeDataImage(match[1]!, match[2]!, maxBytes);
      const result = await ingest({
        campaignId: input.campaignId,
        buffer,
        type: AssetTypes.GENERIC,
        uploadedByUserId: input.uploadedByUserId,
        visibility,
      });
      createdAssetIds.push(result.asset.id);
      return result.referenceUrl;
    })();
    references.set(key, pending);
    return pending;
  };

  const visit = async (value: unknown, key?: string, visibility = input.visibility ?? 'Party'): Promise<unknown> => {
    if (typeof value === 'string') {
      if (key !== 'markdown') return value;
      const urls = findMarkdownDataUrls(value, maxBytes);
      if (!urls.length) return value;
      let next = '';
      let cursor = 0;
      for (const source of urls) {
        const replacement = await promote(source, visibility);
        const sourceIndex = value.indexOf(source, cursor);
        next += value.slice(cursor, sourceIndex);
        next += replacement;
        cursor = sourceIndex + source.length;
      }
      return next + value.slice(cursor);
    }
    if (Array.isArray(value)) {
      const result: unknown[] = [];
      for (const entry of value) result.push(await visit(entry, undefined, visibility));
      return result;
    }
    if (!value || typeof value !== 'object') return value;

    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    const blockVisibility = source.isPrivate === true
      ? 'DM_Only'
      : typeof source.visibility === 'string'
        ? source.visibility
        : visibility;
    for (const [childKey, child] of Object.entries(source)) {
      if (source.type === 'image' && childKey === 'attrs' && child && typeof child === 'object') {
        const attrs = { ...(child as Record<string, unknown>) };
        if (typeof attrs.src === 'string' && attrs.src.startsWith('data:')) {
          attrs.src = await promote(attrs.src, blockVisibility);
        }
        result[childKey] = attrs;
      } else {
        result[childKey] = await visit(child, childKey, blockVisibility);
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
