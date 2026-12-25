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

export type { ProviderId } from "@screen-buddy/workspace";
export { providerIds } from "@screen-buddy/workspace";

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
 * working folder for the CLI to read. `none`: the app must convert it first (for example, PDF
 * pages to images or text).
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
  | { type: "exit"; code: number | null }
  | { type: "spawn_failed"; detail: string };

export type Spawn = (invocation: Invocation, workDir: string) => AsyncIterable<ProcessEvent>;

/** `workDir`: a fresh empty folder per request. `profileDir`: the provider's app-owned profile. */
export type Dirs = { workDir: string; profileDir: string };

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

/**
 * Runs one request and yields events. Guarantees exactly one terminal event, and it comes last.
 */
export async function* ask(
  provider: AiProvider,
  request: AskRequest,
  spawn: Spawn,
  dirs: Dirs,
): AsyncGenerator<AiEvent> {
  for (const attachment of request.attachments) {
    if (attachment.kind !== "text" && provider.capabilities[attachment.kind] === "none") {
      yield {
        type: "error",
        error: {
          kind: "unsupported_input",
          detail: `${provider.id} cannot read ${attachment.kind}`,
        },
      };
      return;
    }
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
  for await (const event of spawn(invocation(provider, request, dirs), dirs.workDir)) {
    if (event.type === "stdout") yield* forward(parser.push(event.chunk));
    else if (event.type === "stderr") stderr += event.chunk;
    else if (event.type === "spawn_failed") {
      yield* forward([{ type: "error", error: { kind: "not_installed", detail: event.detail } }]);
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
