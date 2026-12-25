import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { CharacterSheetPdfPreview } from './pdfReaderCore.js';
import { CharacterSheetPdfError } from './pdfReaderCore.js';

export { CharacterSheetPdfError };
export type { CharacterSheetPdfPreview, ExtractedPdfField } from './pdfReaderCore.js';
export { getImportTemplateDefinition } from './pdfReaderCore.js';

const MAX_PDF_BYTES = 32 * 1024 * 1024;
const MAX_CONCURRENT_PARSERS = 2;
const PARSER_TIMEOUT_MS = 12_000;
const PARSER_HEAP_MB = 384;
let activeParsers = 0;

export class CharacterSheetPdfResourceError extends CharacterSheetPdfError {
  constructor(message: string) { super(message, 'LIMIT_EXCEEDED'); this.name = 'CharacterSheetPdfResourceError'; }
}
export class CharacterSheetPdfBusyError extends CharacterSheetPdfError {
  constructor(message: string) { super(message, 'BUSY'); this.name = 'CharacterSheetPdfBusyError'; }
}
interface WorkerResult { ok: boolean; preview?: CharacterSheetPdfPreview; message?: string; code?: string }

/** Run both pdf-lib and PDF.js parsing in a killable, memory-capped worker process. */
export async function readCharacterSheetPdf(bytes: Uint8Array, filename = 'character-sheet.pdf'): Promise<CharacterSheetPdfPreview> {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new CharacterSheetPdfResourceError('PDFs larger than 32 MB are not supported.');
  if (activeParsers >= MAX_CONCURRENT_PARSERS) throw new CharacterSheetPdfBusyError('PDF preview capacity is currently full. Try again shortly.');
  activeParsers += 1;
  try { return await runPdfWorker(bytes, filename); }
  finally { activeParsers -= 1; }
}

function runPdfWorker(bytes: Uint8Array, filename: string): Promise<CharacterSheetPdfPreview> {
  return new Promise((resolve, reject) => {
    const sourceMode = import.meta.url.endsWith('.ts');
    const workerPath = fileURLToPath(new URL(sourceMode ? './pdfReaderWorker.ts' : './pdfReaderWorker.js', import.meta.url));
    const args = [`--max-old-space-size=${PARSER_HEAP_MB}`, ...(sourceMode ? ['--import', 'tsx'] : []), workerPath, filename.slice(0, 160)];
    let output = '';
    let timedOut = false;
    let outputExceeded = false;
    const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const timeout = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, PARSER_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.length > 16 * 1024 * 1024) { outputExceeded = true; child.kill('SIGKILL'); }
    });
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('close', () => {
      clearTimeout(timeout);
      if (timedOut) { reject(new CharacterSheetPdfResourceError('PDF processing exceeded the 12 second limit.')); return; }
      if (outputExceeded) { reject(new CharacterSheetPdfResourceError('PDF extraction produced too much preview data.')); return; }
      try {
        const result = JSON.parse(output) as WorkerResult;
        if (result.ok && result.preview) { resolve(result.preview); return; }
        if (result.code === 'INVALID_PDF' || result.code === 'ENCRYPTED_PDF' || result.code === 'LIMIT_EXCEEDED') {
          reject(new CharacterSheetPdfError(result.message ?? 'The PDF could not be read safely.', result.code));
          return;
        }
        reject(new Error(result.message ?? 'The PDF could not be read safely.'));
      } catch (error) { reject(error instanceof Error ? error : new Error('The PDF worker returned invalid output.')); }
    });
    child.stdin.end(bytes);
  });
}
