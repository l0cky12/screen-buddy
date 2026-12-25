/**
 * One contract for every local AI CLI.
 *
 * The app never calls a vendor API and never touches a credential. Each adapter only knows how
 * to (1) describe the process to start for a request and (2) read that process's output. The
 * native side (Tauri, Rust) starts the process in a fresh empty folder, writes `files` into it,
 * writes `stdin` and closes it, and streams stdout/stderr chunks back. Both halves of an adapter
 * are pure, so the contract tests replay recorded CLI transcripts through them.
 */
import type { ProviderId } from "@screen-buddy/workspace";
import { pdfAttachments, type PdfReader } from "./pdf.ts";

export type { ProviderId } from "@screen-buddy/workspace";
export { providerIds } from "@screen-buddy/workspace";
export { PDF_LIMITS, pdfAttachments, pdfjsReader } from "./pdf.ts";
export type { PageCanvas, PdfjsOptions, PdfPage, PdfReader } from "./pdf.ts";

export type ImageMediaType = "image/png" | "image/jpeg" | "image/webp";

export type Attachment =
  | { kind: "image"; name: string; mediaType: ImageMediaType; bytes: Uint8Array }
  | { kind: "pdf"; name: string; bytes: Uint8Array }
  | { kind: "text"; name: string; text: string };

export type AskRequest = {
  /** Tutor instructions. Replaces the CLI's coding-agent prompt where the CLI allows it. */
  system: string;
  /** The student's question. */
  prompt: string;
  attachments: Attachment[];
};

/** A process for the native side to start. Built by `invocation` and `signIn` below. */
export type Invocation = {
  /** A bare program name the native side resolves on PATH (including .cmd/.exe shims). */
  program: string;
  args: string[];
  /** Written to the child and then closed. `null` closes stdin at once; some CLIs wait otherwise. */
  stdin: string | null;
  /**
   * Removed from the inherited environment before `env` is added. Strips API keys and gateway
   * settings so a stray variable can never move the student off their own subscription sign-in
   * (or onto someone else's bill).
   */
  envRemove: string[];
  /** Added to the inherited environment. */
  env: Record<string, string>;
  /** Written into the working folder before the process starts. Names are plain file names. */
  files: { name: string; bytes: Uint8Array }[];
};

/**
 * How an attachment reaches the model. `inline`: in the request itself. `file`: written to the
 * working folder for the CLI to read. `none`: the app must convert it first. For PDFs, `ask()`
 * does that when it is given a `readPdf` (see `AskOptions`).
 */
export type Capabilities = { image: "inline" | "file" | "none"; pdf: "inline" | "file" | "none" };

export type AiErrorKind =
  /** The program is not on PATH or could not start. Raised by the native side. */
  | "not_installed"
  /** The CLI is installed but has no usable sign-in. Offer the sign-in step. */
  | "not_signed_in"
  /** The subscription's usage limit or a rate limit. `retryAt` carries the CLI's own wording. */
  | "rate_limited"
  /** The adapter cannot send this attachment. */
  | "unsupported_input"
  /** The caller aborted the run (`AskOptions.signal`). The CLI and its child processes were killed. */
  | "cancelled"
  /** The CLI ran past the native side's time limit and was killed with its child processes. */
  | "timed_out"
  /** Anything else. */
  | "failed";

export type AiError = {
  kind: AiErrorKind;
  /** Raw CLI wording for logs and bug reports. Never shown to the student as is. */
  detail: string;
  retryAt?: string;
};

export type AiEvent =
  /** Assistant text as it arrives. Append in order. */
  | { type: "text"; text: string }
  /** The final answer. Exactly one terminal event ends every run. */
  | { type: "done"; answer: string }
  | { type: "error"; error: AiError };

export interface OutputParser {
  push(stdoutChunk: string): AiEvent[];
  finish(exit: { code: number | null; stderr: string }): AiEvent[];
}

/** The request-specific part of an Invocation, which each adapter builds. */
export type Request = Pick<Invocation, "args" | "stdin" | "env" | "files">;

/** Whether the CLI has a usable sign-in in the app-owned profile. */
export type SignInStatus =
  | { type: "signed_in"; detail: string }
  | { type: "signed_out"; detail: string }
  /** The check itself could not tell: the CLI is missing, timed out, or printed something unknown. */
  | { type: "error"; error: AiError };

/** Everything a finished status command printed. */
export type StatusOutput = { code: number | null; stdout: string; stderr: string };

/**
 * How to check the sign-in without opening any interactive screen.
 * `command`: a status subcommand, run with the same profile and `envRemove` as every ask.
 * `ask`: the CLI has no status command, so `status()` sends a tiny question and reads the result.
 */
export type StatusCheck =
  { kind: "command"; args: string[]; parse(output: StatusOutput): SignInStatus } | { kind: "ask" };

