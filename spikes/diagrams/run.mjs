// The lever: rerun render + scoring from the cached model outputs. No model calls happen here.
//   node run.mjs          (Node 24 in WSL Debian; needs `npm install` and Playwright Chromium)
// Reads  prompts.json, outputs/<model>/<pipeline>/<id>.txt (+ .meta.json), review.json, report-notes.md (inserted after the table)
// Writes renders/<model>/<pipeline>/<id>.png, renders/<model>/<pipeline>-contact.png, results.json, REPORT.md
import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// skeleton-v1 is the ablation: the first skeleton prompt, which left out `points` on arrows.
const PIPELINES = ["mermaid", "skeleton", "skeleton-v1"];
const PIPELINE_LABEL = { mermaid: "M (mermaid)", skeleton: "S (skeleton)", "skeleton-v1": "S-v1 (ablation, no points in prompt)" };
const STATUSES = ["ok", "extract_failed", "parse_failed", "convert_failed", "render_failed", "rendered_empty", "rendered_fallback_image"];
const prompts = JSON.parse(readFileSync(join(here, "prompts.json"), "utf8"));
const review = existsSync(join(here, "review.json")) ? JSON.parse(readFileSync(join(here, "review.json"), "utf8")) : {};
const notes = existsSync(join(here, "report-notes.md")) ? readFileSync(join(here, "report-notes.md"), "utf8") : "";

// 1. Bundle the render page and serve it, with Excalidraw's fonts alongside.
await build({ configFile: join(here, "vite.config.mjs"), logLevel: "warn" });
const dist = join(here, ".render-dist");
cpSync(join(here, "node_modules/@excalidraw/excalidraw/dist/prod/fonts"), join(dist, "fonts"), { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".json": "application/json" };
const server = createServer((req, res) => {
  const path = join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!existsSync(path) || statSync(path).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(path)] ?? "application/octet-stream" });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

// 2. Render every cached output.
// This WSL box lacks libasound.so.2 and has no root, so a user-space copy extracted from the
// libasound2t64 .deb lives in ~/.cache/pw-libs. Harmless where the system library exists.
const alsa = join(process.env.HOME ?? "", ".cache/pw-libs/root/usr/lib/x86_64-linux-gnu");
const browser = await chromium.launch({
  env: existsSync(alsa) ? { ...process.env, LD_LIBRARY_PATH: `${alsa}:${process.env.LD_LIBRARY_PATH ?? ""}` } : process.env,
});
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
page.on("pageerror", (e) => console.log("pageerror:", String(e).slice(0, 200)));
await page.goto(`${origin}/index.html`);
await page.waitForFunction(() => window.rendererReady === true, null, { timeout: 60_000 });

const models = readdirSync(join(here, "outputs")).filter((m) => statSync(join(here, "outputs", m)).isDirectory()).sort();
const rows = [];
for (const model of models) {
  for (const pipeline of PIPELINES) {
    const dir = join(here, "outputs", model, pipeline);
    if (!existsSync(dir)) continue;
    mkdirSync(join(here, "renders", model, pipeline), { recursive: true });
    for (const p of prompts) {
      const file = join(dir, `${p.id}.txt`);
      const metaFile = join(dir, `${p.id}.meta.json`);
      const key = `${model}/${pipeline}/${p.id}`;
      if (!existsSync(file)) {
        rows.push({ key, model, pipeline, id: p.id, subject: p.subject, status: "generation_failed", detail: "no cached output", chars: 0 });
        continue;
      }
      const text = readFileSync(file, "utf8");
      const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, "utf8")) : {};
      let result;
      try {
        result = await Promise.race([
          page.evaluate(([pl, t]) => window.renderDiagram(pl, t), [pipeline.split("-")[0], text]),
          new Promise((_, rej) => setTimeout(() => rej(new Error("render timeout 45s")), 45_000)),
        ]);
      } catch (e) {
        result = { status: "render_failed", detail: String(e.message ?? e).slice(0, 300), elementCount: 0, imageCount: 0, lint: null };
        await page.reload();
        await page.waitForFunction(() => window.rendererReady === true);
      }
      let png = null;
      if (["ok", "rendered_empty", "rendered_fallback_image"].includes(result.status)) {
        png = `renders/${model}/${pipeline}/${p.id}.png`;
        await page.locator("#out").screenshot({ path: join(here, png) });
      }
      const rev = review[key] ?? null;
      rows.push({
        key, model, pipeline, id: p.id, subject: p.subject, status: result.status, detail: result.detail,
        elementCount: result.elementCount, imageCount: result.imageCount, types: result.types ?? null, arrows: result.arrows ?? 0, boundArrows: result.boundArrows ?? 0, lint: result.lint,
        chars: text.length, outputTokens: meta.outputTokens ?? null, durationMs: meta.durationMs ?? null, png,
        legible: result.status === "ok" ? (rev ? rev.legible : null) : null,
        reason: rev?.reason ?? null,
      });
      console.log(`${key.padEnd(24)} ${result.status}${result.detail ? "  " + result.detail.slice(0, 80) : ""}`);
    }
  }
}

