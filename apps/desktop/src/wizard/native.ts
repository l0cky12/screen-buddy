import { Channel, invoke } from "@tauri-apps/api/core";
import { type Invocation, type ProcessEvent, type ProviderId, type Spawn } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import type { Os, Shell } from "./messages";

/** The Rust side of the first-run wizard. See `src-tauri/src/setup.rs`. */

export type Detection = {
  provider: ProviderId;
  state: "installed" | "missing" | "broken";
  path: string | null;
  /** Raw stdout of the version command; `providers[id].version.parse` reads it. */
  output: string;
  detail: string | null;
  elapsedMs: number;
};

export type SetupMode = { dryRunInstall: boolean; searchPathOverridden: boolean; dataDir: string; os: Os };

/** A vendor installer and the routes the manual fallback offers. See `setup::installer`. */
export type InstallOptions = {
  command: string;
  shell: Shell;
  alternatives: { shell: Shell; command: string }[];
  page: string;
};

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
async function* streamOf<T>(start: (channel: Channel<T>) => Promise<unknown>): AsyncGenerator<T> {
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

export const setupMode = () => invoke<SetupMode>("setup_mode");
export const logStep = (step: string) => invoke<void>("log_step", { step }).catch(() => {});
export const finishSetup = () => invoke<void>("finish_setup");
export const prepareDirs = (provider: ProviderId) =>
  invoke<{ profileDir: string; workDir: string }>("prepare_dirs", { provider });

/**
 * Where each CLI is (`null`: not found), by file checks only. Fast enough to show the cards at
 * once; `detectCli` runs the version command afterwards.
 */
export async function findClis(): Promise<Record<ProviderId, string | null>> {
  const found = await invoke<{ provider: ProviderId; path: string | null }[]>("find_clis");
  return Object.fromEntries(found.map((f) => [f.provider, f.path])) as Record<ProviderId, string | null>;
}

export const installOptions = (provider: ProviderId) => invoke<InstallOptions>("install_options", { provider });

/** Opens the vendor's terms or install page in the browser. Rust holds the URLs. */
export const openLink = (provider: ProviderId, page: "terms" | "install") => invoke<void>("open_link", { provider, page });

/** Looks for one CLI and runs its version command. Calls for different providers run in parallel. */
export async function detectCli(provider: ProviderId): Promise<Detection> {
  const checks = [{ provider, args: providers[provider].version.args }];
  const [found] = await invoke<Detection[]>("detect_clis", { checks });
  if (!found) throw new Error(`no detection result for ${provider}`);
  return found;
}

/** The version the adapter reads out of the CLI's `--version` output, or `null`. */
export const versionOf = (d: Detection) => providers[d.provider].version.parse(d.output);

/** Runs a vendor installer. Yields its output; throws if it could not be started. */
export const installCli = (provider: ProviderId) =>
  streamOf<ProcessEvent>((onEvent) => invoke("install_cli", { provider, onEvent }));

/** Opens the CLI's own sign-in in a visible console. Resolves with its exit code when it closes. */
export async function signInConsole(invocation: Invocation) {
  const { code } = await invoke<{ code: number | null }>("start_sign_in", { invocation: toNative(invocation) });
  return code;
}

/** A `Spawn` for the `ask(...)` contract that runs the process in Rust. */
export function tauriSpawn(timeoutSecs: number): Spawn {
  return async function* (invocation, workDir) {
    try {
      yield* streamOf<ProcessEvent>((onEvent) =>
        invoke("run_cli", { invocation: toNative(invocation), workDir, timeoutSecs, onEvent }),
      );
    } catch (error) {
      yield { type: "spawn_failed", detail: error instanceof Error ? error.message : String(error) };
    }
  };
}
