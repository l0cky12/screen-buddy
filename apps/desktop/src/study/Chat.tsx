/**
 * A minimal topic chat so "Ask about this" has somewhere to land. Workstream (a) owns the real
 * chat; when it merges, the host passes its own `onAsk` and this file goes away.
 */
import { useState } from "react";
import { askOnce, artifactsOf, newArtifactId, newItemId, type AskFn } from "@screen-buddy/study";
import type { ChatMessage, ItemId, ProviderId, Topic } from "@screen-buddy/workspace";
import type { ChatQuestion, Update } from "./types";

export const TUTOR_SYSTEM =
  "You are a patient tutor for a high school or college student. Explain in plain words, step by step, and keep it short.";

type Assistant = Extract<ChatMessage, { role: "assistant" }>;

function setAnswer(topic: Topic, id: ItemId, patch: Partial<Assistant>): Topic {
  return {
    ...topic,
    artifacts: topic.artifacts.map((a) =>
      a.kind === "chat"
        ? {
            ...a,
            messages: a.messages.map((m) =>
              m.id === id && m.role === "assistant" ? { ...m, ...patch } : m,
            ),
          }
        : a,
    ),
  };
}

/** Appends the question and an empty streaming answer to the topic's chat, making the chat if needed. */
function addTurn(
  topic: Topic,
  question: ChatQuestion,
  answerId: ItemId,
  provider: ProviderId,
  now: Date,
): Topic {
  const at = now.toISOString();
  const messages: ChatMessage[] = [
    {
      id: newItemId(),
      role: "user",
      text: question.text.slice(0, 8000),
      createdAt: at,
      attachments: question.sourceIds,
    },
    { id: answerId, role: "assistant", text: "", createdAt: at, provider, status: "streaming" },
  ];
  const chat = artifactsOf(topic, "chat")[0];
  if (chat)
    return {
      ...topic,
      artifacts: topic.artifacts.map((a) =>
        a === chat ? { ...chat, updatedAt: at, messages: [...chat.messages, ...messages] } : a,
      ),
    };
  return {
    ...topic,
    artifacts: [
      ...topic.artifacts,
      {
        kind: "chat",
        id: newArtifactId(),
        title: "Chat",
        createdAt: at,
        updatedAt: at,
        sourceIds: [],
        messages,
      },
    ],
  };
}

export async function sendToChat(
  update: Update,
  ask: AskFn,
  provider: ProviderId,
  question: ChatQuestion,
  onText: (t: string) => void,
) {
  const answerId = newItemId();
  if (!(await update((t) => addTurn(t, question, answerId, provider, new Date())))) return;
  const result = await askOnce(
    ask,
    { system: TUTOR_SYSTEM, prompt: question.text, attachments: question.attachments },
    onText,
  );
  await update((t) =>
    setAnswer(
      t,
      answerId,
      result.ok
        ? { text: result.answer, status: "complete" }
        : { status: "error", error: result.message },
    ),
  );
  onText("");
}

export function Chat({
  topic,
  streaming,
  onSend,
}: {
  topic: Topic;
  streaming: string;
  onSend: (text: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const messages = artifactsOf(topic, "chat")[0]?.messages ?? [];
  return (
    <section className="study-chat" aria-labelledby="chat-heading">
      <h2 id="chat-heading">Chat</h2>
      <ol aria-live="polite">
        {messages.map((m) => (
          <li key={m.id} data-role={m.role}>
            <span className="study-sr">{m.role === "user" ? "You:" : "Tutor:"} </span>
            {m.role === "assistant" && m.status === "streaming" ? streaming || "Thinking…" : m.text}
            {m.role === "assistant" && m.status === "error" && (
              <span className="study-error">{m.error}</span>
            )}
          </li>
        ))}
      </ol>
      {!messages.length && (
        <p className="study-muted">Questions you ask, and marks you ask about, show up here.</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          onSend(draft.trim());
          setDraft("");
        }}
      >
        <label>
          <span className="study-sr">Your question</span>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask a question"
          />
        </label>
        <button type="submit" className="sb-primary" disabled={!draft.trim()}>
          Ask
        </button>
      </form>
    </section>
  );
}
