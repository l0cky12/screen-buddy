/** The open topic's files: a drop zone with keyboard-friendly buttons, and the list of sources. */
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { FileText, StickyNote, Type } from "lucide-react";
import type { FileRef, Source, Topic, TopicId } from "@screen-buddy/workspace";
import { limitsInWords } from "@screen-buddy/workspace/ingest";
import { useWorkspace } from "./useWorkspace";

export function Sources({ topic }: { topic: Topic }) {
  return (
    <section className="ws-sources" aria-labelledby="sources-h">
      <h3 id="sources-h">Your files</h3>
      <DropZone />
      <SourceList topic={topic} />
    </section>
  );
}

/** Files and text are welcome; a topic being dragged in the sidebar is not. */
const welcome = (e: DragEvent) =>
  e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/plain");

function DropZone() {
  const { addFiles, addText } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [pasting, setPasting] = useState(false);
  const hint = useId();
  const enter = (e: DragEvent) => {
    if (!welcome(e)) return;
    e.preventDefault();
    setOver(true);
  };
  return (
    <div
      role="group"
      aria-label="Add files"
      aria-describedby={hint}
      className={`ws-drop${over ? " over" : ""}`}
      onDragEnter={enter}
      onDragOver={enter}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!welcome(e)) return;
        e.preventDefault();
        // The window adds files dropped anywhere else; this drop is handled here.
        e.stopPropagation();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) void addFiles(files);
        else void addText(e.dataTransfer.getData("text/plain"));
      }}
    >
      <p className="ws-drop-title">Drop your files here</p>
      <p id={hint} className="ws-muted">
        PDFs, photos (PNG, JPG or WebP) and text files. {limitsInWords}
      </p>
      <div className="ws-row">
        <button type="button" className="ws-primary" onClick={() => input.current?.click()}>
          Choose files
        </button>
        <button
          type="button"
          className="ws-secondary"
          aria-expanded={pasting}
          onClick={() => setPasting((p) => !p)}
        >
          Paste text
        </button>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="application/pdf,image/png,image/jpeg,image/webp,text/plain,text/markdown,.txt,.md"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {pasting && <PasteText onDone={() => setPasting(false)} />}
    </div>
  );
}

function PasteText({ onDone }: { onDone: () => void }) {
  const { addText } = useWorkspace();
  const [text, setText] = useState("");
  const id = useId();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await addText(text)) {
      setText("");
      onDone();
    }
  };
  return (
    <form className="ws-paste" onSubmit={(e) => void submit(e)}>
      <label htmlFor={id}>Text to add</label>
      <textarea
        id={id}
        rows={5}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste a paragraph from your textbook or notes"
      />
      <div className="ws-row">
        <button type="submit" className="ws-primary">
          Add text
        </button>
        <button type="button" className="ws-secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function describe(source: Source) {
  switch (source.kind) {
    case "pdf":
      return `PDF, ${source.pageCount} ${source.pageCount === 1 ? "page" : "pages"}`;
    case "image":
      return `Photo, ${source.width} by ${source.height}`;
    case "note":
      return "Text file";
    case "text":
      return "Pasted text";
  }
}

function SourceList({ topic }: { topic: Topic }) {
  if (!topic.sources.length) return <p className="ws-muted">Nothing added yet.</p>;
  return (
    <ul aria-label="Sources" className="ws-source-list">
      {topic.sources.map((s) => (
        <li key={s.id}>
          {s.kind === "image" ? (
            <ImageThumb topicId={topic.id} {...s.file} />
          ) : (
            <span className="ws-thumb" aria-hidden="true">
              {s.kind === "pdf" ? (
                <FileText size={20} />
              ) : s.kind === "note" ? (
                <StickyNote size={20} />
              ) : (
                <Type size={20} />
              )}
            </span>
          )}
          <span className="ws-source-text">
            <strong>{s.title}</strong>
            <span className="ws-muted">{describe(s)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Takes the FileRef's fields one by one, so a topic save that keeps the file keeps the picture. */
function ImageThumb({ topicId, path, mediaType, bytes, sha256 }: FileRef & { topicId: TopicId }) {
  const { store } = useWorkspace();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made = "";
    let gone = false;
    store
      .readFile(topicId, { path, mediaType, bytes, sha256 })
      .then((data) => {
        if (gone) return;
        made = URL.createObjectURL(
          new Blob([data as Uint8Array<ArrayBuffer>], { type: mediaType }),
        );
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [store, topicId, path, mediaType, bytes, sha256]);
  return url ? (
    <img src={url} alt="" className="ws-thumb" />
  ) : (
    <span className="ws-thumb" aria-hidden="true" />
  );
}
