export interface CharacterSheetPdfPagePreview { dataUrl: string; width: number; height: number }

/** Render one temporary page preview in the browser, capped to roughly 3M pixels. */
export async function renderCharacterSheetPdfPage(file: File, pageNumber: number): Promise<CharacterSheetPdfPagePreview> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.mjs', import.meta.url).toString();
  const task = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, useSystemFonts: false, maxImageSize: 3_000_000, canvasMaxAreaInBytes: 12_000_000 } as Parameters<typeof getDocument>[0]);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const document = await task.promise;
        const page = await document.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(1.5, Math.sqrt(3_000_000 / Math.max(1, base.width * base.height)));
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
