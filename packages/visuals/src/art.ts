/**
 * Pictures ("art"), for Codex users only: only Codex makes raster images headless (spikes/art).
 * Claude has no image tool and Grok draws with a Python script, so the button is hidden for them.
 *
 * Codex's JSON stream names no file. It reports an `image_generation` tool call, and the PNG lands
 * in `$CODEX_HOME/generated_images/<thread_id>/` (fixtures/codex/art.json). The native side reads it
 * from the app-owned Codex profile by thread id.
 */
import type { ProviderId, Spawn } from "@screen-buddy/ai";
import { z } from "zod";

export const canMakeArt = (provider: ProviderId) => provider === "codex";

/** What the student is told while a picture is being made (one recorded run: 44 s). */
export const ART_WAIT = "This usually takes about a minute.";

export type ArtRun = { threadId: string | null; generatedImage: boolean };

const threadIdSchema = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

/** Reads the thread id and whether an image was generated from Codex's `--json` stdout. */
export function readArtTranscript(stdout: string): ArtRun {
  let threadId: string | null = null;
  let generatedImage = false;
  for (const line of stdout.split("\n")) {
    let event: { type?: unknown; thread_id?: unknown; item?: { type?: unknown; tool?: unknown } };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.type === "thread.started") {
      const id = threadIdSchema.safeParse(event.thread_id);
      if (id.success) threadId = id.data;
    }
    if (
      event?.type === "item.completed" &&
      event.item?.type === "tool_call" &&
      event.item.tool === "image_generation"
    )
      generatedImage = true;
  }
  return { threadId, generatedImage };
}

/**
 * A `Spawn` that also hands every stdout chunk to `sink`. `ask()` only surfaces text, and the
 * picture's location is in the tool events.
 */
export function teeStdout(spawn: Spawn, sink: (chunk: string) => void): Spawn {
  return async function* (invocation, workDir, signal) {
    for await (const event of spawn(invocation, workDir, signal)) {
      if (event.type === "stdout") sink(event.chunk);
      yield event;
    }
  };
}
