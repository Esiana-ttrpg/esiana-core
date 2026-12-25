import { afterEach, describe, expect, it, vi } from 'vitest';
import { cropCharacterSheetRegion, renderCharacterSheetPdfPage } from './characterSheetPdfPagePreview';

const pdfjs = vi.hoisted(() => ({
  loadCount: 0,
  render: vi.fn(),
  cleanup: vi.fn(),
  destroy: vi.fn(),
  getDocument: vi.fn(),
  workerOptions: { workerSrc: '' },
}));

vi.mock('pdfjs-dist', () => {
  pdfjs.loadCount += 1;
  return { getDocument: pdfjs.getDocument, GlobalWorkerOptions: pdfjs.workerOptions };
});

describe('character sheet PDF preview', () => {
  const originalWindow = globalThis.window;
  const originalImage = globalThis.Image;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, 'Image', { configurable: true, value: originalImage });
    vi.clearAllMocks();
    pdfjs.loadCount = 0;
  });

  it('loads PDF.js on demand, supplies the canvas, and destroys the temporary document', async () => {
    const canvas = { width: 0, height: 0, getContext: () => ({}), toDataURL: () => 'data:image/jpeg;base64,page' };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { document: { createElement: () => canvas } } });
    const page = {
      getViewport: () => ({ width: 100, height: 100 }),
      render: (options: unknown) => { pdfjs.render(options); return { promise: Promise.resolve() }; },
      cleanup: pdfjs.cleanup,
    };
    pdfjs.getDocument.mockReturnValue({ promise: Promise.resolve({ getPage: async () => page }), destroy: pdfjs.destroy });
    expect(pdfjs.loadCount).toBe(0);
    const result = await renderCharacterSheetPdfPage({ arrayBuffer: async () => new ArrayBuffer(1) } as File, 1);
    expect(pdfjs.loadCount).toBe(1);
    expect(result.dataUrl).toBe('data:image/jpeg;base64,page');
    expect(pdfjs.render).toHaveBeenCalledWith(expect.objectContaining({ canvas }));
    expect(pdfjs.cleanup).toHaveBeenCalledOnce();
    expect(pdfjs.destroy).toHaveBeenCalledOnce();
    expect(pdfjs.workerOptions.workerSrc).toContain('pdf.worker.mjs');
  });

  it('returns only a cropped region data URL from the temporary page preview', async () => {
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => 'data:image/jpeg;base64,crop' };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { document: { createElement: () => canvas } } });
    Object.defineProperty(globalThis, 'Image', { configurable: true, value: class { src = ''; async decode() {} } });
    const result = await cropCharacterSheetRegion({ dataUrl: 'data:image/jpeg;base64,page', width: 800, height: 600 }, { x: 100, y: 80, width: 240, height: 160 });
    expect(result).toBe('data:image/jpeg;base64,crop');
    expect(drawImage).toHaveBeenCalledWith(expect.any(Image), 100, 80, 240, 160, 0, 0, 240, 160);
  });
});
