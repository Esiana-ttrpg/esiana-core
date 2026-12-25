import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import type { CharacterSheetSystemAdapter, CharacterTransfer } from '../../../../shared/characterTransfer.js';
import { evaluateAssetAccess } from '../assetAccess.js';
import { AssetTypes, CampaignMemberRoles } from '../../types/domain.js';
import { createOriginalDnd5eTemplate, dnd5eReferenceAdapter, esianaDnd5eTemplate, populateCharacterSheet } from './templates.js';

const minimal: CharacterTransfer = { identity: { name: 'Neris' }, narrative: { sections: [] }, customFields: [] };

test('minimal character export leaves unavailable values blank and preserves editable PDF fields', async () => {
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), minimal, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const pdf = await PDFDocument.load(result.bytes);
  const form = pdf.getForm();
  assert.equal(form.getTextField('character_name').getText(), 'Neris');
  assert.equal(form.getTextField('character_title').getText(), undefined);
  assert.equal(form.getTextField('character_description').getText(), undefined);
  assert.equal(form.getFields().length, 5);
  assert.deepEqual(result.warnings, []);
});

test('Unicode Latin text survives export and portrait frame stays clear of editable fields', async () => {
  const transfer: CharacterTransfer = { ...minimal, identity: { name: 'Zoë Élodie', title: 'Café keeper', profession: 'Résumé guide' }, narrative: { description: 'A naïve cartographer.', sections: [] } };
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const pdf = await PDFDocument.load(result.bytes);
  const form = pdf.getForm();
  assert.equal(form.getTextField('character_name').getText(), 'Zoë Élodie');
  assert.equal(form.getTextField('character_title').getText(), 'Café keeper');
  const profession = form.getTextField('character_class').acroField.getWidgets()[0]!.getRectangle();
  const description = form.getTextField('character_description').acroField.getWidgets()[0]!.getRectangle();
  const portrait = { x: 405, y: 650, width: 130, height: 125 };
  const overlaps = (rect: { x: number; y: number; width: number; height: number }) => portrait.x < rect.x + rect.width && portrait.x + portrait.width > rect.x && portrait.y < rect.y + rect.height && portrait.y + portrait.height > rect.y;
  assert.equal(overlaps(profession), false);
  assert.equal(overlaps(description), false);
});

test('export warns when text contains glyphs outside the bundled font subset', async () => {
  const transfer: CharacterTransfer = { ...minimal, identity: { name: '漢 Character' } };
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const pdf = await PDFDocument.load(result.bytes);
  assert.equal(pdf.getForm().getTextField('character_name').getText(), '? Character');
  assert.ok(result.warnings.some((warning) => warning.includes('font subset')));
});

test('artwork permission gate allows party portraits and excludes DM only portraits for participants', () => {
  const asset = { id: 'portrait', url: '/uploads/p.png', displayUrl: null, thumbnailUrl: null, type: AssetTypes.GENERIC, visibility: 'Party', campaignId: 'c1', expiresAt: null, campaign: { discoverability: 'private', campaignOwnerUserId: 'owner' } };
  assert.equal(evaluateAssetAccess(asset, CampaignMemberRoles.PARTICIPANT, 'full', 'member').ok, true);
  const restricted = evaluateAssetAccess({ ...asset, visibility: 'DM_Only' }, CampaignMemberRoles.PARTICIPANT, 'full', 'member');
  assert.equal(restricted.ok, false);
});

test('custom fields are optional and unsupported narrative values are reported', async () => {
  const transfer: CharacterTransfer = { ...minimal, narrative: { description: 'D'.repeat(501), sections: [{ title: 'Journal', content: 'Keeps a field journal.' }] }, customFields: [{ key: 'origin', label: 'Origin', value: 'Asterfall' }] };
  const mapped = dnd5eReferenceAdapter.map(transfer, esianaDnd5eTemplate);
  assert.equal(Object.values(mapped.values).includes('Asterfall'), false);
  assert.ok(mapped.warnings.some((warning) => warning.includes('narrative section')));
  assert.ok(mapped.warnings.some((warning) => warning.includes('Description may exceed')));
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const pdf = await PDFDocument.load(result.bytes);
  assert.equal(pdf.getPages().length, 2);
  assert.ok(result.warnings.some((warning) => warning.includes('narrative section')));
});

test('supplementary placeholders do not produce truncation warnings and punctuation is supported', async () => {
  const transfer: CharacterTransfer = { ...minimal, customFields: [
    { key: 'blank', label: 'Empty “origin”', value: '' },
    { key: 'long', label: 'Notes', value: 'x'.repeat(421) },
    { key: 'punctuation', label: 'Quote', value: '· … —' },
  ] };
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  assert.equal(result.warnings.filter((warning) => warning.includes('was shortened')).length, 1);
  assert.ok(!result.warnings.some((warning) => warning.includes('outside the bundled Latin font subset')));
});

test('output is a valid PDF and an accessible portrait is embedded', async () => {
  // A tiny valid PNG fixture, independent of external files.
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/S5sAAAAASUVORK5CYII=', 'base64'));
  const transfer = { ...minimal, artwork: { mimeType: 'image/png' as const, bytes: png } };
  const result = await populateCharacterSheet(await createOriginalDnd5eTemplate(), transfer, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const pdf = await PDFDocument.load(result.bytes);
  assert.equal(pdf.getPages().length, 1);
  assert.ok(result.bytes.length > 1000);
  assert.deepEqual(result.warnings, []);
});

test('shared transfer contract accepts an independent system adapter', () => {
  const adapter: CharacterSheetSystemAdapter = { systemId: 'fictional-system', templates: [{ id: 'fictional-v1', systemId: 'fictional-system', version: '1', title: 'Fictional', fieldIds: { name: 'person' } }], map: (transfer, template) => ({ values: { [template.fieldIds.name]: transfer.identity.name }, warnings: [] }) };
  assert.deepEqual(adapter.map(minimal, adapter.templates[0]!).values, { person: 'Neris' });
});
