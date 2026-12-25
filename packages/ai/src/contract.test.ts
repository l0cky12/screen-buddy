import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ask,
  invocation,
  signIn,
  type AiEvent,
  type AskRequest,
  type Dirs,
  type ProcessEvent,
  type Spawn,
} from "./index.ts";
import { expected, scenarios, type Fixture } from "./fixtures.ts";
import { providers } from "./providers/index.ts";

const root = new URL("../fixtures/", import.meta.url);
const fixtures: Fixture[] = readdirSync(root).flatMap((provider) =>
  readdirSync(new URL(`${provider}/`, root)).map(
    (name) => JSON.parse(readFileSync(new URL(`${provider}/${name}`, root), "utf8")) as Fixture,
  ),
);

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

async function collect(events: AsyncIterable<AiEvent>) {
  const out: AiEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("recorded fixtures", () => {
  it("cover every scenario each adapter claims to support", () => {
    for (const provider of Object.values(providers)) {
      const recorded = fixtures.filter((f) => f.provider === provider.id).map((f) => f.scenario);
      const supported = scenarios.filter(
        (s) => s !== "pdf" || provider.capabilities.pdf !== "none",
      );
      expect(recorded.sort(), provider.id).toEqual([...supported].sort());
    }
  });

  it.each(fixtures.map((f) => [`${f.provider}/${f.scenario}`, f] as const))(
    "%s ends the way the student should see it",
    async (_, fixture) => {
      for (const chunk of [1, 97, 1 << 20]) {
        const events = await collect(
          ask(providers[fixture.provider], plain, replay(fixture, chunk), dirs),
        );
        const last = events.at(-1)!;
        expect(events.filter((e) => e.type !== "text")).toHaveLength(1);
        const want = expected[fixture.scenario];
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

  it("carry the CLI's own retry wording on rate limits", async () => {
    for (const fixture of fixtures.filter((f) => f.scenario === "rate-limited")) {
      const [last] = (
        await collect(ask(providers[fixture.provider], plain, replay(fixture), dirs))
      ).slice(-1);
      expect(last?.type === "error" && last.error.detail.length, fixture.provider).toBeGreaterThan(
        0,
      );
    }
  });
});

describe("ask", () => {
  it("reports a missing CLI as not installed", async () => {
    const spawn: Spawn = async function* () {
      yield { type: "spawn_failed", detail: "codex is not on PATH" };
    };
    const events = await collect(ask(providers.codex, plain, spawn, dirs));
    expect(events).toEqual([
      { type: "error", error: { kind: "not_installed", detail: "codex is not on PATH" } },
    ]);
  });

  it("refuses an attachment the adapter cannot send, before starting anything", async () => {
    let started = false;
    const spawn: Spawn = async function* () {
      started = true;
      yield* [];
    };
    const request: AskRequest = {
      ...plain,
      attachments: [{ kind: "pdf", name: "a.pdf", bytes: new Uint8Array(4) }],
    };
    const events = await collect(ask(providers.codex, request, spawn, dirs));
    expect(started).toBe(false);
    expect(events).toMatchObject([{ type: "error", error: { kind: "unsupported_input" } }]);
  });

  it("ends with a failure when the process exits without a terminal event", async () => {
    const spawn: Spawn = async function* () {
      yield { type: "stdout", chunk: "not json\n" };
      yield { type: "exit", code: 1 };
    };
    for (const provider of Object.values(providers)) {
      const events = await collect(ask(provider, plain, spawn, dirs));
      expect(events, provider.id).toMatchObject([{ type: "error", error: { kind: "failed" } }]);
    }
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
});
