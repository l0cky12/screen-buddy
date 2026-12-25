/**
 * Local shim for workstream (b)'s sign-in check, `status(provider, spawn, dirs)` in
 * `@screen-buddy/ai`. Same signature, same result type, same commands. When (b)'s `status` merges,
 * import it from "@screen-buddy/ai" in Wizard.tsx and delete this file and its test.
 *
 * Why the wizard needs it: closing the sign-in console without signing in also exits 0
 * (Phase 0 install spike, finding 1), so the exit code cannot say whether sign-in worked.
 */
import { ask, signIn, type AiError, type AiEvent, type AiProvider, type AskRequest, type Dirs, type Spawn } from "@screen-buddy/ai";

export type SignInStatus =
  | { type: "signed_in"; detail: string }
  | { type: "signed_out"; detail: string }
  /** The check itself could not tell: the CLI is missing, timed out, or printed something unknown. */
  | { type: "error"; error: AiError };

type Output = { code: number | null; stdout: string; stderr: string };

/**
 * Status subcommands. They run with the provider's profile and `envRemove`, like every ask: with
 * a stray token in the environment `claude auth status` reports someone else's sign-in.
 * Grok has none (`grok <unknown word>` opens its interactive screen), so it gets a tiny question.
 */
const commands: Partial<Record<AiProvider["id"], { args: string[]; parse(output: Output): SignInStatus }>> = {
  claude: {
    // Prints JSON with `loggedIn`, and exits 1 when signed out.
    args: ["auth", "status"],
    parse({ stdout, stderr }) {
      let report: unknown;
      try {
        report = JSON.parse(stdout);
      } catch {
        report = undefined;
      }
      const loggedIn = (report as { loggedIn?: unknown } | undefined)?.loggedIn;
      if (typeof loggedIn !== "boolean") return failed(`${stdout}\n${stderr}`);
      return { type: loggedIn ? "signed_in" : "signed_out", detail: `loggedIn=${loggedIn}` };
    },
  },
  codex: {
    // "Not logged in" and exit 1 with an empty profile; "Logged in using ChatGPT" otherwise.
    args: ["login", "status"],
    parse({ code, stdout, stderr }) {
      const text = `${stdout}\n${stderr}`.trim();
      if (/not logged in/i.test(text)) return { type: "signed_out", detail: text };
      if (code === 0 && /logged in/i.test(text)) return { type: "signed_in", detail: text };
      return failed(text);
    },
  },
};

const failed = (detail: string): SignInStatus => ({ type: "error", error: { kind: "failed", detail: detail.trim() } });

export const STATUS_PROBE: AskRequest = {
  system: "You check that a connection works. Reply with the single word OK.",
  prompt: "Reply with OK.",
  attachments: [],
};

export async function status(provider: AiProvider, spawn: Spawn, dirs: Dirs): Promise<SignInStatus> {
  const command = commands[provider.id];
  if (!command) {
    let last: AiEvent | undefined;
    for await (const event of ask(provider, STATUS_PROBE, spawn, dirs)) last = event;
    if (last?.type === "done") return { type: "signed_in", detail: last.answer };
    const error: AiError = last?.type === "error" ? last.error : { kind: "failed", detail: "no answer" };
    if (error.kind === "not_signed_in") return { type: "signed_out", detail: error.detail };
    // A usage limit comes from the vendor after it accepted the sign-in.
    if (error.kind === "rate_limited") return { type: "signed_in", detail: error.detail };
    return { type: "error", error };
  }
  const output: Output = { code: null, stdout: "", stderr: "" };
  for await (const event of spawn({ ...signIn(provider, dirs.profileDir), args: command.args }, dirs.workDir)) {
    if (event.type === "stdout") output.stdout += event.chunk;
    else if (event.type === "stderr") output.stderr += event.chunk;
    else if (event.type === "spawn_failed") return { type: "error", error: { kind: "not_installed", detail: event.detail } };
    else return command.parse({ ...output, code: event.code });
  }
  return failed(output.stderr || "The sign-in check ended without an exit code.");
}
