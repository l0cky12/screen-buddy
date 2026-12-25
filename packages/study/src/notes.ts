/** Markdown notes: create, edit, link to sources, and search across a topic. */
import type { ArtifactId, SourceId, Topic } from "@screen-buddy/workspace";
import { addArtifact, artifactsOf, changeArtifact, type ArtifactOf } from "./artifacts.ts";

export type Note = ArtifactOf<"notes">;

export function addNote(
  topic: Topic,
  note: { id: ArtifactId; title: string; markdown?: string; sourceIds?: SourceId[] },
  now: Date,
): Topic {
  const at = now.toISOString();
  return addArtifact(topic, {
    kind: "notes",
    id: note.id,
    title: note.title,
    markdown: note.markdown ?? "",
    sourceIds: note.sourceIds ?? [],
    createdAt: at,
    updatedAt: at,
  });
}

export function editNote(
  topic: Topic,
  id: ArtifactId,
  patch: Partial<Pick<Note, "title" | "markdown" | "sourceIds">>,
  now: Date,
): Topic {
  return changeArtifact(topic, "notes", id, now, (note) => ({ ...note, ...patch }));
}

/** A search hit. `ranges` are [start, end) offsets of the matched words inside `snippet`. */
export type NoteHit = { note: Note; snippet: string; ranges: [number, number][] };

const SNIPPET_CHARS = 140;

/**
 * Lower case without accents, with `index[i]` the offset in the original string that produced
 * folded character i. Folding can change length ("ﬁ" becomes "fi"), so offsets need the map.
 */
function fold(text: string) {
  let folded = "";
  const index: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const part = text[i]!.normalize("NFKD")
      .replace(/\p{Mn}/gu, "")
      .toLowerCase();
    folded += part;
    for (let k = 0; k < part.length; k++) index.push(i);
  }
  index.push(text.length);
  return { folded, index };
}

function occurrences(haystack: string, needle: string): number[] {
  const at: number[] = [];
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length))
    at.push(i);
  return at;
}

function snippetOf(markdown: string, terms: string[]) {
  const { folded, index } = fold(markdown);
  const hits = terms.flatMap((term) =>
    occurrences(folded, term).map((at) => [index[at]!, index[at + term.length]!] as const),
  );
  const first = hits.length ? Math.min(...hits.map(([start]) => start)) : 0;
  let start = Math.max(0, first - 40);
  // Start on a word boundary so the snippet does not open mid-word.
  if (start > 0) start = markdown.lastIndexOf(" ", start) + 1;
  const end = Math.min(markdown.length, start + SNIPPET_CHARS);
  const lead = start > 0 ? "…" : "";
  const raw = markdown.slice(start, end).replace(/\s+/g, " ");
  // Collapsing whitespace shifts offsets, so recompute ranges on the shown text.
  const shown = `${lead}${raw}${end < markdown.length ? "…" : ""}`;
  const shownFold = fold(shown);
  const ranges = terms
    .flatMap((term) =>
      occurrences(shownFold.folded, term).map(
        (at) => [shownFold.index[at]!, shownFold.index[at + term.length]!] as [number, number],
      ),
    )
    .sort((a, b) => a[0] - b[0]);
  return { snippet: shown, ranges };
}

/**
 * Finds notes containing every word of `query`, ignoring case and accents. Title matches rank
 * above body matches; ties go to the most recently edited note. An empty query lists every note.
 */
export function searchNotes(topic: Topic, query: string): NoteHit[] {
  const terms = [...new Set(fold(query).folded.split(/\s+/).filter(Boolean))];
  const notes = artifactsOf(topic, "notes");
  const recent = (a: Note, b: Note) => b.updatedAt.localeCompare(a.updatedAt);
  if (!terms.length)
    return notes
      .sort(recent)
      .map((note) => ({ note, ...snippetOf(note.markdown, []), ranges: [] }));

  return notes
    .flatMap((note) => {
      const title = fold(note.title).folded;
      const body = fold(note.markdown).folded;
      let score = 0;
      for (const term of terms) {
        const inTitle = occurrences(title, term).length;
        const inBody = occurrences(body, term).length;
        if (!inTitle && !inBody) return [];
        score += inTitle * 5 + inBody;
      }
      return [{ note, score }];
    })
    .sort((a, b) => b.score - a.score || recent(a.note, b.note))
    .map(({ note }) => ({ note, ...snippetOf(note.markdown, terms) }));
}
