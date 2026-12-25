// Generate raw model outputs through the real local CLIs, headless, and cache them.
// Run with Windows Node, because `claude` and `codex` are signed in on Windows:
//   node generate.mjs [--models claude,codex] [--pipelines mermaid,skeleton] [--ids p01,p02]
// A cached outputs/<model>/<pipeline>/<id>.txt is never regenerated. Delete it to force a rerun.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1].split(",") : fallback;
};
const models = arg("models", ["claude"]);
const pipelines = arg("pipelines", ["mermaid", "skeleton"]);
const onlyIds = arg("ids", null);
const prompts = JSON.parse(readFileSync(join(here, "prompts.json"), "utf8")).filter(
  (p) => !onlyIds || onlyIds.includes(p.id),
);
const systemPrompts = {
  mermaid: readFileSync(join(here, "system-mermaid.md"), "utf8"),
  skeleton: readFileSync(join(here, "system-skeleton.md"), "utf8"),
};
// A neutral working directory keeps project instruction files out of the model's context.
const neutralCwd = mkdtempSync(join(tmpdir(), "diagram-spike-"));

function run(cmd, args, timeoutMs = 300_000) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: neutralCwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(e) });
    });
  });
}

const lines = (s) => s.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

async function callClaude(system, prompt) {
  const started = Date.now();
  const r = await run("claude", [
    "-p", "--output-format", "stream-json", "--verbose", "--restricted", "--strict-mcp-config",
    "--tools", "", "--no-session-persistence", "--system-prompt", system, prompt,
  ]);
  const events = lines(r.stdout);
  const result = events.filter((e) => e.type === "result").at(-1);
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  if (!result || result.is_error || typeof result.result !== "string") {
    return { error: `claude failed code=${r.code} ${r.stderr.slice(0, 300)} ${JSON.stringify(result ?? {}).slice(0, 300)}` };
  }
  return {
    text: result.result,
    meta: {
      cliModel: init?.model ?? null,
      outputTokens: result.usage?.output_tokens ?? null,
      inputTokens: result.usage?.input_tokens ?? null,
      costUsd: result.total_cost_usd ?? null,
      durationMs: Date.now() - started,
    },
  };
}

async function callCodex(system, prompt) {
  const started = Date.now();
  // codex exec has no system-prompt flag, so the format instructions lead the single prompt.
  const full = `${system}\n\n---\nStudent request: ${prompt}`;
  const r = await run("codex", [
    "exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only", full,
  ]);
  const events = lines(r.stdout);
  const msg = events.filter((e) => e.type === "item.completed" && e.item?.type === "agent_message").at(-1);
  const done = events.filter((e) => e.type === "turn.completed").at(-1);
  if (!msg) return { error: `codex failed code=${r.code} ${r.stderr.slice(0, 300)} ${r.stdout.slice(-300)}` };
  return {
    text: msg.item.text,
    meta: {
      cliModel: events.find((e) => e.type === "thread.started")?.model ?? "codex-default",
      outputTokens: done?.usage?.output_tokens ?? null,
      inputTokens: done?.usage?.input_tokens ?? null,
      durationMs: Date.now() - started,
    },
  };
}

const callers = { claude: callClaude, codex: callCodex };

let calls = 0;
let cached = 0;
for (const model of models) {
  for (const pipeline of pipelines) {
    const dir = join(here, "outputs", model, pipeline);
    mkdirSync(dir, { recursive: true });
    for (const p of prompts) {
      const file = join(dir, `${p.id}.txt`);
      if (existsSync(file)) { cached++; continue; }
      const out = await callers[model](systemPrompts[pipeline], p.prompt);
      calls++;
      if (out.error) {
        writeFileSync(join(dir, `${p.id}.error.txt`), out.error);
        console.log(`FAIL ${model}/${pipeline}/${p.id}: ${out.error.slice(0, 200)}`);
        continue;
      }
      writeFileSync(file, out.text);
      writeFileSync(join(dir, `${p.id}.meta.json`), JSON.stringify(out.meta, null, 2));
      console.log(`ok   ${model}/${pipeline}/${p.id} chars=${out.text.length} tokens=${out.meta.outputTokens} ${Math.round(out.meta.durationMs / 1000)}s`);
    }
  }
}
console.log(`done: ${calls} model calls, ${cached} cached`);
