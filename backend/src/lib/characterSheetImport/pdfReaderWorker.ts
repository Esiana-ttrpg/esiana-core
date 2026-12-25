import { readCharacterSheetPdf } from './pdfReaderCore.js';

try {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const raw of process.stdin) {
    const chunk = Buffer.from(raw);
    total += chunk.length;
    if (total > 32 * 1024 * 1024) throw new Error('PDFs larger than 32 MB are not supported.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, total);
  const filename = process.argv[2] || 'character-sheet.pdf';
  const preview = await readCharacterSheetPdf(bytes, filename);
  process.stdout.write(JSON.stringify({ ok: true, preview }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, message: error instanceof Error ? error.message : 'The PDF could not be read safely.', code: (error as { code?: string })?.code }));
  process.exitCode = 1;
}
