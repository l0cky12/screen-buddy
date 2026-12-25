import { describe, expect, it } from "vitest";
import { providers } from "@screen-buddy/ai/providers";
import { newTopic } from "@screen-buddy/workspace";
import { createWorkspaceStore } from "@screen-buddy/workspace/store";
import { memoryFileSystem } from "@screen-buddy/workspace/memory";
import { ingestFile, ingestText } from "@screen-buddy/workspace/ingest";
import { MAX_ATTACHMENTS, prepareAttachments } from "./attachments";
import { parseMarkdown } from "./markdown";

const pdf = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R>>endobj\n%%EOF",
);
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const file = (name: string, bytes: Uint8Array, type = "") => ({
  name,
  type,
  size: bytes.byteLength,
  arrayBuffer: async () => bytes.slice().buffer,
});

async function topicWithFiles() {
  const store = createWorkspaceStore(memoryFileSystem());
  const topic = newTopic("Cell biology");
  await store.writeTopic(topic);
  for (const f of [file("cell.pdf", pdf), file("cell.png", png)])
    await ingestFile(store, topic.id, f);
  await ingestText(store, topic.id, "Mitochondria make ATP.");
  return { store, topic: (await store.readTopic(topic.id))! };
}

describe("attachments for a question", () => {
  it("sends every source to an AI that reads them all", async () => {
    const { store, topic } = await topicWithFiles();
    const prepared = await prepareAttachments(topic, store, providers.claude);
    expect(prepared.attachments.map((a) => [a.kind, a.name])).toEqual([
      ["pdf", "cell.pdf"],
      ["image", "cell.png"],
      ["text", "Mitochondria make ATP."],
    ]);
    expect(prepared.sent).toEqual(topic.sources.map((s) => s.id));
    expect(prepared.unreadable).toEqual([]);
  });

  it("leaves out PDFs for an AI that can't read them and says which", async () => {
    const { store, topic } = await topicWithFiles();
    const prepared = await prepareAttachments(topic, store, providers.codex);
    expect(prepared.attachments.map((a) => a.kind)).toEqual(["image", "text"]);
    expect(prepared.unreadable.map((s) => s.title)).toEqual(["cell.pdf"]);
    expect(prepared.sent).not.toContain(topic.sources[0]!.id);
  });

  it("sends the newest sources when there are more than the limit", async () => {
    const store = createWorkspaceStore(memoryFileSystem());
    const topic = newTopic("Lots");
    await store.writeTopic(topic);
    for (let i = 0; i < MAX_ATTACHMENTS + 3; i++) await ingestText(store, topic.id, `Note ${i}`);
    const prepared = await prepareAttachments(
      (await store.readTopic(topic.id))!,
      store,
      providers.grok,
    );
    expect(prepared.attachments).toHaveLength(MAX_ATTACHMENTS);
    expect(prepared.attachments[0]).toMatchObject({ name: "Note 3" });
  });
});

describe("answer markdown", () => {
  it("reads paragraphs, lists, headings and inline styles", () => {
    expect(
      parseMarkdown(
        "## Energy\nMitochondria make **ATP**,\nthe cell's `fuel`.\n\n- one *small*\n- two\n1. first\n2) second",
      ),
    ).toEqual([
      { kind: "heading", text: [{ kind: "text", text: "Energy" }] },
      {
        kind: "p",
        lines: [
          [
            { kind: "text", text: "Mitochondria make " },
            { kind: "strong", text: "ATP" },
            { kind: "text", text: "," },
          ],
          [
            { kind: "text", text: "the cell's " },
            { kind: "code", text: "fuel" },
            { kind: "text", text: "." },
          ],
        ],
      },
      {
        kind: "ul",
        items: [
          [
            { kind: "text", text: "one " },
            { kind: "em", text: "small" },
          ],
          [{ kind: "text", text: "two" }],
        ],
      },
      {
        kind: "ol",
        items: [[{ kind: "text", text: "first" }], [{ kind: "text", text: "second" }]],
      },
    ]);
  });

  it("keeps markup as text and ignores blank runs", () => {
    expect(parseMarkdown("<b>hi</b>\n\n\n2 * 3 = 6")).toEqual([
      { kind: "p", lines: [[{ kind: "text", text: "<b>hi</b>" }]] },
      { kind: "p", lines: [[{ kind: "text", text: "2 * 3 = 6" }]] },
    ]);
  });
});
