import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { CampaignScopedRequest } from '../middleware/campaignScope.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { authorizeAudioBackup, authorizeCampaignExport } from '../lib/audioCore.js';
import { appendSystemLog } from '../lib/systemLogBuffer.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { Prisma } from '../lib/prismaClient.js';
import { buildImportStagingAssetData } from '../lib/importStagingRetention.js';
import {
  createBackgroundTask,
  updateBackgroundTask,
} from '../lib/taskRegistry.js';
import {
  notifyUsersFromTemplateAsync,
} from '../lib/notifications/notificationService.js';
import { NotificationType } from '../lib/notifications/types.js';
import { campaignSettingsPath } from '../lib/notifications/deepLinks.js';
import {
  enqueueCampaignBackupRestore,
  enqueueCampaignImportZip,
  archiveTaskBlocksReuse,
  persistArchiveTask,
} from '../lib/importQueue.js';
import { resolveSafeUploadPath } from '../lib/uploadValidation.js';
import { runCampaignExportJob } from '../lib/campaignExportJob.js';
import { publishCampaignBackupBaseline, readCampaignBackupBaseline } from '../lib/campaignBackupBaseline.js';
import { inspectBackupChain, reconstructBackupChain } from '../lib/campaignBackupChain.js';
import { inspectBackupFile } from '../lib/campaignBackupInspect.js';

function parseExportOptions(source: Record<string, unknown> | undefined) {
  const mode = source?.mode === 'incremental' ? 'incremental' as const : 'full' as const;
  const shard = source?.shard === true || source?.shard === 'true' || source?.shard === '1';
  const baselineUploadId = typeof source?.baselineUploadId === 'string' ? source.baselineUploadId : undefined;
  return { mode, shard, baselineUploadId };
}

async function resolveUploadPath(campaignId: string, userId: string, uploadId: string): Promise<string> {
  const upload = await prisma.assetUploadSession.findFirst({
    where: { id: uploadId, campaignId, userId, purpose: { in: ['campaign_backup', 'campaign_import'] } },
  });
  if (!upload || upload.status !== 'complete' || !upload.assetId || upload.expiresAt <= new Date()) {
    throw new Error('A completed, unexpired backup upload is required');
  }
  const asset = await prisma.asset.findFirst({ where: { id: upload.assetId, campaignId } });
  if (!asset) throw new Error('Backup upload asset is missing');
  return resolveSafeUploadPath(path.basename(asset.url));
}

async function processAsyncCampaignExport(input: {
  campaignId: string;
  handle: string;
  userId: string;
  taskId: string;
  mode: 'full' | 'incremental';
  shard: boolean;
  baselineUploadId?: string;
}): Promise<void> {
  const written: string[] = [];
  try {
    updateBackgroundTask(input.taskId, { status: 'PROCESSING', progress: 10 });
    await authorizeAudioBackup(input.campaignId, input.userId);
    const baselinePath = input.baselineUploadId
      ? await resolveUploadPath(input.campaignId, input.userId, input.baselineUploadId)
      : undefined;
    const result = await runCampaignExportJob({
      campaignId: input.campaignId,
      handle: input.handle,
      mode: input.mode,
      shard: input.shard,
      baselinePath,
      publishBaseline: false,
      claimBaseline: true,
    });
    written.push(...result.filesWritten);
    updateBackgroundTask(input.taskId, { progress: 70 });

    const assets = await prisma.$transaction(
      result.filesWritten.map((filePath) => prisma.asset.create({
        data: buildImportStagingAssetData({
          campaignId: input.campaignId,
          url: `/uploads/${path.basename(filePath)}`,
          type: 'campaign-export-zip',
        }) as never,
      })),
    );

    // The archive must be retained by an asset before it becomes the next
    // incremental baseline.  Otherwise a failed staging insert would leave a
    // client with no downloadable parent for the published delta.
    let baselinePublished = false;
    let baselinePublicationError: string | undefined;
    try {
      baselinePublished = await publishCampaignBackupBaseline(result.pendingBaseline);
    } catch (error) {
      baselinePublicationError = error instanceof Error ? error.message : 'Unable to publish backup baseline';
    }
    updateBackgroundTask(input.taskId, {
      status: 'COMPLETED',
      progress: 100,
      metaMerge: {
        assetId: assets[0]?.id,
        filename: result.downloadNames[0],
        downloads: assets.map((asset, index) => ({
          assetId: asset.id,
          filename: result.downloadNames[index],
          url: `/api/campaigns/${input.handle}/backup/download/${asset.id}`,
        })),
        exportId: result.exportId,
        baselinePublished,
        ...(baselinePublicationError ? { baselinePublicationError } : {}),
      },
    });

    notifyUsersFromTemplateAsync({
      userIds: [input.userId],
      type: NotificationType.EXPORT_READY,
      vars: { campaignName: result.campaignName },
      linkUrl: `/api/campaigns/${input.handle}/backup/download/${assets[0]!.id}`,
      campaignId: input.campaignId,
      metadata: {
        assetId: assets[0]!.id,
        filename: result.downloadNames[0],
        downloads: assets.map((asset, index) => ({
          assetId: asset.id,
          filename: result.downloadNames[index],
          url: `/api/campaigns/${input.handle}/backup/download/${asset.id}`,
        })),
      },
      expiresAt: assets[0]?.expiresAt,
    });
  } catch (error) {
    await Promise.all(written.map((filePath) => fs.unlink(filePath).catch(() => {})));
    updateBackgroundTask(input.taskId, {
      status: 'FAILED',
      errorMessage: error instanceof Error ? error.message : 'Export failed',
    });
    notifyUsersFromTemplateAsync({
      userIds: [input.userId],
      type: NotificationType.EXPORT_FAILED,
      vars: {
        customBody:
          error instanceof Error ? error.message : 'Unable to generate campaign backup.',
      },
      linkUrl: campaignSettingsPath(input.handle, 'backup'),
      campaignId: input.campaignId,
    });
  }
}

