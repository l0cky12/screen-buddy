/**
 * The study workspace: Topic → Sources → Artifacts, stored on the student's device.
 *
 * A topic is one exam subject ("Cell biology unit 3"). Sources are what the student brings
 * (PDFs, photos, notes, pasted text). Artifacts are what the student and the AI make from them
 * (chats, diagrams, videos, notes, annotations). Each topic is one JSON document plus its
 * binary files; see store.ts for the on-disk layout.
 */
import { z } from "zod";

export const SCHEMA_VERSION = 1;

/**
 * Every CLI the app can drive. Adapters live in @screen-buddy/ai. Gemini CLI is absent on purpose:
 * Google ended consumer sign-in for it (docs/phase0/README.md).
 */
export const providerIds = ["claude", "codex", "grok"] as const;
export const providerIdSchema = z.enum(providerIds);
export type ProviderId = z.infer<typeof providerIdSchema>;

export const topicIdSchema = z.uuid().brand<"TopicId">();
export const sourceIdSchema = z.uuid().brand<"SourceId">();
export const artifactIdSchema = z.uuid().brand<"ArtifactId">();
export const itemIdSchema = z.uuid().brand<"ItemId">();
export type TopicId = z.infer<typeof topicIdSchema>;
export type SourceId = z.infer<typeof sourceIdSchema>;
export type ArtifactId = z.infer<typeof artifactIdSchema>;
/** Id of an item inside an artifact: a chat message or an annotation mark. */
export type ItemId = z.infer<typeof itemIdSchema>;

const timestamp = z.iso.datetime({ offset: true });
const title = z.string().trim().min(1).max(120);
const fraction = z.number().min(0).max(1);

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_TEXT_CHARS = 500_000;

export const imageMediaTypes = ["image/png", "image/jpeg", "image/webp"] as const;
export const videoMediaTypes = ["video/webm", "video/mp4"] as const;
export const fileMediaTypes = [...imageMediaTypes, "application/pdf", ...videoMediaTypes] as const;
export type FileMediaType = (typeof fileMediaTypes)[number];

/**
 * A binary file inside a topic folder. Files are content-addressed, so writing the same bytes
 * twice yields the same ref.
 */
export const fileRefSchema = z.strictObject({
  path: z.string().regex(/^files\/[0-9a-f]{64}\.(png|jpg|webp|pdf|webm|mp4)$/),
  mediaType: z.enum(fileMediaTypes),
  bytes: z.number().int().positive().max(MAX_FILE_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type FileRef = z.infer<typeof fileRefSchema>;

/** A FileRef limited to some media types. Generic, so the narrow type survives inference. */
const fileOf = <const T extends readonly [FileMediaType, ...FileMediaType[]]>(types: T) =>
  fileRefSchema.extend({ mediaType: z.enum(types) });

const sourceBase = { id: sourceIdSchema, title, addedAt: timestamp };

export const sourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...sourceBase,
    kind: z.literal("pdf"),
    file: fileOf(["application/pdf"]),
    pageCount: z.number().int().positive(),
  }),
  z.strictObject({
    ...sourceBase,
    kind: z.literal("image"),
    file: fileOf(imageMediaTypes),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.strictObject({
    ...sourceBase,
    kind: z.literal("note"),
    markdown: z.string().max(MAX_TEXT_CHARS),
  }),
  z.strictObject({
    ...sourceBase,
    kind: z.literal("text"),
    text: z.string().min(1).max(MAX_TEXT_CHARS),
  }),
]);
export type Source = z.infer<typeof sourceSchema>;
export type SourceKind = Source["kind"];

/** A rectangle in fractions of the page or image, (0, 0) top left, like the annotation protocol. */
export const rectSchema = z
  .strictObject({ x: fraction, y: fraction, width: fraction, height: fraction })
  .refine((r) => r.x + r.width <= 1 && r.y + r.height <= 1, "The rectangle must fit.");

/** Where a mark points inside a source. The anchor kind must match the source kind. */
export const anchorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("pdf"), page: z.number().int().positive(), rect: rectSchema }),
  z.strictObject({ kind: z.literal("image"), rect: rectSchema }),
  z
    .strictObject({
      kind: z.literal("text"),
      start: z.number().int().nonnegative(),
      end: z.number().int().positive(),
    })
    .refine((a) => a.end > a.start, "A text range needs at least one character."),
]);
export type Anchor = z.infer<typeof anchorSchema>;

