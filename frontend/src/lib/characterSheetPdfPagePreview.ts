export interface CharacterSheetPdfPagePreview { dataUrl: string; width: number; height: number }

const SOURCE_IMAGE_PIXEL_LIMIT = 10_000_000;
const PREVIEW_PIXEL_LIMIT = 3_000_000;
const PREVIEW_EDGE_LIMIT = 4096;

export function assertPdfSourceImagesWithinLimit(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  ops: { paintImageXObject: number; paintInlineImageXObject: number; paintInlineImageXObjectGroup?: number; paintImageMaskXObject?: number; paintImageMaskXObjectGroup?: number; paintImageXObjectRepeat?: number; paintImageMaskXObjectRepeat?: number },
  maxPixels = SOURCE_IMAGE_PIXEL_LIMIT,
): void {
  for (let index = 0; index < operatorList.fnArray.length; index++) {
    const operation = operatorList.fnArray[index];
    const args = operatorList.argsArray[index] ?? [];
    if (operation === ops.paintImageXObjectRepeat || operation === ops.paintImageMaskXObjectRepeat) {
      throw new Error('PDF page contains a repeated image whose source dimensions cannot be safely checked for preview. Choose another page or PDF.');
    }
    let dimensions: { width?: unknown; height?: unknown } | undefined;
    if (operation === ops.paintImageXObject) dimensions = { width: args[1], height: args[2] };
    else if (operation === ops.paintInlineImageXObject || operation === ops.paintImageMaskXObject) dimensions = args[0] as { width?: unknown; height?: unknown };
    else if (operation === ops.paintInlineImageXObjectGroup || operation === ops.paintImageMaskXObjectGroup) {
      const images = args[0];
      if (Array.isArray(images)) {
        for (const image of images) assertImageWithinLimit(image as { width?: unknown; height?: unknown }, maxPixels);
        continue;
      }
      dimensions = images as { width?: unknown; height?: unknown };
    }
    if (dimensions) assertImageWithinLimit(dimensions, maxPixels);
  }
}

function assertImageWithinLimit(image: { width?: unknown; height?: unknown }, maxPixels: number): void {
  const width = Number(image?.width);
  const height = Number(image?.height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('PDF page preview could not safely validate an embedded image. Choose another page or PDF.');
  }
  if (width * height > maxPixels) throw new Error('PDF page contains an embedded image that exceeds the 10 megapixel preview limit. Choose another page or PDF.');
}

/** Render one temporary page preview in the browser, capped to roughly 3M pixels. */
export async function renderCharacterSheetPdfPage(file: File, pageNumber: number): Promise<CharacterSheetPdfPagePreview> {
  const { getDocument, GlobalWorkerOptions, OPS } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url).toString();
  const task = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, useSystemFonts: false, maxImageSize: SOURCE_IMAGE_PIXEL_LIMIT, canvasMaxAreaInBytes: 40_000_000 } as Parameters<typeof getDocument>[0]);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const document = await task.promise;
        const page = await document.getPage(pageNumber);
        const operatorList = await page.getOperatorList();
        assertPdfSourceImagesWithinLimit(operatorList, OPS);
        const base = page.getViewport({ scale: 1 });
        const roundedCanvasBudget = PREVIEW_PIXEL_LIMIT - 2 * PREVIEW_EDGE_LIMIT - 1;
        const scale = Math.min(1.5, PREVIEW_EDGE_LIMIT / Math.max(base.width, base.height), Math.sqrt(roundedCanvasBudget / Math.max(1, base.width * base.height)));
        const viewport = page.getViewport({ scale });
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('PDF page preview is not available in this browser.');
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        page.cleanup();
        return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), width: canvas.width, height: canvas.height };
      })(),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => { void task.destroy(); reject(new Error('PDF page rendering exceeded the 12 second preview limit.')); }, 12_000); }),
    ]);
  } finally { if (timeout) clearTimeout(timeout); await task.destroy(); }
}

export async function cropCharacterSheetRegion(preview: CharacterSheetPdfPagePreview, rect: { x: number; y: number; width: number; height: number }): Promise<string> {
  if (rect.width < 24 || rect.height < 24) throw new Error('Select a portrait region at least 24 pixels wide and tall.');
  const image = new Image(); image.src = preview.dataUrl;
  await image.decode();
  const canvas = window.document.createElement('canvas');
  const scale = Math.min(1, 1200 / Math.max(rect.width, rect.height));
  canvas.width = Math.max(1, Math.round(rect.width * scale)); canvas.height = Math.max(1, Math.round(rect.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Portrait cropping is not available in this browser.');
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}
