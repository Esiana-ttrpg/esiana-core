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
  };
  narrative: {
    description?: string;
    backstory?: string;
    sections: Array<{ title: string; content: string }>;
  };
  artwork?: { mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array };
  customFields: CharacterTransferField[];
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
