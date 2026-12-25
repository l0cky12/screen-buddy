import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Dirs, Invocation, ProcessEvent, ProviderId, Spawn } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { status } from "./status";

const dirs: Dirs = { workDir: "C:/work/1", profileDir: "C:/profiles/x" };

/** A recorded transcript from packages/ai/fixtures, replayed the way the native side streams it. */
function fixture(provider: ProviderId, scenario: string): Spawn {
  const url = new URL(`../../../../packages/ai/fixtures/${provider}/${scenario}.json`, import.meta.url);
  const f = JSON.parse(readFileSync(url, "utf8")) as { stdout: string; stderr: string; exitCode: number | null };
  return async function* () {
    for (let i = 0; i < f.stdout.length; i += 97) yield { type: "stdout", chunk: f.stdout.slice(i, i + 97) };
    if (f.stderr) yield { type: "stderr", chunk: f.stderr };
    yield { type: "exit", code: f.exitCode };
  };
}

/** A status command that prints `stdout` and exits with `code`, recording what was started. */
function printing(stdout: string, code: number | null, seen: Invocation[] = []): Spawn {
  return async function* (invocation) {
    seen.push(invocation);
    yield { type: "stdout", chunk: stdout } satisfies ProcessEvent;
    yield { type: "exit", code };
  };
}

describe("sign-in check (shim for workstream (b)'s status)", () => {
  it("asks Claude with its status command, inside the app profile and without stray keys", async () => {
    const seen: Invocation[] = [];
    const result = await status(providers.claude, printing('{"loggedIn":true,"authMethod":"claude.ai"}', 0, seen), dirs);
    expect(result.type).toBe("signed_in");
    expect(seen[0]!.args).toEqual(["auth", "status"]);
    expect(seen[0]!.env).toEqual(providers.claude.profile(dirs.profileDir));
    expect(seen[0]!.envRemove).toEqual(providers.claude.envRemove);
  });

  it("sees an unfinished Claude sign-in, which is what closing the console leaves", async () => {
    expect((await status(providers.claude, printing('{"loggedIn":false}', 1), dirs)).type).toBe("signed_out");
  });

  it("reads Codex's login status", async () => {
    expect((await status(providers.codex, printing("Not logged in\n", 1), dirs)).type).toBe("signed_out");
    expect((await status(providers.codex, printing("Logged in using ChatGPT\n", 0), dirs)).type).toBe("signed_in");
  });

  it("checks Grok with a tiny question, since it has no status command", async () => {
    expect((await status(providers.grok, fixture("grok", "text"), dirs)).type).toBe("signed_in");
    expect((await status(providers.grok, fixture("grok", "not-signed-in"), dirs)).type).toBe("signed_out");
    // A usage limit means the vendor accepted the sign-in.
    expect((await status(providers.grok, fixture("grok", "rate-limited"), dirs)).type).toBe("signed_in");
  });

  it("says it cannot tell, rather than guessing, when the output is unknown or the CLI is gone", async () => {
    const odd = await status(providers.claude, printing("Welcome!", 0), dirs);
    expect(odd.type).toBe("error");
    const gone: Spawn = async function* () {
      yield { type: "spawn_failed", detail: "program not found" };
    };
    expect(await status(providers.codex, gone, dirs)).toEqual({
      type: "error",
      error: { kind: "not_installed", detail: "program not found" },
    });
  });
});
