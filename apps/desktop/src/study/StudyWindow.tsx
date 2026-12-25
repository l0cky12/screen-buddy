/**
 * A host for the study views until workstream (a)'s workspace window mounts them in its artifact
 * panel. It keeps one topic in an in-memory store, adds files, and wires `ask()` to the student's
 * CLI through the native `run_cli` command. Opened in a window labelled "study".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Plus } from "lucide-react";
import { ask, providerIds, type ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { addDeck, artifactsOf, findArtifact, newArtifactId, type AskFn } from "@screen-buddy/study";
import {
  MAX_FILE_BYTES,
  imageMediaTypes,
  newTopic,
  sourceIdSchema,
  type FileMediaType,
  type Topic,
} from "@screen-buddy/workspace";
import { createWorkspaceStore, WorkspaceError } from "@screen-buddy/workspace/store";
import { memoryFileSystem } from "@screen-buddy/workspace/memory";
import { StudyError } from "@screen-buddy/study";
import { prepareDirs, tauriSpawn } from "../wizard/native";
import { Chat, sendToChat } from "./Chat";
import { FlashcardsView } from "./Flashcards";
import { NotesList, NotesView } from "./Notes";
import { pageCount } from "./pdf";
import { SourceViewer } from "./SourceViewer";
import type { ChatQuestion, StudyProps, Target, Update } from "./types";
import "./study.css";

const ASK_TIMEOUT_SECS = 180;

function makeAsk(provider: ProviderId): AskFn {
  return async function* (request) {
    let dirs;
    try {
      dirs = await prepareDirs(provider);
    } catch (error) {
      yield { type: "error", error: { kind: "failed", detail: String(error) } };
      return;
    }
    yield* ask(providers[provider], request, tauriSpawn(ASK_TIMEOUT_SECS), dirs);
  };
}

function plainError(error: unknown) {
  if (error instanceof StudyError) return error.message;
  if (error instanceof WorkspaceError && error.reason === "invalid_topic")
    return "That change couldn't be saved. Check for an empty box and try again.";
  return "That change couldn't be saved. Try again.";
}

async function describeFile(
  file: File,
): Promise<{ mediaType: FileMediaType; bytes: Uint8Array; extra: object } | string> {
  if (file.size > MAX_FILE_BYTES) return `“${file.name}” is bigger than 50 MB. Try a smaller file.`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.type === "application/pdf") {
    const pages = await pageCount(bytes).catch(() => 0);
    return pages
      ? { mediaType: "application/pdf", bytes, extra: { kind: "pdf", pageCount: pages } }
      : `“${file.name}” couldn't be opened as a PDF.`;
  }
  if ((imageMediaTypes as readonly string[]).includes(file.type)) {
    const bitmap = await createImageBitmap(new Blob([bytes])).catch(() => null);
    if (!bitmap) return `“${file.name}” couldn't be opened as a picture.`;
    const extra = { kind: "image", width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { mediaType: file.type as FileMediaType, bytes, extra };
  }
  return `“${file.name}” isn't a PDF or a picture (PNG, JPEG or WebP).`;
}

export function StudyWindow() {
  const store = useMemo(() => createWorkspaceStore(memoryFileSystem()), []);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [provider, setProvider] = useState<ProviderId>("claude");
  const [streaming, setStreaming] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [first] = useState(() => newTopic("My study topic"));
  useEffect(() => {
    void store.writeTopic(first).then(() => setTopic(first));
  }, [store, first]);

  const update: Update = useCallback(
    async (change) => {
      if (!topic) return null;
      try {
        const next = await store.updateTopic(topic.id, change);
        setTopic(next);
        setNotice("");
        return next;
      } catch (error) {
        setNotice(plainError(error));
        return null;
      }
    },
    [store, topic],
  );
  const askFn = useMemo(() => makeAsk(provider), [provider]);

  if (!topic) return <main className="study-window">Opening…</main>;

  async function addFiles(files: FileList | null) {
    for (const file of files ?? []) {
      const described = await describeFile(file);
      if (typeof described === "string") {
        setNotice(described);
        continue;
      }
      const id = sourceIdSchema.parse(crypto.randomUUID());
      const next = await store
        .attachFile(topic!.id, described.bytes, described.mediaType, (t, ref) => ({
          ...t,
          sources: [
            ...t.sources,
            {
              id,
              title: file.name.slice(0, 120) || "File",
              addedAt: new Date().toISOString(),
              file: ref,
              ...described.extra,
            } as Topic["sources"][number],
          ],
        }))
        .catch((error: unknown) => (setNotice(plainError(error)), null));
      if (next) {
        setTopic(next);
        setTarget({ kind: "source", id });
      }
    }
  }

  async function newDeck() {
    const id = newArtifactId();
    if (
      await update((t) =>
        addDeck(
          t,
          { id, title: `Flashcards ${artifactsOf(t, "flashcards").length + 1}` },
          new Date(),
        ),
      )
    )
      setTarget({ kind: "flashcards", id });
  }

  const onAsk = (question: ChatQuestion) =>
    void sendToChat(update, askFn, provider, question, setStreaming);
  const props: StudyProps = { topic, store, update, ask: askFn, open: setTarget };
  const source =
    target?.kind === "source" ? topic.sources.find((s) => s.id === target.id) : undefined;
  const note = target?.kind === "notes" ? findArtifact(topic, "notes", target.id) : undefined;
  const deck =
    target?.kind === "flashcards" ? findArtifact(topic, "flashcards", target.id) : undefined;

  return (
    <div className="study-window">
      <nav className="study-sidebar" aria-label="Topic">
        <h1>{topic.title}</h1>
        <label className="study-provider">
          Your AI
          <select value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)}>
            {providerIds.map((id) => (
              <option key={id} value={id}>
                {providers[id].name}
              </option>
            ))}
          </select>
        </label>
        <section className="study-list" aria-labelledby="files-heading">
          <div className="study-list-head">
            <h2 id="files-heading">Files</h2>
            <button
              type="button"
              className="sb-icon-button"
              onClick={() => fileInput.current?.click()}
              aria-label="Add a PDF or picture"
            >
              <FileUp size={18} aria-hidden />
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              multiple
              accept="application/pdf,image/png,image/jpeg,image/webp"
              aria-label="Add a PDF or picture"
              onChange={(e) => {
                void addFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
          <ul>
            {topic.sources.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="study-item"
                  aria-current={source?.id === s.id ? "true" : undefined}
                  onClick={() => setTarget({ kind: "source", id: s.id })}
                >
                  {s.title}
                </button>
              </li>
            ))}
          </ul>
          {!topic.sources.length && <p className="study-muted">No files yet.</p>}
        </section>
        <NotesList
          topic={topic}
          update={update}
          selected={note?.id}
          onSelect={(id) => setTarget({ kind: "notes", id })}
        />
        <section className="study-list" aria-labelledby="decks-heading">
          <div className="study-list-head">
            <h2 id="decks-heading">Flashcards</h2>
            <button
              type="button"
              className="sb-icon-button"
              onClick={() => void newDeck()}
              aria-label="New deck"
            >
              <Plus size={18} aria-hidden />
            </button>
          </div>
          <ul>
            {artifactsOf(topic, "flashcards").map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="study-item"
                  aria-current={deck?.id === d.id ? "true" : undefined}
                  onClick={() => setTarget({ kind: "flashcards", id: d.id })}
                >
                  {d.title} <span className="study-muted">({d.cards.length})</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </nav>
      <main className="study-main">
        <p className="study-notice" role="status">
          {notice}
        </p>
        {source ? (
          <SourceViewer key={source.id} {...props} source={source} onAsk={onAsk} />
        ) : note ? (
          <NotesView key={note.id} {...props} artifact={note} />
        ) : deck ? (
          <FlashcardsView key={deck.id} {...props} artifact={deck} />
        ) : (
          <div className="study-view study-empty">
            <h2>Start studying</h2>
            <p>Add a PDF or a picture, write a note, or make flashcards.</p>
            <button type="button" className="sb-primary" onClick={() => fileInput.current?.click()}>
              <FileUp size={18} aria-hidden /> Add a PDF or picture
            </button>
          </div>
        )}
      </main>
      <Chat
        topic={topic}
        streaming={streaming}
        onSend={(text) => onAsk({ text, sourceIds: [], attachments: [] })}
      />
    </div>
  );
}
