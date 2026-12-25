import { apiFetch } from '@/lib/api';
import { buildCreateBlocks, buildCreateMetadata, type CreateEntityFormState } from '@/lib/createEntityConfig';
import type { CharacterTransfer, CharacterTransferField } from '@shared/characterTransfer';
import type { WikiTreeNode } from '@/types/wiki';

export interface CharacterSheetImportPreview {
  transfer: CharacterTransfer;
  detectedSystem: string | null;
  detectedTemplate: string | null;
  extractedFields: Array<CharacterTransferField & { sourceFieldId: string; group: string }>;
  unmappedFields: Array<CharacterTransferField & { sourceFieldId: string; group: string }>;
  warnings: string[];
  pageCount: number;
  fillable: boolean;
}

export async function previewCharacterSheetImport(campaignHandle: string, file: File): Promise<CharacterSheetImportPreview> {
  const form = new FormData();
  form.append('document', file);
  return apiFetch<CharacterSheetImportPreview>(`/campaigns/${campaignHandle}/wiki/import-character-sheet-preview`, {
    method: 'POST', body: form,
  });
}

export interface CreateCharacterFromSheetInput {
  campaignHandle: string;
  parentId: string;
  form: CreateEntityFormState;
  transfer: CharacterTransfer;
  includeIdentity: boolean;
  includeNarrative: boolean;
  includeMechanics: boolean;
  idempotencyKey: string;
  artworkDataUrl?: string;
}

export async function createCharacterFromSheet(input: CreateCharacterFromSheetInput): Promise<WikiTreeNode> {
  const { campaignHandle, parentId, form, transfer } = input;
  const narrative = form.description;
  const metadata = {
    ...buildCreateMetadata('Characters', form),
    ...(input.includeIdentity ? {
      ...(form.fieldValues.title?.trim() ? { title: form.fieldValues.title.trim() } : transfer.identity.title ? { title: transfer.identity.title } : {}),
      ...(form.fieldValues.Role?.trim() ? { profession: form.fieldValues.Role.trim() } : transfer.identity.profession ? { profession: transfer.identity.profession } : {}),
      ...(transfer.identity.ancestry ? { ancestry: transfer.identity.ancestry } : {}),
      ...(transfer.identity.background ? { background: transfer.identity.background } : {}),
    } : {}),
  };
  const response = await apiFetch<{ page: WikiTreeNode }>(`/campaigns/${campaignHandle}/wiki/import-character-sheet-confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({
      title: form.name.trim(), parentId, metadata,
      blocks: buildCreateBlocks('Characters', narrative), visibility: form.visibility,
      characterSheetImport: { mechanics: input.includeMechanics ? (transfer.mechanics ?? []) : [] },
      ...(input.artworkDataUrl ? { artworkDataUrl: input.artworkDataUrl } : {}),
    }),
  });
  return response.page;
}
