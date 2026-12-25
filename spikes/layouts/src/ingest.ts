/**
 * Turns a dropped File into a Source. The contract wants a pageCount for PDFs and a width and
 * height for images, so the caller has to read them out of the bytes first. That work has no home
 * in packages/workspace today (REPORT.md, "contract friction").
 */
import { MAX_FILE_BYTES, sourceIdSchema, type FileMediaType, type Source, type TopicId } from "@workspace/index.ts";
import type { WorkspaceStore } from "@workspace/store.ts";

const byExtension: Record<string, FileMediaType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
};

const accepted: readonly string[] = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

function mediaTypeOf(file: File): FileMediaType | null {
  if (accepted.includes(file.type)) return file.type as FileMediaType;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return byExtension[ext] ?? null;
}

/** Counts `/Type /Page` objects. Good enough for a spike; a real build needs pdf.js. */
function countPdfPages(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  return Math.max(1, text.match(/\/Type\s*\/Page(?![a-z])/g)?.length ?? 0);
}

export type IngestResult = { source: Source } | { problem: string };

export async function ingestFile(store: WorkspaceStore, topic: TopicId, file: File): Promise<IngestResult> {
  const mediaType = mediaTypeOf(file);
  if (!mediaType) return { problem: `We can't open "${file.name}" yet. Try a PDF, PNG, JPG or WebP file.` };
  if (file.size === 0) return { problem: `"${file.name}" is empty.` };
  if (file.size > MAX_FILE_BYTES) return { problem: `"${file.name}" is too big. The limit is 50 MB.` };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const common = {
    id: sourceIdSchema.parse(crypto.randomUUID()),
    title: file.name.slice(0, 120),
    addedAt: new Date().toISOString(),
  };
  const ref = await store.writeFile(topic, bytes, mediaType);

  if (mediaType === "application/pdf") {
    return { source: { ...common, kind: "pdf", file: { ...ref, mediaType }, pageCount: countPdfPages(bytes) } };
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return { problem: `"${file.name}" looks damaged, so we couldn't open it.` };
  const { width, height } = bitmap;
  bitmap.close();
  return {
    source: { ...common, kind: "image", file: { ...ref, mediaType: mediaType as "image/png" }, width, height },
  };
}
