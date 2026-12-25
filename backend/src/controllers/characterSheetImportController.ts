import type { Response } from 'express';
import type { CampaignScopedRequest } from '../middleware/campaignScope.js';
import { CharacterSheetPdfError, readCharacterSheetPdf } from '../lib/characterSheetImport/pdfReader.js';

export async function previewCharacterSheetImport(req: CampaignScopedRequest, res: Response): Promise<void> {
  if (!req.file?.buffer) { res.status(400).json({ error: 'Choose a PDF character sheet to preview.' }); return; }
  try {
    const preview = await readCharacterSheetPdf(new Uint8Array(req.file.buffer), req.file.originalname);
    res.json(preview);
  } catch (error) {
    if (error instanceof CharacterSheetPdfError) {
      const status = error.code === 'LIMIT_EXCEEDED' ? 413 : error.code === 'BUSY' ? 503 : 400;
      res.status(status).json({ error: error.message, code: error.code });
      return;
    }
    res.status(400).json({ error: 'The PDF could not be read safely.' });
  }
}
