import { describe, expect, it } from "vitest";
import { ask, type AskRequest, type Spawn } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { newTopic, sourceIdSchema, type Topic } from "@screen-buddy/workspace";
import { createWorkspaceStore } from "@screen-buddy/workspace/store";
import { memoryFileSystem } from "@screen-buddy/workspace/memory";
import {
  addCards,
  addDeck,
  deckForSource,
  editCard,
  moveCard,
  removeCard,
  reviewCard,
} from "./decks.ts";
import {
  chatAttachment,
  flashcardRequest,
  makeFlashcards,
  parseFlashcards,
  sourceAttachment,
  type AskFn,
} from "./generate.ts";
import { parseMarkdown } from "./markdown.ts";
import { addMark, describeAnchor, editMark, markQuestion, marksFor, removeMark } from "./marks.ts";
import { newArtifactId, newItemId, StudyError } from "./artifacts.ts";
import { loadFixture, replay, withAnswer } from "./testing.ts";

const now = new Date(Date.UTC(2027, 0, 5, 12));
const pdfId = sourceIdSchema.parse(crypto.randomUUID());
const textId = sourceIdSchema.parse(crypto.randomUUID());
const sha = "a".repeat(64);

function studyTopic(): Topic {
  return {
    ...newTopic("Cell biology", now),
    sources: [
      {
        id: pdfId,
        kind: "pdf",
        title: "Unit 3 slides.pdf",
        addedAt: now.toISOString(),
        pageCount: 2,
        file: { path: `files/${sha}.pdf`, mediaType: "application/pdf", bytes: 10, sha256: sha },
      },
      {
        id: textId,
        kind: "text",
        title: "Pasted",
        addedAt: now.toISOString(),
        text: "Mitochondria make ATP.",
      },
    ],
  };
}

async function storeWith(topic: Topic) {
  const store = createWorkspaceStore(memoryFileSystem(), () => now);
  await store.writeTopic(topic);
  return store;
}

const cardsJson = JSON.stringify({
  cards: [
    { front: "What do mitochondria make?", back: "ATP" },
    { front: "Where does respiration happen?", back: "In the mitochondria" },
    { front: "What is ATP for?", back: "Storing energy the cell uses" },
  ],
});

const askWith =
  (spawn: Spawn, provider = providers.claude): AskFn =>
  (request) =>
    ask(provider, request, spawn, { workDir: "C:/work", profileDir: "C:/profile" });

describe("decks through the workspace store", () => {
  it("add, edit, review, move and remove cards, and every write passes the topic schema", async () => {
    const store = await storeWith(studyTopic());
    const topicId = (await store.listTopics()).topics[0]!.id;
    const deckId = newArtifactId();
    await store.updateTopic(topicId, (t) =>
      addDeck(t, { id: deckId, title: "Slides", sourceIds: [pdfId] }, now),
    );
    let topic = await store.updateTopic(topicId, (t) =>
      addCards(t, deckId, parseFlashcards(cardsJson), now),
    );
    expect(deckForSource(topic, pdfId)?.cards.map((c) => [c.front, c.box])).toEqual([
      ["What do mitochondria make?", 0],
      ["Where does respiration happen?", 0],
      ["What is ATP for?", 0],
    ]);
    const [first, second, third] = deckForSource(topic, pdfId)!.cards;
    await store.updateTopic(topicId, (t) => reviewCard(t, deckId, first!.id, "got_it", now));
    await store.updateTopic(topicId, (t) => moveCard(t, deckId, second!.id, 4, now));
    await store.updateTopic(topicId, (t) =>
      editCard(t, deckId, third!.id, { front: "ATP stores what?", back: "Energy" }, now),
    );
    topic = await store.updateTopic(topicId, (t) => removeCard(t, deckId, second!.id, now));
    expect(
      deckForSource(topic, pdfId)?.cards.map((c) => [c.front, c.box, c.lastReviewedAt]),
    ).toEqual([
      ["What do mitochondria make?", 1, now.toISOString()],
      ["ATP stores what?", 0, undefined],
    ]);
    expect(await store.readTopic(topicId)).toEqual(topic);
  });

  it("refuse a card the schema forbids instead of saving a broken topic", async () => {
    const store = await storeWith(studyTopic());
    const topicId = (await store.listTopics()).topics[0]!.id;
    const deckId = newArtifactId();
    await store.updateTopic(topicId, (t) => addDeck(t, { id: deckId, title: "Slides" }, now));
    await expect(
      store.updateTopic(topicId, (t) => addCards(t, deckId, [{ front: " ", back: "x" }], now)),
    ).rejects.toMatchObject({ reason: "invalid_topic" });
  });
});

