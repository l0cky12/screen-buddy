import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ask,
  invocation,
  signIn,
  status,
  statusInvocation,
  type AiEvent,
  type AskRequest,
  type Dirs,
  type Invocation,
  type PdfReader,
  type ProcessEvent,
  type Spawn,
} from "./index.ts";
import {
  expected,
  expectedStatus,
  needsOwner,
  scenarios,
  statusScenarios,
  type Fixture,
  type Scenario,
  type StatusScenario,
} from "./fixtures.ts";
import { providers } from "./providers/index.ts";

const root = new URL("../fixtures/", import.meta.url);
const fixtures: Fixture[] = readdirSync(root).flatMap((provider) =>
  readdirSync(new URL(`${provider}/`, root)).map(
    (name) => JSON.parse(readFileSync(new URL(`${provider}/${name}`, root), "utf8")) as Fixture,
  ),
);
const isStatus = (s: Fixture["scenario"]): s is StatusScenario =>
  (statusScenarios as readonly string[]).includes(s);
const askFixtures = fixtures.filter((f) => !isStatus(f.scenario));
const statusFixtures = fixtures.filter((f) => isStatus(f.scenario));

/** Replays a recording the way the native side streams it: odd-sized chunks, then the exit. */
function replay(fixture: Fixture, chunk = 97): Spawn {
  return async function* () {
    if (fixture.spawnFailed) {
      yield { type: "spawn_failed", detail: fixture.spawnFailed } satisfies ProcessEvent;
      return;
    }
    for (let i = 0; i < fixture.stdout.length; i += chunk)
      yield { type: "stdout", chunk: fixture.stdout.slice(i, i + chunk) };
    if (fixture.stderr) yield { type: "stderr", chunk: fixture.stderr };
    yield { type: "exit", code: fixture.exitCode };
  };
}

const plain: AskRequest = { system: "Tutor.", prompt: "Question?", attachments: [] };
const dirs: Dirs = { workDir: "C:/work", profileDir: "C:/profile" };
const chunkSizes = [1, 97, 1 << 20];

