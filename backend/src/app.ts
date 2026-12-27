import fs from 'node:fs';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { env } from './config/env.js';
import { configuredCorsOrigins } from './config/corsOrigins.js';
import {
  mountPluginHost,
  syncGlobalSystemPluginsFromDisk,
  syncCampaignPluginDefinitionsFromDisk,
  syncPluginCatalog,
  reloadPluginHost,
  mountPublicPluginHost,
  reconcileStaleSystemPluginsFromDisk,
} from './plugins/pluginManager.js';
import { getOrCreateSystemSettings } from './lib/systemSettings.js';
import { validateAuthEnvContract } from './config/oidcEnv.js';
import { syncEnvManagedIdentityProvider } from './lib/auth/oidcEnvSync.js';
import { prisma } from './lib/prisma.js';
import { setPluginHostReloader } from './lib/pluginRuntime/index.js';
import { bootstrapStorageRegistry } from './lib/storage/storageRegistry.js';
import { ensureStorageProviderPluginReady } from './lib/storage/ensureStorageProviderPlugin.js';
import { initializeExistingEventCategories } from './lib/defaultEventCategories.js';
import { initializeExistingChronologyWorkspaces } from './lib/chronologyWikiWorkspace.js';
import { bootstrapGlobalTimeHooks } from './lib/globalTimeHooks/index.js';
import { apiUsageLogger } from './middleware/apiLogger.js';
import { installSystemLogCapture } from './lib/systemLogBuffer.js';
import { isPluginEngineMismatchError } from './lib/plugins/pluginEngineMismatchError.js';
import { startAssetRetentionSweep } from './lib/assetRetention.js';
import { startNotificationSweep } from './lib/notifications/notificationScheduledJobs.js';
import { bootstrapWebhookDispatcher } from './lib/webhooks/dispatcher.js';
import { startWebhookDeliverySweep } from './lib/webhooks/delivery.js';
import { bootstrapDiscordDispatcher } from './lib/discord/dispatcher.js';
import { startDiscordDeliverySweep } from './lib/discord/delivery.js';
import { migrateWebhookUrlsAtRest } from './lib/webhooks/migrateWebhookUrls.js';
import { csrfProtection } from './middleware/csrfProtection.js';
import { configureTrustProxy } from './lib/rateLimit/index.js';
import { mountRouters } from './mountRouters.js';
import { startTranscriptionRunner } from './lib/transcriptionRunner.js';
import { defaultJsonBody } from './middleware/jsonBody.js';
import { recoverCampaignArchiveTasks } from './lib/importQueue.js';

export async function createApp(): Promise<Express> {
  installSystemLogCapture();
  const app = express();

  configureTrustProxy(app);

  app.use(
    cors({
      origin: configuredCorsOrigins(env.corsOrigin, env.corsAdditionalOrigins),
      credentials: true,
      exposedHeaders: ['Retry-After'],
    }),
  );
  app.use(defaultJsonBody);
  // Unsafe cookie-authenticated requests are origin-checked by the next middleware.
  // codeql[js/missing-token-validation]
  app.use(cookieParser());
  app.use(csrfProtection);
  app.use(apiUsageLogger);

  fs.mkdirSync(env.uploadsDir, { recursive: true });
  mountRouters(app);

  await getOrCreateSystemSettings();
  await initializeExistingEventCategories();
  await initializeExistingChronologyWorkspaces();
  await syncEnvManagedIdentityProvider();
  const enabledOidcCount = await prisma.identityProvider.count({
    where: { enabled: true },
  });
  validateAuthEnvContract({ enabledOidcProviderCount: enabledOidcCount });
  bootstrapStorageRegistry();
  bootstrapGlobalTimeHooks();
  await migrateWebhookUrlsAtRest();
  bootstrapWebhookDispatcher();
  startWebhookDeliverySweep();
  bootstrapDiscordDispatcher();
  startDiscordDeliverySweep();
  setPluginHostReloader(reloadPluginHost);
  await reconcileStaleSystemPluginsFromDisk();
  await syncGlobalSystemPluginsFromDisk();
  await syncCampaignPluginDefinitionsFromDisk();
  mountPluginHost(app);
  mountPublicPluginHost(app);
  await syncPluginCatalog();
  await ensureStorageProviderPluginReady();
  await reloadPluginHost();
  await recoverCampaignArchiveTasks();

  // Kick off asynchronous, daily asset-retention garbage collection.
  startAssetRetentionSweep();
  startNotificationSweep();
  await startTranscriptionRunner();

  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (
        err.message.includes('Only webp') ||
        err.message.includes('not supported') ||
        err.message.includes('Only .txt') ||
        err.message.includes('must be') ||
         err.message.includes('Unexpected upload') ||
         err.message.includes('Character sheet import accepts PDF files only')
      ) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (isPluginEngineMismatchError(err)) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    },
  );

  return app;
}
