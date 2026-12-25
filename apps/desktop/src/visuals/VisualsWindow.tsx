import { useEffect, useId, useMemo, useState } from "react";
import { Clapperboard, Image, Network } from "lucide-react";
import { providerIds, type ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { newTopic, type Topic } from "@screen-buddy/workspace";
import { memoryFileSystem } from "@screen-buddy/workspace/memory";
import { createWorkspaceStore, type WorkspaceStore } from "@screen-buddy/workspace/store";
import {
  ART_WAIT,
  DIAGRAM_WAIT,
  canMakeArt,
  makeDiagram,
  makePicture,
  makeVideo,
  saveDiagram,
  savePicture,
  saveVideo,
  titleFrom,
  type VideoStep,
} from "@screen-buddy/visuals";
import { encodeVideo, toScene } from "@screen-buddy/visuals/browser";
import { session, speak, takePicture } from "./native";
import { DiagramView, PictureView, VideoView } from "./views";
import "./visuals.css";

type Kind = "diagram" | "video" | "picture";
type Busy = { kind: Kind; status: string } | null;

const videoStatus: Record<VideoStep, string> = {
  writing: "Writing the script. This usually takes 30 to 60 seconds.",
  speaking: "Recording the narration…",
  shortening: "The narration ran long, so the script is being shortened…",
  drawing: "Drawing the video…",
};

/**
 * Makes and shows visuals for one topic. Until the workspace window (workstream a) lands, the
 * window keeps its topic in an in-memory store; it takes any `WorkspaceStore` and topic.
 */
export function VisualsWindow({
  store: given,
  initialTopic,
}: {
  store?: WorkspaceStore;
  initialTopic?: Topic;
}) {
  const store = useMemo(() => given ?? createWorkspaceStore(memoryFileSystem()), [given]);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [provider, setProvider] = useState<ProviderId>("codex");
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const ids = { request: useId(), provider: useId() };

  useEffect(() => {
    const start = initialTopic ?? newTopic("My visuals");
    void (async () => {
      if (!(await store.readTopic(start.id))) await store.writeTopic(start);
      setTopic(await store.readTopic(start.id));
    })();
  }, [store, initialTopic]);

  if (!topic) return null;

  const items = [
    ...topic.artifacts.flatMap((a) =>
      a.kind === "diagram" || a.kind === "video"
        ? [{ id: a.id, title: a.title, kind: a.kind }]
        : [],
    ),
    ...topic.sources.flatMap((s) =>
      s.kind === "image" ? [{ id: s.id, title: s.title, kind: "picture" as const }] : [],
    ),
  ];
  const shown = items.find((i) => i.id === selected) ?? items.at(-1);

  async function make(kind: Kind) {
    const question = request.trim();
    if (!question || !topic) return;
    setError(null);
    const ai = session(provider);
    const save = async (id: string) => {
      setTopic(await store.readTopic(topic.id));
      setSelected(id);
      setRequest("");
    };
    try {
      if (kind === "diagram") {
        setBusy({ kind, status: `Drawing your diagram. ${DIAGRAM_WAIT}` });
        const made = await makeDiagram(ai, question, toScene);
        if (!made.ok) return setError(made.message);
        const saved = await saveDiagram(store, topic.id, {
          title: titleFrom(question, "Diagram"),
          scene: made.scene,
          origin: made.origin,
          sourceIds: [],
        });
        await save(saved.id);
      } else if (kind === "video") {
        const made = await makeVideo(ai, question, {
          speak,
          encode: encodeVideo,
          onStep: (step) => setBusy({ kind, status: videoStatus[step] }),
        });
        if (!made.ok) return setError(made.message);
        const saved = await saveVideo(store, topic.id, {
          title: titleFrom(question, "Video"),
          bytes: made.bytes,
          stored: made.stored,
          sourceIds: [],
        });
        await save(saved.id);
      } else {
        setBusy({ kind, status: `Making your picture. ${ART_WAIT}` });
        const made = await makePicture(ai, question, takePicture);
        if (!made.ok) return setError(made.message);
        const saved = await savePicture(store, topic.id, {
          title: titleFrom(`Picture: ${question}`, "Picture"),
          ...made.picture,
        });
        await save(saved.id);
      }
    } catch {
      setError("Something went wrong while making this. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const buttons: { kind: Kind; label: string; icon: typeof Network; show: boolean }[] = [
    { kind: "diagram", label: "Make a diagram", icon: Network, show: true },
    { kind: "video", label: "Make a video", icon: Clapperboard, show: true },
    { kind: "picture", label: "Make a picture", icon: Image, show: canMakeArt(provider) },
  ];

  return (
    <main className="visuals">
      <h1>Visuals</h1>
      <form className="make" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor={ids.provider}>Your AI</label>
        <select
          id={ids.provider}
          value={provider}
          onChange={(e) => setProvider(e.target.value as ProviderId)}
          disabled={!!busy}
        >
          {providerIds.map((id) => (
            <option key={id} value={id}>
              {providers[id].name}
            </option>
          ))}
        </select>
        <label htmlFor={ids.request}>What should it show?</label>
        <textarea
          id={ids.request}
          rows={3}
          value={request}
          onChange={(e) => setRequest(e.target.value)}
          placeholder="For example: the stages of mitosis"
          disabled={!!busy}
        />
        <div className="make-buttons">
          {buttons
            .filter((b) => b.show)
            .map(({ kind, label, icon: Icon }) => (
              <button
                key={kind}
                type="button"
                onClick={() => void make(kind)}
                disabled={!!busy || !request.trim()}
              >
                <Icon size={18} aria-hidden />
                {label}
              </button>
            ))}
        </div>
        {!canMakeArt(provider) && <p className="small">Pictures need a ChatGPT sign-in.</p>}
      </form>

      <div className="status" role="status" aria-live="polite">
        {busy?.status}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {items.length > 0 && (
        <nav aria-label="Your visuals">
          <ul className="made">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={shown?.id === item.id ? "true" : undefined}
                  onClick={() => setSelected(item.id)}
                >
                  <span className="kind">
                    {item.kind === "diagram"
                      ? "Diagram"
                      : item.kind === "video"
                        ? "Video"
                        : "Picture"}
                  </span>
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {shown && <Shown topic={topic} store={store} id={shown.id} />}
    </main>
  );
}

function Shown({ topic, store, id }: { topic: Topic; store: WorkspaceStore; id: string }) {
  const artifact = topic.artifacts.find((a) => a.id === id);
  if (artifact?.kind === "diagram")
    return <DiagramView key={id} topic={topic} artifact={artifact} store={store} />;
  if (artifact?.kind === "video")
    return <VideoView key={id} topic={topic} artifact={artifact} store={store} />;
  const source = topic.sources.find((s) => s.id === id);
  if (source?.kind === "image")
    return <PictureView key={id} topic={topic} source={source} store={store} />;
  return null;
}

export default VisualsWindow;
