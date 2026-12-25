/**
 * Test helpers: replay recorded CLI transcripts through a fake `Spawn`, the way
 * packages/ai/src/contract.test.ts does. Node only.
 */
import { readFileSync, readdirSync } from "node:fs";
import type { Dirs, ProcessEvent, Spawn } from "@screen-buddy/ai";
import type { AiSession } from "./generate.ts";
import { providers } from "@screen-buddy/ai/providers";

export const repo = new URL("../../../", import.meta.url);
export const read = (path: string) => readFileSync(new URL(path, repo), "utf8");
export const list = (path: string) => readdirSync(new URL(path, repo));

type Transcript = { stdout: string; stderr: string; exitCode: number | null };

export const fixture = (path: string): Transcript => JSON.parse(read(path)) as Transcript;

/**
 * The real Codex text transcript with its answer replaced by `answer`, so a recorded model output
 * (spikes/*\/outputs) replays through the real Codex parser.
 */
export function codexAnswer(answer: string): Transcript {
  const real = fixture("packages/ai/fixtures/codex/text.json");
  const stdout = real.stdout
    .split("\n")
    .map((line) => {
      if (!line.includes('"agent_message"')) return line;
      const event = JSON.parse(line) as { item: { text: string } };
      event.item.text = answer;
      return JSON.stringify(event);
    })
    .join("\n");
  return { ...real, stdout };
}

/** The last agent message in a Codex transcript. */
export function finalAnswer(transcript: Transcript): string {
  const messages = transcript.stdout
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { type: string; item?: { type: string; text: string } })
    .filter((e) => e.type === "item.completed" && e.item?.type === "agent_message");
  return messages.at(-1)!.item!.text;
}

export type Session = AiSession & { requests: string[] };

/** A Codex session that answers each request with the next transcript, in 97-byte chunks. */
export function codexSession(...transcripts: Transcript[]): Session {
  const requests: string[] = [];
  let next = 0;
  const spawn: Spawn = async function* (invocation) {
    requests.push(invocation.stdin ?? "");
    const t = transcripts[next++];
    if (!t) throw new Error("no more recorded transcripts");
    for (let i = 0; i < t.stdout.length; i += 97)
      yield { type: "stdout", chunk: t.stdout.slice(i, i + 97) } satisfies ProcessEvent;
    if (t.stderr) yield { type: "stderr", chunk: t.stderr };
    yield { type: "exit", code: t.exitCode };
  };
  const dirs = async (): Promise<Dirs> => ({ workDir: "C:/work", profileDir: "C:/profiles/codex" });
  return { provider: providers.codex, spawn, dirs, requests };
}
