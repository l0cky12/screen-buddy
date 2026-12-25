import { useEffect, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import {
  addNote,
  editNote,
  newArtifactId,
  removeArtifact,
  searchNotes,
  type Note,
  type NoteHit,
} from "@screen-buddy/study";
import type { SourceId, Topic } from "@screen-buddy/workspace";
import { ConfirmDelete } from "./ConfirmDelete";
import { Markdown } from "./Markdown";
import type { StudyProps, Update } from "./types";

const SAVE_DELAY_MS = 600;

function Snippet({ hit }: { hit: NoteHit }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  hit.ranges.forEach(([start, end], i) => {
    if (start < at) return;
    parts.push(hit.snippet.slice(at, start), <mark key={i}>{hit.snippet.slice(start, end)}</mark>);
    at = end;
  });
  parts.push(hit.snippet.slice(at));
  return <span className="study-snippet">{parts}</span>;
}

/** The topic's notes in the sidebar: search, open, and start a new one. */
export function NotesList({
  topic,
  update,
  selected,
  onSelect,
}: {
  topic: Topic;
  update: Update;
  selected: string | undefined;
  onSelect: (note: Note["id"]) => void;
}) {
  const [query, setQuery] = useState("");
  const hits = searchNotes(topic, query);

  async function create() {
    const id = newArtifactId();
    if (await update((t) => addNote(t, { id, title: "New note" }, new Date()))) onSelect(id);
  }

  return (
    <section className="study-list" aria-labelledby="notes-heading">
      <div className="study-list-head">
        <h2 id="notes-heading">Notes</h2>
        <button type="button" className="sb-icon-button" onClick={create} aria-label="New note">
          <Plus size={18} aria-hidden />
        </button>
      </div>
      <label className="study-search">
        <Search size={16} aria-hidden />
        <span className="study-sr">Search your notes</span>
        <input
          type="search"
          placeholder="Search your notes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {query.trim() && (
        <p className="study-muted" role="status">
          {hits.length === 1 ? "1 note found" : `${hits.length} notes found`}
        </p>
      )}
      <ul>
        {hits.map((hit) => (
          <li key={hit.note.id}>
            <button
              type="button"
              className="study-item"
              aria-current={selected === hit.note.id ? "true" : undefined}
              onClick={() => onSelect(hit.note.id)}
            >
              <strong>{hit.note.title}</strong>
              {query.trim() && hit.snippet && <Snippet hit={hit} />}
            </button>
          </li>
        ))}
      </ul>
      {!hits.length && !query.trim() && <p className="study-muted">No notes yet.</p>}
    </section>
  );
}

type Draft = { title: string; markdown: string };

/** One note: write in Markdown, preview it, link it to files. Saves as the student types. */
export function NotesView({ topic, update, artifact }: StudyProps & { artifact: Note }) {
  const [draft, setDraft] = useState<Draft>({ title: artifact.title, markdown: artifact.markdown });
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [saved, setSaved] = useState<"saved" | "saving" | "failed">("saved");
  const pending = useRef<Draft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  async function flush() {
    clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    const title = next.title.trim() || "Untitled note";
    const ok = await update((t) =>
      editNote(t, artifact.id, { title, markdown: next.markdown }, new Date()),
    );
    if (!pending.current) setSaved(ok ? "saved" : "failed");
  }

  // Whatever is still unsaved when the note closes is saved then.
  const flushOnClose = useRef(flush);
  useEffect(() => {
    flushOnClose.current = flush;
  });
  useEffect(() => () => void flushOnClose.current(), []);

  /** Saves after a pause in typing. */
  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    pending.current = next;
    setSaved("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  function toggleSource(id: SourceId, on: boolean) {
    const ids = on ? [...artifact.sourceIds, id] : artifact.sourceIds.filter((s) => s !== id);
    void update((t) => editNote(t, artifact.id, { sourceIds: ids }, new Date()));
  }

  return (
    <article className="study-view study-note" aria-labelledby="note-heading">
      <h2 id="note-heading" className="study-sr">
        Note: {draft.title || "Untitled note"}
      </h2>
      <div className="study-toolbar">
        <label className="study-title-field">
          <span className="study-sr">Note title</span>
          <input
            value={draft.title}
            onChange={(e) => change({ title: e.target.value })}
            maxLength={120}
          />
        </label>
        <div className="study-tabs" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === "write"} onClick={() => setMode("write")}>
            Write
          </button>
          <button
            type="button"
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            Preview
          </button>
        </div>
        <span className="study-muted" role="status">
          {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved" : "Not saved"}
        </span>
      </div>
      {mode === "write" ? (
        <label className="study-editor">
          <span className="study-sr">Note text</span>
          <textarea
            value={draft.markdown}
            onChange={(e) => change({ markdown: e.target.value })}
            placeholder="Write here. Start a line with # for a heading or - for a list. Put **two stars** around bold words."
          />
        </label>
      ) : (
        <div className="study-preview">
          <Markdown text={draft.markdown} />
        </div>
      )}
      <fieldset className="study-links">
        <legend>Files this note is about</legend>
        {topic.sources.length ? (
          topic.sources.map((source) => (
            <label key={source.id}>
              <input
                type="checkbox"
                checked={artifact.sourceIds.includes(source.id)}
                onChange={(e) => toggleSource(source.id, e.target.checked)}
              />
              {source.title}
            </label>
          ))
        ) : (
          <p className="study-muted">Add a file to this topic to link it here.</p>
        )}
      </fieldset>
      <ConfirmDelete
        label="Delete note"
        question="Delete this note for good?"
        onDelete={() => {
          pending.current = null;
          void update((t) => removeArtifact(t, artifact.id));
        }}
      />
    </article>
  );
}
