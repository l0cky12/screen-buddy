// Pipeline H, REAL-TIME variant (MediaRecorder + canvas.captureStream), kept only as evidence for why render-h.mjs is deterministic.
//   node h/record-realtime.mjs [--ids photosynthesis]   (writes results.json key h_realtime)
// playwright-core drives the installed Edge purely as a test harness; Edge uses the same Chromium engine as WebView2.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { SPIKE, parseArgs, loadPrompts, extractSource, synthesize, writeResults } from '../lib/common.mjs';
import { measureRun, summarize } from '../lib/results.mjs';

const args = parseArgs();
const outDir = path.join(SPIKE, 'renders', 'h-realtime');
const workDir = path.join(args.work, 'h-realtime');
fs.mkdirSync(outDir, { recursive: true });

const ELEMENTS = new Set(['text', 'rect', 'circle', 'line', 'arrow', 'polyline']);
const NEED = { text: ['text', 'x', 'y', 'size'], rect: ['x', 'y', 'w', 'h'], circle: ['x', 'y', 'r'], line: ['x1', 'y1', 'x2', 'y2'], arrow: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'] };

/** Contract check. Returns { script, errors, warnings }. Errors stop the render; warnings are recorded only. */
function validate(source) {
  const errors = [], warnings = [];
  let script;
  try { script = JSON.parse(source); } catch (e) { return { script: null, errors: [`not valid JSON: ${e.message}`], warnings }; }
  if (!Array.isArray(script.scenes) || !script.scenes.length) return { script, errors: ['no scenes array'], warnings };
  script.scenes.forEach((s, i) => {
    if (typeof s.narration !== 'string' || !s.narration.trim()) errors.push(`scene ${i}: missing narration`);
    if (!Array.isArray(s.elements)) { errors.push(`scene ${i}: missing elements`); return; }
    if (s.elements.length > 14) warnings.push(`scene ${i}: ${s.elements.length} elements (>14)`);
    s.elements.forEach((e, j) => {
      if (!ELEMENTS.has(e.type)) { errors.push(`scene ${i} el ${j}: unknown type ${e.type}`); return; }
      for (const k of NEED[e.type]) if (e[k] === undefined) errors.push(`scene ${i} el ${j} (${e.type}): missing ${k}`);
    });
  });
  const words = script.scenes.map((s) => (s.narration || '').split(/\s+/).filter(Boolean).length).reduce((a, b) => a + b, 0);
  if (words < 60 || words > 100) warnings.push(`${words} spoken words (asked for 60-100)`);
  if (script.scenes.length < 5 || script.scenes.length > 8) warnings.push(`${script.scenes.length} scenes (asked for 5-8)`);
  return { script, errors, warnings, words };
}

const browserT0 = performance.now();
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const browser_launch_s = +((performance.now() - browserT0) / 1000).toFixed(1);
const playerUrl = pathToFileURL(path.join(SPIKE, 'h', 'player.html')).href;

const rows = [];
for (const { id, topic } of loadPrompts()) {
  if (!(args.ids ?? ['photosynthesis']).includes(id)) continue;
  const row = { id, topic, render_success: false };
  rows.push(row);
  const srcFile = path.join(args.dir ?? path.join(SPIKE, 'outputs', 'h'), `${id}.txt`);
  if (!fs.existsSync(srcFile)) { row.error = 'no cached source (generation failed or not run)'; row.infra_missing = true; continue; }
  const { source, fenced } = extractSource(fs.readFileSync(srcFile, 'utf8'));
  row.fenced_reply = fenced;
  const v = validate(source);
  row.words = v.words; row.warnings = v.warnings;
  if (v.errors.length) { row.error = `contract: ${v.errors.slice(0, 4).join('; ')}`; continue; }
  try {
    const narration = v.script.scenes.map((s) => s.narration);
    const tts = synthesize(narration, path.join(workDir, id));
    row.tts_s = +(tts.ms / 1000).toFixed(1);
    const clips = tts.clips.map((c) => ({ seconds: c.seconds, wavB64: fs.readFileSync(c.file).toString('base64') }));
    const t0 = performance.now();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
    await page.goto(playerUrl);
    row.layout_issues = await page.evaluate((s) => window.lintScript(s), v.script);
    const rec = await page.evaluate(([s, c]) => window.record(s, c), [v.script, clips]);
    await page.close();
    row.render_s = +((performance.now() - t0) / 1000).toFixed(1);
    row.render_incl_tts_s = +(row.render_s + row.tts_s).toFixed(1);
    if (consoleErrors.length) row.console_errors = consoleErrors.slice(0, 5);
    const file = path.join(outDir, `${id}.webm`);
    fs.writeFileSync(file, Buffer.from(rec.webmB64, 'base64'));
    const m = await measureRun({ pipeline: 'h_realtime', id, file, plannedStarts: rec.plannedStarts });
    row.clock_diag_first_ticks = rec.diag.slice(0, 4); row.first_tick_with_audio_clock_running = rec.diag.find((x) => x[1] >= 0) ?? null;
    Object.assign(row, { file: path.relative(SPIKE, file).replaceAll('\\', '/'), mime: rec.mime, planned_starts_s: rec.plannedStarts, ...m.probe, audio: m.audio, stills: m.stills });
    row.size_bytes = m.probe.size_bytes;
    row.render_success = !!m.probe.ok && !!m.probe.video_codec && m.audio.present;
    if (!row.render_success) row.error = 'output has no playable video+audio';
  } catch (e) {
    row.error = String(e.message ?? e).slice(0, 400);
  }
  console.log(`${row.render_success ? 'ok  ' : 'FAIL'} h/${id}  ${row.render_s ?? '-'}s  dur=${row.duration_s ?? '-'}s  sync=${row.audio?.in_sync ?? '-'}  ${row.error ?? ''}`);
}
await browser.close();

writeResults(args.results, 'h_realtime', { generated_at: new Date().toISOString(), browser: 'msedge (WebView2 engine)', browser_launch_s, summary: summarize(rows), runs: rows });
console.log(JSON.stringify(summarize(rows)));
