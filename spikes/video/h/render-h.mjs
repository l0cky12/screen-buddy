// Pipeline H: model-written JSON scene script -> our canvas player (h/player.html) -> SAPI narration -> MP4.
//   node h/render-h.mjs [--ids a,b] [--dir outputs/h]
// Deterministic offline render: the player is a pure function of time, so we draw frame i at t = i/30, send each
// frame to ffmpeg, and mux the SAPI narration placed at exact scene start times. Sync is by construction and does
// not depend on the window being visible. (The real-time MediaRecorder variant is h/record-realtime.mjs.)
// playwright-core drives the installed Edge purely as a test harness; Edge uses the same Chromium engine as WebView2.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { SPIKE, parseArgs, loadPrompts, extractSource, synthesize, writeResults } from '../lib/common.mjs';
import { FFMPEG } from '../lib/measure.mjs';
import { mixTrack } from '../lib/narrate.mjs';
import { measureRun, summarize } from '../lib/results.mjs';

const args = parseArgs();
const FPS = 30;
const outDir = path.join(SPIKE, 'renders', 'h');
const workDir = path.join(args.work, 'h');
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

/** Draw every frame in the page and stream JPEGs to ffmpeg, which also muxes the narration track. */
async function encode(page, script, starts, total, wavFile, outFile) {
  const frames = Math.round(total * FPS);
  const ff = spawn(FFMPEG, ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-i', wavFile,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '128k', '-t', total.toFixed(3), '-movflags', '+faststart', outFile], { windowsHide: true });
  let err = ''; ff.stderr.on('data', (d) => (err += d));
  const done = new Promise((res) => ff.on('close', res));
  for (let i = 0; i < frames; i++) {
    const b64 = await page.evaluate(([s, st, t]) => { window.frameAt(s, st, t); return document.getElementById('c').toDataURL('image/jpeg', 0.92).slice(23); }, [script, starts, i / FPS]);
    if (!ff.stdin.write(Buffer.from(b64, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const code = await done;
  if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${err.slice(0, 300)}`);
  return frames;
}

const browserT0 = performance.now();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const browser_launch_s = +((performance.now() - browserT0) / 1000).toFixed(1);
const playerUrl = pathToFileURL(path.join(SPIKE, 'h', 'player.html')).href;

const rows = [];
for (const { id, topic } of loadPrompts()) {
  if (args.ids && !args.ids.includes(id)) continue;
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
    const tts = synthesize(v.script.scenes.map((s) => s.narration), path.join(workDir, id));
    row.tts_s = +(tts.ms / 1000).toFixed(1);
    const t0 = performance.now();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
    await page.goto(playerUrl);
    row.layout_issues = await page.evaluate((s) => window.lintScript(s), v.script);
    const { starts, total } = await page.evaluate(([s, secs]) => window.plan(s, secs), [v.script, tts.clips.map((c) => c.seconds)]);
    const file = path.join(outDir, `${id}.mp4`);
    const wav = path.join(workDir, id, 'narration.wav');
    await mixTrack(tts.clips, starts, wav);
    row.frames = await encode(page, v.script, starts, total, wav, file);
    await page.close();
    row.render_s = +((performance.now() - t0) / 1000).toFixed(1);
    row.render_incl_tts_s = +(row.render_s + row.tts_s).toFixed(1);
    if (consoleErrors.length) row.console_errors = consoleErrors.slice(0, 5);
    row.planned_starts_s = starts.map((s) => +s.toFixed(2));
    const m = await measureRun({ pipeline: 'h', id, file, plannedStarts: row.planned_starts_s });
    Object.assign(row, { file: path.relative(SPIKE, file).replaceAll('\\', '/'), ...m.probe, audio: m.audio, stills: m.stills });
    row.render_success = !!m.probe.ok && !!m.probe.video_codec && m.audio.present;
    if (!row.render_success) row.error = 'output has no playable video+audio';
  } catch (e) {
    row.error = String(e.message ?? e).slice(0, 400);
  }
  console.log(`${row.render_success ? 'ok  ' : 'FAIL'} h/${id}  ${row.render_s ?? '-'}s  dur=${row.duration_s ?? '-'}s  sync=${row.audio?.in_sync ?? '-'}  ${row.error ?? ''}`);
}
await browser.close();

writeResults(args.results, 'h', { generated_at: new Date().toISOString(), browser: 'msedge (WebView2 engine)', browser_launch_s, summary: summarize(rows), runs: rows });
console.log(JSON.stringify(summarize(rows)));
