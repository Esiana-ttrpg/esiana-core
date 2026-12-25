import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, PDFTextField } from 'pdf-lib';
import { createOriginalDnd5eTemplate, dnd5eReferenceAdapter, esianaDnd5eTemplate, populateCharacterSheet } from '../characterSheetExport/templates.js';
import { CharacterSheetPdfError, readCharacterSheetPdf } from './pdfReader.js';
import { readCharacterSheetPdf as readCharacterSheetPdfCore } from './pdfReaderCore.js';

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

test('maps a generated fixture matching the supplied three-page D&D 5e fillable layout', async () => {
  const pdf = await PDFDocument.create();
  const pages = [pdf.addPage([612, 792]), pdf.addPage([612, 792]), pdf.addPage([612, 792])];
  const form = pdf.getForm();
  const fields = [
    ['CharacterName', 'Liora Vale', 0], ['ClassLevel', 'Bard 4', 0], ['Race ', 'Human', 0], ['Background', 'Sage', 0],
    ['Backstory', 'She collected songs from old libraries.', 0], ['Age', '28', 0], ['Height', '5 ft 7 in', 0], ['Eyes', 'Green', 0],
    ['Features and Traits', 'College of Lore', 0], ['Spells 1014', 'Dissonant Whispers', 2],
  ] as const;
  for (const [name, value, pageIndex] of fields) {
    const field = form.createTextField(name);
    field.setText(value);
    field.addToPage(pages[pageIndex]!, { x: 30, y: 700 - form.getFields().length * 10, width: 200, height: 12 });
  }
  const preview = await readCharacterSheetPdf(await pdf.save(), 'generated-common-layout.pdf');
  assert.equal(preview.pageCount, 3);
  assert.equal(preview.detectedTemplate, 'dnd5e-2014-three-page-fillable');
  assert.equal(preview.transfer.identity.name, 'Liora Vale');
  assert.equal(preview.transfer.identity.profession, 'Bard 4');
  assert.equal(preview.transfer.identity.ancestry, 'Human');
  assert.equal(preview.transfer.identity.background, 'Sage');
  assert.equal(preview.transfer.narrative.backstory, 'She collected songs from old libraries.');
  assert.match(preview.transfer.narrative.appearance ?? '', /Age: 28/);
  assert.match(preview.transfer.narrative.appearance ?? '', /Height: 5 ft 7 in/);
  assert.match(preview.transfer.narrative.appearance ?? '', /Eyes: Green/);
  assert.ok(!preview.warnings.some((warning) => warning.includes('conflicting alias')));
  assert.ok(!preview.unmappedFields.some((field) => ['28', '5 ft 7 in', 'Green'].includes(field.value)));
  assert.deepEqual(preview.transfer.mechanics?.map((field) => field.label), ['Features and Traits', 'Spells 1014']);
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

test('distinct repeated aliases remain unmapped while equal aliases are deduplicated', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const fields = [['Name', 'Mara'], ['CharacterName', 'Different Mara'], ['CharacterName2', 'Mara']] as const;
  for (const [name, value] of fields) {
    const field = pdf.getForm().createTextField(name);
    field.setText(value);
    field.addToPage(page, { x: 20, y: 700 - pdf.getForm().getFields().length * 24, width: 200, height: 18 });
  }
  const preview = await readCharacterSheetPdf(await pdf.save());
  assert.equal(preview.transfer.identity.name, 'Mara');
  assert.deepEqual(preview.unmappedFields.map((field) => field.value), ['Different Mara']);
  assert.ok(preview.warnings.some((warning) => warning.includes('conflicting alias')));
});

test('an unreadable named field becomes a field-specific warning without losing other values', async () => {
  const bytes = await conventionalFillableSheet();
  const originalGetText = PDFTextField.prototype.getText;
  (PDFTextField.prototype as any).getText = function () {
    if (this.getName() === 'CharacterName') throw new Error('broken appearance stream');
    return originalGetText.call(this);
  };
  try {
    const preview = await readCharacterSheetPdfCore(bytes, 'partially-unreadable.pdf');
    assert.equal(preview.transfer.identity.name, '');
    assert.equal(preview.transfer.identity.profession, 'Ranger 4');
    assert.ok(preview.warnings.some((warning) => warning.includes('CharacterName') && warning.includes('could not be read')));
  } finally {
    PDFTextField.prototype.getText = originalGetText;
  }
});

test('extracts conservative identity and narrative values from flattened digital PDF text', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  page.drawText('Character Name: Liora Vale', { x: 40, y: 740 });
  page.drawText('Class & Level: Bard 3', { x: 40, y: 710 });
  page.drawText('Ancestry: Human', { x: 40, y: 680 });
  page.drawText('Backstory: Learned songs from her grandmother.', { x: 40, y: 650 });
  page.drawText('A nearby unlabeled phrase should not be guessed.', { x: 40, y: 620 });
  const preview = await readCharacterSheetPdf(await pdf.save(), 'flattened.pdf');
  assert.equal(preview.fillable, false);
  assert.equal(preview.transfer.identity.name, 'Liora Vale');
  assert.equal(preview.transfer.identity.profession, 'Bard 3');
  assert.equal(preview.transfer.identity.ancestry, 'Human');
  assert.equal(preview.transfer.narrative.backstory, 'Learned songs from her grandmother.');
  assert.equal(preview.extractedFields.length, 4);
  assert.ok(preview.warnings.some((warning) => warning.includes('Review every extracted value')));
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
  assert.ok(preview.warnings.some((warning) => warning.includes('No fillable fields')));
});
