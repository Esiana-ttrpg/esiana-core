import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CharacterSheetTemplateDefinition, CharacterSheetSystemAdapter, CharacterTransfer } from '../../../../shared/characterTransfer.js';

export const esianaDnd5eTemplate: CharacterSheetTemplateDefinition = {
  id: 'esiana-dnd5e-narrative', systemId: 'dnd5e', version: '1.0.0',
  title: 'Esiana D&D 5e Narrative Sheet (original)',
  fieldIds: { name: 'character_name', title: 'character_title', profession: 'character_class', description: 'character_description', backstory: 'character_backstory' },
};

export const dnd5eReferenceAdapter: CharacterSheetSystemAdapter = {
  systemId: 'dnd5e', templates: [esianaDnd5eTemplate],
  map(transfer: CharacterTransfer, template) {
    const f = template.fieldIds;
    return {
      values: {
        [f.name]: transfer.identity.name,
        ...(f.title && transfer.identity.title ? { [f.title]: transfer.identity.title } : {}),
        ...(f.profession && transfer.identity.profession ? { [f.profession]: transfer.identity.profession } : {}),
        ...(f.description && transfer.narrative.description ? { [f.description]: transfer.narrative.description } : {}),
        ...(f.backstory && transfer.narrative.backstory ? { [f.backstory]: transfer.narrative.backstory } : {}),
      },
      warnings: [
        ...(transfer.narrative.sections.length ? [`${transfer.narrative.sections.length} narrative section(s) are not mapped by this template.`] : []),
        ...(transfer.narrative.description && transfer.narrative.description.length > 500 ? ['Description may exceed the template field capacity.'] : []),
        ...(transfer.narrative.backstory && transfer.narrative.backstory.length > 1200 ? ['Backstory may exceed the template field capacity.'] : []),
      ],
    };
  },
};

export async function createOriginalDnd5eTemplate(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fontBytes = readFileSync(fileURLToPath(import.meta.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff')));
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const page = pdf.addPage([612, 792]);
  page.drawText('ESIANA  |  CHARACTER STORY', { x: 42, y: 750, size: 18, font, color: rgb(0.16, 0.2, 0.25) });
  page.drawText('Original narrative template Â· D&D 5e reference adapter Â· version 1.0.0', { x: 42, y: 730, size: 8, font, color: rgb(0.35, 0.38, 0.42) });
  const form = pdf.getForm();
  const fields = [
    ['character_name', 'Character name', 42, 670, 340, 32],
    ['character_title', 'Title', 42, 620, 250, 28],
    ['character_class', 'Class / profession', 310, 620, 250, 28],
    ['character_description', 'Description', 42, 490, 520, 100],
    ['character_backstory', 'Backstory', 42, 300, 520, 150],
  ] as const;
  for (const [name, label, x, y, width, height] of fields) {
    page.drawText(label, { x, y: y + height + 7, size: 9, font, color: rgb(0.25, 0.28, 0.32) });
    const field = form.createTextField(name);
    field.enableMultiline();
    field.addToPage(page, { x, y, width, height, borderWidth: 0.7, borderColor: rgb(0.72, 0.74, 0.76) });
    field.setFontSize(name === 'character_name' ? 14 : 10);
  }
  page.drawText('Portrait', { x: 405, y: 782, size: 8, font, color: rgb(0.25, 0.28, 0.32) });
  page.drawRectangle({ x: 405, y: 650, width: 130, height: 125, borderWidth: 0.7, borderColor: rgb(0.72, 0.74, 0.76) });
  form.updateFieldAppearances(font);
  return pdf.save();
}

export async function populateCharacterSheet(templateBytes: Uint8Array, transfer: CharacterTransfer, adapter: CharacterSheetSystemAdapter, template: CharacterSheetTemplateDefinition) {
  const pdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const fontBytes = readFileSync(fileURLToPath(import.meta.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff')));
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const fontCharacterSet = new Set<number>(fontkit.create(fontBytes).characterSet);
  const mapped = adapter.map(transfer, template);
  const form = pdf.getForm();
  const warnings = [...mapped.warnings];
  const knownFields = new Set(form.getFields().map((field) => field.getName()));
  for (const [fieldId, value] of Object.entries(mapped.values)) {
    if (!knownFields.has(fieldId)) { warnings.push(`Template field â€œ${fieldId}â€ is unavailable.`); continue; }
    try { form.getTextField(fieldId).setText(supportedText(value, fontCharacterSet, warnings, `Template field â€œ${fieldId}â€`)); }
    catch { warnings.push(`Template field â€œ${fieldId}â€ does not accept text.`); }
  }
  if (transfer.artwork) {
    try {
      const image = transfer.artwork.mimeType === 'image/png' ? await pdf.embedPng(transfer.artwork.bytes) : await pdf.embedJpg(transfer.artwork.bytes);
      const firstPage = pdf.getPages()[0];
      const dims = image.scale(Math.min(124 / image.width, 134 / image.height));
      firstPage.drawImage(image, { x: 408 + (124 - dims.width) / 2, y: 653 + (119 - dims.height) / 2, width: dims.width, height: dims.height });
    } catch { warnings.push('Portrait could not be placed because its image format is unsupported.'); }
  }
  if (transfer.customFields.length) {
    const page = pdf.addPage([612, 792]);
    const heading = font;
    page.drawText('SUPPLEMENTARY CHARACTER DETAILS', { x: 42, y: 748, size: 16, font: heading, color: rgb(0.16, 0.2, 0.25) });
    let y = 710;
    for (const field of transfer.customFields) {
      if (y < 48) {
        warnings.push(`${transfer.customFields.length} supplementary field(s) exceeded the available page capacity.`);
        break;
      }
      const label = supportedText(`${field.label}:`, fontCharacterSet, warnings, `Supplementary field â€œ${field.label}â€`);
      const value = field.value.replace(/\s+/g, ' ').trim();
      const shortened = value.length > 420 ? `${value.slice(0, 417)}â€¦` : value;
      const shown = supportedText(shortened || 'â€”', fontCharacterSet, warnings, `Supplementary field â€œ${field.label}â€`);
      if (shown.length !== value.length) warnings.push(`Supplementary field â€œ${field.label}â€ was shortened to fit the export.`);
      page.drawText(label, { x: 42, y, size: 9, font: heading, color: rgb(0.25, 0.28, 0.32), maxWidth: 110 });
      page.drawText(shown, { x: 160, y, size: 9, font, color: rgb(0.18, 0.2, 0.22), maxWidth: 410, lineHeight: 12 });
      y -= Math.max(24, Math.ceil(shown.length / 85) * 12 + 10);
    }
  }
  form.updateFieldAppearances(font);
  return { bytes: await pdf.save(), warnings };
}

function supportedText(value: string, supported: Set<number>, warnings?: string[], context = 'Text'): string {
  let missing = false;
  const result = Array.from(value, (character) => {
    const codePoint = character.codePointAt(0)!;
    if (codePoint === 9 || codePoint === 10 || codePoint === 13 || supported.has(codePoint)) return character;
    missing = true;
    return '?';
  }).join('');
  if (missing) warnings?.push(`${context} contains characters outside the bundled Latin font subset; unsupported characters were replaced.`);
  return result;
}
