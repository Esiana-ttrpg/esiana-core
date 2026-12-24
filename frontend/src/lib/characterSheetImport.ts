import { apiFetch } from '@/lib/api';
import { createCustomCharacterField, createWikiPage, deleteWikiPage } from '@/lib/wiki';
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
}

export async function createCharacterFromSheet(input: CreateCharacterFromSheetInput): Promise<WikiTreeNode> {
  const { campaignHandle, parentId, form, transfer } = input;
  const narrative = input.includeNarrative ? form.description : '';
  const metadata = {
    ...buildCreateMetadata('Characters', form),
    ...(input.includeIdentity ? {
      ...(transfer.identity.title ? { title: transfer.identity.title } : {}),
      ...(transfer.identity.profession ? { profession: transfer.identity.profession } : {}),
      ...(transfer.identity.ancestry ? { ancestry: transfer.identity.ancestry } : {}),
      ...(transfer.identity.background ? { background: transfer.identity.background } : {}),
    } : {}),
  };
  const page = await createWikiPage(campaignHandle, {
    title: form.name.trim(), parentId, metadata,
    blocks: buildCreateBlocks('Characters', narrative),
    visibility: form.visibility,
  });
  try {
    if (input.includeMechanics) {
      for (const field of transfer.mechanics ?? []) {
        if (!field.value.trim()) continue;
        await createCustomCharacterField(campaignHandle, page.id, { label: field.label.slice(0, 100), type: 'STRING', value: field.value.slice(0, 10_000) });
      }
    }
    return page;
  } catch (error) {
    try { await deleteWikiPage(campaignHandle, page.id, { mode: 'recursive', confirm: true }); }
    catch (cleanupError) {
      const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : 'cleanup failed';
      throw new Error(`Character import failed and cleanup of the new character also failed (${cleanupMessage}).`);
    }
    throw error;
  }
}
