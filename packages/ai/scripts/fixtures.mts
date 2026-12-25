/**
 * Builds and finalizes the recorded CLI fixtures.
 *
 *   node packages/ai/scripts/fixtures.mts plan <work-root> <plan.json> [provider-scenario ...]
 *     (before recording, sign each CLI in to <work-root>/profiles/<provider>, the folder its
 *      `profile` env points at, or copy only its sign-in file there: never the CLI's global
 *      instructions or settings. Delete the profiles after recording.)
 *   cargo run --example record_cli -- <plan.json> <raw-dir>        (apps/desktop/src-tauri)
 *   node packages/ai/scripts/fixtures.mts finalize <raw-dir>
 *
 * `plan` asks each adapter for its real invocation, so the recordings exercise exactly what the
 * app will run. `finalize` redacts personal paths and emails and writes packages/ai/fixtures.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { execFileSync } from "node:child_process";
import type { AskRequest } from "../src/index.ts";
import { providers } from "../src/providers/index.ts";
import { base64 } from "../src/jsonl.ts";
import {
  needsOwner,
  scenarios,
  statusScenarios,
  type Scenario,
  type StatusScenario,
} from "../src/fixtures.ts";
import { samplePdf } from "../src/sample-pdf.ts";

const here = (path: string) => new URL(path, import.meta.url);

export const TUTOR =
  "You are a patient study tutor for a high school or college student. Answer the question directly in plain language. Do not use tools or read files unless the question attaches one.";

const science = new Uint8Array(readFileSync(here("../../../apps/web/public/samples/science.webp")));
const quiz = samplePdf(
  "Mitochondria are the site of cellular respiration. Quiz: what molecule do they produce?",
);

const requests: Record<Scenario, AskRequest> = {
  text: { system: TUTOR, prompt: "In one sentence, what is photosynthesis?", attachments: [] },
  image: {
    system: TUTOR,
    prompt: "In two sentences, what does this diagram show?",
    attachments: [{ kind: "image", name: "science.webp", mediaType: "image/webp", bytes: science }],
  },
  pdf: {
    system: TUTOR,
    prompt: "Answer the quiz question in this PDF in one sentence.",
    attachments: [{ kind: "pdf", name: "biology.pdf", bytes: quiz }],
  },
  "not-signed-in": {
    system: TUTOR,
    prompt: "In one sentence, what is photosynthesis?",
    attachments: [],
  },
  "rate-limited": {
    system: TUTOR,
    prompt: "In one sentence, what is photosynthesis?",
    attachments: [],
  },
};

/**
 * Set when the recording machine has no consumer Claude sign-in and Claude Code reaches the model
 * through an ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN gateway instead. The answer scenarios then
 * keep those two variables, and their provenance says so. The stream-json output is the same.
 */
const claudeGateway = process.env.SB_FIXTURES_CLAUDE_GATEWAY === "1";
const gateway = {
  keep: ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"],
  provenance:
    "real CLI through an Anthropic gateway token (the recording machine has no consumer Claude sign-in)",
};

/** How each scenario is provoked. The CLI and its error handling are always the real ones. */
const setup: Record<
  string,
  {
    env?: Record<string, string>;
    remove?: string[];
    keep?: string[];
    args?: string[];
    stub?: string;
    provenance?: string;
  }
> = {
  ...(claudeGateway
    ? { "claude-text": gateway, "claude-image": gateway, "claude-pdf": gateway }
    : {}),
  // The stub drops every header, so a placeholder token is enough to get Claude Code to call it.
  "claude-rate-limited": {
    env: { ANTHROPIC_BASE_URL: "{STUB_URL}", ANTHROPIC_AUTH_TOKEN: "stub" },
    stub: "anthropic",
  },
  // Overriding chatgpt_base_url also breaks Codex's workspace routing before any model call, so
  // a custom provider sends only the model request to the stub and keeps the ChatGPT sign-in.
  "codex-rate-limited": {
    args: [
      "-c",
      'model_providers.sbstub={name="sbstub",base_url="{STUB_URL}/v1",wire_api="responses",requires_openai_auth=true}',
      "-c",
      "model_provider=sbstub",
    ],
    stub: "codex",
  },
  "grok-rate-limited": { env: { GROK_CLI_CHAT_PROXY_BASE_URL: "{STUB_URL}" }, stub: "grok" },
};

const isStatus = (s: Scenario | StatusScenario): s is StatusScenario =>
  (statusScenarios as readonly string[]).includes(s);

