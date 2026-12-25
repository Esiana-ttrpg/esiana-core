import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertPdfSourceImagesWithinLimit, cropCharacterSheetRegion, renderCharacterSheetPdfPage } from './characterSheetPdfPagePreview';

const pdfjs = vi.hoisted(() => ({
  loadCount: 0,
  render: vi.fn(),
  cleanup: vi.fn(),
  destroy: vi.fn(),
  getDocument: vi.fn(),
  ops: { paintImageXObject: 85, paintInlineImageXObject: 86, paintInlineImageXObjectGroup: 87, paintImageMaskXObject: 83, paintImageMaskXObjectGroup: 84, paintImageXObjectRepeat: 88, paintImageMaskXObjectRepeat: 89 },
  workerOptions: { workerSrc: '' },
}));

vi.mock('pdfjs-dist', () => {
  pdfjs.loadCount += 1;
  return { getDocument: pdfjs.getDocument, GlobalWorkerOptions: pdfjs.workerOptions, OPS: pdfjs.ops };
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
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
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

  it('rejects oversized source images independently of the rendered viewport size', async () => {
    expect(() => assertPdfSourceImagesWithinLimit({ fnArray: [85], argsArray: [['image', 4000, 3000]] }, pdfjs.ops)).toThrow(/10 megapixel/);
    expect(() => assertPdfSourceImagesWithinLimit({ fnArray: [85], argsArray: [['image', 1000, 1000]] }, pdfjs.ops)).not.toThrow();
    expect(() => assertPdfSourceImagesWithinLimit({ fnArray: [88], argsArray: [['image', 1, 1, []]] }, pdfjs.ops)).toThrow(/repeated image/);
    const canvas = { width: 0, height: 0, getContext: () => ({}), toDataURL: vi.fn(() => 'data:image/jpeg;base64,partial') };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { document: { createElement: () => canvas } } });
    const page = {
      getViewport: () => ({ width: 100, height: 100 }),
      getOperatorList: async () => ({ fnArray: [85], argsArray: [['image', 4000, 3000]] }),
      render: pdfjs.render,
      cleanup: pdfjs.cleanup,
    };
    pdfjs.getDocument.mockReturnValue({ promise: Promise.resolve({ getPage: async () => page }), destroy: pdfjs.destroy });
    await expect(renderCharacterSheetPdfPage({ arrayBuffer: async () => new ArrayBuffer(1) } as File, 1)).rejects.toThrow(/10 megapixel/);
    expect(pdfjs.render).not.toHaveBeenCalled();
    expect(canvas.toDataURL).not.toHaveBeenCalled();
    expect(pdfjs.destroy).toHaveBeenCalledOnce();
  });

  it('bounds rendered viewport pixels and each canvas edge independently', async () => {
    const canvas = { width: 0, height: 0, getContext: () => ({}), toDataURL: () => 'data:image/jpeg;base64,scaled' };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { document: { createElement: () => canvas } } });
    const page = {
      getViewport: ({ scale }: { scale: number }) => ({ width: 9000 * scale, height: 9000 * scale }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      render: () => ({ promise: Promise.resolve() }), cleanup: pdfjs.cleanup,
    };
    pdfjs.getDocument.mockReturnValue({ promise: Promise.resolve({ getPage: async () => page }), destroy: pdfjs.destroy });
    await renderCharacterSheetPdfPage({ arrayBuffer: async () => new ArrayBuffer(1) } as File, 1);
    expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(4096);
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(3_000_000);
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
