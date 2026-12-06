import { apiFetch } from './api';
import { triggerBrowserDownload, uploadFileInChunks } from './chunkedUpload';

const API_BASE = '/api';

export interface BackupDownloadPart {
  assetId: string;
  filename: string;
  url: string;
}

export async function fetchCampaignBackupBaseline(campaignHandle: string): Promise<{
  exportId: string;
  chainId: string;
  exportedAt: string;
} | null> {
  const data = await apiFetch<{ baseline: { exportId: string; chainId: string; exportedAt: string } | null }>(
    `/campaigns/${encodeURIComponent(campaignHandle)}/backup/baseline`,
  );
  return data.baseline;
}

export async function downloadCampaignBackup(
  campaignHandle: string,
  options?: { mode?: 'full' | 'incremental'; shard?: boolean; baselineUploadId?: string },
): Promise<{ downloads?: BackupDownloadPart[] }> {
  const params = new URLSearchParams();
  if (options?.mode) params.set('mode', options.mode);
  if (options?.shard) params.set('shard', '1');
  if (options?.baselineUploadId) params.set('baselineUploadId', options.baselineUploadId);
  const query = params.toString();
  const url = `${API_BASE}/campaigns/${encodeURIComponent(campaignHandle)}/backup${query ? `?${query}` : ''}`;

  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Campaign backup failed');
  }
  const contentType = res.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json')) {
    const payload = (await res.json()) as { downloads: BackupDownloadPart[] };
    for (const part of payload.downloads) triggerBrowserDownload(part.url, part.filename);
    return { downloads: payload.downloads };
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const filename = res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
  triggerBrowserDownload(objectUrl, filename);
  URL.revokeObjectURL(objectUrl);
  return {};
}

export async function restoreCampaignBackup(
  campaignHandle: string,
  backupFiles: File | File[],
  onProgress?: (percent: number) => void,
): Promise<{ taskId: string; order?: Array<{ exportId: string; kind: 'full' | 'delta' }> }> {
  const files = Array.isArray(backupFiles) ? backupFiles : [backupFiles];
  const uploadIds: string[] = [];
  for (const [index, file] of files.entries()) {
    const upload = await uploadFileInChunks({
      campaignHandle,
      file,
      purpose: 'campaign_backup',
      onProgress: (percent) => onProgress?.(Math.round(((index + percent / 100) / files.length) * 100)),
    });
    uploadIds.push(upload.id);
  }

  const inspected = await apiFetch<{
    order: Array<{ exportId: string; kind: 'full' | 'delta' }>;
  }>(`/campaigns/${encodeURIComponent(campaignHandle)}/backup/inspect`, {
    method: 'POST',
    body: JSON.stringify({ uploadIds }),
  });

  const res = await fetch(
    `${API_BASE}/campaigns/${encodeURIComponent(campaignHandle)}/backup/restore`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(uploadIds.length === 1 ? { uploadId: uploadIds[0] } : { uploadIds }),
    },
  );

  if (!res.ok) {
    let message = 'Campaign restore failed';
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore parse errors
    }
    throw new Error(message);
  }

  const started = (await res.json()) as { taskId: string };
  return { ...started, order: inspected.order };
}

export async function uploadBackupBaseline(
  campaignHandle: string,
  file: File,
): Promise<string> {
  const upload = await uploadFileInChunks({ campaignHandle, file, purpose: 'campaign_backup' });
  return upload.id;
}

export async function importCampaignZip(
  campaignHandle: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ taskId: string }> {
  const upload = await uploadFileInChunks({
    campaignHandle,
    file,
    purpose: 'campaign_import',
    onProgress,
  });
  return apiFetch(`/campaigns/${encodeURIComponent(campaignHandle)}/backup/import-zip`, {
    method: 'POST',
    body: JSON.stringify({ uploadId: upload.id }),
  });
}
