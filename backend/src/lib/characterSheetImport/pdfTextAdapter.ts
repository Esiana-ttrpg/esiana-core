import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PositionedPdfText {
  text: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Extract ordinary PDF text and its page-relative position without rendering pages. */
export async function extractPositionedPdfText(bytes: Uint8Array, maxCharacters = 200_000): Promise<PositionedPdfText[]> {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true, stopAtErrors: true });
  const document = await task.promise;
  try {
    const result: PositionedPdfText[] = [];
    let count = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        count += item.str.length;
        if (count > maxCharacters) throw new Error('PDF text extraction exceeded its character limit.');
        const transform = item.transform;
        result.push({ text: item.str.trim(), page: pageNumber, x: transform[4], y: transform[5], width: item.width, height: item.height });
      }
      page.cleanup();
    }
    return result;
  } finally {
    await task.destroy();
  }
}

const labels: Record<string, { key: string; group: 'identity' | 'narrative' }> = {
  name: { key: 'name', group: 'identity' }, 'character name': { key: 'name', group: 'identity' },
  title: { key: 'title', group: 'identity' }, class: { key: 'profession', group: 'identity' }, 'class & level': { key: 'profession', group: 'identity' },
  ancestry: { key: 'ancestry', group: 'identity' }, species: { key: 'ancestry', group: 'identity' }, race: { key: 'ancestry', group: 'identity' },
  background: { key: 'background', group: 'identity' }, description: { key: 'description', group: 'narrative' }, appearance: { key: 'appearance', group: 'narrative' },
  backstory: { key: 'backstory', group: 'narrative' }, history: { key: 'backstory', group: 'narrative' },
};

/** Only maps explicit `Label: value` runs; proximity alone never confirms a value. */
export function mapExplicitPdfText(items: PositionedPdfText[]) {
  const mapped: Array<{ key: string; label: string; value: string; group: 'identity' | 'narrative'; sourceFieldId: string }> = [];
  for (const item of items) {
    const match = item.text.match(/^\s*([A-Za-z][A-Za-z &/]{0,35})\s*:\s*(\S.*)$/);
    if (!match) continue;
    const label = match[1].trim().toLowerCase().replace(/\s+/g, ' ');
    const semantic = labels[label];
    if (semantic && match[2].trim()) mapped.push({ ...semantic, label: match[1].trim(), value: match[2].trim(), sourceFieldId: `page-${item.page}@${Math.round(item.x)},${Math.round(item.y)}` });
  }
  return mapped;
}