describe("marks", () => {
  it("collect in one annotations artifact per source, and edit and delete by id", async () => {
    const store = await storeWith(studyTopic());
    const topicId = (await store.listTopics()).topics[0]!.id;
    const a = newItemId();
    const b = newItemId();
    const rect = { x: 0.1, y: 0.1, width: 0.2, height: 0.1 };
    await store.updateTopic(topicId, (t) =>
      addMark(t, pdfId, { id: a, anchor: { kind: "pdf", page: 2, rect }, body: "Krebs" }, now),
    );
    let topic = await store.updateTopic(topicId, (t) =>
      addMark(t, pdfId, { id: b, anchor: { kind: "pdf", page: 1, rect }, body: "ATP" }, now),
    );
    expect(topic.artifacts.filter((x) => x.kind === "annotations")).toHaveLength(1);
    await store.updateTopic(topicId, (t) => editMark(t, pdfId, a, "Krebs cycle", now));
    topic = await store.updateTopic(topicId, (t) => removeMark(t, pdfId, b, now));
    expect(marksFor(topic, pdfId)?.marks.map((m) => m.body)).toEqual(["Krebs cycle"]);
  });

  it("refuse a mark past the last page of the PDF", async () => {
    const store = await storeWith(studyTopic());
    const topicId = (await store.listTopics()).topics[0]!.id;
    const anchor = { kind: "pdf" as const, page: 3, rect: { x: 0, y: 0, width: 1, height: 1 } };
    await expect(
      store.updateTopic(topicId, (t) =>
        addMark(t, pdfId, { id: newItemId(), anchor, body: "x" }, now),
      ),
    ).rejects.toMatchObject({ reason: "invalid_topic" });
  });

  it("say where they are in plain words and phrase the chat question", () => {
    const topic = studyTopic();
    const [pdf, text] = topic.sources;
    expect(
      describeAnchor(pdf!, { kind: "pdf", page: 2, rect: { x: 0, y: 0, width: 0.2, height: 0.2 } }),
    ).toBe("page 2, top left");
    expect(
      describeAnchor(pdf!, {
        kind: "pdf",
        page: 1,
        rect: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
      }),
    ).toBe("page 1, middle");
    const whole = { x: 0, y: 0, width: 1, height: 1 };
    expect(describeAnchor(pdf!, { kind: "pdf", page: 1, rect: whole })).toBe("the whole of page 1");
    expect(describeAnchor(pdf!, { kind: "image", rect: { ...whole, width: 0.3 } })).toBe(
      "the middle left of the picture",
    );
    expect(describeAnchor(text!, { kind: "text", start: 0, end: 12 })).toBe("“Mitochondria”");
    const mark = {
      id: newItemId(),
      anchor: { kind: "text" as const, start: 0, end: 12 },
      body: "Why?",
      createdAt: now.toISOString(),
    };
    expect(markQuestion(text!, mark)).toBe(
      "Explain this part of “Pasted”: “Mitochondria”. My note on it: Why?",
    );
  });

  it("explain a missing source instead of failing on it", () => {
    expect(() =>
      addMark(
        newTopic("X"),
        pdfId,
        { id: newItemId(), anchor: { kind: "text", start: 0, end: 1 }, body: "x" },
        now,
      ),
    ).toThrow(StudyError);
  });
});

