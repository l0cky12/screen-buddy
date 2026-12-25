import { describe, expect, it } from "vitest";
import { newTopic, sourceIdSchema, topicSchema, type Topic } from "@screen-buddy/workspace";
import { addNote, editNote, searchNotes } from "./notes.ts";
import { newArtifactId, removeArtifact, StudyError } from "./artifacts.ts";

const day = (n: number) => new Date(Date.UTC(2027, 0, n));

function topicWith(notes: { title: string; markdown: string; day: number }[]): Topic {
  return notes.reduce(
    (topic, note) => addNote(topic, { id: newArtifactId(), ...note }, day(note.day)),
    newTopic("Biology", day(1)),
  );
}

const shown = (hit: { snippet: string; ranges: [number, number][] }) =>
  hit.ranges.map(([s, e]) => hit.snippet.slice(s, e));

describe("note search", () => {
  const topic = topicWith([
    { title: "Cells", markdown: "The mitochondria makes ATP for the cell.", day: 2 },
    { title: "Mitochondria", markdown: "Has its own DNA.", day: 3 },
    { title: "Plants", markdown: "Chloroplasts do photosynthesis. Mitochondria too!", day: 4 },
    { title: "Café notes", markdown: "Résumé of the **Krebs** cycle", day: 5 },
  ]);

  it("lists every note, newest edit first, for an empty query", () => {
    expect(searchNotes(topic, "  ").map((h) => h.note.title)).toEqual([
      "Café notes",
      "Plants",
      "Mitochondria",
      "Cells",
    ]);
  });

  it("ranks a title match above body matches, then the newest edit", () => {
    expect(searchNotes(topic, "MITOCHONDRIA").map((h) => h.note.title)).toEqual([
      "Mitochondria",
      "Plants",
      "Cells",
    ]);
  });

  it("needs every word, in any order", () => {
    expect(searchNotes(topic, "atp mitochondria").map((h) => h.note.title)).toEqual(["Cells"]);
    expect(searchNotes(topic, "atp dna")).toEqual([]);
  });

  it("ignores accents both ways and marks the matched words in the snippet", () => {
    const [hit] = searchNotes(topic, "resume krebs");
    expect(hit?.note.title).toBe("Café notes");
    expect(shown(hit!)).toEqual(["Résumé", "Krebs"]);
    expect(searchNotes(topic, "café").map((h) => h.note.title)).toEqual(["Café notes"]);
  });

  it("cuts a long note to a snippet around the first match", () => {
    const long = topicWith([
      {
        title: "Long",
        markdown: `${"filler words here ".repeat(30)}the osmosis part\n\nand ${"more ".repeat(40)}`,
        day: 2,
      },
    ]);
    const [hit] = searchNotes(long, "osmosis");
    expect(hit!.snippet.startsWith("…")).toBe(true);
    expect(hit!.snippet.endsWith("…")).toBe(true);
    expect(hit!.snippet.length).toBeLessThan(150);
    expect(shown(hit!)).toEqual(["osmosis"]);
  });

  it("finds a note after it is edited and forgets it after it is deleted", () => {
    const id = newArtifactId();
    let t = addNote(newTopic("Chem", day(1)), { id, title: "Draft" }, day(2));
    expect(searchNotes(t, "covalent")).toEqual([]);
    t = editNote(t, id, { markdown: "Covalent bonds share electrons." }, day(3));
    expect(searchNotes(t, "covalent").map((h) => h.note.updatedAt)).toEqual([day(3).toISOString()]);
    expect(searchNotes(removeArtifact(t, id), "covalent")).toEqual([]);
  });
});

describe("notes", () => {
  it("link to sources and stay valid against the topic schema", () => {
    const sourceId = sourceIdSchema.parse(crypto.randomUUID());
    const base = newTopic("History", day(1));
    const topic: Topic = {
      ...base,
      sources: [
        {
          id: sourceId,
          kind: "text",
          title: "Pasted",
          text: "1066",
          addedAt: day(1).toISOString(),
        },
      ],
    };
    const id = newArtifactId();
    const linked = editNote(
      addNote(topic, { id, title: "Battle" }, day(2)),
      id,
      { sourceIds: [sourceId] },
      day(3),
    );
    expect(topicSchema.safeParse(linked).success).toBe(true);
    expect(linked.artifacts[0]).toMatchObject({
      kind: "notes",
      sourceIds: [sourceId],
      createdAt: day(2).toISOString(),
    });
  });

  it("refuse an edit to a deleted note in plain words", () => {
    expect(() => editNote(newTopic("X"), newArtifactId(), { title: "Y" }, day(1))).toThrow(
      StudyError,
    );
  });
});
