import { processCampaignImportZip } from './campaignImportProcessor.js';
import { processCampaignBackupRestore } from './campaignBackupRestore.js';
import { processCampaignBootstrap } from './campaignBootstrapProcessor.js';
import type { CampaignBootstrapSpec } from './campaignBootstrap.js';
import type { WizardGeneratorSpec } from './campaignGenerators.js';
import { prisma } from './prisma.js';
import { Prisma } from './prismaClient.js';
import { createBackgroundTask, restoreBackgroundTask, updateBackgroundTask } from './taskRegistry.js';

type DurableArchiveTask = {
  version: 1;
  taskId: string;
  kind: 'import' | 'restore';
  stagedAssetId: string;
  state: 'queued' | 'processing' | 'reconciliation_required';
  progress: number;
};

function parseDurableArchiveTask(value: unknown): DurableArchiveTask | null {
  if (!value || typeof value !== 'object') return null;
  try {
    const parsed = value as DurableArchiveTask;
    if (
      parsed?.version !== 1
      || typeof parsed.taskId !== 'string'
      || (parsed.kind !== 'import' && parsed.kind !== 'restore')
      || typeof parsed.stagedAssetId !== 'string'
      || !['queued', 'processing', 'reconciliation_required'].includes(parsed.state)
      || !Number.isInteger(parsed.progress)
    ) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function archiveTaskNeedsReconciliation(value: unknown): boolean {
  return parseDurableArchiveTask(value)?.state === 'reconciliation_required';
}

export function archiveTaskBlocksReuse(value: unknown): boolean {
  return parseDurableArchiveTask(value) !== null;
}

function serializeDurableArchiveTask(task: DurableArchiveTask): DurableArchiveTask {
  return task;
}

export async function persistArchiveTask(input: {
  uploadIds: string[];
  taskId: string;
  kind: DurableArchiveTask['kind'];
  stagedAssetId: string;
}): Promise<void> {
  const pointer = serializeDurableArchiveTask({
    version: 1,
    taskId: input.taskId,
    kind: input.kind,
    stagedAssetId: input.stagedAssetId,
    state: 'queued',
    progress: 10,
  });
  const expectedStatus = input.kind === 'import' ? 'importing' : 'restoring';
  const result = await prisma.assetUploadSession.updateMany({
    where: { id: { in: input.uploadIds }, status: expectedStatus },
    data: { archiveTask: pointer as never },
  });
  if (result.count !== input.uploadIds.length) {
    throw new Error('Archive upload claim changed before task persistence');
  }
}

async function setDurableArchiveTaskState(
  taskId: string,
  state: DurableArchiveTask['state'],
  progress: number,
  uploadIds?: string[],
): Promise<void> {
  const uploads = await prisma.assetUploadSession.findMany({
    where: {
      purpose: { in: ['campaign_backup', 'campaign_import'] },
      ...(uploadIds ? { id: { in: uploadIds } } : {}),
    },
    select: { id: true, archiveTask: true },
  });
  await prisma.$transaction(uploads.flatMap((upload) => {
    const task = parseDurableArchiveTask(upload.archiveTask);
    if (!task || task.taskId !== taskId) return [];
    return [prisma.assetUploadSession.updateMany({
      where: { id: upload.id, archiveTask: upload.archiveTask as never },
      data: { archiveTask: serializeDurableArchiveTask({ ...task, state, progress }) as never },
    })];
  }));
}

function dispatchArchiveTask(campaignId: string, taskId: string, kind: DurableArchiveTask['kind'], uploadIds?: string[]): void {
  void (async () => {
    try {
      await setDurableArchiveTaskState(taskId, 'processing', 10, uploadIds);
    } catch (error) {
      // Processing has not begun, so keep the durable task queued and make the
      // upload safely retryable rather than requiring content reconciliation.
      updateBackgroundTask(taskId, {
        status: 'FAILED',
        errorMessage: error instanceof Error ? error.message : 'Unable to start campaign archive task',
        metaMerge: { retrySafe: true, phase: 'queue-state-failed' },
      });
      return;
    }
    const processor = kind === 'import' ? processCampaignImportZip : processCampaignBackupRestore;
    await processor(campaignId, { taskId });
  })().catch(async (error) => {
    // A worker might have deleted or replaced campaign content before failing.
    // Keep the source upload and require reconciliation rather than retrying.
    await setDurableArchiveTaskState(taskId, 'reconciliation_required', 10).catch(() => {});
    console.error(`[import-queue] Campaign ${kind} failed`, { campaignId, taskId, error });
  });
}

/**
 * Fire-and-forget campaign ZIP ingestion worker.
 * Keeps HTTP handlers responsive while the import processor runs asynchronously.
 */
export function enqueueCampaignImportZip(
  campaignId: string,
  taskId: string,
  uploadIds?: string[],
): void {
  updateBackgroundTask(taskId, {
    status: 'PENDING',
    progress: 10,
    metaMerge: { campaignId, phase: 'queued' },
  });
  dispatchArchiveTask(campaignId, taskId, 'import', uploadIds);
}

export function enqueueCampaignBackupRestore(
  campaignId: string,
  taskId: string,
  uploadIds?: string[],
): void {
  updateBackgroundTask(taskId, {
    status: 'PENDING',
    progress: 10,
    metaMerge: { campaignId, phase: 'queued-restore' },
  });
  dispatchArchiveTask(campaignId, taskId, 'restore', uploadIds);
}

export async function recoverCampaignArchiveTasks(): Promise<void> {
  const uploads = await prisma.assetUploadSession.findMany({
    where: {
      purpose: { in: ['campaign_backup', 'campaign_import'] },
      status: { in: ['restoring', 'importing'] },
    },
    select: {
      id: true,
      campaignId: true,
      userId: true,
      assetId: true,
      status: true,
      archiveTask: true,
    },
  });

  const groups = new Map<string, typeof uploads>();
  for (const upload of uploads) {
    const task = parseDurableArchiveTask(upload.archiveTask);
    if (!task) {
      // The process died before a task could be durably queued.
      await prisma.assetUploadSession.updateMany({
        where: { id: upload.id, status: upload.status },
        data: { status: 'complete', archiveTask: Prisma.JsonNull },
      });
      continue;
    }
    const group = groups.get(task.taskId) ?? [];
    group.push(upload);
    groups.set(task.taskId, group);
  }

  for (const [taskId, group] of groups) {
    const task = parseDurableArchiveTask(group[0]!.archiveTask);
    if (!task) continue;
    if (task.state !== 'queued') {
      await Promise.all(group.map((upload) => prisma.assetUploadSession.updateMany({
        where: { id: upload.id },
        data: {
          status: 'complete',
          archiveTask: serializeDurableArchiveTask({
            ...task,
            state: 'reconciliation_required',
          }),
        },
      })));
      continue;
    }

    const stagedAsset = await prisma.asset.findFirst({
      where: {
        id: task.stagedAssetId,
        campaignId: group[0]!.campaignId,
        type: task.kind === 'import' ? 'campaign-import-zip' : 'campaign-backup-zip',
      },
      select: { id: true },
    });
    if (!stagedAsset) {
      await Promise.all(group.map((upload) => prisma.assetUploadSession.updateMany({
        where: { id: upload.id },
        data: { status: 'complete', archiveTask: Prisma.JsonNull },
      })));
      continue;
    }

    const sourceUploads = group
      .filter((upload) => upload.assetId)
      .map((upload) => ({ id: upload.id, assetId: upload.assetId! }));
    restoreBackgroundTask({
      id: taskId,
      taskName: task.kind === 'import' ? 'Obsidian ZIP Ingestion' : 'Esiana Backup Restore',
      targetCampaign: group[0]!.campaignId,
      type: 'AD_HOC',
      status: 'PENDING',
      progress: task.progress,
      abortable: false,
      meta: task.kind === 'import'
        ? {
            campaignId: group[0]!.campaignId,
            markdownZipAssetId: task.stagedAssetId,
            requestedByUserId: group[0]!.userId,
            sourceUpload: sourceUploads[0],
          }
        : {
            campaignId: group[0]!.campaignId,
            backupZipAssetId: task.stagedAssetId,
            requestedByUserId: group[0]!.userId,
            sourceUploads,
          },
    });
    const uploadIds = group.map((upload) => upload.id);
    if (task.kind === 'import') enqueueCampaignImportZip(group[0]!.campaignId, taskId, uploadIds);
    else enqueueCampaignBackupRestore(group[0]!.campaignId, taskId, uploadIds);
  }
}

export function enqueueCampaignBootstrap(
  campaignId: string,
  userId: string,
  taskId: string,
  bootstrapSpec: CampaignBootstrapSpec | WizardGeneratorSpec,
): void {
  const phase =
    'kind' in bootstrapSpec && bootstrapSpec.kind === 'contentPack'
      ? 'queued-content-pack'
      : 'kind' in bootstrapSpec && bootstrapSpec.kind === 'sampleData'
        ? 'queued-sample-data'
        : 'queued-generator';

  updateBackgroundTask(taskId, {
    status: 'PENDING',
    progress: 10,
    metaMerge: {
      campaignId,
      phase,
      ...('profileId' in bootstrapSpec && bootstrapSpec.profileId
        ? { profileId: bootstrapSpec.profileId }
        : {}),
      ...('packId' in bootstrapSpec && bootstrapSpec.packId
        ? { packId: bootstrapSpec.packId }
        : {}),
      ...('presetId' in bootstrapSpec && bootstrapSpec.presetId
        ? { presetId: bootstrapSpec.presetId }
        : {}),
    },
  });

  void processCampaignBootstrap(campaignId, userId, bootstrapSpec, { taskId }).catch(
    (error) => {
      console.error('[import-queue] Campaign bootstrap failed', {
        campaignId,
        taskId,
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
    },
  );
}
