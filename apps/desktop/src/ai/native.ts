import { Channel, invoke } from "@tauri-apps/api/core";
import type { Dirs, Invocation, ProcessEvent, ProviderId, Spawn } from "@screen-buddy/ai";

/** The Rust side of `@screen-buddy/ai`. See `src-tauri/src/ai.rs`. */

type NativeInvocation = Omit<Invocation, "files"> & { files: { name: string; base64: string }[] };

function base64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Bytes do not cross IPC as JSON, so attachments travel as base64. */
export function toNative(invocation: Invocation): NativeInvocation {
  return { ...invocation, files: invocation.files.map((f) => ({ name: f.name, base64: base64(f.bytes) })) };
}

/**
 * Turns a Rust command that reports through a `Channel` into an async stream. The stream ends
 * when the command returns, and throws if the command failed.
 */
export async function* streamOf<T>(start: (channel: Channel<T>) => Promise<unknown>): AsyncGenerator<T> {
  const queue: T[] = [];
  let wake: (() => void) | undefined;
  let finished = false;
  let failure: unknown;
  const channel = new Channel<T>();
  channel.onmessage = (event) => {
    queue.push(event);
    wake?.();
  };
  void start(channel)
    .catch((error: unknown) => {
      failure = error;
    })
    .finally(() => {
      finished = true;
      wake?.();
    });
  for (;;) {
    while (queue.length) yield queue.shift() as T;
    if (finished) break;
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  if (failure !== undefined) throw failure instanceof Error ? failure : new Error(String(failure));
}

/** The provider's app-owned profile folder and a fresh working folder for one request. */
export const prepareDirs = (provider: ProviderId) => invoke<Dirs>("prepare_dirs", { provider });

let runs = 0;

/**
 * A `Spawn` for `ask(...)` and `status(...)` that runs the process in Rust. Rust kills the CLI and
 * its child processes after `timeoutSecs`, or as soon as the signal aborts or the caller stops
 * reading, and deletes the work folder either way.
 */
export function tauriSpawn(timeoutSecs: number): Spawn {
  return async function* (invocation, workDir, signal) {
    const runId = `${Date.now()}-${++runs}`;
    let ended = false;
    const cancel = () => {
      if (!ended) void invoke("cancel_cli", { runId }).catch(() => {});
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      yield* streamOf<ProcessEvent>((onEvent) =>
        invoke("run_cli", { invocation: toNative(invocation), workDir, timeoutSecs, runId, onEvent }),
      );
      ended = true;
    } catch (error) {
      ended = true;
      yield { type: "spawn_failed", detail: error instanceof Error ? error.message : String(error) };
    } finally {
      signal?.removeEventListener("abort", cancel);
      // Reached early when the caller stops reading (break, return, or an abort in `ask`).
      cancel();
    }
  };
}
