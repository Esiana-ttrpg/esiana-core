import { createHash, randomUUID } from 'node:crypto';
import type { CharacterTransferField } from '../../../../shared/characterTransfer.js';
import type { Prisma } from '../prismaClient.js';

export interface CharacterSheetImportPageRow { id: string }

export async function persistCharacterSheetImportRows<TPage extends CharacterSheetImportPageRow>(
  tx: Pick<Prisma.TransactionClient, 'characterField' | 'assetOperationIdempotency'>,
  input: {
    campaignId: string;
    userId: string;
    idempotencyKey: string;
    requestHash: string;
    page: TPage;
    mechanics: CharacterTransferField[];
  },
): Promise<TPage> {
  for (let index = 0; index < input.mechanics.length; index++) {
    const field = input.mechanics[index]!;
    await tx.characterField.create({ data: {
      id: randomUUID(), campaignId: input.campaignId, characterPageId: input.page.id,
      pageTabId: null, fieldKey: `sheet-import:${randomUUID()}`, origin: 'CUSTOM',
      label: field.label, fieldType: 'STRING', displayOrder: index * 10,
      value: field.value,
      capabilities: { readable: true, writable: true, deletable: true },
    } });
  }
  await tx.assetOperationIdempotency.create({ data: {
    campaignId: input.campaignId, userId: input.userId,
    operation: 'character_sheet_import.create', key: input.idempotencyKey,
    requestHash: input.requestHash, resourceId: input.page.id,
    expiresAt: new Date(Date.now() + 72 * 3600000),
  } });
  return input.page;
}

export class CharacterSheetImportConfirmationError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 409 | 410) { super(message); }
}

export function parseSelectedImportMechanics(raw: unknown): CharacterTransferField[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new CharacterSheetImportConfirmationError('Supplementary fields must be an array of at most 100 entries.', 400);
  const result: CharacterTransferField[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new CharacterSheetImportConfirmationError('A supplementary field is malformed.', 400);
    const candidate = item as Record<string, unknown>;
    const label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
    const value = typeof candidate.value === 'string' ? candidate.value : '';
    if (!label || label.length > 100 || value.length > 10_000) throw new CharacterSheetImportConfirmationError('Supplementary field labels must be 1–100 characters and values at most 10,000 characters.', 400);
    if (value.trim()) result.push({ key: typeof candidate.key === 'string' ? candidate.key.slice(0, 120) : label.toLowerCase(), label, value });
  }
  return result;
}

export function characterSheetImportRequestHash(input: unknown): string {
  // The controller strips generated IDs from only the top-level WikiBlocks.
  // Nested semantic IDs (for example content.wikiLink.attrs.id) stay hashed.
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export function stripGeneratedTopLevelBlockIds(blocks: unknown): unknown[] {
  if (!Array.isArray(blocks)) return [];
  return blocks.map((block) => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return block;
    const { id: _generatedBlockId, ...content } = block as Record<string, unknown>;
    return content;
  });
}

export function validateCharacterSheetImportIdempotencyKey(value: string | undefined): string {
  if (!value || !/^[A-Za-z0-9._:-]{16,200}$/.test(value)) throw new CharacterSheetImportConfirmationError('A valid Idempotency-Key header is required.', 400);
  return value;
}
