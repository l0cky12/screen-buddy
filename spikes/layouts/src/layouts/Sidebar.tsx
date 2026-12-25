/** Layout A: topic list on the left, sources in the middle, chat on the right. */
import { Chat, DiagramView, DropZone, MakeDiagramButton, SourceList, Status } from "../components.tsx";
import { NewTopicForm, TopicList } from "../topics.tsx";
import { useWorkspace } from "../workspace.tsx";

export function Sidebar() {
  const { topic, diagrams } = useWorkspace();
  return (
    <div className="shell sidebar">
      <aside aria-label="Topics" className="side">
        <h1>Study Buddy</h1>
        <NewTopicForm />
        <TopicList />
      </aside>
      <main>
        <Status />
        {!topic ? (
          <section className="empty">
            <h2>Start with a topic</h2>
            <p>A topic is one subject you are studying, like a class or a test. Type a name on the left to begin.</p>
          </section>
        ) : (
          <>
            <h2>{topic.title}</h2>
            <div className="cols">
              <section aria-labelledby="sources-h">
                <h3 id="sources-h">Your files</h3>
                <DropZone />
                <SourceList />
              </section>
              <section aria-labelledby="chat-h">
                <h3 id="chat-h">Ask a question</h3>
                <Chat />
                <MakeDiagramButton />
                {diagrams.map((d) => (
                  <DiagramView key={d.id} diagram={d} />
                ))}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
