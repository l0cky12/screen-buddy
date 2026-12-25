/**
 * Making a visual: ask the student's CLI through `ask()`, read the reply, and hand back something
 * ready to save. The steps that need a browser or the native side (Excalidraw conversion, the
 * voice, video encoding, reading Codex's picture) come in as functions, so these flows run in
 * Node tests against recorded transcripts.
 */
import {
  ask,
  type AiError,
  type AiProvider,
  type Attachment,
  type Dirs,
  type Spawn,
} from "@screen-buddy/ai";
import diagramSkeletonPrompt from "../prompts/diagram-skeleton.md?raw";
import diagramMermaidPrompt from "../prompts/diagram-mermaid.md?raw";
import videoPrompt from "../prompts/video.md?raw";
import artPrompt from "../prompts/art.md?raw";
import { canMakeArt, readArtTranscript, teeStdout } from "./art.ts";
import type { DiagramOrigin, DiagramScene } from "./artifacts.ts";
import { readDiagramReply, type DiagramDraft } from "./diagram.ts";
import {
  MAX_SECONDS,
  plan,
  readVideoReply,
  shortenRequest,
  type SceneScript,
  type StoredVideo,
  type Timeline,
} from "./video.ts";
import { seconds, type Pcm } from "./wav.ts";

export const prompts = {
  diagramSkeleton: diagramSkeletonPrompt,
  diagramMermaid: diagramMermaidPrompt,
  video: videoPrompt,
  art: artPrompt,
};

/** The student's CLI. `dirs` makes a fresh working folder per request (`prepare_dirs`). */
export type AiSession = { provider: AiProvider; spawn: Spawn; dirs: () => Promise<Dirs> };

/** `message` is a sentence for the student. `detail` is for logs and bug reports. */
export type Failure = { ok: false; message: string; detail: string };
export type Made<T> = ({ ok: true } & T) | Failure;

export function messageFor(error: AiError, providerName: string): string {
  switch (error.kind) {
    case "not_installed":
      return `${providerName} isn't installed on this computer. Open setup to install it.`;
    case "not_signed_in":
      return `You're signed out of ${providerName}. Sign in again, then try once more.`;
    case "rate_limited":
      return `You've reached your ${providerName} limit for now. Try again later.`;
    case "unsupported_input":
      return `${providerName} can't read one of the attached files.`;
    case "timed_out":
      return `${providerName} took too long, so it was stopped. Please try again.`;
    case "cancelled":
      return "This was stopped before it finished.";
    case "failed":
      return "Something went wrong while making this. Please try again.";
  }
}

async function askFor(
  ai: AiSession,
  system: string,
  prompt: string,
  attachments: Attachment[] = [],
  spawn: Spawn = ai.spawn,
): Promise<Made<{ answer: string }>> {
  const request = { system, prompt, attachments };
  for await (const event of ask(ai.provider, request, spawn, await ai.dirs())) {
    if (event.type === "done") return { ok: true, answer: event.answer };
    if (event.type === "error")
      return {
        ok: false,
        message: messageFor(event.error, ai.provider.name),
        detail: event.error.detail,
      };
  }
  return {
    ok: false,
    message: messageFor({ kind: "failed", detail: "" }, ai.provider.name),
    detail: "no terminal event",
  };
}

/** Turns a draft into Excalidraw elements. In the app this is scene.ts's `toScene`. */
export type ToScene = (draft: DiagramDraft) => Promise<DiagramScene>;

const couldNotDraw = "Couldn't draw this diagram. Try describing it a different way.";

/**
 * Draws model output. Also regenerates a saved diagram from its `origin` without asking again,
 * for example after a renderer fix.
 */
export async function redrawDiagram(
  text: string,
  toScene: ToScene,
): Promise<Made<{ scene: DiagramScene; origin: DiagramOrigin }>> {
  const read = readDiagramReply(text);
  if (!read.ok) return { ok: false, message: couldNotDraw, detail: read.reason };
  try {
    const scene = await toScene(read.draft);
    return { ok: true, scene, origin: { format: read.draft.format, text: text.slice(0, 100_000) } };
  } catch (error) {
    return { ok: false, message: couldNotDraw, detail: String(error) };
  }
}

