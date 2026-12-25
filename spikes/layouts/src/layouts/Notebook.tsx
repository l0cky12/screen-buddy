/** Layout C: a document is the main surface (files, notes, diagrams); the chat lives in a side panel. */
import { useEffect, useState } from "react";
import { Chat, DiagramView, DropZone, MakeDiagramButton, SourceList, Status } from "../components.tsx";
import { NewTopicForm, TopicList } from "../topics.tsx";
import { useWorkspace } from "../workspace.tsx";

function Notes() {
  const { topic, saveNotes } = useWorkspace();
  const saved = topic?.artifacts.find((a) => a.kind === "notes");
  const [text, setText] = useState("");
  useEffect(() => setText(saved?.kind === "notes" ? saved.markdown : ""), [topic?.id, saved]);
  return (
    <>
      <label htmlFor="notes">Your notes</label>
      <textarea id="notes" rows={5} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void saveNotes(text)} placeholder="Write what you learn here. It saves when you click away." />
    </>
  );
}

export function Notebook() {
  const { topic, diagrams } = useWorkspace();
  return (
    <div className="shell notebook">
      <header className="bar">
        <h1>Study Buddy</h1>
        <TopicList inline />
        <NewTopicForm label="New topic" button="Create topic" />
      </header>
      <div className="split">
        <main>
          <Status />
          {!topic ? (
            <section className="empty">
              <h2>Start a notebook</h2>
              <p>Make a topic at the top. Your notebook page opens here, with a helper next to it.</p>
            </section>
          ) : (
            <article aria-labelledby="doc-h">
              <h2 id="doc-h">{topic.title}</h2>
              <section aria-labelledby="doc-src">
                <h3 id="doc-src">Files for this page</h3>
                <DropZone />
                <SourceList />
              </section>
              <section aria-labelledby="doc-notes">
                <h3 id="doc-notes">Notes</h3>
                <Notes />
              </section>
              <section aria-labelledby="doc-dia">
                <h3 id="doc-dia">Diagrams</h3>
                <MakeDiagramButton />
                {diagrams.map((d) => (
                  <DiagramView key={d.id} diagram={d} />
                ))}
              </section>
            </article>
          )}
        </main>
        <aside aria-label="Study buddy helper" className="panel">
          <h2>Ask your study buddy</h2>
          <Chat />
        </aside>
      </div>
    </div>
  );
}
