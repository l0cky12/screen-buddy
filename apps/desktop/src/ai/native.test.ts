import { beforeEach, describe, expect, it, vi } from "vitest";
import { ask, type AiEvent, type ProcessEvent } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";

type Call = { command: string; args: Record<string, unknown> };
const calls: Call[] = [];
/** The native `run_cli` in flight: lets a test push events and finish the command. */
let native: { send(event: ProcessEvent): void; finish(): void } | undefined;

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (event: unknown) => void = () => {};
  },
  invoke: (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command !== "run_cli") return Promise.resolve();
    const channel = args.onEvent as { onmessage(event: ProcessEvent): void };
    return new Promise<void>((resolve) => {
      native = { send: (event) => channel.onmessage(event), finish: resolve };
    });
  },
}));

const { tauriSpawn } = await import("./native");

const request = { system: "Tutor.", prompt: "Hi?", attachments: [] };
const dirs = { workDir: "C:/data/work/1-0", profileDir: "C:/data/profiles/codex" };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const runIds = (command: string) => calls.filter((c) => c.command === command).map((c) => c.args.runId);

beforeEach(() => {
  calls.length = 0;
  native = undefined;
});

describe("tauriSpawn", () => {
  it("asks Rust to kill the run when the signal aborts, and ask() ends as cancelled at once", async () => {
    const controller = new AbortController();
    const events: AiEvent[] = [];
    const done = (async () => {
      for await (const event of ask(providers.codex, request, tauriSpawn(60), dirs, { signal: controller.signal }))
        events.push(event);
    })();
    await tick();
    expect(runIds("run_cli")).toHaveLength(1);
    controller.abort();
    await done;
    expect(events).toMatchObject([{ type: "error", error: { kind: "cancelled" } }]);
    expect(runIds("cancel_cli")).toEqual(runIds("run_cli"));
    native?.send({ type: "exit", code: null, reason: "cancelled" });
    native?.finish();
  });

  it("does not cancel a run that finished by itself", async () => {
    const run = tauriSpawn(60)(
      { program: "codex", args: [], stdin: null, envRemove: [], env: {}, files: [] },
      dirs.workDir,
    );
    const seen: ProcessEvent[] = [];
    const reading = (async () => {
      for await (const event of run) seen.push(event);
    })();
    await tick();
    native?.send({ type: "stdout", chunk: "hello" });
    native?.send({ type: "exit", code: 0 });
    native?.finish();
    await reading;
    expect(seen).toEqual([
      { type: "stdout", chunk: "hello" },
      { type: "exit", code: 0 },
    ]);
    expect(runIds("cancel_cli")).toEqual([]);
  });

  it("cancels when the caller stops reading early", async () => {
    const run = tauriSpawn(60)(
      { program: "grok", args: [], stdin: null, envRemove: [], env: {}, files: [] },
      dirs.workDir,
    );
    const reading = (async () => {
      for await (const event of run) {
        expect(event).toEqual({ type: "stdout", chunk: "first" });
        break;
      }
    })();
    await tick();
    native?.send({ type: "stdout", chunk: "first" });
    await reading;
    expect(runIds("cancel_cli")).toEqual(runIds("run_cli"));
    native?.finish();
  });

  it("sends attachments as base64 and the time limit with every run", async () => {
    const run = tauriSpawn(42)(
      {
        program: "codex",
        args: ["exec"],
        stdin: "q",
        envRemove: [],
        env: {},
        files: [{ name: "a.png", bytes: new Uint8Array([104, 105]) }],
      },
      dirs.workDir,
    );
    const reading = (async () => {
      for await (const _ of run) void _;
    })();
    await tick();
    native?.finish();
    await reading;
    const [call] = calls;
    expect(call?.args).toMatchObject({
      workDir: dirs.workDir,
      timeoutSecs: 42,
      invocation: { files: [{ name: "a.png", base64: "aGk=" }] },
    });
  });
});
