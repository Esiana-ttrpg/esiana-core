import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCharacterFromSheet } from './characterSheetImport';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiFetch: mocks.apiFetch }));

const form = { name: 'Mara Thorne', description: '## Backstory\n\nNorthern pass.', visibility: 'Party' as const, characterRole: 'generic' as const, fieldValues: { Role: 'Ranger 4' }, parentAncestryId: null, memberUserId: null };
const transfer = { identity: { name: 'Mara Thorne', profession: 'Ranger 4', ancestry: 'Half-elf' }, narrative: { backstory: 'Northern pass.', sections: [] }, customFields: [], mechanics: [{ key: 'armorclass', label: 'Armor Class', value: '15' }] };

describe('createCharacterFromSheet', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.apiFetch.mockResolvedValue({ page: { id: 'character-1', title: 'Mara Thorne' } }); });

  it('creates one canonical character and only opted-in mechanical fields', async () => {
    await createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: false, idempotencyKey: 'import-key-123456789' });
    expect(mocks.apiFetch).toHaveBeenCalledOnce();
    expect(mocks.apiFetch.mock.calls[0]?.[0]).toContain('/wiki/import-character-sheet-confirm');
    expect(mocks.apiFetch.mock.calls[0]?.[1]).toMatchObject({ headers: { 'Idempotency-Key': expect.any(String) } });
    expect(JSON.parse(mocks.apiFetch.mock.calls[0]?.[1].body)).toMatchObject({ title: 'Mara Thorne', parentId: 'characters', metadata: { profession: 'Ranger 4', ancestry: 'Half-elf' }, characterSheetImport: { mechanics: [] } });
  });

  it('stores selected supplementary mechanics using an existing per-character field', async () => {
    await createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: true, idempotencyKey: 'import-key-123456789' });
    expect(JSON.parse(mocks.apiFetch.mock.calls[0]?.[1].body).characterSheetImport.mechanics).toEqual(transfer.mechanics);
  });

  it('submits supplementary fields in the same confirmation request', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new Error('field create failed'));
    await expect(createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: true, idempotencyKey: 'import-key-123456789' })).rejects.toThrow('field create failed');
    expect(mocks.apiFetch).toHaveBeenCalledOnce();
  });

  it('sends only the reviewed portrait crop with the idempotent confirmation', async () => {
    await createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: false, idempotencyKey: 'portrait-key-123456789', artworkDataUrl: 'data:image/jpeg;base64,/9j/2Q==' });
    expect(JSON.parse(mocks.apiFetch.mock.calls[0]?.[1].body)).toMatchObject({ artworkDataUrl: 'data:image/jpeg;base64,/9j/2Q==' });
  });
});
