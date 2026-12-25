import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { newTopic, sourceSchema, topicSchema, type Topic } from "./index.ts";
import { createWorkspaceStore, WorkspaceError, type FileSystemPort } from "./store.ts";
import { memoryFileSystem } from "./memory.ts";
import { fileSystemPortContract } from "./testing.ts";

async function nodeFileSystem(): Promise<FileSystemPort> {
  const root = await mkdtemp(join(tmpdir(), "sb-workspace-"));
  const abs = (path: string) => join(root, ...path.split("/"));
  const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
  return {
    readText: (path) =>
      readFile(abs(path), "utf8").catch((e) => (missing(e) ? null : Promise.reject(e))),
    async writeTextAtomic(path, text) {
      await mkdir(dirname(abs(path)), { recursive: true });
      await writeFile(`${abs(path)}.tmp`, text);
      await rename(`${abs(path)}.tmp`, abs(path));
    },
    readBytes: (path) =>
      readFile(abs(path)).then(
        (b) => new Uint8Array(b),
        (e) => (missing(e) ? null : Promise.reject(e)),
      ),
    async writeBytes(path, bytes) {
      await mkdir(dirname(abs(path)), { recursive: true });
      await writeFile(abs(path), bytes);
    },
    list: (path) => readdir(abs(path)).catch((e) => (missing(e) ? [] : Promise.reject(e))),
    removeTree: (path) => rm(abs(path), { recursive: true, force: true }),
  };
}

fileSystemPortContract("memory", async () => memoryFileSystem());
fileSystemPortContract("node", nodeFileSystem);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const id = () => crypto.randomUUID();
const at = "2026-12-24T12:00:00.000Z";

function studyTopic(): Topic {
  const topic = newTopic("Cell biology", new Date(at));
  const noteId = id();
  return topicSchema.parse({
    ...topic,
    sources: [
      { id: noteId, kind: "note", title: "Lecture 4", addedAt: at, markdown: "ATP synthase" },
    ],
    artifacts: [
      {
        id: id(),
        kind: "chat",
        title: "What makes ATP?",
        createdAt: at,
        updatedAt: at,
        sourceIds: [noteId],
        messages: [
          { id: id(), role: "user", text: "What makes ATP?", createdAt: at, attachments: [noteId] },
          {
            id: id(),
            role: "assistant",
            text: "ATP synthase.",
            createdAt: at,
            provider: "codex",
            status: "complete",
          },
        ],
      },
      {
        id: id(),
        kind: "annotations",
        title: "Highlights",
        createdAt: at,
        updatedAt: at,
        sourceIds: [noteId],
        sourceId: noteId,
        marks: [
          { id: id(), anchor: { kind: "text", start: 0, end: 3 }, body: "Enzyme", createdAt: at },
        ],
      },
    ],
  });
}

describe("topic schema", () => {
  it("rejects references to sources the topic does not have", () => {
    const topic = studyTopic();
    const chat = topic.artifacts[0]!;
    const broken = { ...topic, artifacts: [{ ...chat, sourceIds: [id()] }] };
    expect(topicSchema.safeParse(broken).success).toBe(false);
  });

  it("rejects a mark whose anchor does not fit its source", () => {
    const topic = studyTopic();
    const marks = topic.artifacts[1]!;
    if (marks.kind !== "annotations") throw new Error("fixture");
    const wrong = {
      ...marks,
      marks: [
        {
          ...marks.marks[0]!,
          anchor: { kind: "pdf", page: 1, rect: { x: 0, y: 0, width: 0.5, height: 0.5 } },
        },
      ],
    };
    expect(
      topicSchema.safeParse({ ...topic, artifacts: [topic.artifacts[0], wrong] }).success,
    ).toBe(false);
  });

  it("accepts a flashcard deck and rejects a card outside the Leitner boxes", () => {
    const topic = studyTopic();
    const card = {
      id: id(),
      front: "What makes ATP?",
      back: "ATP synthase",
      createdAt: at,
      box: 0,
    };
    const deck = (box: number) => ({
      id: id(),
      kind: "flashcards",
      title: "Cell biology cards",
      createdAt: at,
      updatedAt: at,
      sourceIds: [topic.sources[0]!.id],
      cards: [{ ...card, box }],
    });
    const withDeck = (box: number) => ({ ...topic, artifacts: [...topic.artifacts, deck(box)] });
    expect(topicSchema.safeParse(withDeck(4)).success).toBe(true);
    expect(topicSchema.safeParse(withDeck(5)).success).toBe(false);
  });

  it("accepts a picture the AI drew, stored as an image file", () => {
    const topic = studyTopic();
    const art = (mediaType: string) => ({
      id: id(),
      kind: "art",
      title: "Plant cell",
      createdAt: at,
      updatedAt: at,
      sourceIds: [],
      prompt: "Draw a plant cell",
      file: { path: `files/${"a".repeat(64)}.png`, mediaType, bytes: 10, sha256: "a".repeat(64) },
    });
    const withArt = (mediaType: string) => ({ ...topic, artifacts: [art(mediaType)] });
    expect(topicSchema.safeParse(withArt("image/png")).success).toBe(true);
    expect(topicSchema.safeParse(withArt("application/pdf")).success).toBe(false);
  });
});

