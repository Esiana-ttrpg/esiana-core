import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { SovereignExportFile } from './types.js';

export interface FrozenExport {
  root: string;
  files: SovereignExportFile[];
  close: () => Promise<void>;
}

function safeName(index: number, relativePath: string): string {
  const ext = path.extname(relativePath).slice(0, 16);
  return `${index}${ext || '.bin'}`;
}

/** Copy every export entry onto disk so fingerprints and ZIP bytes share one snapshot. */
export async function freezeExportFiles(files: SovereignExportFile[]): Promise<FrozenExport> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'esiana-export-'));
  const frozen: SovereignExportFile[] = [];
  try {
    for (const [index, file] of files.entries()) {
      const destination = path.join(root, safeName(index, file.path));
      if (file.openStream) {
        await pipeline(await file.openStream(), fs.createWriteStream(destination));
      } else if (file.sourcePath) {
        await fs.promises.copyFile(file.sourcePath, destination);
      } else {
        await fs.promises.writeFile(destination, file.content);
      }
      frozen.push({ path: file.path, content: '', sourcePath: destination });
    }
    return {
      root,
      files: frozen,
      close: async () => {
        await fs.promises.rm(root, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await fs.promises.rm(root, { recursive: true, force: true });
    throw error;
  }
}

export async function readFrozenText(file: SovereignExportFile): Promise<string> {
  if (file.sourcePath) return fs.promises.readFile(file.sourcePath, 'utf8');
  return Buffer.isBuffer(file.content) ? file.content.toString('utf8') : String(file.content);
}
