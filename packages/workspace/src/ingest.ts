/**
 * Turns what a student drops, picks or pastes into a Source on a topic.
 *
 * A PDF source needs a page count and an image source needs its size, so this reads both out of
 * the bytes. The file type comes from the bytes too, never the name: a JPEG saved as `.png` is
 * still a JPEG. Every refusal is one plain sentence a student can act on.
 */
import {
  MAX_FILE_BYTES,
  MAX_TEXT_CHARS,
  sourceIdSchema,
  type FileMediaType,
  type Source,
  type Topic,
  type TopicId,
} from "./index.ts";
import type { WorkspaceStore } from "./store.ts";

/** The parts of a browser `File` this module reads. */
export type IncomingFile = {
  name: string;
  type: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type IngestResult =
  { ok: true; topic: Topic; source: Source } | { ok: false; problem: string };

const MB = 1024 * 1024;

/** The limits in the words the drop zone shows. */
export const limitsInWords = `Files can be up to ${MAX_FILE_BYTES / MB} MB. Pasted text can be up to ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters.`;

type Sniffed = Extract<FileMediaType, "application/pdf" | `image/${string}`>;

const startsWith = (bytes: Uint8Array, prefix: number[], at = 0) =>
  prefix.every((b, i) => bytes[at + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The media type the bytes really are, or null when it is not a PDF, PNG, JPEG or WebP. */
export function sniff(bytes: Uint8Array): Sniffed | null {
  if (startsWith(bytes, ascii("%PDF-"))) return "application/pdf";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  return null;
}

/** Width and height read from the image header, or null when the header is damaged. */
export function imageSize(
  bytes: Uint8Array,
  mediaType: "image/png" | "image/jpeg" | "image/webp",
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : null;
  try {
    if (mediaType === "image/png") {
      if (!startsWith(bytes, ascii("IHDR"), 12)) return null;
      return size(view.getUint32(16), view.getUint32(20));
    }
    if (mediaType === "image/jpeg") {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) return null;
        const marker = bytes[i + 1]!;
        if (marker === 0xff) {
          i += 1;
          continue;
        }
        // Start-of-frame markers carry the size. C4 (Huffman), C8 and CC (arithmetic) do not.
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
          return size(view.getUint16(i + 7), view.getUint16(i + 5));
        i += 2 + view.getUint16(i + 2);
      }
      return null;
    }
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    if (chunk === "VP8 ")
      return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (chunk === "VP8L") {
      const bits = view.getUint32(21, true);
      return size((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (chunk === "VP8X") {
      const u24 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
      return size(u24(24) + 1, u24(27) + 1);
    }
    return null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Counts pages from the PDF's page objects, or from the page tree's /Count when the objects are
 * compressed. A stand-in until a PDF reader (pdf.js, workstream d) can count them for real.
 */
export function pdfPageCount(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  const pages = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  if (pages > 0) return pages;
  const counts = [...text.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g)].map((m) =>
    Number(m[1]),
  );
  return Math.max(1, ...counts);
}

const titleOf = (name: string, fallback: string) => name.trim().slice(0, 120).trim() || fallback;
const quoted = (name: string) => `"${titleOf(name, "That file")}"`;
const textName = /\.(txt|md|markdown)$/i;

function sourceBase(title: string) {
  return {
    id: sourceIdSchema.parse(crypto.randomUUID()),
    title,
    addedAt: new Date().toISOString(),
  };
}

function addSource(topic: Topic, source: Source): Topic {
  return { ...topic, sources: [...topic.sources, source] };
}

/** Adds a dropped or picked file to the topic: a PDF, a photo, or a .txt or .md note. */
export async function ingestFile(
  store: WorkspaceStore,
  topicId: TopicId,
  file: IncomingFile,
): Promise<IngestResult> {
  const name = quoted(file.name);
  if (file.size === 0) return { ok: false, problem: `${name} is empty.` };
  if (file.size > MAX_FILE_BYTES)
    return {
      ok: false,
      problem: `${name} is too big. Files can be up to ${MAX_FILE_BYTES / MB} MB.`,
    };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mediaType = sniff(bytes);

  if (!mediaType) {
    if (!textName.test(file.name) && !file.type.startsWith("text/"))
      return {
        ok: false,
        problem: `Screen Buddy can't open ${name}. Try a PDF, a photo (PNG, JPG or WebP) or a text file.`,
      };
    const markdown = new TextDecoder().decode(bytes);
    if (markdown.length > MAX_TEXT_CHARS) return { ok: false, problem: tooLong(name) };
    const source: Source = {
      ...sourceBase(titleOf(file.name.replace(textName, ""), "Note")),
      kind: "note",
      markdown,
    };
    const topic = await store.updateTopic(topicId, (t) => addSource(t, source));
    return { ok: true, topic, source };
  }

  if (mediaType === "application/pdf") {
    const pageCount = pdfPageCount(bytes);
    let source!: Source;
    const topic = await store.attachFile(topicId, bytes, mediaType, (t, ref) => {
      source = {
        ...sourceBase(titleOf(file.name, "PDF")),
        kind: "pdf",
        file: { ...ref, mediaType },
        pageCount,
      };
      return addSource(t, source);
    });
    return { ok: true, topic, source };
  }

  const dimensions = imageSize(bytes, mediaType);
  if (!dimensions)
    return { ok: false, problem: `${name} looks damaged, so Screen Buddy couldn't open it.` };
  let source!: Source;
  const topic = await store.attachFile(topicId, bytes, mediaType, (t, ref) => {
    source = {
      ...sourceBase(titleOf(file.name, "Photo")),
      kind: "image",
      file: { ...ref, mediaType },
      ...dimensions,
    };
    return addSource(t, source);
  });
  return { ok: true, topic, source };
}

function tooLong(what: string) {
  return `${what} is too long. Text can be up to ${MAX_TEXT_CHARS.toLocaleString("en-US")} characters.`;
}

/** Adds pasted or dropped text. The title is its first line. */
export async function ingestText(
  store: WorkspaceStore,
  topicId: TopicId,
  text: string,
): Promise<IngestResult> {
  if (!text.trim()) return { ok: false, problem: "There's no text to add yet." };
  if (text.length > MAX_TEXT_CHARS) return { ok: false, problem: tooLong("That text") };
  const firstLine = text.trim().split("\n")[0]!.trim();
  const title = firstLine.length > 60 ? `${firstLine.slice(0, 57).trimEnd()}...` : firstLine;
  const source: Source = { ...sourceBase(title || "Pasted text"), kind: "text", text };
  const topic = await store.updateTopic(topicId, (t) => addSource(t, source));
  return { ok: true, topic, source };
}