export const chatMessageSchema = z.discriminatedUnion("role", [
  z.strictObject({
    id: itemIdSchema,
    role: z.literal("user"),
    text: z.string().trim().min(1).max(8000),
    createdAt: timestamp,
    /** Sources the student attached to this question. */
    attachments: z.array(sourceIdSchema).max(20),
  }),
  z.strictObject({
    id: itemIdSchema,
    role: z.literal("assistant"),
    text: z.string().max(200_000),
    createdAt: timestamp,
    provider: providerIdSchema,
    /**
     * `streaming`: the answer is still arriving and `text` holds what has come so far, so a
     * reload or topic switch keeps it. A `streaming` message found at startup was interrupted.
     * `error` holds a student-facing sentence, never raw CLI output.
     */
    status: z.enum(["streaming", "complete", "cancelled", "error"]),
    error: z.string().max(500).optional(),
  }),
]);
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const markSchema = z.strictObject({
  id: itemIdSchema,
  anchor: anchorSchema,
  body: z.string().trim().min(1).max(2000),
  createdAt: timestamp,
});
export type Mark = z.infer<typeof markSchema>;

/** Leitner boxes: a card starts in box 0 and moves up one box per correct review. */
export const FLASHCARD_BOXES = 5;

export const flashcardSchema = z.strictObject({
  id: itemIdSchema,
  front: z.string().trim().min(1).max(2000),
  back: z.string().trim().min(1).max(4000),
  createdAt: timestamp,
  box: z
    .number()
    .int()
    .min(0)
    .max(FLASHCARD_BOXES - 1),
  lastReviewedAt: timestamp.optional(),
});
export type Flashcard = z.infer<typeof flashcardSchema>;

export const diagramFormats = ["mermaid", "skeleton", "manual"] as const;

const artifactBase = {
  id: artifactIdSchema,
  title,
  createdAt: timestamp,
  updatedAt: timestamp,
  /** The sources this artifact was made from, for "show me where this came from". */
  sourceIds: z.array(sourceIdSchema).max(50),
};

export const artifactSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...artifactBase,
    kind: z.literal("chat"),
    messages: z.array(chatMessageSchema),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("diagram"),
    /** An Excalidraw scene. Its elements stay opaque here; Excalidraw validates them on load. */
    scene: z.strictObject({
      elements: z.array(z.record(z.string(), z.unknown())).max(5000),
      files: z.record(z.string(), z.unknown()).optional(),
    }),
    /** What the model wrote, kept so the diagram can be regenerated or repaired. */
    origin: z.strictObject({ format: z.enum(diagramFormats), text: z.string().max(100_000) }),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("video"),
    file: fileOf(videoMediaTypes),
    durationMs: z
      .number()
      .int()
      .positive()
      .max(10 * 60_000),
    /** The narration and scene script the video was rendered from. */
    script: z.string().max(100_000),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("notes"),
    markdown: z.string().max(MAX_TEXT_CHARS),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("flashcards"),
    cards: z.array(flashcardSchema).max(1000),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("annotations"),
    /** The one source these marks are drawn on. */
    sourceId: sourceIdSchema,
    marks: z.array(markSchema).max(500),
  }),
  z.strictObject({
    ...artifactBase,
    kind: z.literal("art"),
    /** A picture the AI drew (Codex only, see spikes/art/RESULT.md). */
    file: fileOf(imageMediaTypes),
    /** What the student asked for, kept so the picture can be made again. */
    prompt: z.string().max(8000),
  }),
]);
export type Artifact = z.infer<typeof artifactSchema>;
export type ArtifactKind = Artifact["kind"];

