/**
 * What was made from a topic's files, one view per artifact kind.
 *
 * Workstreams (c) and (d) replace the placeholders in `artifactViews` with the real diagram,
 * video, picture, notes, flashcard and marked-up file views. Each view gets the same props. The
 * chat has its own place in the layout (Chat.tsx), so it has no slot here.
 */
import type { ComponentType } from "react";
import type { Artifact, ArtifactKind, Topic } from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";
import { useWorkspace } from "./useWorkspace";

export type PanelKind = Exclude<ArtifactKind, "chat">;
type ByKind = { [A in Artifact as A["kind"]]: A };
export type ArtifactOf<K extends ArtifactKind> = ByKind[K];
export type ArtifactViewProps<K extends ArtifactKind> = {
  topic: Topic;
  artifact: ArtifactOf<K>;
  store: WorkspaceStore;
};

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** A short line about each kind, in the words a student uses. */
const describe: { [K in PanelKind]: (artifact: ArtifactOf<K>, topic: Topic) => string } = {
  diagram: () => "Diagram",
  video: (a) => `Video, ${plural(Math.max(1, Math.round(a.durationMs / 1000)), "second")}`,
  art: () => "Picture",
  notes: () => "Notes",
  flashcards: (a) => `Flashcards, ${plural(a.cards.length, "card")}`,
  annotations: (a, topic) => {
    const source = topic.sources.find((s) => s.id === a.sourceId);
    return `${plural(a.marks.length, "mark")} on ${source ? `“${source.title}”` : "a file"}`;
  },
};

function placeholder<K extends PanelKind>(kind: K): ComponentType<ArtifactViewProps<K>> {
  function Placeholder({ topic, artifact }: ArtifactViewProps<K>) {
    return (
      <article className="ws-artifact" data-kind={kind}>
        <h4>{artifact.title}</h4>
        <p className="ws-muted">
          {describe[kind](artifact, topic)}. It will open here in a coming update.
        </p>
      </article>
    );
  }
  Placeholder.displayName = `Placeholder(${kind})`;
  return Placeholder;
}

export const artifactViews: { [K in PanelKind]: ComponentType<ArtifactViewProps<K>> } = {
  diagram: placeholder("diagram"),
  video: placeholder("video"),
  art: placeholder("art"),
  notes: placeholder("notes"),
  flashcards: placeholder("flashcards"),
  annotations: placeholder("annotations"),
};

function ArtifactView(props: ArtifactViewProps<PanelKind>) {
  const View = artifactViews[props.artifact.kind] as ComponentType<ArtifactViewProps<PanelKind>>;
  return <View {...props} />;
}

export function ArtifactPanel({ topic }: { topic: Topic }) {
  const { store } = useWorkspace();
  const made = topic.artifacts.filter((a): a is ArtifactOf<PanelKind> => a.kind !== "chat");
  if (!made.length) return null;
  return (
    // Focusable, because it scrolls when there is a lot in it.
    <section className="ws-made" aria-labelledby="made-h" tabIndex={0}>
      <h3 id="made-h">Made for this topic</h3>
      <ul>
        {made.map((artifact) => (
          <li key={artifact.id}>
            <ArtifactView topic={topic} artifact={artifact} store={store} />
          </li>
        ))}
      </ul>
    </section>
  );
}
