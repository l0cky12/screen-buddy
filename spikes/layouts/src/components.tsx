/** Pieces every layout reuses, so the layouts only differ in arrangement. */
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { Artifact, Source } from "@workspace/index.ts";
import { useWorkspace } from "./workspace.tsx";

type Diagram = Extract<Artifact, { kind: "diagram" }>;

export function Status() {
  const { notice } = useWorkspace();
  return (
    <p role="status" className="status">
      {notice}
    </p>
  );
}

/** A drop target with a real "Choose files" button, which is the keyboard and phone path. */
export function DropZone() {
  const { addFiles } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const hintId = useId();

  const accept = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      role="group"
      aria-label="Add sources"
      aria-describedby={hintId}
      className={`dropzone${over ? " over" : ""}`}
      onDragEnter={(e) => (accept(e), setOver(true))}
      onDragOver={(e) => (accept(e), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        accept(e);
        setOver(false);
        void addFiles([...e.dataTransfer.files]);
      }}
    >
      <p className="dropzone-title">Drop your files here</p>
      <p id={hintId} className="muted">
        Worksheets, textbook pages or photos of your notes. PDF, PNG, JPG or WebP.
      </p>
      <button type="button" onClick={() => input.current?.click()}>
        Choose files
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="application/pdf,image/png,image/jpeg,image/webp"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function Thumb({ source }: { source: Source }) {
  const { readFileUrl } = useWorkspace();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (source.kind !== "image") return;
    let revoke = "";
    void readFileUrl(source.file).then((u) => setUrl((revoke = u)));
    return () => URL.revokeObjectURL(revoke);
  }, [source, readFileUrl]);
  if (source.kind === "image" && url) return <img src={url} alt="" className="thumb" />;
  return (
    <span className="thumb thumb-icon" aria-hidden="true">
      {source.kind === "pdf" ? "PDF" : "…"}
    </span>
  );
}

function describe(source: Source) {
  if (source.kind === "pdf") return `PDF, ${source.pageCount} ${source.pageCount === 1 ? "page" : "pages"}`;
  if (source.kind === "image") return `Photo, ${source.width} by ${source.height}`;
  return source.kind === "note" ? "Note" : "Pasted text";
}

export function SourceList() {
  const { topic } = useWorkspace();
  if (!topic?.sources.length) return <p className="muted">Nothing added yet.</p>;
  return (
    <ul aria-label="Sources" className="sources">
      {topic.sources.map((s) => (
        <li key={s.id}>
          <Thumb source={s} />
          <span>
            <strong>{s.title}</strong>
            <br />
            <span className="muted">{describe(s)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Chat() {
  const { chat, draft, ask, topic } = useWorkspace();
  const [text, setText] = useState("");
  const streaming = draft !== null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || streaming) return;
    void ask(text);
    setText("");
  };
  return (
    <div className="chat">
      <div role="log" aria-label="Chat" className="chat-log" aria-busy={streaming} tabIndex={0}>
        {!chat && !streaming && <p className="muted">Ask anything about your files. Your answers show up here.</p>}
        {chat?.messages.map((m) => (
          <p key={m.id} className={`msg ${m.role}`} data-testid={`${m.role}-message`} data-status={m.role === "assistant" ? m.status : undefined}>
            <span className="who">{m.role === "user" ? "You" : "Study buddy"}</span>
            {m.text}
          </p>
        ))}
        {streaming && (
          <p className="msg assistant" data-testid="assistant-message" data-status="streaming">
            <span className="who">Study buddy</span>
            {draft || "Thinking…"}
          </p>
        )}
      </div>
      <form onSubmit={submit} className="chat-form">
        <label htmlFor="question">Your question</label>
        <div className="row">
          <input
            id="question"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Try: What does the mitochondria do?"
            disabled={!topic}
          />
          <button type="submit" disabled={streaming || !topic}>
            Ask
          </button>
        </div>
      </form>
    </div>
  );
}

const ink = "#1e1e1e";

/** Renders an Excalidraw-like scene as plain SVG. A stand-in for the real Excalidraw viewer. */
export function DiagramView({ diagram }: { diagram: Diagram }) {
  const els = diagram.scene.elements as Array<Record<string, any>>;
  const byId = new Map(els.map((e) => [e.id as string, e]));
  return (
    <figure className="diagram">
      <svg viewBox="0 0 660 260" role="img" aria-label={`Diagram: ${diagram.title}. ${diagram.origin.text}`}>
        <defs>
          <marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 L10 5 L0 10 z" fill={ink} />
          </marker>
        </defs>
        {els.map((e) => {
          if (e.type === "rectangle")
            return <rect key={e.id} x={e.x} y={e.y} width={e.width} height={e.height} rx="10" fill={e.backgroundColor} stroke={ink} strokeWidth="2" strokeDasharray="0.1 0" />;
          if (e.type === "arrow") {
            const [dx = 0, dy = 0] = (e.points as number[][])[1] ?? [];
            return <line key={e.id} x1={e.x} y1={e.y} x2={e.x + dx} y2={e.y + dy} stroke={ink} strokeWidth="2" markerEnd="url(#tip)" />;
          }
          const parent = byId.get(e.containerId);
          return (
            <text key={e.id} x={e.x} y={parent ? parent.y + parent.height / 2 + 5 : e.y} textAnchor="middle" fontSize="16" fill={ink} fontFamily="'Segoe Print','Comic Sans MS',cursive">
              {e.text}
            </text>
          );
        })}
      </svg>
      <figcaption>{diagram.title}</figcaption>
    </figure>
  );
}

export function MakeDiagramButton() {
  const { makeDiagram, drawing, topic } = useWorkspace();
  return (
    <button type="button" className="make-diagram" onClick={() => void makeDiagram()} disabled={drawing || !topic}>
      Make a diagram
    </button>
  );
}
