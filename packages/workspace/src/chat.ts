/**
 * Chat edits on a Topic, as pure functions for `store.updateTopic`.
 *
 * An answer is saved while it arrives: `startExchange` adds the question and an empty
 * `streaming` answer, `updateAnswer` fills it in, and the last update sets its final status. A
 * reload in between keeps what had arrived, and `settleInterrupted` marks it as cut off.
 */
import {
  artifactIdSchema,
  itemIdSchema,
  type Artifact,
  type ChatMessage,
  type ItemId,
  type ProviderId,
  type SourceId,
  type Topic,
} from "./index.ts";

export type ChatArtifact = Extract<Artifact, { kind: "chat" }>;
export type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

/** Shown under an answer that was still arriving when Screen Buddy closed. */
export const INTERRUPTED =
  "This answer was cut off when Screen Buddy closed. Ask again to get the whole answer.";

/** The topic's chat. A topic has at most one; `startExchange` makes it. */
export function chatOf(topic: Topic): ChatArtifact | null {
  return topic.artifacts.find((a): a is ChatArtifact => a.kind === "chat") ?? null;
}

/** Adds the question and an empty `streaming` answer, making the chat if the topic has none. */
export function startExchange(
  topic: Topic,
  ask: { question: string; provider: ProviderId; attachments: SourceId[] },
  now: Date = new Date(),
): { topic: Topic; answerId: ItemId } {
  const at = now.toISOString();
  const answerId = itemIdSchema.parse(crypto.randomUUID());
  const messages: ChatMessage[] = [
    {
      id: itemIdSchema.parse(crypto.randomUUID()),
      role: "user",
      text: ask.question.trim(),
      createdAt: at,
      attachments: ask.attachments,
    },
    {
      id: answerId,
      role: "assistant",
      text: "",
      createdAt: at,
      provider: ask.provider,
      status: "streaming",
    },
  ];
  const existing = chatOf(topic);
  const sourceIds = [...new Set([...(existing?.sourceIds ?? []), ...ask.attachments])].slice(-50);
  const chat: ChatArtifact = existing
    ? { ...existing, updatedAt: at, sourceIds, messages: [...existing.messages, ...messages] }
    : {
        id: artifactIdSchema.parse(crypto.randomUUID()),
        kind: "chat",
        title: "Chat",
        createdAt: at,
        updatedAt: at,
        sourceIds,
        messages,
      };
  const artifacts = existing
    ? topic.artifacts.map((a) => (a.id === existing.id ? chat : a))
    : [...topic.artifacts, chat];
  return { topic: { ...topic, artifacts }, answerId };
}

/** Changes one answer. Leaves the topic as it is when the answer is gone. */
export function updateAnswer(
  topic: Topic,
  answerId: ItemId,
  change: Partial<Pick<AssistantMessage, "text" | "status" | "error">>,
  now: Date = new Date(),
): Topic {
  const chat = chatOf(topic);
  if (!chat?.messages.some((m) => m.id === answerId && m.role === "assistant")) return topic;
  const messages = chat.messages.map((m) =>
    m.id === answerId && m.role === "assistant" ? { ...m, ...change } : m,
  );
  const updated: ChatArtifact = { ...chat, messages, updatedAt: now.toISOString() };
  return { ...topic, artifacts: topic.artifacts.map((a) => (a.id === chat.id ? updated : a)) };
}

/**
 * Marks every `streaming` answer that is not arriving right now (not in `live`) as cut off,
 * keeping the text that had arrived. Returns null when there is nothing to mark.
 */
export function settleInterrupted(topic: Topic, live: ReadonlySet<ItemId>): Topic | null {
  const stale = chatOf(topic)?.messages.filter(
    (m) => m.role === "assistant" && m.status === "streaming" && !live.has(m.id),
  );
  if (!stale?.length) return null;
  return stale.reduce(
    (t, m) => updateAnswer(t, m.id, { status: "error", error: INTERRUPTED }),
    topic,
  );
}
