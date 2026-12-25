/** Cuts a marked area out of a drawn page or picture, so only that part goes to the AI. */
import type { Attachment } from "@screen-buddy/ai";

type Rect = { x: number; y: number; width: number; height: number };

/** Longest side of the cut-out. Enough to read text, small enough to send quickly. */
const MAX_SIDE = 1600;

export async function cropToPng(
  image: HTMLCanvasElement | HTMLImageElement,
  rect: Rect,
): Promise<Attachment> {
  const fullWidth = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const fullHeight = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const sx = rect.x * fullWidth;
  const sy = rect.y * fullHeight;
  const sw = Math.max(1, rect.width * fullWidth);
  const sh = Math.max(1, rect.height * fullHeight);
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const out = document.createElement("canvas");
  out.width = Math.round(sw * scale);
  out.height = Math.round(sh * scale);
  out.getContext("2d")!.drawImage(image, sx, sy, sw, sh, 0, 0, out.width, out.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    out.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not copy the marked area."))),
      "image/png",
    ),
  );
  return {
    kind: "image",
    name: "marked-area.png",
    mediaType: "image/png",
    bytes: new Uint8Array(await blob.arrayBuffer()),
  };
}

/** A rect from two corners in fractions of the box, clamped so it always fits the schema. */
export function rectBetween(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 10000) / 10000));
  const x = clamp(Math.min(a.x, b.x));
  const y = clamp(Math.min(a.y, b.y));
  return {
    x,
    y,
    width: Math.min(1 - x, clamp(Math.abs(a.x - b.x))),
    height: Math.min(1 - y, clamp(Math.abs(a.y - b.y))),
  };
}