/**
 * Asks for an element skeleton. If the reply can't be read or converted, asks once more for
 * Mermaid (converted by @excalidraw/mermaid-to-excalidraw) before giving up.
 */
export async function makeDiagram(
  ai: AiSession,
  question: string,
  toScene: ToScene,
  attachments: Attachment[] = [],
): Promise<Made<{ scene: DiagramScene; origin: DiagramOrigin }>> {
  const details: string[] = [];
  for (const format of ["skeleton", "mermaid"] as const) {
    const system = format === "skeleton" ? prompts.diagramSkeleton : prompts.diagramMermaid;
    const reply = await askFor(ai, system, question, attachments);
    if (!reply.ok) return reply;
    const drawn = await redrawDiagram(reply.answer, toScene);
    if (drawn.ok) return drawn;
    details.push(`${format}: ${drawn.detail}`);
  }
  return { ok: false, message: couldNotDraw, detail: details.join("\n") };
}

export type VideoStep = "writing" | "speaking" | "shortening" | "drawing";

export type VideoTools = {
  /** One clip per line, from the computer's own voice (visuals.rs). */
  speak(lines: string[]): Promise<Pcm[]>;
  /** Draws and encodes the MP4 (encode.ts). */
  encode(script: SceneScript, timeline: Timeline, clips: Pcm[]): Promise<Uint8Array>;
  onStep?(step: VideoStep): void;
};

/** Scripts the model may write before giving up: the first one plus one or two shortened ones. */
const MAX_SCRIPTS = 3;

export async function makeVideo(
  ai: AiSession,
  topic: string,
  tools: VideoTools,
  attachments: Attachment[] = [],
): Promise<Made<{ bytes: Uint8Array; stored: StoredVideo }>> {
  let prompt = topic;
  for (let attempt = 1; attempt <= MAX_SCRIPTS; attempt++) {
    tools.onStep?.(attempt === 1 ? "writing" : "shortening");
    const reply = await askFor(ai, prompts.video, prompt, attachments);
    if (!reply.ok) return reply;
    const read = readVideoReply(reply.answer);
    if (!read.ok)
      return {
        ok: false,
        message: "Couldn't make this video. Please try again.",
        detail: read.reason,
      };

    tools.onStep?.("speaking");
    const clips = await tools.speak(read.script.scenes.map((s) => s.narration));
    const timeline = plan(read.script, clips.map(seconds));
    if (timeline.total > MAX_SECONDS) {
      prompt = shortenRequest(topic, read.script, timeline.total);
      continue;
    }

    tools.onStep?.("drawing");
    const bytes = await tools.encode(read.script, timeline, clips);
    return { ok: true, bytes, stored: { version: 1, script: read.script, timeline } };
  }
  return {
    ok: false,
    message: `This video kept coming out longer than ${MAX_SECONDS} seconds. Try a narrower topic.`,
    detail: `still over ${MAX_SECONDS} s after ${MAX_SCRIPTS} scripts`,
  };
}

export type Picture = {
  bytes: Uint8Array;
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
};

/** Reads the picture Codex saved for this thread (visuals.rs `take_generated_image`). */
export type TakePicture = (threadId: string) => Promise<Picture>;

export async function makePicture(
  ai: AiSession,
  subject: string,
  take: TakePicture,
): Promise<Made<{ picture: Picture; caption: string }>> {
  if (!canMakeArt(ai.provider.id))
    return {
      ok: false,
      message: "Pictures need a ChatGPT sign-in.",
      detail: `${ai.provider.id} has no image tool`,
    };
  let stdout = "";
  const reply = await askFor(
    ai,
    prompts.art,
    subject,
    [],
    teeStdout(ai.spawn, (chunk) => (stdout += chunk)),
  );
  if (!reply.ok) return reply;
  const run = readArtTranscript(stdout);
  if (!run.generatedImage || !run.threadId)
    return {
      ok: false,
      message: "ChatGPT didn't make a picture this time. Please try again.",
      detail: reply.answer,
    };
  try {
    return { ok: true, picture: await take(run.threadId), caption: reply.answer.trim() };
  } catch (error) {
    return {
      ok: false,
      message: "The picture was made but couldn't be opened. Please try again.",
      detail: String(error),
    };
  }
}
