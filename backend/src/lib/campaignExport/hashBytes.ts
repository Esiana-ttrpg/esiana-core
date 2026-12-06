import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
import type { SovereignExportFile } from './types.js';

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(
    createReadStream(filePath),
    new Writable({
      write(chunk, _encoding, callback) {
        hash.update(chunk);
        callback();
      },
    }),
  );
  return hash.digest('hex');
}

export function sha256Buffer(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function sha256ExportFile(file: SovereignExportFile): Promise<string> {
  if (file.sourcePath) return sha256File(file.sourcePath);
  if (file.openStream) {
    const hash = createHash('sha256');
    await pipeline(
      await file.openStream(),
      new Writable({
        write(chunk, _encoding, callback) {
          hash.update(chunk);
          callback();
        },
      }),
    );
    return hash.digest('hex');
  }
  return sha256Buffer(file.content);
}