export async function downloadCampaignBackup(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const campaignId = req.campaign?.campaignId;
  const handle = req.campaign?.campaignHandle ?? String(req.params.campaignHandle ?? 'campaign');

  if (!campaignId) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }

  try { await authorizeAudioBackup(campaignId, req.user!.id); }
  catch { res.status(403).json({ error: 'campaign_audio_export_forbidden' }); return; }

  const options = parseExportOptions({ ...(req.query as Record<string, unknown>), ...(req.body as Record<string, unknown> | undefined) });
  appendSystemLog(
    'info',
    `Campaign sovereign backup started: ${handle} (${campaignId})`,
  );

  try {
    const baselinePath = options.baselineUploadId
      ? await resolveUploadPath(campaignId, req.user!.id, options.baselineUploadId)
      : undefined;
    const result = await runCampaignExportJob({
      campaignId,
      handle,
      mode: options.mode,
      shard: options.shard,
      baselinePath,
    });
    if (result.filesWritten.length === 1) {
      const filePath = result.filesWritten[0]!;
      const filename = path.basename(filePath);
      try {
        const stat = await fs.stat(filePath);
        res.setHeader('Content-Type', filename.endsWith('.json') ? 'application/json' : 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Length', String(stat.size));
        await pipeline(createReadStream(filePath), res);
      } finally {
        await fs.unlink(filePath).catch(() => {});
      }
      return;
    }
    const assets = [];
    for (const filePath of result.filesWritten) {
      assets.push(await prisma.asset.create({
        data: buildImportStagingAssetData({
          campaignId,
          url: `/uploads/${path.basename(filePath)}`,
          type: 'campaign-export-zip',
        }) as never,
      }));
    }
    res.json({
      exportId: result.exportId,
      downloads: assets.map((asset, index) => ({
        assetId: asset.id,
        filename: result.downloadNames[index],
        url: `/api/campaigns/${handle}/backup/download/${asset.id}`,
      })),
    });
  } catch (error) {
    appendSystemLog(
      'error',
      `Campaign sovereign backup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    if (res.headersSent) res.destroy();
    else res.status(500).json({ error: error instanceof Error ? error.message : 'Unable to generate campaign backup' });
  }
}

export async function startAsyncCampaignBackup(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const campaignId = req.campaign!.campaignId;
  const handle = req.campaign!.campaignHandle;
  const userId = req.user!.id;
  try { await authorizeAudioBackup(campaignId, userId); }
  catch { res.status(403).json({ error: 'campaign_audio_export_forbidden' }); return; }

  const options = parseExportOptions(req.body as Record<string, unknown> | undefined);
  const task = createBackgroundTask({
    taskName: 'Campaign Export',
    targetCampaign: handle,
    type: 'AD_HOC',
    status: 'PENDING',
    progress: 0,
    abortable: false,
    meta: { campaignId, userId, mode: options.mode, shard: options.shard },
  });

  res.status(202).json({ taskId: task.id });

  void processAsyncCampaignExport({
    campaignId,
    handle: handle ?? '',
    userId,
    taskId: task.id,
    ...options,
  });
}

export async function getCampaignBackupBaseline(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const baseline = await readCampaignBackupBaseline(req.campaign!.campaignId);
  if (!baseline) {
    res.json({ baseline: null });
    return;
  }
  res.json({
    baseline: {
      exportId: baseline.exportId,
      chainId: baseline.chainId,
      exportedAt: baseline.exportedAt.toISOString(),
      snapshotGeneration: baseline.snapshotGeneration,
    },
  });
}

export async function inspectCampaignBackupUploads(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const uploadIds = Array.isArray(req.body?.uploadIds) ? req.body.uploadIds.filter((id: unknown) => typeof id === 'string') : [];
  if (!uploadIds.length) {
    res.status(400).json({ error: 'uploadIds are required' });
    return;
  }
  try {
    const paths = await Promise.all(uploadIds.map((id: string) => resolveUploadPath(req.campaign!.campaignId, req.user!.id, id)));
    const inspected = await inspectBackupChain(paths);
    if (inspected.summary.campaignId !== req.campaign!.campaignId) {
      // Restoring a backup from another campaign into this campaign is the existing migration path.
      // Chain identity must still be internally consistent, which inspectBackupChain already checks.
    }
    res.json(inspected.summary);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to inspect backup chain' });
  }
}

export async function downloadCampaignExportAsset(
  req: CampaignScopedRequest,
  res: Response,
): Promise<void> {
  const campaignId = req.campaign!.campaignId;
  const assetId = String(req.params.assetId ?? '');
  try { await authorizeCampaignExport(campaignId, req.user?.id); }
  catch { res.status(403).json({ error: 'campaign_export_forbidden' }); return; }

  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      campaignId,
      type: 'campaign-export-zip',
    },
  });

  if (!asset) {
    res.status(404).json({ error: 'Export not found' });
    return;
  }

  if (asset.expiresAt && asset.expiresAt.getTime() <= Date.now()) {
    res.status(410).json({ error: 'Export has expired' });
    return;
  }

  const filename = path.basename(asset.url);
  const filePath = path.join(env.uploadsDir, filename);

  try {
    const stat = await fs.stat(filePath);
    res.setHeader('Content-Type', filename.endsWith('.json') ? 'application/json' : 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(stat.size));
    await pipeline(createReadStream(filePath), res);
  } catch {
    res.status(404).json({ error: 'Export file missing on server' });
  }
}

async function handoffRestoreZip(input: {
  campaignId: string;
  handle: string;
  userId: string;
  zipPath: string;
  sourceUploads: Array<{ id: string; assetId: string; sourcePath?: string }>;
}): Promise<string> {
  const claimed: string[] = [];
  let stagedPath: string | undefined;
  let stagedAssetId: string | undefined;
  let taskId: string | undefined;
  try {
    for (const upload of input.sourceUploads) {
      const result = await prisma.assetUploadSession.updateMany({
        where: { id: upload.id, status: 'complete', assetId: upload.assetId },
        data: { status: 'restoring' },
      });
      if (!result.count) throw new Error('Backup upload is already being restored or has been consumed');
      claimed.push(upload.id);
    }

    const nextFilename = `campaign-restore-${randomUUID()}.zip`;
    const nextPath = resolveSafeUploadPath(nextFilename);
    await fs.copyFile(input.zipPath, nextPath);
    stagedPath = nextPath;

    const asset = await prisma.$transaction(async (tx) => {
      const created = await tx.asset.create({
        data: buildImportStagingAssetData({ campaignId: input.campaignId, url: `/uploads/${nextFilename}`, type: 'campaign-backup-zip' }),
      });
      return created;
    });
    stagedAssetId = asset.id;

    const task = createBackgroundTask({
      taskName: 'Esiana Backup Restore',
      targetCampaign: input.handle,
      type: 'AD_HOC',
      status: 'PENDING',
      progress: 0,
      abortable: false,
      meta: {
        campaignId: input.campaignId,
        backupZipAssetId: asset.id,
        requestedByUserId: input.userId,
        sourceUploads: input.sourceUploads,
      },
    });
    taskId = task.id;
    updateBackgroundTask(task.id, { progress: 10, status: 'PENDING' });
    if (input.sourceUploads.length) {
      await persistArchiveTask({
        uploadIds: input.sourceUploads.map((upload) => upload.id),
        taskId: task.id,
        kind: 'restore',
        stagedAssetId: asset.id,
      });
    }
    enqueueCampaignBackupRestore(input.campaignId, task.id);
    return task.id;
  } catch (error) {
    if (taskId) {
      updateBackgroundTask(taskId, {
        status: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unable to queue campaign backup restore',
      });
    }
    if (stagedAssetId) await prisma.asset.delete({ where: { id: stagedAssetId } }).catch(() => {});
    if (stagedPath) await fs.unlink(stagedPath).catch(() => {});
    await Promise.all(claimed.map((id) => prisma.assetUploadSession.updateMany({
      where: { id, status: 'restoring' },
      data: { status: 'complete', archiveTask: Prisma.JsonNull },
    })));
    throw error;
  }
}

export async function restoreCampaignBackup(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const campaignId = req.campaign!.campaignId;
  const handle = req.campaign!.campaignHandle ?? 'campaign';
  const uploadIds = Array.isArray(req.body?.uploadIds)
    ? req.body.uploadIds.filter((id: unknown) => typeof id === 'string')
    : typeof req.body?.uploadId === 'string' ? [req.body.uploadId] : [];

  try {
    if (uploadIds.length) {
      const uploads = [];
      for (const uploadId of uploadIds) {
        const upload = await prisma.assetUploadSession.findFirst({
          where: { id: uploadId, campaignId, userId: req.user!.id, purpose: 'campaign_backup' },
        });
        if (upload && ['restoring', 'consumed'].includes(upload.status)) {
          res.status(409).json({ error: 'Backup upload is already being restored or has been consumed', code: 'backup_upload_consumed' });
          return;
        }
        if (upload && archiveTaskBlocksReuse(upload.archiveTask)) {
          res.status(409).json({ error: 'Backup restore requires reconciliation before retry', code: 'backup_restore_reconciliation_required' });
          return;
        }
        if (!upload || upload.status !== 'complete' || !upload.assetId || upload.expiresAt <= new Date()) {
          res.status(400).json({ error: 'A completed, unexpired backup upload is required' });
          return;
        }
        uploads.push({ id: upload.id, assetId: upload.assetId });
      }
      const paths = await Promise.all(uploadIds.map((id: string) => resolveUploadPath(campaignId, req.user!.id, id)));
      const sourceUploads = uploads.map((upload, index) => ({
        ...upload,
        sourcePath: paths[index],
      }));
      if (paths.length === 1) {
        // A standalone full archive can be validated directly. Chains are
        // validated by reconstruction so sharded inputs are checksummed once.
        const inspected = await inspectBackupFile(paths[0]!);
        if (inspected.kind === 'full') {
          const manifestCampaignId = (inspected.manifest.campaign as { id?: unknown } | undefined)?.id;
          if (typeof manifestCampaignId !== 'string' || !manifestCampaignId) {
            throw new Error('Backup campaign identity is missing');
          }
          const taskId = await handoffRestoreZip({
            campaignId,
            handle,
            userId: req.user!.id,
            zipPath: paths[0]!,
            sourceUploads,
          });
          appendSystemLog('info', `Campaign backup restore queued: ${handle} (${campaignId})`);
          res.status(202).json({ taskId });
          return;
        }
      }

      const reconstructed = await reconstructBackupChain(paths);
      try {
        const taskId = await handoffRestoreZip({
          campaignId,
          handle,
          userId: req.user!.id,
          zipPath: reconstructed.zipPath,
          sourceUploads,
        });
        appendSystemLog('info', `Campaign backup restore queued: ${handle} (${campaignId})`);
        res.status(202).json({ taskId });
      } finally {
        await reconstructed.close();
      }
      return;
    }

    const files = req.files as { backupZipFile?: Express.Multer.File[] } | undefined;
    const backupZipFile = Array.isArray(files?.backupZipFile) ? files.backupZipFile[0] : undefined;
    if (!backupZipFile) {
      res.status(400).json({ error: 'backupZipFile is required' });
      return;
    }
    const currentPath = resolveSafeUploadPath(backupZipFile.filename);
    await inspectBackupChain([currentPath]);
    const taskId = await handoffRestoreZip({
      campaignId,
      handle,
      userId: req.user!.id,
      zipPath: currentPath,
      sourceUploads: [],
    });
    // The handoff has made a worker-owned copy. This direct multipart upload
    // has no upload-session asset to retain, so remove only the original file.
    await fs.unlink(currentPath).catch(() => {});
    appendSystemLog('info', `Campaign backup restore queued: ${handle} (${campaignId})`);
    res.status(202).json({ taskId });
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Invalid campaign backup ZIP',
    });
  }
}

export async function importCampaignMarkdownZip(
  req: CampaignScopedRequest & AuthenticatedRequest,
  res: Response,
): Promise<void> {
  const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
  if (!uploadId) {
    res.status(400).json({ error: 'uploadId is required' });
    return;
  }
  try {
    const upload = await prisma.assetUploadSession.findFirst({
      where: { id: uploadId, campaignId: req.campaign!.campaignId, userId: req.user!.id, purpose: 'campaign_import' },
    });
    if (upload && archiveTaskBlocksReuse(upload.archiveTask)) {
      res.status(409).json({ error: 'Import requires reconciliation before retry', code: 'import_reconciliation_required' });
      return;
    }
    if (!upload || upload.status !== 'complete' || !upload.assetId) {
      res.status(400).json({ error: 'A completed import upload is required' });
      return;
    }
    const asset = await prisma.asset.findFirst({ where: { id: upload.assetId, campaignId: req.campaign!.campaignId } });
    if (!asset) throw new Error('Import upload asset is missing');
    const claimed = await prisma.assetUploadSession.updateMany({
      where: { id: upload.id, status: 'complete', assetId: upload.assetId },
      data: { status: 'importing' },
    });
    if (!claimed.count) {
      res.status(409).json({ error: 'Import upload is already being imported or has been consumed', code: 'import_upload_consumed' });
      return;
    }
    const currentPath = resolveSafeUploadPath(path.basename(asset.url));
    const nextFilename = `campaign-${req.campaign!.campaignId}-import-${randomUUID()}.zip`;
    const nextPath = resolveSafeUploadPath(nextFilename);
    let stagedAssetId: string | undefined;
    let taskId: string | undefined;
    try {
      await fs.copyFile(currentPath, nextPath);
      const staged = await prisma.asset.create({
        data: buildImportStagingAssetData({
          campaignId: req.campaign!.campaignId,
          url: `/uploads/${nextFilename}`,
          type: 'campaign-import-zip',
        }) as never,
      });
      stagedAssetId = staged.id;
      const task = createBackgroundTask({
        taskName: 'Obsidian ZIP Ingestion',
        targetCampaign: req.campaign!.campaignHandle,
        type: 'AD_HOC',
        status: 'PENDING',
        progress: 10,
        abortable: false,
        meta: {
          campaignId: req.campaign!.campaignId,
          markdownZipAssetId: staged.id,
          requestedByUserId: req.user!.id,
          sourceUpload: { id: upload.id, assetId: asset.id },
        },
      });
      taskId = task.id;
      await persistArchiveTask({
        uploadIds: [upload.id],
        taskId: task.id,
        kind: 'import',
        stagedAssetId: staged.id,
      });
      enqueueCampaignImportZip(req.campaign!.campaignId, task.id);
      res.status(202).json({ taskId: task.id });
    } catch (error) {
      if (taskId) {
        updateBackgroundTask(taskId, {
          status: 'FAILED',
          errorMessage: error instanceof Error ? error.message : 'Unable to queue campaign ZIP import',
        });
      }
      if (stagedAssetId) await prisma.asset.delete({ where: { id: stagedAssetId } }).catch(() => {});
      await fs.unlink(nextPath).catch(() => {});
      await prisma.assetUploadSession.updateMany({
        where: { id: upload.id, status: 'importing' },
        data: { status: 'complete', archiveTask: Prisma.JsonNull },
      });
      throw error;
    }
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Unable to import ZIP' });
  }
}
