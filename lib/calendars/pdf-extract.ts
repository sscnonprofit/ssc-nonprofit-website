import "server-only";

import type { PdfPageText, PdfTextItem } from "./import";

export const MAX_IMPORT_PAGES = 12;

/**
 * Pulls positioned text (with bold/italic from the font name) out of a PDF.
 * Runs pdf.js in-process: the worker module is loaded on the main thread so
 * nothing is fetched or spawned at runtime.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<PdfPageText[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const g = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error -- the worker module ships without type declarations.
  g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const task = pdfjs.getDocument({
    data: bytes,
    fontExtraProperties: true,
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: false,
    verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const pages: PdfPageText[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_IMPORT_PAGES); n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      // Loading the operator list resolves the fonts, which carries their real names (e.g. "Roboto-BoldItalic").
      await page.getOperatorList();
      const content = await page.getTextContent();
      const fontNames = new Map<string, string>();
      const fontName = (id: string) => {
        if (!fontNames.has(id)) {
          let name = "";
          try {
            const font = page.commonObjs.has(id) ? (page.commonObjs.get(id) as { name?: string }) : undefined;
            name = font?.name ?? "";
          } catch {
            name = "";
          }
          fontNames.set(id, `${name} ${content.styles[id]?.fontFamily ?? ""}`.toLowerCase());
        }
        return fontNames.get(id)!;
      };
      const items: PdfTextItem[] = [];
      for (const raw of content.items) {
        if (!("str" in raw) || !raw.str) continue;
        const [a, b, , d, e, f] = raw.transform as number[];
        const name = fontName(raw.fontName);
        items.push({
          str: raw.str,
          x: e,
          y: f,
          width: raw.width,
          height: raw.height || Math.hypot(a, b) || Math.abs(d),
          bold: /bold|black|heavy|semibold|demi/.test(name),
          italic: /italic|oblique/.test(name),
        });
      }
      pages.push({ width: viewport.width, height: viewport.height, items });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