// 3. Aggregate.
const nearest = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null);
const stat = (vals) => {
  const s = vals.filter((v) => v != null).sort((a, b) => a - b);
  return { p50: nearest(s, 0.5), p90: nearest(s, 0.9) };
};
const summaries = [];
for (const model of models) {
  for (const pipeline of PIPELINES) {
    const r = rows.filter((x) => x.model === model && x.pipeline === pipeline);
    if (!r.length) continue;
    const ok = r.filter((x) => x.status === "ok");
    const breakdown = Object.fromEntries(STATUSES.concat("generation_failed").map((s) => [s, r.filter((x) => x.status === s).length]));
    summaries.push({
      model, pipeline, total: r.length, ok: ok.length, successRate: ok.length / r.length, breakdown,
      reviewed: ok.filter((x) => x.legible !== null).length,
      legible: ok.filter((x) => x.legible === true).length,
      legibleOfOk: ok.length ? ok.filter((x) => x.legible === true).length / ok.length : 0,
      legibleOfAll: ok.filter((x) => x.legible === true).length / r.length,
      medianElements: nearest(ok.map((x) => x.elementCount).sort((a, b) => a - b), 0.5),
      outputChars: stat(r.map((x) => x.chars)),
      outputTokens: stat(r.map((x) => x.outputTokens)),
      arrows: ok.reduce((a, x) => a + x.arrows, 0),
      boundArrows: ok.reduce((a, x) => a + x.boundArrows, 0),
      lintTotals: {
        overlaps: ok.reduce((a, x) => a + (x.lint?.overlaps ?? 0), 0),
        textOverflow: ok.reduce((a, x) => a + (x.lint?.textOverflow ?? 0), 0),
        danglingArrows: ok.reduce((a, x) => a + (x.lint?.danglingArrows ?? 0), 0),
      },
    });
  }
}
writeFileSync(join(here, "results.json"), JSON.stringify({ generatedAt: new Date().toISOString(), summaries, rows }, null, 2));

// 4. Contact sheets: 4 columns x 5 rows per model and pipeline.
const sheetPage = await browser.newPage({ viewport: { width: 1960, height: 1800 } });
for (const s of summaries) {
  const cells = prompts.map((p) => {
    const row = rows.find((x) => x.key === `${s.model}/${s.pipeline}/${p.id}`);
    const tag = row.status === "ok" ? (s.pipeline === "skeleton-v1" ? "ok (not reviewed)" : row.legible === true ? "ok, legible" : row.legible === false ? "ok, ILLEGIBLE" : "ok, unreviewed") : row.status;
    const color = row.status !== "ok" ? "#e03131" : s.pipeline === "skeleton-v1" ? "#868e96" : row.legible === false ? "#f08c00" : "#2f9e44";
    const img = row.png ? `<img src="file://${join(here, row.png)}">` : `<div class="none">no render</div>`;
    return `<div class="cell" style="border-color:${color}"><div class="cap" style="color:${color}">${p.id} ${p.subject}: ${tag}</div>${img}</div>`;
  });
  const html = `<style>body{margin:8px;font:13px sans-serif;background:#f1f3f5}.g{display:grid;grid-template-columns:repeat(4,480px);gap:8px}
  .cell{background:#fff;border:3px solid;height:340px;display:flex;flex-direction:column}.cap{padding:3px 6px;font-weight:600}
  img{flex:1;min-height:0;object-fit:contain;width:100%}.none{flex:1;display:grid;place-items:center;color:#868e96}</style>
  <div class="g">${cells.join("")}</div>`;
  const htmlPath = join(here, ".render-dist", `contact-${s.model}-${s.pipeline}.html`);
  writeFileSync(htmlPath, html);
  await sheetPage.goto(`file://${htmlPath}`);
  const out = join(here, "renders", s.model, `${s.pipeline}-contact.png`);
  await sheetPage.screenshot({ path: out, fullPage: true });
  s.contactSheet = `renders/${s.model}/${s.pipeline}-contact.png`;
}
await browser.close();
server.close();

