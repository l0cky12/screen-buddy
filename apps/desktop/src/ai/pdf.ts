import { pdfjsReader, type PdfReader } from "@screen-buddy/ai";

/**
 * `AskOptions.readPdf` for the desktop app: pdf.js in a worker, pages drawn on an
 * OffscreenCanvas. pdf.js (about 1 MB) loads only when a student first sends a PDF to an AI that
 * cannot read PDFs itself.
 */
export const readPdf: PdfReader = async (bytes) => {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // No standardFontDataUrl: in a browser pdf.js draws the 14 standard fonts with system fonts.
  const read = pdfjsReader(pdfjs, {
    createCanvas: (width, height) => {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This computer could not draw the PDF's pages.");
      return {
        context,
        png: async () => new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()),
      };
    },
  });
  return read(bytes);
};
