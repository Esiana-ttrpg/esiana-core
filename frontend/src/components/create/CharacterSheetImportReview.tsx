import { useRef, useState } from 'react';
import { previewCharacterSheetImport, type CharacterSheetImportPreview } from '@/lib/characterSheetImport';
import type { CharacterTransfer } from '@shared/characterTransfer';
import { cropCharacterSheetRegion, renderCharacterSheetPdfPage, type CharacterSheetPdfPagePreview } from '@/lib/characterSheetPdfPagePreview';
import { AsyncSelectionGuard } from '@/lib/asyncSelectionGuard';

export interface CharacterSheetImportSelection {
  transfer: CharacterTransfer;
  includeIdentity: boolean;
  includeNarrative: boolean;
  includeMechanics: boolean;
  warnings: string[];
  artworkDataUrl?: string;
}

interface Props {
  campaignHandle: string;
  disabled?: boolean;
  onApply: (selection: CharacterSheetImportSelection) => void;
}

export function CharacterSheetImportReview({ campaignHandle, disabled = false, onApply }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cropRevision = useRef(new AsyncSelectionGuard());
  const [preview, setPreview] = useState<CharacterSheetImportPreview | null>(null);
  const [transfer, setTransfer] = useState<CharacterTransfer | null>(null);
  const [system, setSystem] = useState('dnd5e');
  const [template, setTemplate] = useState('auto');
  const [includeIdentity, setIncludeIdentity] = useState(true);
  const [includeNarrative, setIncludeNarrative] = useState(true);
  const [includeMechanics, setIncludeMechanics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [pagePreview, setPagePreview] = useState<CharacterSheetPdfPagePreview | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [region, setRegion] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [regionStart, setRegionStart] = useState<{ x: number; y: number } | null>(null);
  const [portrait, setPortrait] = useState<string | undefined>();
  const [portraitError, setPortraitError] = useState<string | null>(null);

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    cropRevision.current.invalidate();
    setBusy(true); setError(null); setPortraitError(null); setPreview(null); setTransfer(null); setSourceFile(file); setPagePreview(null); setPortrait(undefined); setRegion(null); setPageNumber(1);
    try {
      const result = await previewCharacterSheetImport(campaignHandle, file);
      setPreview(result); setTransfer(structuredClone(result.transfer));
      setSystem(result.detectedSystem ?? 'dnd5e');
      setTemplate(result.detectedTemplate ?? 'dnd5e-fillable-unknown');
      if (result.pageCount > 0) {
        try { setPagePreview(await renderCharacterSheetPdfPage(file, 1)); }
        catch (reason) { setPortraitError(reason instanceof Error ? reason.message : 'Could not render this PDF page.'); }
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not preview this PDF.'); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  async function showPage(nextPage: number) {
    if (!sourceFile || !preview || nextPage < 1 || nextPage > preview.pageCount) return;
    cropRevision.current.invalidate();
    setBusy(true); setPortraitError(null); setRegion(null); setPageNumber(nextPage); setPagePreview(null); setPortrait(undefined);
    try { const rendered = await renderCharacterSheetPdfPage(sourceFile, nextPage); setPagePreview(rendered); }
    catch (reason) { setPortraitError(reason instanceof Error ? reason.message : 'Could not render this PDF page.'); }
    finally { setBusy(false); }
  }

  function pointFromPointer(event: React.PointerEvent<HTMLDivElement>) {
    if (!pagePreview) return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(pagePreview.width, (event.clientX - bounds.left) * pagePreview.width / bounds.width)), y: Math.max(0, Math.min(pagePreview.height, (event.clientY - bounds.top) * pagePreview.height / bounds.height)) };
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
              <select aria-label="Detected sheet template" value={template} disabled className="mt-1 w-full rounded border border-border bg-background p-2 text-foreground disabled:opacity-70">
                <option value="auto">Auto detected</option><option value="esiana-dnd5e-narrative">Esiana Narrative v1</option><option value="dnd5e-2014-three-page-fillable">Three-page D&amp;D 5e fillable sheet</option><option value="dnd5e-fillable-unknown">Other fillable D&amp;D 5e PDF</option>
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
          <section className="space-y-2 rounded border border-border p-2" aria-label="Select character portrait">
            <p className="text-sm font-medium text-foreground">Portrait from PDF</p>
            <p className="text-xs text-muted">Select a region containing the character portrait. The page stays in this browser; only your selected crop is sent if you confirm.</p>
            {portrait ? <div className="flex items-start gap-3"><img src={portrait} alt="Selected character portrait crop" className="max-h-40 max-w-40 rounded object-contain" /><div className="flex gap-2"><button type="button" onClick={() => { cropRevision.current.invalidate(); setPortrait(undefined); setRegion(null); }} className="rounded border border-border px-2 py-1 text-xs">Replace portrait</button><button type="button" onClick={() => { cropRevision.current.invalidate(); setPortrait(undefined); setRegion(null); }} className="rounded border border-border px-2 py-1 text-xs">Skip portrait</button></div></div> : <>
              <div className="flex items-center gap-2 text-xs"><label>Page <input aria-label="Portrait source page" type="number" min={1} max={preview.pageCount} value={pageNumber} disabled={busy} onChange={(event) => void showPage(Number(event.target.value))} className="w-16 rounded border border-border bg-background p-1 text-foreground" /></label><span>of {preview.pageCount}</span><button type="button" onClick={() => void showPage(Math.min(preview.pageCount, pageNumber + 1))} disabled={pageNumber >= preview.pageCount || busy} className="rounded border border-border px-2 py-1">Next page</button></div>
              {pagePreview ? <div className="relative mx-auto w-fit max-w-full touch-none select-none" onPointerDown={(event) => { const point = pointFromPointer(event); if (point) { cropRevision.current.invalidate(); setPortrait(undefined); event.currentTarget.setPointerCapture(event.pointerId); setRegionStart(point); setRegion({ x: point.x, y: point.y, width: 0, height: 0 }); } }} onPointerMove={(event) => { if (!regionStart) return; const point = pointFromPointer(event); if (point) setRegion({ x: Math.min(regionStart.x, point.x), y: Math.min(regionStart.y, point.y), width: Math.abs(point.x - regionStart.x), height: Math.abs(point.y - regionStart.y) }); }} onPointerUp={() => setRegionStart(null)}>
                <img src={pagePreview.dataUrl} alt={`PDF page ${pageNumber} for portrait selection`} className="block max-h-[65vh] max-w-full" draggable={false} />
                {region && <div className="pointer-events-none absolute border-2 border-primary bg-primary/20" style={{ left: `${region.x / pagePreview.width * 100}%`, top: `${region.y / pagePreview.height * 100}%`, width: `${region.width / pagePreview.width * 100}%`, height: `${region.height / pagePreview.height * 100}%` }} />}
              </div> : <p className="text-xs text-muted">{busy ? 'Rendering page…' : 'Page preview unavailable.'}</p>}
              {portraitError && <p role="alert" className="text-xs text-destructive">{portraitError}</p>}
              <div className="flex gap-2"><button type="button" disabled={!region || region.width < 24 || region.height < 24 || busy} onClick={() => { if (pagePreview && region) { const owner = cropRevision.current.begin(); void cropCharacterSheetRegion(pagePreview, region).then((result) => { if (cropRevision.current.isCurrent(owner)) { setPortrait(result); setPortraitError(null); } }).catch((reason) => { if (cropRevision.current.isCurrent(owner)) setPortraitError(reason instanceof Error ? reason.message : 'Could not crop portrait.'); }); } }} className="rounded bg-primary px-2 py-1 text-xs text-background disabled:opacity-50">Use selected region</button><button type="button" onClick={() => { cropRevision.current.invalidate(); setPortrait(undefined); setRegion(null); }} className="rounded border border-border px-2 py-1 text-xs">Skip portrait</button></div>
            </>}
          </section>
          {preview.warnings.map((warning, index) => <p key={`${index}-${warning}`} className="text-xs text-amber-300">{warning}</p>)}
          <button type="button" disabled={!includeIdentity && !includeNarrative && !includeMechanics} onClick={() => onApply({ transfer, includeIdentity, includeNarrative, includeMechanics, warnings: preview.warnings, ...(portrait ? { artworkDataUrl: portrait } : {}) })} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background disabled:opacity-50">Apply reviewed values</button>
        </div>
      ) : null}
    </section>
  );
}