export interface AiProvider {
  id: ProviderId;
  name: string;
  program: Invocation["program"];
  envRemove: Invocation["envRemove"];
  capabilities: Capabilities;
  /** Arguments that print the version without signing in or using quota. */
  version: { args: string[]; parse(stdout: string): string | null };
  /** Arguments that start the CLI's own interactive sign-in, opened in a visible console. */
  signIn: { args: string[] };
  /** The sign-in check. Run it after the sign-in console closes: closing it early also exits 0. */
  status: StatusCheck;
  /**
   * Environment that keeps the CLI's settings and sign-in inside `profileDir`, a folder the app
   * owns. Claude Code, Codex and Grok all load global instructions, skills and plugins from the
   * user's home folder (Codex loads ~/.codex/AGENTS.md whatever flags it gets), so without this
   * a student's own CLI setup would rewrite the tutor. Applied to sign-in and to every ask.
   */
  profile(profileDir: string): Record<string, string>;
  /** `workDir` is the absolute path of the fresh working folder, for CLIs that need full paths. */
  ask(request: AskRequest, workDir: string): Request;
  parser(): OutputParser;
}

/** What the native side streams back for one started process. */
export type ProcessEvent =
  | { type: "stdout"; chunk: string }
  | { type: "stderr"; chunk: string }
  /**
   * The last event. `reason` is set when the native side ended the process (with its whole
   * process tree) instead of the process exiting by itself.
   */
  | { type: "exit"; code: number | null; reason?: "timeout" | "cancelled" }
  | { type: "spawn_failed"; detail: string };

/**
 * Starts `invocation` in `workDir` and streams its events. When `signal` aborts, the spawner
 * kills the process tree and ends with `{ type: "exit", reason: "cancelled" }`.
 */
export type Spawn = (
  invocation: Invocation,
  workDir: string,
  signal?: AbortSignal,
) => AsyncIterable<ProcessEvent>;

/** `workDir`: a fresh empty folder per request. `profileDir`: the provider's app-owned profile. */
export type Dirs = { workDir: string; profileDir: string };

export type AskOptions = {
  /** Aborting stops the run at once and kills the CLI. The run ends with a `cancelled` error. */
  signal?: AbortSignal;
  /** Converts PDFs for adapters whose `capabilities.pdf` is `"none"`. Without it they are refused. */
  readPdf?: PdfReader;
};

/** The process to start for a request, with the provider's profile applied. */
export function invocation(provider: AiProvider, request: AskRequest, dirs: Dirs): Invocation {
  const base = provider.ask(request, dirs.workDir);
  return {
    ...base,
    program: provider.program,
    envRemove: provider.envRemove,
    env: { ...base.env, ...provider.profile(dirs.profileDir) },
  };
}

