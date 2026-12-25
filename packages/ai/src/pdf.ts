/**
 * PDFs for CLIs that cannot read them. Codex has no PDF reader without the student's own
 * plugins, so `ask()` turns each PDF into its text plus pictures of its first pages before the
 * request is built. The text keeps every word searchable for the model; the pictures keep
 * diagrams, tables and handwriting that text extraction drops.
 */
import type * as PdfJs from "pdfjs-dist";
import type { Attachment, ImageMediaType } from "./index.ts";

export type PdfPage = {
  /** The page's text in reading order, or "" for a scanned page. */
  text: string;
  /** A picture of the page. Readers render only the first `PDF_LIMITS.imagePages` pages. */
  image?: { mediaType: ImageMediaType; bytes: Uint8Array };
};

/** Reads a PDF into pages. Throws when the bytes are not a PDF it can open. */
export type PdfReader = (pdf: Uint8Array) => Promise<PdfPage[]>;

/**
 * Keeps a converted PDF inside one request. Eight page pictures cost about as much as eight
 * attached photos; 60,000 characters is about 15,000 tokens of text.
 */
export const PDF_LIMITS = { imagePages: 8, textChars: 60_000, scale: 1.5 } as const;

const stem = (name: string) => name.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "-") || "document";

/** The attachments that stand in for one PDF: one text source, then one picture per page. */
export function pdfAttachments(name: string, pages: PdfPage[]): Attachment[] {
  let text = pages
    .map((page, i) => `[Page ${i + 1}]\n${page.text.trim() || "(no text on this page)"}`)
    .join("\n\n");
  if (text.length > PDF_LIMITS.textChars)
    text = `${text.slice(0, PDF_LIMITS.textChars)}\n\n[The rest of this PDF was cut to keep the request short.]`;
  const header = `This is the text of the PDF "${name}" (${pages.length} page${pages.length === 1 ? "" : "s"}).`;
  const pictures = pages.flatMap((page, i): Attachment[] =>
    page.image
      ? [
          {
            kind: "image",
            name: `${stem(name)}-page-${i + 1}.${page.image.mediaType === "image/png" ? "png" : page.image.mediaType === "image/jpeg" ? "jpg" : "webp"}`,
            mediaType: page.image.mediaType,
            bytes: page.image.bytes,
          },
        ]
      : [],
  );
  const note =
    pictures.length === 0
      ? ""
      : pictures.length === pages.length
        ? " A picture of every page is attached as an image."
        : pictures.length === 1
          ? " A picture of the first page is attached as an image."
          : ` Pictures of the first ${pictures.length} pages are attached as images.`;
  return [{ kind: "text", name, text: `${header}${note}\n\n${text}` }, ...pictures];
}

/** A canvas the reader draws one page on. Browsers pass an OffscreenCanvas; Node, @napi-rs/canvas. */
export type PageCanvas = {
  context: unknown;
  png(): Promise<Uint8Array>;
};

export type PdfjsOptions = {
  /** Draws page pictures. Without it, pages carry text only. */
  createCanvas?: (width: number, height: number) => PageCanvas;
  /** pdf.js's `standard_fonts/` folder (ending in `/`), so the 14 standard fonts draw as designed. */
  standardFontDataUrl?: string;
};

/**
 * A `PdfReader` on top of pdf.js. The caller passes the pdf.js module, so it picks the build and
 * the worker.
 */
export function pdfjsReader(
  pdfjs: Pick<typeof PdfJs, "getDocument">,
  { createCanvas, standardFontDataUrl }: PdfjsOptions = {},
): PdfReader {
  return async (bytes) => {
    // pdf.js takes ownership of the buffer it is given, so it gets a copy.
    const task = pdfjs.getDocument({
      data: bytes.slice(),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    });
    const doc = await task.promise;
    try {
      const pages: PdfPage[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
          .join("")
          .replace(/[ \t]+\n/g, "\n");
        let image: PdfPage["image"];
        if (createCanvas && n <= PDF_LIMITS.imagePages) {
          const viewport = page.getViewport({ scale: PDF_LIMITS.scale });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          await page.render({
            canvas: null,
            canvasContext: canvas.context as CanvasRenderingContext2D,
            viewport,
          }).promise;
          image = { mediaType: "image/png", bytes: await canvas.png() };
        }
        page.cleanup();
        pages.push({ text, ...(image ? { image } : {}) });
      }
      return pages;
    } finally {
      await task.destroy();
    }
  };
}
