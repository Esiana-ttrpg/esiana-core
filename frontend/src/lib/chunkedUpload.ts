import { apiFetch } from './api';
import { assetUploadBase, audioRequest, type AudioSettingsPayload } from './sessionAudio';
import { getOrCreateUploadRetryKey, resumeStoredUpload } from './uploadRetryKey';

export interface ChunkedUploadSession {
  id: string;
  offsetBytes: string;
  status: string;
  assetId?: string | null;
}

const DEFAULT_CHUNK_BYTES = 8388608;

async function advertisedChunkBytes(campaignHandle: string, override?: number): Promise<number> {
  if (override && override > 0) return override;
  try {
    const settings = await audioRequest<AudioSettingsPayload>(campaignHandle, '/settings');
    return settings.global.chunkBytes > 0 ? settings.global.chunkBytes : DEFAULT_CHUNK_BYTES;
  } catch {
    return DEFAULT_CHUNK_BYTES;
  }
}

export async function uploadFileInChunks(input: {
  campaignHandle: string;
  file: File;
  purpose: 'campaign_backup' | 'campaign_import';
  chunkBytes?: number;
  onProgress?: (percent: number) => void;
}): Promise<ChunkedUploadSession> {
  const base = assetUploadBase(input.campaignHandle);
  const key = `esiana-${input.purpose}:${input.campaignHandle}:${input.file.name}:${input.file.size}:${input.file.lastModified}`;
  const creationKey = `${key}:create-key`;
  let upload = await resumeStoredUpload(key, (id) => apiFetch<ChunkedUploadSession>(`${base}/${id}`));
  if (upload && ['appending', 'finalizing'].includes(upload.status)) {
    throw new Error('This upload is still processing. Retry shortly to resume.');
  }
  if (upload && !['uploading', 'complete'].includes(upload.status)) localStorage.removeItem(creationKey);
  if (!upload || !['uploading', 'complete'].includes(upload.status)) {
    const retryKey = getOrCreateUploadRetryKey(creationKey);
    upload = await apiFetch<ChunkedUploadSession>(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': retryKey },
      body: JSON.stringify({ purpose: input.purpose, name: input.file.name, sizeBytes: String(input.file.size) }),
    });
  }
  localStorage.setItem(key, upload.id);
  const chunkBytes = await advertisedChunkBytes(input.campaignHandle, input.chunkBytes);
  let offset = Number(upload.offsetBytes);
  while (offset < input.file.size) {
    const result = await apiFetch<{ offsetBytes: string }>(`${base}/${upload.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/octet-stream', 'Upload-Offset': String(offset) },
      body: input.file.slice(offset, offset + chunkBytes),
    });
    offset = Number(result.offsetBytes);
    input.onProgress?.(Math.round((offset / input.file.size) * 100));
  }
  if (upload.status !== 'complete') {
    const finalized = await apiFetch<{ assetId?: string }>(`${base}/${upload.id}/finalize`, { method: 'POST', body: '{}' });
    upload = { ...upload, status: 'complete', assetId: finalized.assetId ?? upload.assetId };
  }
  localStorage.removeItem(key);
  localStorage.removeItem(creationKey);
  return upload;
}

export function triggerBrowserDownload(url: string, filename?: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