async function collect(events: AsyncIterable<AiEvent>) {
  const out: AiEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("recorded fixtures", () => {
  it("cover every scenario for every adapter, PDFs included once converted", () => {
    for (const provider of Object.values(providers)) {
      const recorded = askFixtures.filter((f) => f.provider === provider.id).map((f) => f.scenario);
      expect(recorded.sort(), provider.id).toEqual([...scenarios].sort());
    }
  });

  it("cover the sign-in check for every adapter, except recordings that need the owner", () => {
    for (const provider of Object.values(providers)) {
      const recorded = statusFixtures
        .filter((f) => f.provider === provider.id)
        .map((f) => f.scenario);
      const want = statusScenarios.filter(
        (s) => !needsOwner.some((n) => n.provider === provider.id && n.scenario === s),
      );
      expect(recorded.sort(), provider.id).toEqual([...want].sort());
    }
  });

  it.each(askFixtures.map((f) => [`${f.provider}/${f.scenario}`, f] as const))(
    "%s ends the way the student should see it",
    async (_, fixture) => {
      for (const chunk of chunkSizes) {
        const events = await collect(
          ask(providers[fixture.provider], plain, replay(fixture, chunk), dirs),
        );
        const last = events.at(-1)!;
        expect(events.filter((e) => e.type !== "text")).toHaveLength(1);
        const want = expected[fixture.scenario as Scenario];
        if (want.type === "done") {
          expect(last, JSON.stringify(last)).toMatchObject({ type: "done" });
          expect(last.type === "done" && last.answer.trim().length).toBeGreaterThan(0);
          expect(events.some((e) => e.type === "text")).toBe(true);
        } else {
          expect(last, JSON.stringify(last)).toMatchObject({
            type: "error",
            error: { kind: want.kind },
          });
        }
      }
    },
  );

  it.each(statusFixtures.map((f) => [`${f.provider}/${f.scenario}`, f] as const))(
    "%s reads as the right sign-in state",
    async (_, fixture) => {
      for (const chunk of chunkSizes) {
        const result = await status(providers[fixture.provider], replay(fixture, chunk), dirs);
        expect(result.type, JSON.stringify(result)).toBe(
          expectedStatus[fixture.scenario as StatusScenario],
        );
      }
    },
  );

  it("record the status check the adapter runs today", () => {
    for (const fixture of statusFixtures) {
      const provider = providers[fixture.provider];
      const now = statusInvocation(provider, dirs);
      if (provider.status.kind === "command") expect(fixture.invocation.args).toEqual(now.args);
      else expect(fixture.invocation.args[0]).toBe(now.args[0]);
      expect(fixture.invocation.envRemove).toEqual(expect.arrayContaining(provider.envRemove));
    }
  });

  it("carry the CLI's own retry wording on rate limits", async () => {
    for (const fixture of askFixtures.filter((f) => f.scenario === "rate-limited")) {
      const [last] = (
        await collect(ask(providers[fixture.provider], plain, replay(fixture), dirs))
      ).slice(-1);
      expect(last?.type === "error" && last.error.detail.length, fixture.provider).toBeGreaterThan(
        0,
      );
    }
  });

  it("show Codex reading a converted PDF from page pictures and text", () => {
    const fixture = askFixtures.find((f) => f.provider === "codex" && f.scenario === "pdf")!;
    expect(fixture.invocation.files.map((f) => f.name)).toEqual(["attachment-2.png"]);
    expect(fixture.invocation.args).toContain("--image=attachment-2.png");
    expect(fixture.stdout).toMatch(/ATP/);
  });
});

/** A spawn that records what it was asked to start and plays back `events`. */
function scripted(events: ProcessEvent[], seen: Invocation[] = []): Spawn {
  return async function* (started) {
    seen.push(started);
    yield* events;
  };
}

describe("ask", () => {
  it("reports a missing CLI as not installed", async () => {
    const spawn = scripted([{ type: "spawn_failed", detail: "codex is not on PATH" }]);
    const events = await collect(ask(providers.codex, plain, spawn, dirs));
    expect(events).toEqual([
      { type: "error", error: { kind: "not_installed", detail: "codex is not on PATH" } },
    ]);
  });

  it("refuses a PDF the adapter cannot read when no converter is given, before starting anything", async () => {
    const seen: Invocation[] = [];
    const request: AskRequest = {
      ...plain,
      attachments: [{ kind: "pdf", name: "a.pdf", bytes: new Uint8Array(4) }],
    };
    const events = await collect(ask(providers.codex, request, scripted([], seen), dirs));
    expect(seen).toHaveLength(0);
    expect(events).toMatchObject([{ type: "error", error: { kind: "unsupported_input" } }]);
  });

  it("ends with a failure when the process exits without a terminal event", async () => {
    const spawn = scripted([
      { type: "stdout", chunk: "not json\n" },
      { type: "exit", code: 1 },
    ]);
    for (const provider of Object.values(providers)) {
      const events = await collect(ask(provider, plain, spawn, dirs));
      expect(events, provider.id).toMatchObject([{ type: "error", error: { kind: "failed" } }]);
    }
  });

  it("reports a run the native side killed for taking too long as timed out", async () => {
    const spawn = scripted([
      { type: "stdout", chunk: '{"type":"system"}\n' },
      { type: "stderr", chunk: "[screen-buddy] killed after 180s\n" },
      { type: "exit", code: 1, reason: "timeout" },
    ]);
    for (const provider of Object.values(providers)) {
      const events = await collect(ask(provider, plain, spawn, dirs));
      expect(events, provider.id).toEqual([
        { type: "error", error: { kind: "timed_out", detail: "[screen-buddy] killed after 180s" } },
      ]);
    }
  });

  it("stops at once when the signal aborts, even while the CLI is silent, and hands the signal to the spawner", async () => {
    let sawSignal: AbortSignal | undefined;
    const spawn: Spawn = async function* (_invocation, _workDir, signal) {
      sawSignal = signal;
      yield { type: "stdout", chunk: "" };
      await new Promise(() => {}); // a CLI that never prints again
    };
    const controller = new AbortController();
    const events: AiEvent[] = [];
    const done = (async () => {
      for await (const event of ask(providers.codex, plain, spawn, dirs, {
        signal: controller.signal,
      }))
        events.push(event);
    })();
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await done;
    expect(sawSignal).toBe(controller.signal);
    expect(events).toEqual([
      { type: "error", error: { kind: "cancelled", detail: "The request was stopped." } },
    ]);
  });

  it("calls the spawner's cleanup when the caller stops reading early", async () => {
    let cleanedUp = false;
    const spawn: Spawn = async function* () {
      try {
        yield {
          type: "stdout",
          chunk: '{"type":"item.completed","item":{"type":"agent_message","text":"Hi"}}\n',
        };
        yield { type: "stdout", chunk: "" };
      } finally {
        cleanedUp = true;
      }
    };
    for await (const event of ask(providers.codex, plain, spawn, dirs)) {
      expect(event).toEqual({ type: "text", text: "Hi" });
      break;
    }
    expect(cleanedUp).toBe(true);
  });

  it("never starts a process when the signal is already aborted", async () => {
    const seen: Invocation[] = [];
    const controller = new AbortController();
    controller.abort();
    const events = await collect(
      ask(providers.grok, plain, scripted([], seen), dirs, { signal: controller.signal }),
    );
    expect(seen).toHaveLength(0);
    expect(events).toMatchObject([{ type: "error", error: { kind: "cancelled" } }]);
  });

  it("reports the spawner's own cancel as cancelled", async () => {
    const spawn = scripted([{ type: "exit", code: null, reason: "cancelled" }]);
    const events = await collect(ask(providers.claude, plain, spawn, dirs));
    expect(events).toMatchObject([{ type: "error", error: { kind: "cancelled" } }]);
  });
});

describe("PDF conversion", () => {
  const pdf: AskRequest = {
    ...plain,
    attachments: [
      { kind: "pdf", name: "Unit 3 notes.pdf", bytes: new Uint8Array([37, 80, 68, 70]) },
    ],
  };
  const page = (text: string) => ({
    text,
    image: { mediaType: "image/png" as const, bytes: new Uint8Array([137, 80, 78, 71]) },
  });

  it("sends Codex the PDF's text and page pictures instead of the PDF", async () => {
    const seen: Invocation[] = [];
    const readPdf: PdfReader = async () => [page("Cells make ATP."), { text: "Page two." }];
    await collect(
      ask(providers.codex, pdf, scripted([{ type: "exit", code: 0 }], seen), dirs, { readPdf }),
    );
    const [started] = seen;
    expect(started?.files.map((f) => f.name)).toEqual(["attachment-2.png"]);
    expect(started?.args).toContain("--image=attachment-2.png");
    expect(started?.stdin).toContain("[Page 1]\nCells make ATP.");
    expect(started?.stdin).toContain("[Page 2]\nPage two.");
  });

  it("leaves PDFs alone for adapters that read them", async () => {
    const seen: Invocation[] = [];
    let read = false;
    const readPdf: PdfReader = async () => {
      read = true;
      return [];
    };
    await collect(
      ask(providers.claude, pdf, scripted([{ type: "exit", code: 0 }], seen), dirs, { readPdf }),
    );
    expect(read).toBe(false);
    expect(seen[0]?.stdin).toContain('"media_type":"application/pdf"');
  });

  it("refuses a PDF the converter cannot open", async () => {
    const seen: Invocation[] = [];
    const readPdf: PdfReader = async () => {
      throw new Error("Invalid PDF structure.");
    };
    const events = await collect(ask(providers.codex, pdf, scripted([], seen), dirs, { readPdf }));
    expect(seen).toHaveLength(0);
    expect(events).toEqual([
      {
        type: "error",
        error: {
          kind: "unsupported_input",
          detail: "could not read Unit 3 notes.pdf: Invalid PDF structure.",
        },
      },
    ]);
  });
});

describe("status", () => {
  it("runs the status command with the same profile and stripped variables as every ask", () => {
    for (const provider of Object.values(providers)) {
      const check = statusInvocation(provider, dirs);
      expect(check.envRemove, provider.id).toEqual(provider.envRemove);
      expect(check.env, provider.id).toMatchObject(provider.profile(dirs.profileDir));
      expect(check.stdin, provider.id).toBeNull();
    }
  });

  it("asks Grok a question instead of running a subcommand, which would open its interactive screen", () => {
    const check = statusInvocation(providers.grok, dirs);
    expect(check.args[0]).toBe("--prompt-json");
    expect(check.args).toContain("--output-format");
  });

  it("counts a usage limit as signed in, since the vendor accepted the sign-in", async () => {
    const limited = fixtures.find((f) => f.provider === "grok" && f.scenario === "rate-limited")!;
    expect((await status(providers.grok, replay(limited), dirs)).type).toBe("signed_in");
  });

  it("reports a missing CLI, a cancel and unknown output as errors, not as a sign-in state", async () => {
    const missing = await status(
      providers.codex,
      scripted([{ type: "spawn_failed", detail: "x" }]),
      dirs,
    );
    expect(missing).toMatchObject({ type: "error", error: { kind: "not_installed" } });
    const controller = new AbortController();
    controller.abort();
    const cancelled = await status(providers.claude, scripted([]), dirs, {
      signal: controller.signal,
    });
    expect(cancelled).toMatchObject({ type: "error", error: { kind: "cancelled" } });
    const odd = await status(
      providers.claude,
      scripted([
        { type: "stdout", chunk: "error: unknown command 'auth'\n" },
        { type: "exit", code: 1 },
      ]),
      dirs,
    );
    expect(odd).toMatchObject({ type: "error", error: { kind: "failed" } });
  });
});

describe("invocations", () => {
  const image: AskRequest = {
    ...plain,
    attachments: [
      { kind: "image", name: "a.png", mediaType: "image/png", bytes: new Uint8Array([1, 2, 3]) },
    ],
  };

  it("keep the command line short enough for Windows whatever the attachment size", () => {
    const big: AskRequest = {
      ...plain,
      system: "x".repeat(20_000),
      attachments: [
        { kind: "image", name: "a.png", mediaType: "image/png", bytes: new Uint8Array(1 << 20) },
      ],
    };
    for (const provider of Object.values(providers)) {
      const { program, args } = invocation(provider, big, {
        workDir: "C:/Users/student/AppData/Local/Temp/sb/1",
        profileDir: "C:/Users/student/AppData/Roaming/ScreenBuddy/profiles/x",
      });
      // Claude takes its system prompt as an argument; Windows allows 32,767 characters.
      expect([program, ...args].join(" ").length, provider.id).toBeLessThan(32_767);
    }
  });

  it("only write plain file names into the working folder", () => {
    for (const provider of Object.values(providers))
      for (const file of invocation(provider, image, dirs).files)
        expect(file.name).toMatch(/^[\w.-]+$/);
  });

  it("run every request and the sign-in inside the same app-owned profile", () => {
    for (const provider of Object.values(providers)) {
      const profile = provider.profile(dirs.profileDir);
      expect(Object.values(profile), provider.id).toContain(dirs.profileDir);
      expect(invocation(provider, image, dirs).env, provider.id).toMatchObject(profile);
      const login = signIn(provider, dirs.profileDir);
      expect(login.env, provider.id).toEqual(profile);
      expect(login.args, provider.id).toEqual(provider.signIn.args);
    }
  });

  it("strip every Claude credential that outranks the profile's own sign-in", () => {
    // https://code.claude.com/docs/en/authentication#authentication-precedence
    expect(providers.claude.envRemove).toEqual(
      expect.arrayContaining([
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_API_KEY",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "ANTHROPIC_PROFILE",
        "ANTHROPIC_FEDERATION_RULE_ID",
      ]),
    );
    expect(providers.claude.profile("/p").ANTHROPIC_CONFIG_DIR).toBe("/p/anthropic");
  });
});
