/** Topic creation and switching, shared so each layout only decides where these controls sit. */
import { useId, useState, type FormEvent } from "react";
import { useWorkspace } from "./workspace.tsx";

export function NewTopicForm({ label = "Topic name", button = "Create topic" }: { label?: string; button?: string }) {
  const { createTopic } = useWorkspace();
  const [title, setTitle] = useState("");
  const id = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await createTopic(title)) setTitle("");
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="new-topic">
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Cell biology" />
        <button type="submit">{button}</button>
      </div>
    </form>
  );
}

export function TopicList({ inline = false }: { inline?: boolean }) {
  const { topics, topic, selectTopic } = useWorkspace();
  if (!topics.length) return <p className="muted">No topics yet.</p>;
  return (
    <nav aria-label="Your topics">
      <ul className={`topics${inline ? " inline" : ""}`}>
        {topics.map((t) => (
          <li key={t.id}>
            <button type="button" aria-current={topic?.id === t.id ? "true" : undefined} onClick={() => void selectTopic(t.id)}>
              {t.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
