import type { Response } from 'express';
import type { CampaignScopedRequest } from '../middleware/campaignScope.js';
import { projectCharacterForSheet } from '../lib/characterSheetExport/projection.js';
import { createOriginalDnd5eTemplate, dnd5eReferenceAdapter, esianaDnd5eTemplate, populateCharacterSheet } from '../lib/characterSheetExport/templates.js';
import { evaluateAssetAccess, findAssetById, loadCampaignRoleForUser, resolveAssetVariantPointer } from '../lib/assetAccess.js';
import { resolveDriverForPointer } from '../lib/storage/storagePointer.js';

async function readPortrait(req: CampaignScopedRequest, assetId: string) {
  const asset = await findAssetById(assetId);
  if (!asset || asset.campaignId !== req.campaign!.campaignId) return null;
  const role = await loadCampaignRoleForUser(req.user?.id, asset.campaignId);
  const access = evaluateAssetAccess(asset, role, 'full', req.user?.id);
  if (!access.ok) return null;
  const pointer = resolveAssetVariantPointer(asset, access.variant);
  const resolved = pointer ? resolveDriverForPointer(pointer) : null;
  if (!resolved) return null;
  const delivery = await resolved.driver.openRead({ key: resolved.key, requireStream: true });
  if (delivery.type !== 'stream') return null;
  const chunks: Buffer[] = [];
  for await (const chunk of delivery.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  const filename = resolved.key.toLowerCase();
  const mimeType = filename.endsWith('.png') ? 'image/png' : filename.endsWith('.jpg') || filename.endsWith('.jpeg') ? 'image/jpeg' : null;
  return mimeType ? { bytes, mimeType } as const : null;
}

export async function exportCharacterSheet(req: CampaignScopedRequest, res: Response): Promise<void> {
  const systemId = typeof req.query.system === 'string' ? req.query.system : 'dnd5e';
  const templateId = typeof req.query.template === 'string' ? req.query.template : esianaDnd5eTemplate.id;
  if (systemId !== dnd5eReferenceAdapter.systemId || templateId !== esianaDnd5eTemplate.id) {
    res.status(400).json({ error: 'Unsupported character sheet system or template.' });
    return;
  }
  const includeCustomFields = req.query.includeCustomFields === 'true';
  const transfer = await projectCharacterForSheet(req, res, includeCustomFields);
  if (!transfer) return;
  const assetId = (transfer as typeof transfer & { artworkAssetId?: string | null }).artworkAssetId;
  let artworkWarning: string | undefined;
  if (assetId) {
    try {
      const artwork = await readPortrait(req, assetId);
      if (artwork) transfer.artwork = artwork;
      else artworkWarning = 'Portrait was omitted because it is unavailable or not visible to you.';
    } catch {
      artworkWarning = 'Portrait was omitted because it is unavailable or not visible to you.';
    }
  }
  const { bytes, warnings: templateWarnings } = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const warnings = artworkWarning ? [...templateWarnings, artworkWarning] : templateWarnings;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${transfer.identity.name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'character'}-dnd5e.pdf"`);
  res.setHeader('X-Character-Sheet-Warnings', encodeURIComponent(warnings.join(' ')));
  res.send(Buffer.from(bytes));
}
