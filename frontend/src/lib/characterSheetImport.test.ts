import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCharacterFromSheet } from './characterSheetImport';

const mocks = vi.hoisted(() => ({ createPage: vi.fn(), createField: vi.fn(), deletePage: vi.fn() }));
vi.mock('@/lib/wiki', () => ({ createWikiPage: mocks.createPage, createCustomCharacterField: mocks.createField, deleteWikiPage: mocks.deletePage }));

const form = { name: 'Mara Thorne', description: '## Backstory\n\nNorthern pass.', visibility: 'Party' as const, characterRole: 'generic' as const, fieldValues: { Role: 'Ranger 4' }, parentAncestryId: null, memberUserId: null };
const transfer = { identity: { name: 'Mara Thorne', profession: 'Ranger 4', ancestry: 'Half-elf' }, narrative: { backstory: 'Northern pass.', sections: [] }, customFields: [], mechanics: [{ key: 'armorclass', label: 'Armor Class', value: '15' }] };

describe('createCharacterFromSheet', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.createPage.mockResolvedValue({ id: 'character-1', title: 'Mara Thorne' }); mocks.createField.mockResolvedValue({ id: 'field-1' }); mocks.deletePage.mockResolvedValue({ ok: true }); });

  it('creates one canonical character and only opted-in mechanical fields', async () => {
    await createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: false });
    expect(mocks.createPage).toHaveBeenCalledOnce();
    expect(mocks.createPage.mock.calls[0]?.[1]).toMatchObject({ title: 'Mara Thorne', parentId: 'characters', metadata: { profession: 'Ranger 4', ancestry: 'Half-elf' } });
    expect(mocks.createField).not.toHaveBeenCalled();
  });

  it('stores selected supplementary mechanics using an existing per-character field', async () => {
    await createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: true });
    expect(mocks.createField).toHaveBeenCalledWith('table', 'character-1', { label: 'Armor Class', type: 'STRING', value: '15' });
  });

  it('deletes the just-created page if supplementary field creation fails', async () => {
    mocks.createField.mockRejectedValueOnce(new Error('field create failed'));
    await expect(createCharacterFromSheet({ campaignHandle: 'table', parentId: 'characters', form, transfer, includeIdentity: true, includeNarrative: true, includeMechanics: true })).rejects.toThrow('field create failed');
    expect(mocks.deletePage).toHaveBeenCalledWith('table', 'character-1', { mode: 'recursive', confirm: true });
  });
});
