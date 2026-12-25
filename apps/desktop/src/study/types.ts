import type { Attachment } from "@screen-buddy/ai";
import type { AskFn } from "@screen-buddy/study";
import type { ArtifactId, SourceId, Topic } from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";

/**
 * Applies a change through `store.updateTopic` and refreshes the host's topic. Resolves null when
 * the write failed; the host has already told the student why.
 */
export type Update = (change: (topic: Topic) => Topic) => Promise<Topic | null>;

/** What every study view gets from the host, on top of the `{ topic, artifact, store }` contract. */
export type StudyProps = {
  topic: Topic;
  store: WorkspaceStore;
  update: Update;
  ask: AskFn;
  /** Opens another item in the host, for example the deck new cards went into. */
  open: (target: Target) => void;
};

export type Target =
  { kind: "source"; id: SourceId } | { kind: "notes" | "flashcards"; id: ArtifactId };

/** "Ask about this": a question for the chat, with the marked area attached. */
export type ChatQuestion = { text: string; sourceIds: SourceId[]; attachments: Attachment[] };
