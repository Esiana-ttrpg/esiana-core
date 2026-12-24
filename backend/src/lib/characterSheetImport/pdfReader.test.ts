import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createOriginalDnd5eTemplate, dnd5eReferenceAdapter, esianaDnd5eTemplate, populateCharacterSheet } from '../characterSheetExport/templates.js';
import { CharacterSheetPdfError, readCharacterSheetPdf } from './pdfReader.js';

async function conventionalFillableSheet(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const form = pdf.getForm();
  for (const fieldName of ['CharacterName', 'ClassLevel', 'Race', 'Background', 'Backstory', 'Strength', 'Inventory', 'UnknownCampaignField']) {
    const field = form.createTextField(fieldName);
    field.addToPage(page, { x: 30, y: 700 - form.getFields().length * 30, width: 250, height: 20 });
  }
  form.getTextField('CharacterName').setText('Mara Thorne');
  form.getTextField('ClassLevel').setText('Ranger 4');
  form.getTextField('Race').setText('Half-elf');
  form.getTextField('Background').setText('Outlander');
  form.getTextField('Backstory').setText('Raised beside the northern pass.');
  form.getTextField('Strength').setText('12');
  form.getTextField('Inventory').setText('Longbow');
  form.getTextField('UnknownCampaignField').setText('Moonlit');
  return pdf.save();
}

test('round-trips the original Esiana template through export and import', async () => {
  const exported = await populateCharacterSheet(await createOriginalDnd5eTemplate(), {
    identity: { name: 'Elara Ashwood', title: 'Wayfinder', profession: 'Ranger' },
    narrative: { description: 'Keeps careful maps.', backstory: 'Grew up on the road.', sections: [] }, customFields: [],
  }, dnd5eReferenceAdapter, esianaDnd5eTemplate);
  const preview = await readCharacterSheetPdf(exported.bytes, 'elara.pdf');
  assert.equal(preview.transfer.identity.name, 'Elara Ashwood');
  assert.equal(preview.transfer.identity.title, 'Wayfinder');
  assert.equal(preview.transfer.identity.profession, 'Ranger');
  assert.equal(preview.transfer.narrative.description, 'Keeps careful maps.');
  assert.equal(preview.transfer.narrative.backstory, 'Grew up on the road.');
  assert.equal(preview.detectedTemplate, esianaDnd5eTemplate.id);
});

test('reads a user supplied conventional D&D 5e fillable form by named fields', async () => {
  const preview = await readCharacterSheetPdf(await conventionalFillableSheet(), 'common-5e-sheet.pdf');
  assert.equal(preview.detectedSystem, 'dnd5e');
  assert.equal(preview.detectedTemplate, 'dnd5e-fillable-unknown');
  assert.equal(preview.transfer.identity.name, 'Mara Thorne');
  assert.equal(preview.transfer.identity.profession, 'Ranger 4');
  assert.equal(preview.transfer.identity.ancestry, 'Half-elf');
  assert.equal(preview.transfer.identity.background, 'Outlander');
  assert.equal(preview.transfer.narrative.backstory, 'Raised beside the northern pass.');
  assert.deepEqual(preview.transfer.mechanics?.map((field) => field.label), ['Strength', 'Inventory']);
  assert.deepEqual(preview.unmappedFields.map((field) => field.label), ['UnknownCampaignField']);
});

test('partially populated and unknown fillable fields are preserved without inventing values', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const name = pdf.getForm().createTextField('CharacterName');
  name.addToPage(page, { x: 10, y: 700, width: 250, height: 20 });
  const preview = await readCharacterSheetPdf(await pdf.save());
  assert.equal(preview.transfer.identity.name, '');
  assert.equal(preview.transfer.identity.profession, undefined);
  assert.equal(preview.transfer.mechanics?.length, 0);
  assert.equal(preview.detectedTemplate, 'dnd5e-fillable-unknown');
});

test('rejects malformed, oversized, and non-PDF documents before extraction', async () => {
  await assert.rejects(readCharacterSheetPdf(new Uint8Array(Buffer.from('not a pdf'))), (error) => error instanceof CharacterSheetPdfError && error.code === 'INVALID_PDF');
  await assert.rejects(readCharacterSheetPdf(new Uint8Array(Buffer.from('%PDF-this is malformed'))), (error) => error instanceof CharacterSheetPdfError && error.code === 'INVALID_PDF');
  await assert.rejects(readCharacterSheetPdf(new Uint8Array(Buffer.from('%PDF-1.7\ntrailer << /Encrypt 2 0 R >>'))), (error) => error instanceof CharacterSheetPdfError && error.code === 'ENCRYPTED_PDF');
  await assert.rejects(readCharacterSheetPdf(new Uint8Array(32 * 1024 * 1024 + 1)), (error) => error instanceof CharacterSheetPdfError && error.code === 'LIMIT_EXCEEDED');
});

test('non-fillable documents produce a clear limitation warning and no writes', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([612, 792]);
  const before = pdf.getPageCount();
  const preview = await readCharacterSheetPdf(await pdf.save());
  assert.equal(preview.fillable, false);
  assert.equal(preview.pageCount, before);
  assert.equal(preview.extractedFields.length, 0);
  assert.ok(preview.warnings.some((warning) => warning.includes('Flattened text extraction')));
});
