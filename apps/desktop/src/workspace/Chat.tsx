/** The open topic's chat: the conversation so far and the question box. */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ChatMessage, Topic } from "@screen-buddy/workspace";
import { chatOf } from "@screen-buddy/workspace/chat";
import { copy } from "../wizard/messages";
import { parseMarkdown, type Inline } from "./markdown";
import { useWorkspace } from "./useWorkspace";

export function Chat({ topic }: { topic: Topic }) {
  const { live, ask, stop } = useWorkspace();
  const [question, setQuestion] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const id = useId();
  const messages = chatOf(topic)?.messages ?? [];
  const arriving = messages.find((m) => m.role === "assistant" && live.has(m.id));
  const liveText = arriving ? live.get(arriving.id) : undefined;

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, liveText]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (arriving) return;
    if (await ask(question)) setQuestion("");
  };

  return (
    <div className="ws-chat">
      <div
        ref={log}
        role="log"
        aria-label="Chat"
        aria-busy={Boolean(arriving)}
        className="ws-log"
        tabIndex={0}
      >
        {messages.length ? (
          messages.map((m) => <Message key={m.id} message={m} liveText={live.get(m.id)} />)
        ) : (
          <p className="ws-muted">Ask anything about your files. Answers show up here.</p>
        )}
      </div>
      <form className="ws-ask" onSubmit={(e) => void submit(e)}>
        <label htmlFor={id}>Your question</label>
        <div className="ws-row">
          <input
            id={id}
            value={question}
            maxLength={8000}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Try: What do mitochondria do?"
          />
          {arriving ? (
            <button type="button" className="ws-secondary" onClick={() => stop(arriving.id)}>
              Stop
            </button>
          ) : (
            <button type="submit" className="ws-primary">
              Ask
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function Message({ message, liveText }: { message: ChatMessage; liveText: string | undefined }) {
  if (message.role === "user")
    return (
      <div className="ws-msg user" data-testid="user-message">
        <span className="ws-who">You</span>
        <p>{message.text}</p>
      </div>
    );
  const status = liveText === undefined ? message.status : "streaming";
  const text = liveText ?? message.text;
  return (
    <div className="ws-msg assistant" data-testid="assistant-message" data-status={status}>
      <span className="ws-who">{copy[message.provider].label}</span>
      {text ? (
        <Answer markdown={text} />
      ) : (
        status === "streaming" && <p className="ws-muted">Thinking…</p>
      )}
      {status === "cancelled" && <p className="ws-note">You stopped this answer.</p>}
      {status === "error" && (
        <p className="ws-note ws-problem">{message.error ?? "Something went wrong."}</p>
      )}
    </div>
  );
}

function inline(parts: Inline[]): ReactNode[] {
  return parts.map((part, i) =>
    part.kind === "strong" ? (
      <strong key={i}>{part.text}</strong>
    ) : part.kind === "em" ? (
      <em key={i}>{part.text}</em>
    ) : part.kind === "code" ? (
      <code key={i}>{part.text}</code>
    ) : (
      part.text
    ),
  );
}

function Answer({ markdown }: { markdown: string }) {
  return parseMarkdown(markdown).map((block, i) => {
    if (block.kind === "heading")
      return (
        <p key={i} className="ws-answer-heading">
          <strong>{inline(block.text)}</strong>
        </p>
      );
    if (block.kind === "p")
      return (
        <p key={i}>
          {block.lines.map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              {inline(line)}
            </span>
          ))}
        </p>
      );
    const List = block.kind;
    return (
      <List key={i}>
        {block.items.map((item, j) => (
          <li key={j}>{inline(item)}</li>
        ))}
      </List>
    );
  });
}
