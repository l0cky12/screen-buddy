/**
 * Marks on a source: one `annotations` artifact per source holds every mark drawn on it. The
 * anchor shapes come from the workspace contract (PDF page plus rect, image rect, text range).
 */
import type { Anchor, ItemId, Mark, Source, SourceId, Topic } from "@screen-buddy/workspace";
import {
  addArtifact,
  artifactsOf,
  changeArtifact,
  newArtifactId,
  StudyError,
  type ArtifactOf,
} from "./artifacts.ts";

export type Marks = ArtifactOf<"annotations">;

export function marksFor(topic: Topic, sourceId: SourceId): Marks | undefined {
  return artifactsOf(topic, "annotations").find((a) => a.sourceId === sourceId);
}

function sourceOf(topic: Topic, id: SourceId): Source {
  const source = topic.sources.find((s) => s.id === id);
  if (!source) throw new StudyError("That file was removed from this topic.");
  return source;
}

export function addMark(
  topic: Topic,
  sourceId: SourceId,
  mark: { id: ItemId; anchor: Anchor; body: string },
  now: Date,
): Topic {
  const at = now.toISOString();
  const entry: Mark = { ...mark, createdAt: at };
  const existing = marksFor(topic, sourceId);
  if (existing)
    return changeArtifact(topic, "annotations", existing.id, now, (a) => ({
      ...a,
      marks: [...a.marks, entry],
    }));
  const source = sourceOf(topic, sourceId);
  return addArtifact(topic, {
    kind: "annotations",
    id: newArtifactId(),
    title: `Marks on ${source.title}`.slice(0, 120),
    sourceId,
    sourceIds: [sourceId],
    marks: [entry],
    createdAt: at,
    updatedAt: at,
  });
}

function changeMarks(
  topic: Topic,
  sourceId: SourceId,
  now: Date,
  change: (marks: Mark[]) => Mark[],
) {
  const existing = marksFor(topic, sourceId);
  if (!existing) throw new StudyError("That mark was deleted.");
  return changeArtifact(topic, "annotations", existing.id, now, (a) => ({
    ...a,
    marks: change(a.marks),
  }));
}

export const editMark = (
  topic: Topic,
  sourceId: SourceId,
  markId: ItemId,
  body: string,
  now: Date,
) =>
  changeMarks(topic, sourceId, now, (marks) =>
    marks.map((m) => (m.id === markId ? { ...m, body } : m)),
  );

export const removeMark = (topic: Topic, sourceId: SourceId, markId: ItemId, now: Date) =>
  changeMarks(topic, sourceId, now, (marks) => marks.filter((m) => m.id !== markId));

/** The text a text-range anchor covers, or null for other anchors and other sources. */
export function quotedText(source: Source, anchor: Anchor): string | null {
  if (anchor.kind !== "text") return null;
  const text =
    source.kind === "text" ? source.text : source.kind === "note" ? source.markdown : null;
  return text === null ? null : text.slice(anchor.start, anchor.end);
}

function area(rect: { x: number; y: number; width: number; height: number }) {
  if (rect.width >= 0.9 && rect.height >= 0.9) return "whole";
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const row = cy < 1 / 3 ? "top" : cy < 2 / 3 ? "middle" : "bottom";
  const column = cx < 1 / 3 ? "left" : cx < 2 / 3 ? "center" : "right";
  if (row === "middle" && column === "center") return "middle";
  return row === "middle"
    ? `middle ${column}`
    : `${row} ${column === "center" ? "" : column}`.trim();
}

/** Where a mark sits, in words a student reads: "page 2, top left". */
export function describeAnchor(source: Source, anchor: Anchor): string {
  if (anchor.kind === "pdf") {
    const where = area(anchor.rect);
    return where === "whole" ? `the whole of page ${anchor.page}` : `page ${anchor.page}, ${where}`;
  }
  if (anchor.kind === "image") return `the ${area(anchor.rect)} of the picture`;
  const quote = quotedText(source, anchor) ?? "";
  return quote.length > 60 ? `“${quote.slice(0, 57).trimEnd()}…”` : `“${quote}”`;
}

/** The chat message "Ask about this" sends for a mark. */
export function markQuestion(source: Source, mark: Mark): string {
  const where = describeAnchor(source, mark.anchor);
  const intro =
    mark.anchor.kind === "text"
      ? `Explain this part of “${source.title}”: ${where}.`
      : `Explain the part I marked in “${source.title}” (${where}).`;
  return `${intro} My note on it: ${mark.body}`;
}
