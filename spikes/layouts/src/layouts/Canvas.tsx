/**
 * Layout B: one big board. Sources, chat and diagrams are cards at fixed spots on a surface that is
 * bigger than the window. Pan and zoom are not prototyped; the board just scrolls.
 */
import { Chat, DiagramView, DropZone, MakeDiagramButton, SourceList, Status } from "../components.tsx";
import { NewTopicForm, TopicList } from "../topics.tsx";
import { useWorkspace } from "../workspace.tsx";

export function Canvas() {
  const { topic, diagrams } = useWorkspace();
  return (
    <div className="shell canvas">
      <header className="bar">
        <h1>Study Buddy</h1>
        <TopicList inline />
        <NewTopicForm label="New topic" button="Create topic" />
        <MakeDiagramButton />
      </header>
      <main>
        <Status />
        <div className="board" role="region" aria-label="Board" tabIndex={0}>
          <div className="surface">
            {!topic ? (
              <section className="card" style={{ left: 24, top: 24, width: 420 }}>
                <h2>Your board is empty</h2>
                <p>Make a topic at the top. Then your files, chat and diagrams will sit here as cards.</p>
              </section>
            ) : (
              <>
                <section className="card" style={{ left: 24, top: 24, width: 360 }} aria-labelledby="c-src">
                  <h2 id="c-src">{topic.title}: files</h2>
                  <DropZone />
                  <SourceList />
                </section>
                <section className="card" style={{ left: 410, top: 24, width: 480 }} aria-labelledby="c-chat">
                  <h2 id="c-chat">Chat</h2>
                  <Chat />
                </section>
                {diagrams.map((d, i) => (
                  <section key={d.id} className="card" style={{ left: 410, top: 440 + i * 360, width: 560 }} aria-label={`Diagram card: ${d.title}`}>
                    <DiagramView diagram={d} />
                  </section>
                ))}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
