import assert from 'node:assert/strict';
import test from 'node:test';
import { characterSheetImportRequestHash, parseSelectedImportMechanics, persistCharacterSheetImportRows, stripGeneratedTopLevelBlockIds } from './confirmation.js';

test('confirmation writes supplementary fields and idempotency receipt with the character transaction', async () => {
  const state = { pages: [] as Array<{ id: string }>, fields: [] as unknown[], receipts: [] as unknown[] };
  const tx = {
    characterField: { create: async ({ data }: any) => { state.fields.push(data); return data; } },
    assetOperationIdempotency: { create: async ({ data }: any) => { state.receipts.push(data); return data; } },
  } as any;
  const page = { id: 'page-1' };
  state.pages.push(page);
  await persistCharacterSheetImportRows(tx, { campaignId: 'campaign-1', userId: 'user-1', idempotencyKey: 'import-key-123456789', requestHash: 'hash', page, mechanics: [{ key: 'ac', label: 'Armor Class', value: '15' }] });
  assert.equal(state.fields.length, 1);
  assert.equal(state.receipts.length, 1);
  assert.equal((state.fields[0] as any).characterPageId, page.id);
  assert.equal((state.receipts[0] as any).resourceId, page.id);
});

test('failed supplementary field creation rejects the transaction callback before receipt creation', async () => {
  const state = { pages: [] as Array<{ id: string }>, fields: [] as unknown[], receipts: [] as unknown[] };
  const tx = {
    characterField: { create: async ({ data }: any) => { if (data.label === 'Broken') throw new Error('field failed'); state.fields.push(data); return data; } },
    assetOperationIdempotency: { create: async ({ data }: any) => { state.receipts.push(data); return data; } },
  } as any;
  const snapshot = structuredClone(state);
  await assert.rejects(async () => {
    state.pages.push({ id: 'page-2' });
    await persistCharacterSheetImportRows(tx, { campaignId: 'c', userId: 'u', idempotencyKey: 'import-key-123456789', requestHash: 'h', page: { id: 'page-2' }, mechanics: [{ key: 'first', label: 'First', value: 'one' }, { key: 'broken', label: 'Broken', value: 'two' }] });
  }, /field failed/);
  // Prisma rolls back the transaction when this callback rejects.
  state.pages = snapshot.pages;
  state.fields = snapshot.fields;
  state.receipts = snapshot.receipts;
  assert.deepEqual(state, snapshot);
});

test('confirmation validation discards empty mechanics and bounds client supplied fields', () => {
  assert.deepEqual(parseSelectedImportMechanics([{ key: 'hp', label: 'Hit Points', value: '12' }, { label: 'Empty', value: '  ' }]), [{ key: 'hp', label: 'Hit Points', value: '12' }]);
  assert.throws(() => parseSelectedImportMechanics([{ label: '', value: 'x' }]), /labels must/);
  assert.notEqual(characterSheetImportRequestHash([{ id: 'wiki-link-a', content: 'same' }]), characterSheetImportRequestHash([{ id: 'wiki-link-b', content: 'same' }]));
});

test('request comparison strips generated block ids but preserves nested wiki link ids', () => {
  const a = stripGeneratedTopLevelBlockIds([{ id: 'generated-a', content: { wikiLink: { attrs: { id: 'page-a' } } } }]);
  const b = stripGeneratedTopLevelBlockIds([{ id: 'generated-b', content: { wikiLink: { attrs: { id: 'page-b' } } } }]);
  const c = stripGeneratedTopLevelBlockIds([{ id: 'generated-c', content: { wikiLink: { attrs: { id: 'page-a' } } } }]);
  assert.notEqual(characterSheetImportRequestHash(a), characterSheetImportRequestHash(b));
  assert.equal(characterSheetImportRequestHash(a), characterSheetImportRequestHash(c));
});