// Loaded on demand: finalize runs under Windows Node, which cannot follow the WSL workspace links.
async function plan(root: string, out: string, only: string[]) {
  const { invocation: invocationFor, prepare, statusInvocation } = await import("../src/index.ts");
  const readPdf = (await import("../src/node-pdf.ts")).nodePdfReader();
  const base = root.replace(/\\/g, "/");
  const keys = Object.values(providers).flatMap((provider) =>
    [...scenarios, ...statusScenarios]
      .filter((s) => !needsOwner.some((n) => n.provider === provider.id && n.scenario === s))
      .map((scenario) => ({ provider, scenario, key: `${provider.id}-${scenario}` }))
      .filter(({ key }) => only.length === 0 || only.includes(key)),
  );
  const entries = [];
  for (const { provider, scenario, key } of keys) {
    const workDir = `${base}/${key}`;
    const signedOut = scenario === "not-signed-in" || scenario === "status-signed-out";
    const dirs = {
      workDir,
      profileDir: signedOut ? "{EMPTY_DIR}" : `${base}/profiles/${provider.id}`,
    };
    let invocation;
    if (isStatus(scenario)) invocation = statusInvocation(provider, dirs);
    else {
      // The conversion ask() applies: Codex gets the PDF's text and page pictures.
      const prepared = await prepare(provider, requests[scenario], readPdf);
      if (!prepared.ok) throw new Error(`${key}: ${prepared.error.detail}`);
      invocation = invocationFor(provider, prepared.request, dirs);
    }
    const extra = setup[key] ?? {};
    entries.push({
      provider: provider.id,
      scenario,
      workDir,
      stub: extra.stub ?? null,
      provenance:
        extra.provenance ??
        (extra.stub
          ? `real CLI against a local stub that returns HTTP 429 (${extra.stub} body shape)`
          : signedOut
            ? "real CLI with an empty profile folder"
            : "real CLI on a signed-in consumer subscription, run from an app-owned profile folder"),
      invocation: {
        ...invocation,
        // Subcommand flags must follow the subcommand ("codex exec -c ...").
        args: extra.args
          ? [invocation.args[0]!, ...extra.args, ...invocation.args.slice(1)]
          : invocation.args,
        envRemove: [...invocation.envRemove, ...(extra.remove ?? [])].filter(
          (n) => !extra.keep?.includes(n),
        ),
        env: { ...invocation.env, ...extra.env },
        files: invocation.files.map((f) => ({ name: f.name, base64: base64(f.bytes) })),
      },
    });
  }
  writeFileSync(out, JSON.stringify(entries, null, 2));
  console.log(
    `planned ${entries.length} recordings: ${entries.map((e) => `${e.provider}-${e.scenario}`).join(" ")}`,
  );
}

function version(program: string) {
  try {
    return execFileSync(program, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function redactor() {
  const home = homedir();
  const user = userInfo().username;
  const forms = [
    home,
    home.replace(/\\/g, "/"),
    home.replace(/\\/g, "\\\\"),
    JSON.stringify(home).slice(1, -1),
  ];
  return (text: string) => {
    let out = text;
    for (const form of forms) out = out.split(form).join("%HOME%");
    out = out.split(user).join("student");
    return (
      out
        // Any other form of a user folder, such as the 8.3 short name (C:\Users\STUDEN~1).
        .replace(/([A-Za-z]:(?:\\{1,4}|\/)Users(?:\\{1,4}|\/))[^\\/"\s]+/gi, "$1student")
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "student@example.com")
        .replace(/\b(sk-|xai-|sess-)[A-Za-z0-9_-]{16,}/g, "$1REDACTED")
    );
  };
}

function finalize(raw: string) {
  const redact = redactor();
  const plans = JSON.parse(readFileSync(`${raw}/plan.json`, "utf8")) as Array<{
    provider: string;
    scenario: string;
    stub: string | null;
    provenance: string;
    invocation: {
      program: string;
      args: string[];
      stdin: string | null;
      envRemove: string[];
      env: Record<string, string>;
      files: { name: string; base64: string }[];
    };
  }>;
  const versions = new Map<string, string>();
  for (const name of readdirSync(raw).filter((f) => f.endsWith(".json") && f !== "plan.json")) {
    const recording = JSON.parse(readFileSync(`${raw}/${name}`, "utf8"));
    const entry = plans.find((p) => `${p.provider}-${p.scenario}.json` === name);
    if (!entry) continue;
    const program = entry.invocation.program;
    if (!versions.has(program)) versions.set(program, version(program));
    const fixture = {
      provider: entry.provider,
      scenario: entry.scenario,
      cliVersion: versions.get(program),
      recordedAt: new Date().toISOString().slice(0, 10),
      recordedWith: "apps/desktop/src-tauri/examples/record_cli.rs via cli::run",
      provenance: entry.provenance,
      invocation: {
        program,
        args: entry.invocation.args.map((a) =>
          a.length > 400 ? `${a.slice(0, 200)}…(${a.length} chars)` : a,
        ),
        stdinChars: entry.invocation.stdin?.length ?? null,
        envRemove: entry.invocation.envRemove,
        env: entry.invocation.env,
        files: entry.invocation.files.map((f) => ({
          name: f.name,
          bytes: Math.floor((f.base64.length * 3) / 4),
        })),
      },
      stubRequests: recording.stubRequests,
      exitCode: recording.exitCode,
      spawnFailed: recording.spawnFailed,
      durationMs: recording.durationMs,
      stdout: recording.stdout,
      stderr: recording.stderr,
    };
    const dir = here(`../fixtures/${entry.provider}/`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      new URL(`${entry.scenario}.json`, dir),
      redact(JSON.stringify(fixture, null, 2)) + "\n",
    );
    console.log(`wrote fixtures/${entry.provider}/${entry.scenario}.json`);
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "plan") await plan(rest[0]!, rest[1]!, rest.slice(2));
else if (command === "finalize") finalize(rest[0]!);
else
  console.error(
    "usage: fixtures.mts plan <work-root> <plan.json> [provider-scenario ...] | finalize <raw-dir>",
  );