/** The interactive sign-in, writing its credentials into the same profile that `ask` reads. */
export function signIn(provider: AiProvider, profileDir: string): Invocation {
  return {
    program: provider.program,
    args: provider.signIn.args,
    stdin: null,
    envRemove: provider.envRemove,
    env: provider.profile(profileDir),
    files: [],
  };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The request the adapter will actually send: PDFs it cannot read become text and page
 * pictures (when `readPdf` is given). Fails with `unsupported_input` for anything it still can't send.
 */
export async function prepare(
  provider: AiProvider,
  request: AskRequest,
  readPdf?: PdfReader,
): Promise<{ ok: true; request: AskRequest } | { ok: false; error: AiError }> {
  const attachments: Attachment[] = [];
  for (const attachment of request.attachments) {
    if (attachment.kind === "text" || provider.capabilities[attachment.kind] !== "none") {
      attachments.push(attachment);
      continue;
    }
    if (attachment.kind === "pdf" && readPdf) {
      try {
        const converted = pdfAttachments(attachment.name, await readPdf(attachment.bytes));
        attachments.push(
          ...converted.filter((a) => a.kind !== "image" || provider.capabilities.image !== "none"),
        );
        continue;
      } catch (error) {
        return {
          ok: false,
          error: {
            kind: "unsupported_input",
            detail: `could not read ${attachment.name}: ${message(error)}`,
          },
        };
      }
    }
    return {
      ok: false,
      error: { kind: "unsupported_input", detail: `${provider.id} cannot read ${attachment.kind}` },
    };
  }
  return { ok: true, request: { ...request, attachments } };
}

function stopped(reason: "timeout" | "cancelled", stderr: string): AiError {
  return reason === "cancelled"
    ? { kind: "cancelled", detail: "The request was stopped." }
    : { kind: "timed_out", detail: stderr.trim() || "The CLI took too long and was stopped." };
}

/**
 * Iterates `spawn`. An abort ends the stream at once with a cancelled exit, even while the
 * process is silent, and never starts a process when the signal is already aborted.
 */
async function* run(
  spawn: Spawn,
  invocation: Invocation,
  workDir: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<ProcessEvent> {
  const cancelledExit: ProcessEvent = { type: "exit", code: null, reason: "cancelled" };
  if (signal?.aborted) {
    yield cancelledExit;
    return;
  }
  const iterator = spawn(invocation, workDir, signal)[Symbol.asyncIterator]();
  let onAbort = () => {};
  const aborted = new Promise<"aborted">((resolve) => {
    onAbort = () => resolve("aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  try {
    for (;;) {
      const next = await Promise.race([iterator.next(), aborted]);
      if (next === "aborted") {
        yield cancelledExit;
        return;
      }
      if (next.done) return;
      yield next.value;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    // Lets the spawner clean up (and kill the process) when the consumer stops early.
    void iterator.return?.()?.catch(() => {});
  }
}

/**
 * Runs one request and yields events. Guarantees exactly one terminal event, and it comes last.
 */
export async function* ask(
  provider: AiProvider,
  request: AskRequest,
  spawn: Spawn,
  dirs: Dirs,
  options: AskOptions = {},
): AsyncGenerator<AiEvent> {
  if (options.signal?.aborted) {
    yield { type: "error", error: stopped("cancelled", "") };
    return;
  }
  const prepared = await prepare(provider, request, options.readPdf);
  if (!prepared.ok) {
    yield { type: "error", error: prepared.error };
    return;
  }
  const parser = provider.parser();
  let stderr = "";
  let terminal = false;
  const forward = function* (events: AiEvent[]) {
    for (const event of events) {
      if (terminal) return;
      terminal = event.type !== "text";
      yield event;
    }
  };
  const process = invocation(provider, prepared.request, dirs);
  for await (const event of run(spawn, process, dirs.workDir, options.signal)) {
    if (event.type === "stdout") yield* forward(parser.push(event.chunk));
    else if (event.type === "stderr") stderr += event.chunk;
    else if (event.type === "spawn_failed") {
      yield* forward([{ type: "error", error: { kind: "not_installed", detail: event.detail } }]);
    } else if (event.reason) {
      yield* forward([{ type: "error", error: stopped(event.reason, stderr) }]);
    } else yield* forward(parser.finish({ code: event.code, stderr }));
    if (terminal) return;
  }
  yield* forward([
    {
      type: "error",
      error: { kind: "failed", detail: stderr.trim() || "The CLI exited without an answer." },
    },
  ]);
}

/** The tiny question `status()` sends to a CLI that has no status command. */
export const STATUS_PROBE: AskRequest = {
  system: "You check that a connection works. Reply with the single word OK.",
  prompt: "Reply with OK.",
  attachments: [],
};

/** The process `status()` starts: the status command, or the probe question. */
export function statusInvocation(provider: AiProvider, dirs: Dirs): Invocation {
  if (provider.status.kind === "ask") return invocation(provider, STATUS_PROBE, dirs);
  return { ...signIn(provider, dirs.profileDir), args: provider.status.args };
}

/**
 * Checks the sign-in in the app-owned profile without opening any interactive screen. For a CLI
 * without a status command this sends `STATUS_PROBE`, which uses a little of the plan's quota.
 */
export async function status(
  provider: AiProvider,
  spawn: Spawn,
  dirs: Dirs,
  options: { signal?: AbortSignal } = {},
): Promise<SignInStatus> {
  const check = provider.status;
  if (check.kind === "ask") {
    let last: AiEvent | undefined;
    for await (const event of ask(provider, STATUS_PROBE, spawn, dirs, options)) last = event;
    if (last?.type === "done") return { type: "signed_in", detail: last.answer };
    const error =
      last?.type === "error" ? last.error : { kind: "failed" as const, detail: "no answer" };
    if (error.kind === "not_signed_in") return { type: "signed_out", detail: error.detail };
    // A usage limit comes from the vendor after it accepted the sign-in.
    if (error.kind === "rate_limited") return { type: "signed_in", detail: error.detail };
    return { type: "error", error };
  }
  const output: StatusOutput = { code: null, stdout: "", stderr: "" };
  for await (const event of run(
    spawn,
    statusInvocation(provider, dirs),
    dirs.workDir,
    options.signal,
  )) {
    if (event.type === "stdout") output.stdout += event.chunk;
    else if (event.type === "stderr") output.stderr += event.chunk;
    else if (event.type === "spawn_failed")
      return { type: "error", error: { kind: "not_installed", detail: event.detail } };
    else if (event.reason) return { type: "error", error: stopped(event.reason, output.stderr) };
    else return check.parse({ ...output, code: event.code });
  }
  return {
    type: "error",
    error: {
      kind: "failed",
      detail: output.stderr.trim() || "The sign-in check ended without an exit code.",
    },
  };
}