describe.each([
  ["memory", async () => memoryFileSystem()],
  ["node", nodeFileSystem],
] as const)("workspace store on %s", (_, make) => {
  it("round-trips a topic and lists it", async () => {
    const store = createWorkspaceStore(await make());
    const topic = studyTopic();
    await store.writeTopic(topic);
    expect(await store.readTopic(topic.id)).toEqual(topic);
    const { topics, unreadable } = await store.listTopics();
    expect(unreadable).toEqual([]);
    expect(topics).toEqual([
      {
        id: topic.id,
        title: "Cell biology",
        createdAt: at,
        updatedAt: at,
        sourceCount: 1,
        artifactCount: 2,
      },
    ]);
  });

  it("stores files by content, idempotently, and detects tampering", async () => {
    const fs = await make();
    const store = createWorkspaceStore(fs);
    const topic = studyTopic();
    const first = await store.writeFile(topic.id, PNG, "image/png");
    const second = await store.writeFile(topic.id, PNG, "image/png");
    expect(second).toEqual(first);
    expect(first.path).toMatch(/^files\/[0-9a-f]{64}\.png$/);
    expect(Array.from(await store.readFile(topic.id, first))).toEqual(Array.from(PNG));
    await fs.writeBytes(`topics/${topic.id}/${first.path}`, new Uint8Array(PNG.length));
    await expect(store.readFile(topic.id, first)).rejects.toThrow(WorkspaceError);
  });

  it("reports an unreadable topic folder instead of hiding it", async () => {
    const fs = await make();
    const store = createWorkspaceStore(fs);
    await store.writeTopic(studyTopic());
    await fs.writeTextAtomic(`topics/${id()}/topic.json`, "{not json");
    const { topics, unreadable } = await store.listTopics();
    expect(topics).toHaveLength(1);
    expect(unreadable).toHaveLength(1);
  });

  it("applies overlapping updates to one topic in order without losing any", async () => {
    const store = createWorkspaceStore(await make(), () => new Date("2026-12-25T08:00:00.000Z"));
    const topic = studyTopic();
    await store.writeTopic(topic);
    const rename = (title: string) => (t: Topic) => ({ ...t, title: `${t.title} ${title}` });
    await Promise.all(["a", "b", "c"].map((s) => store.updateTopic(topic.id, rename(s))));
    const saved = await store.readTopic(topic.id);
    expect(saved?.title).toBe("Cell biology a b c");
    expect(saved?.updatedAt).toBe("2026-12-25T08:00:00.000Z");
  });

  it("keeps the queue moving after a failed update and reports a missing topic", async () => {
    const store = createWorkspaceStore(await make());
    const topic = studyTopic();
    await store.writeTopic(topic);
    const bad = store.updateTopic(topic.id, (t) => ({ ...t, title: "" }));
    const good = store.updateTopic(topic.id, (t) => ({ ...t, title: "Cells" }));
    await expect(bad).rejects.toThrow(WorkspaceError);
    expect((await good).title).toBe("Cells");
    await expect(store.updateTopic(newTopic("Gone").id, (t) => t)).rejects.toMatchObject({
      reason: "missing_topic",
    });
  });

  it("attaches a file in one update and clears files nothing cites", async () => {
    const store = createWorkspaceStore(await make());
    const topic = studyTopic();
    await store.writeTopic(topic);
    const saved = await store.attachFile(topic.id, PNG, "image/png", (t, file) => ({
      ...t,
      sources: [
        ...t.sources,
        sourceSchema.parse({
          id: id(),
          kind: "image",
          title: "Photo",
          addedAt: at,
          file,
          width: 4,
          height: 3,
        }),
      ],
    }));
    expect(saved.sources).toHaveLength(2);
    const orphan = await store.writeFile(topic.id, new Uint8Array([7, 7, 7]), "image/png");
    expect(await store.removeUnusedFiles(topic.id)).toEqual([orphan.path]);
    expect(await store.removeUnusedFiles(topic.id)).toEqual([]);
    const image = saved.sources[1]!;
    if (image.kind !== "image") throw new Error("fixture");
    expect(Array.from(await store.readFile(topic.id, image.file))).toEqual(Array.from(PNG));
  });

  it("lists topics by creation time, so chatting does not reorder them", async () => {
    const store = createWorkspaceStore(await make());
    const older = newTopic("Older", new Date("2026-12-01T00:00:00.000Z"));
    const newer = newTopic("Newer", new Date("2026-12-02T00:00:00.000Z"));
    await store.writeTopic(older);
    await store.writeTopic(newer);
    await store.updateTopic(older.id, (t) => ({ ...t, title: "Older, edited" }));
    expect((await store.listTopics()).topics.map((t) => t.id)).toEqual([newer.id, older.id]);
  });

  it("lists topics in the student's saved order, with new topics first", async () => {
    const store = createWorkspaceStore(await make());
    const [a, b, c] = ["A", "B", "C"].map((title, day) =>
      newTopic(title, new Date(`2026-12-0${day + 1}T00:00:00.000Z`)),
    );
    for (const t of [a!, b!, c!]) await store.writeTopic(t);
    const titles = async () => (await store.listTopics()).topics.map((t) => t.title);
    expect(await titles()).toEqual(["C", "B", "A"]);
    await store.updateSettings((s) => ({
      ...s,
      topicOrder: [a!.id, c!.id, b!.id, newTopic("Gone").id],
    }));
    expect(await titles()).toEqual(["A", "C", "B"]);
    const d = newTopic("D", new Date("2026-12-09T00:00:00.000Z"));
    await store.writeTopic(d);
    await store.updateTopic(b!.id, (t) => ({ ...t, title: "B, edited" }));
    expect(await titles()).toEqual(["D", "A", "C", "B, edited"]);
  });

  it("keeps settings, serializes their updates and survives a corrupt file", async () => {
    const fs = await make();
    const store = createWorkspaceStore(fs);
    expect(await store.readSettings()).toEqual({ schemaVersion: 1, topicOrder: [] });
    const topic = studyTopic();
    await Promise.all([
      store.updateSettings((s) => ({ ...s, provider: "grok" })),
      store.updateSettings((s) => ({ ...s, openTopic: topic.id })),
    ]);
    expect(await store.readSettings()).toEqual({
      schemaVersion: 1,
      topicOrder: [],
      provider: "grok",
      openTopic: topic.id,
    });
    await expect(
      store.updateSettings((s) => ({ ...s, provider: "gemini" as "grok" })),
    ).rejects.toThrow();
    await fs.writeTextAtomic("workspace.json", "{oops");
    expect(await store.readSettings()).toEqual({ schemaVersion: 1, topicOrder: [] });
    expect((await store.listTopics()).unreadable).toEqual([]);
  });

  it("refuses to write an invalid topic and deletes idempotently", async () => {
    const store = createWorkspaceStore(await make());
    const topic = studyTopic();
    await expect(store.writeTopic({ ...topic, title: "" })).rejects.toThrow(WorkspaceError);
    await store.writeTopic(topic);
    await store.deleteTopic(topic.id);
    await store.deleteTopic(topic.id);
    expect(await store.readTopic(topic.id)).toBeNull();
  });
});
