import { useRef, useState } from 'react';
import { previewCharacterSheetImport, type CharacterSheetImportPreview } from '@/lib/characterSheetImport';
import type { CharacterTransfer } from '@shared/characterTransfer';

export interface CharacterSheetImportSelection {
  transfer: CharacterTransfer;
  includeIdentity: boolean;
  includeNarrative: boolean;
  includeMechanics: boolean;
  warnings: string[];
}

interface Props {
  campaignHandle: string;
  disabled?: boolean;
  onApply: (selection: CharacterSheetImportSelection) => void;
}

export function CharacterSheetImportReview({ campaignHandle, disabled = false, onApply }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CharacterSheetImportPreview | null>(null);
  const [transfer, setTransfer] = useState<CharacterTransfer | null>(null);
  const [system, setSystem] = useState('dnd5e');
  const [template, setTemplate] = useState('auto');
  const [includeIdentity, setIncludeIdentity] = useState(true);
  const [includeNarrative, setIncludeNarrative] = useState(true);
  const [includeMechanics, setIncludeMechanics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError(null); setPreview(null); setTransfer(null);
    try {
      const result = await previewCharacterSheetImport(campaignHandle, file);
      setPreview(result); setTransfer(structuredClone(result.transfer));
      setSystem(result.detectedSystem ?? 'dnd5e');
      setTemplate(result.detectedTemplate ?? 'dnd5e-fillable-unknown');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not preview this PDF.'); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  function changeIdentity(key: keyof CharacterTransfer['identity'], value: string) {
    setTransfer((current) => current ? { ...current, identity: { ...current.identity, [key]: value } } : current);
  }
  function changeNarrative(key: 'description' | 'appearance' | 'backstory', value: string) {
    setTransfer((current) => current ? { ...current, narrative: { ...current.narrative, [key]: value } } : current);
  }

  return (
    <section className="mt-3 rounded-lg border border-border bg-elevated p-3" aria-label="Character sheet PDF import">
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden" disabled={disabled || busy} onChange={(event) => void chooseFile(event.target.files?.[0])} />
      <button type="button" disabled={disabled || busy} onClick={() => fileRef.current?.click()} className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50">
        {busy ? 'Reading PDF…' : preview ? 'Choose another PDF' : 'Import character sheet PDF'}
      </button>
      {error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}
      {preview && transfer ? (
        <div className="mt-3 space-y-3" aria-label="Character sheet import review">
          <p className="text-sm text-muted">Review the extracted values before creating a new character. The PDF preview did not write campaign data.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-muted">Game system
              <select aria-label="Detected game system" value={system} onChange={(event) => setSystem(event.target.value)} className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground"><option value="dnd5e">D&amp;D 5e</option></select>
            </label>
            <label className="text-xs text-muted">Sheet template
              <select aria-label="Detected sheet template" value={template} onChange={(event) => setTemplate(event.target.value)} className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground">
                <option value="auto">Auto detected</option><option value="esiana-dnd5e-narrative">Esiana Narrative v1</option><option value="dnd5e-fillable-unknown">Other fillable D&amp;D 5e PDF</option>
              </select>
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-foreground">
            <label><input type="checkbox" checked={includeIdentity} onChange={(event) => setIncludeIdentity(event.target.checked)} /> Include identity</label>
            <label><input type="checkbox" checked={includeNarrative} onChange={(event) => setIncludeNarrative(event.target.checked)} /> Include narrative</label>
            <label><input type="checkbox" checked={includeMechanics} onChange={(event) => setIncludeMechanics(event.target.checked)} /> Include supplementary mechanics</label>
          </fieldset>
          {!includeMechanics && (transfer.mechanics?.length ?? 0) > 0 ? <p className="text-xs text-muted">{transfer.mechanics?.length} recognized mechanical field(s) are excluded from this character unless selected.</p> : null}
          {includeIdentity ? <div className="grid gap-2 sm:grid-cols-2">
            {(['name', 'title', 'profession', 'ancestry', 'background'] as const).map((key) => <label key={key} className="text-xs capitalize text-muted">{key === 'profession' ? 'Class / profession' : key}
              <input aria-label={key} value={transfer.identity[key] ?? ''} onChange={(event) => changeIdentity(key, event.target.value)} className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground" />
            </label>)}
          </div> : null}
          {includeNarrative ? <div className="space-y-2">
            {(['description', 'appearance', 'backstory'] as const).map((key) => <label key={key} className="block text-xs capitalize text-muted">{key}
              <textarea aria-label={key} value={transfer.narrative[key] ?? ''} onChange={(event) => changeNarrative(key, event.target.value)} rows={key === 'backstory' ? 4 : 2} className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground" />
            </label>)}
          </div> : null}
          {includeMechanics && (transfer.mechanics?.length ?? 0) > 0 ? <ul className="max-h-32 overflow-auto rounded border border-border p-2 text-xs text-muted">{transfer.mechanics?.map((field) => <li key={field.key}>{field.label}: {field.value}</li>)}</ul> : null}
          {preview.unmappedFields.length ? <details className="text-xs text-muted"><summary>Unmapped fields ({preview.unmappedFields.length})</summary><ul className="mt-1 list-inside list-disc">{preview.unmappedFields.map((field) => <li key={field.sourceFieldId}>{field.label}: {field.value}</li>)}</ul><p>These values are not imported automatically.</p></details> : null}
          <p className="text-xs text-muted">Portrait extraction is not available for this PDF. No image was selected.</p>
          {preview.warnings.map((warning, index) => <p key={`${index}-${warning}`} className="text-xs text-amber-300">{warning}</p>)}
          <button type="button" disabled={!includeIdentity && !includeNarrative && !includeMechanics} onClick={() => onApply({ transfer, includeIdentity, includeNarrative, includeMechanics, warnings: preview.warnings })} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background disabled:opacity-50">Apply reviewed values</button>
        </div>
      ) : null}
    </section>
  );
}
