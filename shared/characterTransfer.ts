/** Transient, system-neutral shape used while moving character information to a sheet. */
export interface CharacterTransferField {
  key: string;
  label: string;
  value: string;
}

export interface CharacterTransfer {
  identity: {
    name: string;
    title?: string;
    profession?: string;
    ancestry?: string;
    background?: string;
  };
  narrative: {
    description?: string;
    appearance?: string;
    backstory?: string;
    sections: Array<{ title: string; content: string }>;
  };
  artwork?: { mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array };
  customFields: CharacterTransferField[];
  /** Recognized but not automatically persisted mechanics from an imported sheet. */
  mechanics?: CharacterTransferField[];
}

export interface CharacterSheetTemplateDefinition {
  id: string;
  systemId: string;
  version: string;
  title: string;
  fieldIds: Readonly<Record<string, string>>;
}

export interface CharacterSheetSystemAdapter {
  systemId: string;
  templates: readonly CharacterSheetTemplateDefinition[];
  map(transfer: CharacterTransfer, template: CharacterSheetTemplateDefinition): {
    values: Readonly<Record<string, string>>;
    warnings: string[];
  };
}

export interface CharacterSheetImportAdapter {
  systemId: string;
  supportedTemplateIds: readonly string[];
  mapFields(fields: readonly { id: string; value: string }[]): {
    transfer: CharacterTransfer;
    detectedTemplateId: string | null;
    detectedSystemId: string | null;
    extractedFields: Array<CharacterTransferField & { sourceFieldId: string; group: 'identity' | 'narrative' | 'mechanics' | 'unmapped' }>;
    unmappedFields: CharacterTransferField[];
    warnings: string[];
  };
}