describe("flashcards from the student's AI, replayed from recorded CLI transcripts", () => {
  const request = flashcardRequest("the marked part of page 1", 3, [], "Krebs cycle");

  it.each(["claude", "codex", "grok"] as const)("read 3 cards out of a %s answer", async (id) => {
    const spawn = replay(withAnswer(loadFixture(id, "text"), "```json\n" + cardsJson + "\n```"));
    const result = await makeFlashcards(askWith(spawn, providers[id]), request);
    expect(result).toEqual({ ok: true, cards: parseFlashcards(cardsJson) });
    expect(result.ok && result.cards).toHaveLength(3);
  });

  it("say so in plain words when the answer has no cards", async () => {
    // The real recording: one sentence about photosynthesis, no cards.
    const result = await makeFlashcards(askWith(replay(loadFixture("claude", "text"))), request);
    expect(result).toMatchObject({ ok: false, failure: "no_cards" });
  });

  it.each([
    ["not-signed-in", "not_signed_in"],
    ["rate-limited", "rate_limited"],
  ] as const)("turn a %s transcript into a plain sentence", async (scenario, failure) => {
    for (const id of ["claude", "codex", "grok"] as const) {
      const result = await makeFlashcards(
        askWith(replay(loadFixture(id, scenario)), providers[id]),
        request,
      );
      expect(result, id).toMatchObject({ ok: false, failure });
      expect(!result.ok && result.message).not.toMatch(/error|exit|stderr|json/i);
    }
  });

  it("say so when the AI ran past the time limit and was stopped", async () => {
    const spawn: Spawn = async function* () {
      yield { type: "exit", code: null, reason: "timeout" };
    };
    const result = await makeFlashcards(askWith(spawn), request);
    expect(result).toMatchObject({
      ok: false,
      failure: "timed_out",
      message: expect.stringContaining("took too long"),
    });
  });

  it("tell a ChatGPT student to mark part of a PDF, which it cannot read whole", async () => {
    let started = false;
    const spawn: Spawn = async function* () {
      started = true;
      yield* [];
    };
    const pdf = sourceAttachment(studyTopic().sources[0]!, new Uint8Array([37, 80, 68, 70]));
    const req: AskRequest = flashcardRequest("this PDF", 5, [pdf]);
    const result = await makeFlashcards(askWith(spawn, providers.codex), req);
    expect(started).toBe(false);
    expect(result).toMatchObject({ ok: false, failure: "unsupported_input" });
    expect(!result.ok && result.message).toMatch(/mark the part/i);
  });

  it("asks for a number of cards inside the limits and sends plain file names", () => {
    expect(flashcardRequest("x", 99, []).prompt).toMatch(/exactly 20 flashcards/);
    expect(flashcardRequest("x", 0, []).prompt).toMatch(/exactly 1 flashcards/);
    for (const source of studyTopic().sources)
      expect(sourceAttachment(source).name).toMatch(/^[\w.-]+$/);
  });

  it("parse the other shapes a model might use", () => {
    expect(parseFlashcards('Sure! [{"question":"2+2?","answer":"4"}]')).toEqual([
      { front: "2+2?", back: "4" },
    ]);
    expect(
      parseFlashcards("1. Q: Capital of France?\nA: Paris\n\n**Q:** H2O?\n**A:** Water"),
    ).toEqual([
      { front: "Capital of France?", back: "Paris" },
      { front: "H2O?", back: "Water" },
    ]);
    expect(parseFlashcards(cardsJson, 2)).toHaveLength(2);
    expect(parseFlashcards('{"cards":[{"front":"","back":"x"}]}')).toEqual([]);
  });

  it("make cards from a chat, leaving out answers that did not finish", () => {
    const chat = {
      kind: "chat" as const,
      id: newArtifactId(),
      title: "Chat",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      sourceIds: [],
      messages: [
        {
          id: newItemId(),
          role: "user" as const,
          text: "What is ATP?",
          createdAt: now.toISOString(),
          attachments: [],
        },
        {
          id: newItemId(),
          role: "assistant" as const,
          text: "Energy money.",
          createdAt: now.toISOString(),
          provider: "claude" as const,
          status: "complete" as const,
        },
        {
          id: newItemId(),
          role: "assistant" as const,
          text: "Half",
          createdAt: now.toISOString(),
          provider: "claude" as const,
          status: "error" as const,
        },
      ],
    };
    expect(chatAttachment(chat)).toEqual({
      kind: "text",
      name: "chat.txt",
      text: "Student: What is ATP?\n\nTutor: Energy money.",
    });
  });
});

describe("markdown", () => {
  it("parses the parts study notes use into a tree, never HTML", () => {
    expect(
      parseMarkdown(
        "# Cells\n\nThe **mito** makes *ATP* with `O2`.\n<b>raw</b>\n\n- one\n- two\n\n1. first\n\n```\ncode\n```",
      ),
    ).toEqual([
      { type: "heading", level: 1, children: [{ type: "text", text: "Cells" }] },
      {
        type: "paragraph",
        children: [
          { type: "text", text: "The " },
          { type: "strong", children: [{ type: "text", text: "mito" }] },
          { type: "text", text: " makes " },
          { type: "em", children: [{ type: "text", text: "ATP" }] },
          { type: "text", text: " with " },
          { type: "code", text: "O2" },
          { type: "text", text: ". <b>raw</b>" },
        ],
      },
      {
        type: "list",
        ordered: false,
        items: [[{ type: "text", text: "one" }], [{ type: "text", text: "two" }]],
      },
      { type: "list", ordered: true, items: [[{ type: "text", text: "first" }]] },
      { type: "code", text: "code" },
    ]);
  });
});
