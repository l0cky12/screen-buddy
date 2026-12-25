/**
 * The `PdfReader` for Node (tests and the fixture recorder): pdf.js's Node build drawing on
 * @napi-rs/canvas. The desktop app has its own, on OffscreenCanvas (apps/desktop/src/ai/pdf.ts).
 */
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { pdfjsReader, type PdfReader } from "./pdf.ts";

const fonts =
  join(
    dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")),
    "standard_fonts",
  ) + sep;

export const nodePdfReader = (pictures = true): PdfReader =>
  pdfjsReader(pdfjs, {
    standardFontDataUrl: fonts,
    ...(pictures
      ? {
          createCanvas: (width: number, height: number) => {
            const canvas = createCanvas(width, height);
            return {
              context: canvas.getContext("2d"),
              png: async () => new Uint8Array(await canvas.encode("png")),
            };
          },
        }
      : {}),
  });
