import { describe, expect, it } from "vitest";
import { chatOf, INTERRUPTED, settleInterrupted, startExchange, updateAnswer } from "./chat.ts";
import { newTopic, sourceIdSchema, topicSchema, type ItemId, type Topic } from "./index.ts";
import { createWorkspaceStore } from "./store.ts";
import { memoryFileSystem } from "./memory.ts";

const withNote = (): Topic => {
  const topic = newTopic("Cell biology");
  return {
    ...topic,
    sources: [
      {
        id: sourceIdSchema.parse(crypto.randomUUID()),
        title: "Notes",
        addedAt: topic.createdAt,
        kind: "note",
        markdown: "Mitochondria make ATP.",
      },
    ],
  };
};

describe("chat edits", () => {
  it("adds a question and an empty streaming answer, making the chat once", () => {
    const topic = withNote();
    const note = topic.sources[0]!.id;
    const first = startExchange(topic, {
      question: " What is ATP? ",
      provider: "claude",
      attachments: [note],
    });
    const second = startExchange(first.topic, {
      question: "And ADP?",
      provider: "grok",
      attachments: [],
    });

    const chats = second.topic.artifacts.filter((a) => a.kind === "chat");
    expect(chats).toHaveLength(1);
    const messages = chatOf(second.topic)!.messages;
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "What is ATP?"],
      ["assistant", ""],
      ["user", "And ADP?"],
      ["assistant", ""],
    ]);
    expect(messages[0]).toMatchObject({ attachments: [note] });
    expect(messages[1]).toMatchObject({
      id: first.answerId,
      status: "streaming",
      provider: "claude",
    });
    expect(chatOf(second.topic)!.sourceIds).toEqual([note]);
    expect(topicSchema.safeParse(second.topic).success).toBe(true);
  });

  it("fills in one answer and leaves the topic alone when the answer is gone", () => {
    const { topic, answerId } = startExchange(withNote(), {
      question: "Q?",
      provider: "codex",
      attachments: [],
    });
    const done = updateAnswer(topic, answerId, { text: "ATP is energy.", status: "complete" });
    expect(chatOf(done)!.messages[1]).toMatchObject({ text: "ATP is energy.", status: "complete" });
    expect(updateAnswer(done, crypto.randomUUID() as ItemId, { text: "x" })).toBe(done);
  });

  it("marks answers that stopped arriving as cut off, keeping their text", () => {
    const a = startExchange(withNote(), { question: "One?", provider: "claude", attachments: [] });
    const b = startExchange(updateAnswer(a.topic, a.answerId, { text: "Half an ans" }), {
      question: "Two?",
      provider: "claude",
      attachments: [],
    });

    const settled = settleInterrupted(b.topic, new Set([b.answerId]))!;
    const [, cut, , live] = chatOf(settled)!.messages;
    expect(cut).toMatchObject({ text: "Half an ans", status: "error", error: INTERRUPTED });
    expect(live).toMatchObject({ status: "streaming" });
    expect(settleInterrupted(settled, new Set([b.answerId]))).toBeNull();
    expect(settleInterrupted(newTopic("Empty"), new Set())).toBeNull();
  });

  it("keeps a half-received answer through a save and reload", async () => {
    const store = createWorkspaceStore(memoryFileSystem());
    const topic = withNote();
    await store.writeTopic(topic);
    let answerId!: ItemId;
    await store.updateTopic(topic.id, (t) => {
      const started = startExchange(t, { question: "Q?", provider: "claude", attachments: [] });
      answerId = started.answerId;
      return started.topic;
    });
    await store.updateTopic(topic.id, (t) => updateAnswer(t, answerId, { text: "Mitochondria" }));

    const reloaded = (await store.readTopic(topic.id))!;
    expect(chatOf(reloaded)!.messages[1]).toMatchObject({
      text: "Mitochondria",
      status: "streaming",
    });
    const settled = await store.updateTopic(topic.id, (t) => settleInterrupted(t, new Set()) ?? t);
    expect(chatOf(settled)!.messages[1]).toMatchObject({ text: "Mitochondria", status: "error" });
  });
});
