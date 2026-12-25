import type { CharacterSheetImportAdapter, CharacterTransferField } from '../../../../shared/characterTransfer.js';
import { esianaDnd5eTemplate } from '../characterSheetExport/templates.js';

export const dnd5eImportAdapter: CharacterSheetImportAdapter = {
  systemId: 'dnd5e',
  supportedTemplateIds: [esianaDnd5eTemplate.id, 'dnd5e-2014-three-page-fillable', 'dnd5e-fillable-unknown'],
  mapFields(fields) {
    const aliases: Record<string, string[]> = {
      name: ['name', 'charactername', 'charactername2', 'charname', 'pcname'],
      title: ['title', 'charactertitle'],
      profession: ['class', 'classlevel', 'characterclass', 'profession'],
      ancestry: ['race', 'ancestry', 'species', 'raceancestry'],
      background: ['background', 'characterbackground'],
      description: ['description', 'characterdescription', 'summary'],
      appearance: ['appearance', 'physicaldescription', 'featuresappearance', 'age', 'height', 'weight', 'eyes', 'skin', 'hair'],
      backstory: ['backstory', 'characterbackstory', 'history', 'characterhistory', 'personalhistory'],
    };
    const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const semantic = (id: string) => Object.entries(aliases).find(([, names]) => names.includes(normalize(id)))?.[0] as keyof typeof aliases | undefined;
    const mechanicsPattern = /(?:ability|strength|dexterity|constitution|intelligence|wisdom|charisma|armorclass|\bac\b|hitpoints|\bhp\b|speed|initiative|proficiency|savingthrow|skill|inventory|equipment|weapon|spell|feature|feat|resource|level|experience|\bcp\b|\bsp\b|\bep\b|\bgp\b|\bpp\b)/i;
    const mappedAll = fields.map((field) => {
      const key = semantic(field.id);
      const group: 'identity' | 'narrative' | 'mechanics' | 'unmapped' = key
        ? (['name', 'title', 'profession', 'ancestry', 'background'].includes(key) ? 'identity' : 'narrative')
        : mechanicsPattern.test(field.id) ? 'mechanics' : 'unmapped';
      return { ...field, key: key ?? (normalize(field.id) || field.id), label: field.id, group };
    });
    const mapped = mappedAll.filter((field) => field.value.trim());
    const selected = new Map<keyof typeof aliases, string>();
    const conflicts = new Set<typeof mapped[number]>();
    for (const key of Object.keys(aliases) as Array<keyof typeof aliases>) {
      if (key === 'appearance') continue;
      const candidates = mapped.filter((field) => semantic(field.id) === key);
      if (candidates.length) {
        selected.set(key, candidates[0].value);
        const distinct = new Set(candidates.map((field) => field.value.trim()));
        if (distinct.size > 1) candidates.slice(1).filter((field) => field.value.trim() !== candidates[0].value.trim()).forEach((field) => conflicts.add(field));
      }
    }
    const get = (key: keyof typeof aliases) => selected.get(key);
    const unmappedFields: CharacterTransferField[] = mapped.filter((field) => field.group === 'unmapped' || conflicts.has(field)).map(({ key, label, value }) => ({ key, label, value }));
    const mechanics: CharacterTransferField[] = mapped.filter((field) => field.group === 'mechanics').map(({ key, label, value }) => ({ key, label, value }));
    const normalizedIds = fields.map((field) => normalize(field.id));
    const esiana = ['character_name', 'character_class', 'character_description'].every((name) => normalizedIds.includes(normalize(name)));
    const hasFeatureField = normalizedIds.some((name) => ['featuresandtraits', 'feattraits'].includes(name));
    const commonDnd2014 = ['charactername', 'classlevel', 'background'].every((name) => normalizedIds.includes(normalize(name))) && hasFeatureField && normalizedIds.some((name) => normalize(name).startsWith('spells'));
    const hasDnd5eMarkers = normalizedIds.some((name) => ['classlevel', 'race', 'armorclass', 'hitpoints', 'strength', 'dexterity', 'characterclass'].includes(name));
    const warnings: string[] = [];
    if (unmappedFields.length) warnings.push(`${unmappedFields.length} filled field(s) could not be mapped automatically and are shown for review.`);
    if (conflicts.size) warnings.push(`${conflicts.size} conflicting alias value(s) are preserved as unmapped fields for review.`);
    return {
      transfer: {
        identity: { name: get('name') ?? '', title: get('title'), profession: get('profession'), ancestry: get('ancestry'), background: get('background') },
        narrative: {
          description: get('description'),
          appearance: mapped.filter((field) => semantic(field.id) === 'appearance').map((field) => `${field.label.trim()}: ${field.value}`).join('\n') || undefined,
          backstory: get('backstory'), sections: [],
        },
        customFields: unmappedFields,
        mechanics,
      },
      detectedTemplateId: esiana ? esianaDnd5eTemplate.id : commonDnd2014 ? 'dnd5e-2014-three-page-fillable' : fields.length ? 'dnd5e-fillable-unknown' : null,
      detectedSystemId: hasDnd5eMarkers || esiana ? 'dnd5e' : null,
      extractedFields: mapped.map(({ id, key, label, value, group }) => ({ key, label, value, sourceFieldId: id, group: conflicts.has(mappedAll.find((entry) => entry.id === id)!) ? 'unmapped' : group })),
      unmappedFields,
      warnings,
    };
  },
};
