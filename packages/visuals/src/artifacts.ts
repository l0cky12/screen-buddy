/**
 * Saving visuals into a topic through the workspace store. Everything goes through the store's
 * schemas, so a visual that would not validate never reaches disk.
 *
 * Pictures: the contract has no "art" artifact kind yet, so a picture is saved as an `image`
 * source (valid today, and kept by removeUnusedFiles). The proposed kind is in CONTRACT.md.
 */
import {
  artifactSchema,
  sourceSchema,
  type Artifact,
  type FileRef,
  type Source,
  type SourceId,
  type Topic,
  type TopicId,
} from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";
import type { StoredVideo } from "./video.ts";

export type DiagramArtifact = Extract<Artifact, { kind: "diagram" }>;
export type VideoArtifact = Extract<Artifact, { kind: "video" }>;
export type PictureSource = Extract<Source, { kind: "image" }>;
export type DiagramScene = DiagramArtifact["scene"];
export type DiagramOrigin = DiagramArtifact["origin"];

/** A title from the student's request: one line, at most 120 characters. */
export function titleFrom(request: string, fallback: string) {
  const line = request.replace(/\s+/g, " ").trim();
  if (!line) return fallback;
  return line.length <= 120 ? line : `${line.slice(0, 119).trimEnd()}…`;
}

const stamp = (now: Date) => ({
  id: crypto.randomUUID(),
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
});

function append<T extends Artifact>(topic: Topic, artifact: T): Topic {
  return { ...topic, artifacts: [...topic.artifacts, artifact] };
}

export async function saveDiagram(
  store: WorkspaceStore,
  topicId: TopicId,
  input: { title: string; scene: DiagramScene; origin: DiagramOrigin; sourceIds: SourceId[] },
  now = new Date(),
): Promise<DiagramArtifact> {
  const artifact = artifactSchema.parse({
    ...stamp(now),
    kind: "diagram",
    ...input,
  }) as DiagramArtifact;
  await store.updateTopic(topicId, (topic) => append(topic, artifact));
  return artifact;
}

/** Replaces a diagram's scene and origin in place, keeping its id, title and place in the list. */
export async function replaceDiagram(
  store: WorkspaceStore,
  topicId: TopicId,
  id: DiagramArtifact["id"],
  input: { scene: DiagramScene; origin: DiagramOrigin },
  now = new Date(),
): Promise<DiagramArtifact> {
  let updated: DiagramArtifact | undefined;
  await store.updateTopic(topicId, (topic) => ({
    ...topic,
    artifacts: topic.artifacts.map((a) => {
      if (a.id !== id || a.kind !== "diagram") return a;
      updated = artifactSchema.parse({
        ...a,
        ...input,
        updatedAt: now.toISOString(),
      }) as DiagramArtifact;
      return updated;
    }),
  }));
  if (!updated) throw new Error("The diagram is no longer in this topic.");
  return updated;
}

export async function saveVideo(
  store: WorkspaceStore,
  topicId: TopicId,
  input: { title: string; bytes: Uint8Array; stored: StoredVideo; sourceIds: SourceId[] },
  now = new Date(),
): Promise<VideoArtifact> {
  let artifact: VideoArtifact | undefined;
  await store.attachFile(topicId, input.bytes, "video/mp4", (topic, file: FileRef) => {
    artifact = artifactSchema.parse({
      ...stamp(now),
      kind: "video",
      title: input.title,
      sourceIds: input.sourceIds,
      file,
      durationMs: Math.round(input.stored.timeline.total * 1000),
      script: JSON.stringify(input.stored),
    }) as VideoArtifact;
    return append(topic, artifact);
  });
  return artifact!;
}

export async function savePicture(
  store: WorkspaceStore,
  topicId: TopicId,
  input: {
    title: string;
    bytes: Uint8Array;
    mediaType: PictureSource["file"]["mediaType"];
    width: number;
    height: number;
  },
  now = new Date(),
): Promise<PictureSource> {
  let source: PictureSource | undefined;
  await store.attachFile(topicId, input.bytes, input.mediaType, (topic, file) => {
    source = sourceSchema.parse({
      id: crypto.randomUUID(),
      kind: "image",
      title: input.title,
      addedAt: now.toISOString(),
      file,
      width: input.width,
      height: input.height,
    }) as PictureSource;
    return { ...topic, sources: [...topic.sources, source] };
  });
  return source!;
}
