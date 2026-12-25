import { PDFDocument } from 'pdf-lib';
import type { CharacterSheetTemplateDefinition, CharacterTransfer, CharacterTransferField } from '../../../../shared/characterTransfer.js';
import { dnd5eImportAdapter } from './dnd5eAdapter.js';
import { esianaDnd5eTemplate } from '../characterSheetExport/templates.js';
import { extractPositionedPdfText, mapExplicitPdfText } from './pdfTextAdapter.js';

export interface ExtractedPdfField extends CharacterTransferField {
  sourceFieldId: string;
  group: 'identity' | 'narrative' | 'mechanics' | 'unmapped';
}

export interface CharacterSheetPdfPreview {
  transfer: CharacterTransfer;
  detectedSystem: string | null;
  detectedTemplate: string | null;
  extractedFields: ExtractedPdfField[];
  unmappedFields: ExtractedPdfField[];
  warnings: string[];
  pageCount: number;
  fillable: boolean;
}

export class CharacterSheetPdfError extends Error {
  constructor(message: string, readonly code: 'INVALID_PDF' | 'ENCRYPTED_PDF' | 'LIMIT_EXCEEDED' | 'BUSY') {
    super(message);
    this.name = 'CharacterSheetPdfError';
  }
}

function readFieldValue(field: any): { value: string; error?: string } {
  try {
    if (typeof field.getText === 'function') return { value: String(field.getText() ?? '').trim() };
    if (typeof field.isChecked === 'function') return { value: field.isChecked() ? 'Yes' : '' };
    if (typeof field.getSelected === 'function') {
      const selected = field.getSelected();
      return { value: (Array.isArray(selected) ? selected : [selected]).filter(Boolean).join(', ') };
    }
    return { value: '' };
  } catch (error) { return { value: '', error: error instanceof Error ? error.message : 'Unreadable field' }; }
}

export async function readCharacterSheetPdf(bytes: Uint8Array, filename = 'character-sheet.pdf'): Promise<CharacterSheetPdfPreview> {
  if (bytes.byteLength < 8) throw new CharacterSheetPdfError('The uploaded file is not a PDF document.', 'INVALID_PDF');
  if (bytes.byteLength > 32 * 1024 * 1024) throw new CharacterSheetPdfError('PDFs larger than 32 MB are not supported.', 'LIMIT_EXCEEDED');
  if (Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') throw new CharacterSheetPdfError('The uploaded file is not a PDF document.', 'INVALID_PDF');
  const rawPdf = Buffer.from(bytes).toString('latin1');
  const lastTrailer = rawPdf.lastIndexOf('trailer');
  if (lastTrailer >= 0 && /\/Encrypt\s+(?:\d+\s+\d+\s+R|<<)/.test(rawPdf.slice(lastTrailer))) {
    throw new CharacterSheetPdfError('Password protected PDFs are not supported.', 'ENCRYPTED_PDF');
  }
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/encrypt|password/i.test(message)) throw new CharacterSheetPdfError('Password protected PDFs are not supported.', 'ENCRYPTED_PDF');
    throw new CharacterSheetPdfError('The PDF is malformed or unsupported.', 'INVALID_PDF');
  }
  if (pdf.getPageCount() > 50) throw new CharacterSheetPdfError('PDFs over 50 pages are not supported for character import.', 'LIMIT_EXCEEDED');
  let fields: any[] = [];
  try { fields = pdf.getForm().getFields(); } catch { /* Flattened documents can lack AcroForm. */ }
  const warnings: string[] = [];
  let flattenedFields: ReturnType<typeof mapExplicitPdfText> = [];
  if (!fields.length) {
    try { flattenedFields = mapExplicitPdfText(await extractPositionedPdfText(bytes)); }
    catch { warnings.push('Ordinary PDF text could not be extracted safely from this document.'); }
    if (!flattenedFields.length) warnings.push('No fillable fields or explicit supported “Label: value” text runs were found. Enter character information manually or use a fillable sheet.');
    else warnings.push('Flattened PDF values were mapped only when an explicit supported label and value appeared together. Review every extracted value.');
  }
  const values: Array<{ id: string; value: string }> = [];
  const fieldWarnings: string[] = [];
  for (const field of fields) {
    let sourceFieldId = '<unknown field>';
    try { sourceFieldId = field.getName(); } catch { fieldWarnings.push('A PDF field could not be identified or read.'); continue; }
    const result = readFieldValue(field);
    if (result.error) { fieldWarnings.push(`PDF field “${sourceFieldId}” could not be read.`); continue; }
    values.push({ id: sourceFieldId, value: result.value });
  }
  const mapped = fields.length ? dnd5eImportAdapter.mapFields(values) : dnd5eImportAdapter.mapFields(flattenedFields.map((field) => ({ id: field.label, value: field.value })));
  warnings.push(...fieldWarnings, ...mapped.warnings);
  if (filename && /dnd|5e|pathfinder/i.test(filename) && !mapped.detectedTemplateId) warnings.push('The file name suggests a character sheet, but no supported fillable field template was identified.');
  return {
    transfer: mapped.transfer, detectedSystem: mapped.detectedSystemId, detectedTemplate: mapped.detectedTemplateId,
    extractedFields: mapped.extractedFields, unmappedFields: mapped.extractedFields.filter((field) => field.group === 'unmapped'),
    warnings, pageCount: pdf.getPageCount(), fillable: fields.length > 0,
  };
}

export function getImportTemplateDefinition(templateId: string): CharacterSheetTemplateDefinition | null {
  if (templateId === esianaDnd5eTemplate.id) return esianaDnd5eTemplate;
  if (templateId === 'dnd5e-2014-three-page-fillable') return { id: templateId, systemId: 'dnd5e', version: 'layout-1', title: 'Three-page D&D 5e fillable sheet layout', fieldIds: {} };
  if (templateId === 'dnd5e-fillable-unknown') return { id: 'dnd5e-fillable-unknown', systemId: 'dnd5e', version: 'user-provided', title: 'Other fillable D&D 5e sheet', fieldIds: {} };
  return null;
}
