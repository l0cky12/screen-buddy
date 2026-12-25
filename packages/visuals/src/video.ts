/**
 * Short narrated videos, pipeline H from spikes/video: the model writes a scene script (data, never
 * code), each narration line is spoken by the computer's own voice, the timeline comes from the
 * measured clip lengths, and frames are drawn at fixed times (draw.ts) and encoded (encode.ts).
 * Everything here is pure.
 */
import { z } from "zod";

export const CANVAS = { width: 1280, height: 720 } as const;
export const FPS = 30;
/** The longest video a student gets. The spike's mitosis ran 50.3 s, so this is enforced. */
export const MAX_SECONDS = 45;
/** Silence after each scene's narration, and after the last scene. */
const SCENE_TAIL = 0.7;
const END_PAD = 0.6;

const finite = z.number().finite();
const coordinate = finite.min(-2000).max(4000);
const color = z.string().regex(/^#[0-9a-fA-F]{3,8}$/);
const seconds = finite.min(0).max(30);
/** Control characters become spaces: narration goes to a voice, labels to the canvas. */
const text = z
  .string()
  .max(300)
  .transform((s) => [...s].map((c) => (c < " " || c === "\u007f" ? " " : c)).join(""));

const timing = {
  at: seconds.optional(),
  anim: z.enum(["fade", "pop", "slide-up", "none", "draw", "type"]).optional(),
  animDuration: finite.min(0).max(10).optional(),
  move: z
    .object({
      to: z.tuple([coordinate, coordinate]),
      at: seconds.optional(),
      duration: finite.min(0).max(10).optional(),
    })
    .optional(),
};
const labelled = {
  fill: color.optional(),
  stroke: color.optional(),
  strokeWidth: finite.min(0).max(40).optional(),
  label: text.optional(),
  labelSize: finite.min(8).max(160).optional(),
  labelColor: color.optional(),
};

/** The element kinds in prompts/video.md. Unknown keys are dropped. */
const elementSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text,
    x: coordinate,
    y: coordinate,
    size: finite.min(8).max(160),
    color: color.optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    bold: z.boolean().optional(),
    maxWidth: finite.min(20).max(4000).optional(),
    ...timing,
  }),
  z.object({
    type: z.literal("rect"),
    x: coordinate,
    y: coordinate,
    w: finite.min(0).max(4000),
    h: finite.min(0).max(4000),
    radius: finite.min(0).max(2000).optional(),
    ...labelled,
    ...timing,
  }),
  z.object({
    type: z.literal("circle"),
    x: coordinate,
    y: coordinate,
    r: finite.min(0).max(2000),
    ...labelled,
    ...timing,
  }),
  z.object({
    type: z.enum(["line", "arrow"]),
    x1: coordinate,
    y1: coordinate,
    x2: coordinate,
    y2: coordinate,
    color: color.optional(),
    width: finite.min(0).max(60).optional(),
    ...timing,
  }),
  z.object({
    type: z.literal("polyline"),
    points: z
      .array(z.tuple([coordinate, coordinate]))
      .min(2)
      .max(200),
    color: color.optional(),
    width: finite.min(0).max(60).optional(),
    fill: color.optional(),
    ...timing,
    move: z.undefined().optional(),
  }),
]);

const sceneSchema = z.object({
  narration: text.refine((s) => s.trim().length > 0, "A scene needs narration."),
  minDuration: finite.min(0).max(15).optional(),
  elements: z
    .array(z.unknown())
    .max(40)
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = elementSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
});

export const sceneScriptSchema = z.object({
  title: z.string().trim().min(1).max(120).catch("Video"),
  background: color.catch("#101820"),
  scenes: z.array(sceneSchema).min(1).max(10),
});

export type SceneScript = z.infer<typeof sceneScriptSchema>;
export type Scene = SceneScript["scenes"][number];
export type VideoElement = Scene["elements"][number];

export type ScriptResult = { ok: true; script: SceneScript } | { ok: false; reason: string };

/** Reads the model's reply. One markdown fence is tolerated even though the prompt forbids it. */
export function readVideoReply(reply: string): ScriptResult {
  const trimmed = reply.trim();
  const fenced = /^```[a-zA-Z]*\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed);
  let json: unknown;
  try {
    json = JSON.parse(fenced ? fenced[1]! : trimmed);
  } catch {
    return { ok: false, reason: "The reply is not JSON." };
  }
  const parsed = sceneScriptSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: z.prettifyError(parsed.error) };
  return { ok: true, script: parsed.data };
}

export const spokenWords = (script: SceneScript) =>
  script.scenes.reduce((n, s) => n + s.narration.split(/\s+/).filter(Boolean).length, 0);

export type Timeline = {
  /** When each scene starts, in seconds. */
  starts: number[];
  /** How long each scene's narration clip lasts. */
  speech: number[];
  total: number;
};

/** Each scene lasts its narration clip plus a short tail (or its minDuration, if longer). */
export function plan(script: SceneScript, speech: number[]): Timeline {
  if (speech.length !== script.scenes.length)
    throw new Error(`${speech.length} narration clips for ${script.scenes.length} scenes`);
  const starts: number[] = [];
  let at = 0;
  script.scenes.forEach((scene, i) => {
    starts.push(at);
    at += Math.max(speech[i]! + SCENE_TAIL, scene.minDuration ?? 0);
  });
  return { starts, speech, total: at + END_PAD };
}

/** The scene showing at time `t`, and the time inside it. */
export function sceneAt(timeline: Pick<Timeline, "starts">, t: number) {
  let index = 0;
  while (index + 1 < timeline.starts.length && t >= timeline.starts[index + 1]!) index++;
  return { index, local: Math.max(0, t - timeline.starts[index]!) };
}

/**
 * The follow-up request when a script runs past the ceiling. The CLI runs keep no history, so the
 * request carries the topic and the previous script. Word target: scale the measured length down
 * to 42 s, under the ceiling with some room for the voice's variation.
 */
export function shortenRequest(topic: string, script: SceneScript, total: number) {
  const target = Math.floor((spokenWords(script) * 42) / total);
  return [
    `Topic: ${topic}`,
    "",
    `Your scene script below runs ${total.toFixed(1)} seconds when it is read aloud, but the video must be at most ${MAX_SECONDS} seconds.`,
    `Rewrite it with shorter narration: about ${target} spoken words in total. Keep the same scenes and visuals where you can, and end every narration on a complete sentence.`,
    "Reply with the whole new scene script as raw JSON only.",
    "",
    JSON.stringify(script),
  ].join("\n");
}

const stamp = (s: number) => {
  const ms = Math.round(s * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

/** WebVTT captions: one cue per scene, shown while its narration plays. */
export function captions(script: SceneScript, timeline: Timeline): string {
  const cues = script.scenes.map((scene, i) => {
    const start = timeline.starts[i]!;
    const end = Math.min(timeline.total, start + timeline.speech[i]! + SCENE_TAIL);
    return `${i + 1}\n${stamp(start)} --> ${stamp(end)}\n${scene.narration.replace(/-->/g, "→")}`;
  });
  return ["WEBVTT", ...cues].join("\n\n") + "\n";
}

/** What a video artifact's `script` field holds: the scene script and its measured timeline. */
export const storedVideoSchema = z.object({
  version: z.literal(1),
  script: sceneScriptSchema,
  timeline: z.object({
    starts: z.array(finite),
    speech: z.array(finite),
    total: finite,
  }),
});
export type StoredVideo = z.infer<typeof storedVideoSchema>;