// 5. REPORT.md
const pct = (x) => `${Math.round(x * 100)}%`;
const fmt = (n) => (n == null ? "n/a" : String(n));
const lines = [];
lines.push("# Diagram pipeline spike: Mermaid vs Excalidraw skeleton", "");
lines.push(`Generated by \`node run.mjs\` from cached model outputs (${summaries[0] ? new Date().toISOString().slice(0, 10) : ""}). Prompts: \`prompts.json\` (20). System prompts: \`system-mermaid.md\`, \`system-skeleton.md\`.`, "");
lines.push("Pipeline M = model writes Mermaid, `parseMermaidToExcalidraw` then `convertToExcalidrawElements`. Pipeline S = model writes `ExcalidrawElementSkeleton[]` JSON, then `convertToExcalidrawElements`.", "");
lines.push("## Success table", "");
lines.push("| Model | Pipeline | ok / 20 | Legible / ok | Legible / 20 | Median elements | Output tokens p50 / p90 | Output chars p50 / p90 | Arrows bound at both ends |");
lines.push("|---|---|---|---|---|---|---|---|---|");
const pipeName = { mermaid: "M (mermaid)", skeleton: "S (skeleton)", "skeleton-v1": "S-v1 (ablation: arrows without points)" };
for (const s of summaries) {
  const ablation = s.pipeline === "skeleton-v1";
  const legibleCols = ablation ? "n/a (not reviewed) | n/a" : `${s.legible}/${s.ok}${s.reviewed < s.ok ? ` (${s.ok - s.reviewed} unreviewed)` : ""} | ${s.legible}/${s.total} (${pct(s.legibleOfAll)})`;
  lines.push(`| ${s.model} | ${pipeName[s.pipeline]} | ${s.ok}/${s.total} (${pct(s.successRate)}) | ${legibleCols} | ${fmt(s.medianElements)} | ${fmt(s.outputTokens.p50)} / ${fmt(s.outputTokens.p90)} | ${fmt(s.outputChars.p50)} / ${fmt(s.outputChars.p90)} | ${s.boundArrows}/${s.arrows} |`);
}
lines.push("", "`ok` means the output was extracted, parsed, converted, exported to SVG, had at least 3 elements and no fallback image. `Legible` is a human visual check of each `ok` PNG (reasons in `results.json` and below). Output tokens come from the CLI's usage report (Codex counts include reasoning tokens).", "");
if (notes) lines.push(notes.trim(), "");
for (const s of summaries) {
  lines.push(`## ${s.model} / ${pipeName[s.pipeline]}`, "");
  lines.push("Failure breakdown: " + Object.entries(s.breakdown).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", "), "");
  lines.push(`Heuristic lint over ok renders (aid for the visual check, not the verdict): overlapping boxes ${s.lintTotals.overlaps}, text taller or wider than its box ${s.lintTotals.textOverflow}, arrows with an endpoint more than 20px from any shape ${s.lintTotals.danglingArrows}.`, "");
  const bad = s.pipeline === "skeleton-v1" ? [] : rows.filter((x) => x.model === s.model && x.pipeline === s.pipeline && (x.status !== "ok" || x.legible === false));
  if (bad.length) {
    lines.push("Notable failures:", "");
    for (const x of bad) lines.push(`- \`${x.id}\` (${x.subject}): ${x.status === "ok" ? "illegible, " + (x.reason ?? "no reason recorded") : x.status + (x.detail ? ", " + x.detail.replace(/\s+/g, " ") : "")}`);
    lines.push("");
  }
  lines.push(`![${s.model} ${s.pipeline} contact sheet](${s.contactSheet})`, "");
}
writeFileSync(join(here, "REPORT.md"), lines.join("\n"));
console.log("wrote results.json and REPORT.md");