const anchorFits: Record<Anchor["kind"], SourceKind[]> = {
  pdf: ["pdf"],
  image: ["image"],
  text: ["text", "note"],
};

function duplicates(ids: string[]) {
  return ids.filter((id, index) => ids.indexOf(id) !== index);
}

export const topicSchema = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: topicIdSchema,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    sources: z.array(sourceSchema).max(500),
    artifacts: z.array(artifactSchema).max(1000),
  })
  .superRefine((topic, ctx) => {
    const sources = new Map<string, Source>(topic.sources.map((s) => [s.id, s]));
    const issue = (message: string, path: PropertyKey[]) =>
      ctx.addIssue({ code: "custom", message, path });

    for (const id of duplicates([
      ...topic.sources.map((s) => s.id),
      ...topic.artifacts.map((a) => a.id),
    ]))
      issue(`Duplicate id ${id}.`, ["id"]);

    topic.artifacts.forEach((artifact, a) => {
      artifact.sourceIds.forEach((id, i) => {
        if (!sources.has(id)) issue("Unknown source.", ["artifacts", a, "sourceIds", i]);
      });
      if (artifact.kind === "chat") {
        artifact.messages.forEach((message, m) => {
          if (message.role !== "user") return;
          message.attachments.forEach((id, i) => {
            if (!sources.has(id))
              issue("Unknown source.", ["artifacts", a, "messages", m, "attachments", i]);
          });
        });
      }
      if (artifact.kind === "annotations") {
        const source = sources.get(artifact.sourceId);
        if (!source) return issue("Unknown source.", ["artifacts", a, "sourceId"]);
        artifact.marks.forEach((mark, m) => {
          if (!anchorFits[mark.anchor.kind].includes(source.kind))
            issue(`A ${mark.anchor.kind} mark cannot point into a ${source.kind}.`, [
              "artifacts",
              a,
              "marks",
              m,
              "anchor",
            ]);
          if (
            mark.anchor.kind === "pdf" &&
            source.kind === "pdf" &&
            mark.anchor.page > source.pageCount
          )
            issue("The page is past the end of the PDF.", [
              "artifacts",
              a,
              "marks",
              m,
              "anchor",
              "page",
            ]);
        });
      }
    });
  });
export type Topic = z.infer<typeof topicSchema>;

export type TopicSummary = Pick<Topic, "id" | "title" | "createdAt" | "updatedAt"> & {
  sourceCount: number;
  artifactCount: number;
};

export function summarize(topic: Topic): TopicSummary {
  return {
    id: topic.id,
    title: topic.title,
    createdAt: topic.createdAt,
    updatedAt: topic.updatedAt,
    sourceCount: topic.sources.length,
    artifactCount: topic.artifacts.length,
  };
}

/** Workspace-wide preferences, stored next to the topics folder in workspace.json. */
export const workspaceSettingsSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  /**
   * The student's own topic order, set by dragging. listTopics puts topics missing from it
   * (new ones) first, newest first, then these in this order. Unknown ids are ignored.
   */
  topicOrder: z.array(topicIdSchema).max(10_000),
  /** The AI that answers questions. Unset until the student or the setup wizard picks one. */
  provider: providerIdSchema.optional(),
  /** The topic that was open last, reopened at startup. */
  openTopic: topicIdSchema.optional(),
});
export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>;

export const defaultSettings = (): WorkspaceSettings => ({
  schemaVersion: SCHEMA_VERSION,
  topicOrder: [],
});

export function newTopic(title: string, now: Date = new Date()): Topic {
  const at = now.toISOString();
  return topicSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    id: crypto.randomUUID(),
    title,
    createdAt: at,
    updatedAt: at,
    sources: [],
    artifacts: [],
  });
}
