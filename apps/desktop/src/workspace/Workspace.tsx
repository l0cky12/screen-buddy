/**
 * The main study window, layout A from spikes/layouts: topics on the left, then the open topic's
 * files next to its chat, with what was made from them under the chat.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { providerIds, type ProviderId, type Topic, type TopicId } from "@screen-buddy/workspace";
import { copy } from "../wizard/messages";
import { ArtifactPanel } from "./artifacts";
import { Chat } from "./Chat";
import { Sources } from "./Sources";
import {
  useWorkspace,
  useWorkspaceController,
  WorkspaceContext,
  type WorkspaceDeps,
} from "./useWorkspace";
import "./workspace.css";

const TOPIC_TYPE = "application/x-screen-buddy-topic";
const topicButtonId = (id: TopicId) => `topic-${id}`;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function Workspace({ deps }: { deps: WorkspaceDeps }) {
  const workspace = useWorkspaceController(deps);
  const { addFiles } = workspace;

  // Tauri's own drop handler is off for this window, so a file dropped outside the drop zone would
  // open in the window. Add it to the open topic instead.
  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const over = (e: DragEvent) => {
      if (files(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      void addFiles([...e.dataTransfer!.files]);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [addFiles]);

  return (
    <WorkspaceContext value={workspace}>
      <div className="ws">
        <aside aria-label="Topics" className="ws-side">
          <h1>Screen Buddy</h1>
          <TopicList />
          <NewTopicForm />
          <AiPicker />
        </aside>
        <main className="ws-main">
          <p role="status" className="ws-status">
            {workspace.notice}
          </p>
          {workspace.topic ? (
            <TopicView topic={workspace.topic} />
          ) : (
            workspace.ready && (
              <section className="ws-empty" aria-labelledby="start-h">
                <h2 id="start-h">Start with a topic</h2>
                <p>
                  A topic is one subject you're studying, like a class or a test. Give it a name on
                  the left, then add your worksheets, notes or photos and ask questions about them.
                </p>
              </section>
            )
          )}
        </main>
      </div>
    </WorkspaceContext>
  );
}

function TopicList() {
  const { topics, topic, openTopic, moveTopic } = useWorkspace();
  const [dragged, setDragged] = useState<TopicId | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const hint = useId();
  if (!topics.length) return <p className="ws-muted">No topics yet.</p>;

  const move = (id: TopicId, to: number) =>
    void moveTopic(id, to).then(() => document.getElementById(topicButtonId(id))?.focus());
  const keys = (e: KeyboardEvent, id: TopicId, index: number) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    move(id, index + (e.key === "ArrowUp" ? -1 : 1));
  };
  const end = () => {
    setDragged(null);
    setTarget(null);
  };

  return (
    <nav aria-label="Your topics" className="ws-topics-nav">
      <ol className="ws-topics">
        {topics.map((t, index) => (
          <li
            key={t.id}
            draggable
            className={[
              dragged === t.id && "dragging",
              target === index && dragged !== t.id && "drop-target",
            ]
              .filter(Boolean)
              .join(" ")}
            onDragStart={(e) => {
              e.dataTransfer.setData(TOPIC_TYPE, t.id);
              e.dataTransfer.effectAllowed = "move";
              setDragged(t.id);
            }}
            onDragOver={(e) => {
              if (!dragged) return;
              e.preventDefault();
              e.stopPropagation();
              setTarget(index);
            }}
            onDrop={(e) => {
              if (!dragged) return;
              e.preventDefault();
              e.stopPropagation();
              move(dragged, index);
              end();
            }}
            onDragEnd={end}
          >
            <button
              id={topicButtonId(t.id)}
              type="button"
              aria-current={topic?.id === t.id ? "page" : undefined}
              aria-describedby={hint}
              onClick={() => void openTopic(t.id)}
              onKeyDown={(e) => keys(e, t.id, index)}
            >
              <span className="ws-topic-title">{t.title}</span>
              <span className="ws-topic-meta">{plural(t.sourceCount, "file")}</span>
            </button>
          </li>
        ))}
      </ol>
      <p id={hint} className="ws-muted ws-hint">
        Drag topics to put them in your order, or press Alt and an arrow key.
      </p>
    </nav>
  );
}

function NewTopicForm() {
  const { createTopic } = useWorkspace();
  const [title, setTitle] = useState("");
  const id = useId();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await createTopic(title)) setTitle("");
  };
  return (
    <form className="ws-new-topic" onSubmit={(e) => void submit(e)}>
      <label htmlFor={id}>New topic</label>
      <input
        id={id}
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="For example: Cell biology"
      />
      <button type="submit" className="ws-primary">
        Create topic
      </button>
    </form>
  );
}

function AiPicker() {
  const { provider, chooseProvider, openSetup } = useWorkspace();
  const id = useId();
  return (
    <div className="ws-ai">
      <label htmlFor={id}>AI that answers</label>
      <select
        id={id}
        value={provider ?? ""}
        onChange={(e) => void chooseProvider(e.target.value as ProviderId)}
      >
        {!provider && (
          <option value="" disabled>
            Pick one
          </option>
        )}
        {providerIds.map((p) => (
          <option key={p} value={p}>
            {copy[p].label}
          </option>
        ))}
      </select>
      <button type="button" className="ws-link" onClick={openSetup}>
        Set up an AI
      </button>
    </div>
  );
}

function TopicView({ topic }: { topic: Topic }) {
  return (
    <>
      <TopicHeader topic={topic} />
      <div className="ws-cols">
        <Sources topic={topic} />
        <section className="ws-chat-col" aria-labelledby="chat-h">
          <h3 id="chat-h">Ask a question</h3>
          <Chat topic={topic} />
          <ArtifactPanel topic={topic} />
        </section>
      </div>
    </>
  );
}

function TopicHeader({ topic }: { topic: Topic }) {
  const { topics, renameTopic, moveTopic } = useWorkspace();
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const rename = useRef<HTMLButtonElement>(null);
  const id = useId();
  const index = topics.findIndex((t) => t.id === topic.id);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (editing !== null && (await renameTopic(topic.id, editing))) {
      setEditing(null);
      requestAnimationFrame(() => rename.current?.focus());
    }
  };
  const cancel = () => {
    setEditing(null);
    requestAnimationFrame(() => rename.current?.focus());
  };

  return (
    <header className="ws-head">
      {editing === null ? (
        <h2>{topic.title}</h2>
      ) : (
        <form className="ws-rename" onSubmit={(e) => void save(e)}>
          <label htmlFor={id} className="ws-sr-only">
            Topic name
          </label>
          <input
            id={id}
            value={editing}
            maxLength={120}
            autoFocus
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && cancel()}
          />
          <button type="submit" className="ws-primary">
            Save
          </button>
          <button type="button" className="ws-secondary" onClick={cancel}>
            Cancel
          </button>
        </form>
      )}
      {editing === null && (
        <div className="ws-head-actions" role="group" aria-label="Topic">
          <button
            ref={rename}
            type="button"
            className="ws-secondary"
            onClick={() => setEditing(topic.title)}
          >
            <Pencil size={16} aria-hidden="true" /> Rename
          </button>
          <button
            type="button"
            className="ws-secondary ws-icon"
            aria-label="Move topic up"
            title="Move topic up"
            disabled={index <= 0}
            onClick={() => void moveTopic(topic.id, index - 1)}
          >
            <ArrowUp size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ws-secondary ws-icon"
            aria-label="Move topic down"
            title="Move topic down"
            disabled={index < 0 || index >= topics.length - 1}
            onClick={() => void moveTopic(topic.id, index + 1)}
          >
            <ArrowDown size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ws-secondary ws-danger"
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={16} aria-hidden="true" /> Delete
          </button>
        </div>
      )}
      <DeleteDialog topic={topic} open={deleting} onClose={() => setDeleting(false)} />
    </header>
  );
}

function DeleteDialog({
  topic,
  open,
  onClose,
}: {
  topic: Topic;
  open: boolean;
  onClose: () => void;
}) {
  const { deleteTopic } = useWorkspace();
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const d = dialog.current;
    if (open && d && !d.open) {
      d.showModal();
      // The safe choice gets focus, so Enter keeps the topic.
      keep.current?.focus();
    }
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="ws-dialog" aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>Delete “{topic.title}”?</h2>
      <p>This removes its files and chat from this computer. You can't get them back.</p>
      <div className="ws-row">
        <button
          type="button"
          className="ws-primary ws-danger-fill"
          onClick={() => {
            onClose();
            void deleteTopic(topic.id);
          }}
        >
          Delete topic
        </button>
        <button ref={keep} type="button" className="ws-secondary" onClick={onClose}>
          Keep it
        </button>
      </div>
    </dialog>
  );
}
