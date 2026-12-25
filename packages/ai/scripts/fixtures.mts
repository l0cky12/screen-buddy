/**
 * Builds and finalizes the recorded CLI fixtures.
 *
 *   node packages/ai/scripts/fixtures.mts plan <work-root> <plan.json>
 *     (before recording, sign each CLI in to <work-root>/profiles/<provider>, the folder its
 *      `profile` env points at, or copy an existing sign-in there)
 *   cargo run --example record_cli -- <plan.json> <raw-dir>        (apps/desktop/src-tauri)
 *   node packages/ai/scripts/fixtures.mts finalize <raw-dir>
 *
 * `plan` asks each adapter for its real invocation, so the recordings exercise exactly what the
 * app will run. `finalize` redacts personal paths and emails and writes packages/ai/fixtures.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { execFileSync } from "node:child_process";
import type { AiProvider, AskRequest } from "../src/index.ts";
import { providers } from "../src/providers/index.ts";
import { base64 } from "../src/jsonl.ts";
import { scenarios, type Scenario } from "../src/fixtures.ts";

const here = (path: string) => new URL(path, import.meta.url);

export const TUTOR =
  "You are a patient study tutor for a high school or college student. Answer the question directly in plain language. Do not use tools or read files unless the question attaches one.";

function pdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 40 760 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const science = new Uint8Array(readFileSync(here("../../../apps/web/public/samples/science.webp")));
const quiz = pdf(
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
  "claude-not-signed-in": { remove: ["CLAUDE_CODE_OAUTH_TOKEN"] },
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

function supports(provider: AiProvider, scenario: Scenario) {
  const kinds = requests[scenario].attachments.map((a) => a.kind).filter((k) => k !== "text");
  return kinds.every((kind) => provider.capabilities[kind] !== "none");
}

// Loaded on demand: finalize runs under Windows Node, which cannot follow the WSL workspace links.
async function plan(root: string, out: string) {
  const { invocation: invocationFor } = await import("../src/index.ts");
  const entries = Object.values(providers).flatMap((provider) =>
    scenarios
      .filter((scenario) => supports(provider, scenario))
      .map((scenario) => {
        const key = `${provider.id}-${scenario}`;
        const base = root.replace(/\\/g, "/");
        const workDir = `${base}/${key}`;
        const profileDir =
          scenario === "not-signed-in" ? "{EMPTY_DIR}" : `${base}/profiles/${provider.id}`;
        const invocation = invocationFor(provider, requests[scenario], { workDir, profileDir });
        const extra = setup[key] ?? {};
        return {
          provider: provider.id,
          scenario,
          workDir,
          stub: extra.stub ?? null,
          provenance:
            extra.provenance ??
            (extra.stub
              ? `real CLI against a local stub that returns HTTP 429 (${extra.stub} body shape)`
              : scenario === "not-signed-in"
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
        };
      }),
  );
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
    return out
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "student@example.com")
      .replace(/\b(sk-|xai-|sess-)[A-Za-z0-9_-]{16,}/g, "$1REDACTED");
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
if (command === "plan") await plan(rest[0]!, rest[1]!);
else if (command === "finalize") finalize(rest[0]!);
else console.error("usage: fixtures.mts plan <work-root> <plan.json> | finalize <raw-dir>");
