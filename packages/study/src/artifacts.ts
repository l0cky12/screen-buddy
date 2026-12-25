/**
 * Topic-in, topic-out edits shared by notes, flashcards and marks. Every edit here is pure, so it
 * can run inside `store.updateTopic(id, change)`, which serializes writes and validates the result.
 */
import {
  artifactIdSchema,
  itemIdSchema,
  type Artifact,
  type ArtifactId,
  type ArtifactKind,
  type ItemId,
  type Topic,
} from "@screen-buddy/workspace";

export class StudyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudyError";
  }
}

export type ArtifactOf<K extends ArtifactKind> = Extract<Artifact, { kind: K }>;

export const newArtifactId = (): ArtifactId => artifactIdSchema.parse(crypto.randomUUID());
export const newItemId = (): ItemId => itemIdSchema.parse(crypto.randomUUID());

export function findArtifact<K extends ArtifactKind>(
  topic: Topic,
  kind: K,
  id: ArtifactId,
): ArtifactOf<K> | undefined {
  return topic.artifacts.find((a): a is ArtifactOf<K> => a.kind === kind && a.id === id);
}

export function artifactsOf<K extends ArtifactKind>(topic: Topic, kind: K): ArtifactOf<K>[] {
  return topic.artifacts.filter((a): a is ArtifactOf<K> => a.kind === kind);
}

export function addArtifact(topic: Topic, artifact: Artifact): Topic {
  return { ...topic, artifacts: [...topic.artifacts, artifact] };
}

/** Replaces one artifact of `kind` and stamps its `updatedAt`. Throws when it is gone. */
export function changeArtifact<K extends ArtifactKind>(
  topic: Topic,
  kind: K,
  id: ArtifactId,
  now: Date,
  change: (artifact: ArtifactOf<K>) => ArtifactOf<K>,
): Topic {
  const current = findArtifact(topic, kind, id);
  if (!current) throw new StudyError(`That ${kind} item was deleted.`);
  const next = { ...change(current), id, updatedAt: now.toISOString() };
  return { ...topic, artifacts: topic.artifacts.map((a) => (a === current ? next : a)) };
}

export function removeArtifact(topic: Topic, id: ArtifactId): Topic {
  return { ...topic, artifacts: topic.artifacts.filter((a) => a.id !== id) };
}
