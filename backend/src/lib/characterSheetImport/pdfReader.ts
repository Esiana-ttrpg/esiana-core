import { PDFDocument } from 'pdf-lib';
import type { CharacterSheetTemplateDefinition, CharacterTransfer, CharacterTransferField } from '../../../../shared/characterTransfer.js';
import { dnd5eImportAdapter } from './dnd5eAdapter.js';
import { esianaDnd5eTemplate } from '../characterSheetExport/templates.js';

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
  constructor(message: string, readonly code: 'INVALID_PDF' | 'ENCRYPTED_PDF' | 'LIMIT_EXCEEDED') {
    super(message);
    this.name = 'CharacterSheetPdfError';
  }
}

function readFieldValue(field: any): string {
  try {
    if (typeof field.getText === 'function') return String(field.getText() ?? '').trim();
    if (typeof field.isChecked === 'function') return field.isChecked() ? 'Yes' : '';
    if (typeof field.getSelected === 'function') {
      const selected = field.getSelected();
      return (Array.isArray(selected) ? selected : [selected]).filter(Boolean).join(', ');
    }
  } catch { /* Malformed individual fields are reported by the caller. */ }
  return '';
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
  if (!fields.length) warnings.push('No fillable PDF fields were found. Flattened text extraction is not available yet; enter character information manually or use a fillable sheet.');
  const values: Array<{ id: string; value: string }> = [];
  for (const field of fields) {
    const sourceFieldId = field.getName();
    const value = readFieldValue(field);
    values.push({ id: sourceFieldId, value });
  }
  const mapped = dnd5eImportAdapter.mapFields(values);
  warnings.push(...mapped.warnings);
  if (filename && /dnd|5e|pathfinder/i.test(filename) && !mapped.detectedTemplateId) warnings.push('The file name suggests a character sheet, but no supported fillable field template was identified.');
  return {
    transfer: mapped.transfer, detectedSystem: mapped.detectedSystemId, detectedTemplate: mapped.detectedTemplateId,
    extractedFields: mapped.extractedFields, unmappedFields: mapped.extractedFields.filter((field) => field.group === 'unmapped'),
    warnings, pageCount: pdf.getPageCount(), fillable: fields.length > 0,
  };
}

export function getImportTemplateDefinition(templateId: string): CharacterSheetTemplateDefinition | null {
  if (templateId === esianaDnd5eTemplate.id) return esianaDnd5eTemplate;
  if (templateId === 'dnd5e-fillable-unknown') return { id: 'dnd5e-fillable-unknown', systemId: 'dnd5e', version: 'user-provided', title: 'Other fillable D&D 5e sheet', fieldIds: {} };
  return null;
}
