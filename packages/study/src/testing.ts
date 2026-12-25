/**
 * Recorded CLI transcripts from packages/ai/fixtures, replayed as a fake `Spawn` the way
 * packages/ai/src/contract.test.ts does. Node only (reads files); not exported from index.ts.
 */
import { readFileSync } from "node:fs";
import type { ProcessEvent, ProviderId, Spawn } from "@screen-buddy/ai";

/** The fields of packages/ai/src/fixtures.ts `Fixture` a replay needs. @screen-buddy/ai does not export that module. */
export type Fixture = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  spawnFailed: string | null;
};
export type Scenario = "text" | "image" | "pdf" | "not-signed-in" | "rate-limited";

const root = new URL("../../ai/fixtures/", import.meta.url);

export function loadFixture(provider: ProviderId, scenario: Scenario): Fixture {
  return JSON.parse(readFileSync(new URL(`${provider}/${scenario}.json`, root), "utf8")) as Fixture;
}

/**
 * The same recording with its answer text swapped for `answer`. Every other line (the CLI's
 * start-up, usage and result framing) stays as recorded, so the adapter's real parser reads it.
 * Lets a test ask for an answer shape the recordings lack, like flashcards in JSON.
 */
export function withAnswer(fixture: Fixture, answer: string): Fixture {
  let replaced = false;
  const lines = fixture.stdout.split("\n").map((line) => {
    if (!line.trim()) return line;
    const event = JSON.parse(line) as Record<string, unknown> & {
      message?: { content?: unknown[] };
      item?: { type?: string; text?: string };
    };
    if (event.type === "assistant" && event.message) {
      event.message.content = replaced ? [] : [{ type: "text", text: answer }];
      replaced = true;
    } else if (event.type === "result" && typeof event.result === "string") event.result = answer;
    else if (event.type === "item.completed" && event.item?.type === "agent_message")
      event.item.text = answer;
    return JSON.stringify(event);
  });
  return { ...fixture, stdout: lines.join("\n") };
}

/** What the native side would stream for the recording: odd-sized stdout chunks, then the exit. */
export function processEvents(fixture: Fixture, chunk = 97): ProcessEvent[] {
  if (fixture.spawnFailed) return [{ type: "spawn_failed", detail: fixture.spawnFailed }];
  const events: ProcessEvent[] = [];
  for (let i = 0; i < fixture.stdout.length; i += chunk)
    events.push({ type: "stdout", chunk: fixture.stdout.slice(i, i + chunk) });
  if (fixture.stderr) events.push({ type: "stderr", chunk: fixture.stderr });
  events.push({ type: "exit", code: fixture.exitCode });
  return events;
}

export function replay(fixture: Fixture, chunk = 97): Spawn {
  return async function* () {
    yield* processEvents(fixture, chunk);
  };
}
