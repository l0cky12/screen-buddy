// Pipeline R: model-written Remotion composition (TSX) -> @remotion/bundler + @remotion/renderer -> silent MP4,
// then the separate narration step (local SAPI TTS mixed at each line's `at`) is muxed in.
//   node r/render-r.mjs [--ids a,b] [--dir outputs/r]
// The work directory must sit under r/ so the generated entry resolves r/node_modules (react, remotion).
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { SPIKE, parseArgs, loadPrompts, extractSource, writeResults } from '../lib/common.mjs';
import { narrationTrack, muxNarration } from '../lib/narrate.mjs';
import { measureRun, summarize } from '../lib/results.mjs';

const args = parseArgs();
const outDir = path.join(SPIKE, 'renders', 'r');
const rWork = path.join(SPIKE, 'r', 'work');
fs.mkdirSync(outDir, { recursive: true });

const ENTRY = `import React from 'react';
import { registerRoot, Composition } from 'remotion';
import { Video, DURATION_SEC } from './Composition';
registerRoot(() => <Composition id="Video" component={Video} durationInFrames={Math.round(DURATION_SEC * 30)} fps={30} width={1280} height={720} />);
`;

/** Pull DURATION_SEC and the NARRATION literal out of the TSX without executing the composition. */
function readContract(src) {
  const errors = [], warnings = [];
  const d = src.match(/export\s+const\s+DURATION_SEC\s*=\s*([\d.]+)/);
  if (!d) errors.push('no `export const DURATION_SEC`');
  if (!/export\s+const\s+Video\b/.test(src)) errors.push('no `export const Video`');
  let lines = null;
  const n = src.match(/export\s+const\s+NARRATION[^=]*=\s*\[/);
  if (!n) errors.push('no `export const NARRATION`');
  else {
    let depth = 0, i = n.index + n[0].length - 1, inStr = null, end = -1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (inStr) { if (c === '\\') i++; else if (c === inStr) inStr = null; continue; }
      if (c === '"' || c === "'" || c === '`') inStr = c;
      else if (c === '[') depth++;
      else if (c === ']' && --depth === 0) { end = i; break; }
    }
    try { lines = new Function(`return ${src.slice(n.index + n[0].length - 1, end + 1)}`)(); } catch (e) { errors.push(`NARRATION not a plain literal: ${e.message}`); }
  }
  const dur = d ? +d[1] : null;
  const imports = [...src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]).filter((m) => !['react', 'remotion'].includes(m));
  if (imports.length) warnings.push(`imports outside the contract: ${imports.join(', ')}`);
  if (lines) {
    const words = lines.map((l) => l.text.split(/\s+/).filter(Boolean).length).reduce((a, b) => a + b, 0);
    if (words < 60 || words > 100) warnings.push(`${words} spoken words (asked for 60-100)`);
    return { errors, warnings, dur, lines, words };
  }
  return { errors, warnings, dur, lines, words: null };
}

const rows = [];
for (const { id, topic } of loadPrompts()) {
  if (args.ids && !args.ids.includes(id)) continue;
  const row = { id, topic, render_success: false };
  rows.push(row);
  const srcFile = path.join(args.dir ?? path.join(SPIKE, 'outputs', 'r'), `${id}.txt`);
  if (!fs.existsSync(srcFile)) { row.error = 'no cached source (generation failed or not run)'; row.infra_missing = true; continue; }
  const { source, fenced } = extractSource(fs.readFileSync(srcFile, 'utf8'));
  row.fenced_reply = fenced;
  const c = readContract(source);
  row.words = c.words; row.warnings = c.warnings; row.declared_duration_s = c.dur;
  if (c.errors.length) { row.error = `contract: ${c.errors.join('; ')}`; continue; }
  const dir = path.join(rWork, id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Composition.tsx'), source);
  fs.writeFileSync(path.join(dir, 'index.tsx'), ENTRY);
  const silent = path.join(outDir, `${id}.silent.mp4`);
  const final = path.join(outDir, `${id}.mp4`);
  try {
    const t0 = performance.now();
    const serveUrl = await bundle({ entryPoint: path.join(dir, 'index.tsx'), outDir: path.join(dir, 'bundle') });
    row.bundle_s = +((performance.now() - t0) / 1000).toFixed(1);
    const t1 = performance.now();
    const composition = await selectComposition({ serveUrl, id: 'Video', logLevel: 'error' });
    await renderMedia({ composition, serveUrl, codec: 'h264', outputLocation: silent, logLevel: 'error', imageFormat: 'jpeg', jpegQuality: 85 });
    row.remotion_render_s = +((performance.now() - t1) / 1000).toFixed(1);
    const nar = await narrationTrack(c.lines, path.join(args.work, 'r', id));
    row.tts_s = +(nar.tts_ms / 1000).toFixed(1);
    row.overlapping_narration_lines = nar.overlapping_lines;
    const t2 = performance.now();
    await muxNarration(silent, nar.file, final);
    row.mux_s = +((performance.now() - t2) / 1000).toFixed(1);
    row.render_s = +(row.bundle_s + row.remotion_render_s + row.mux_s).toFixed(1);
    row.render_incl_tts_s = +(row.render_s + row.tts_s).toFixed(1);
    row.speech_end_s = +nar.speech_end_s.toFixed(1);
    row.planned_starts_s = c.lines.map((l) => l.at);
    const m = await measureRun({ pipeline: 'r', id, file: final, plannedStarts: row.planned_starts_s });
    Object.assign(row, { file: path.relative(SPIKE, final).replaceAll('\\', '/'), ...m.probe, audio: m.audio, stills: m.stills });
    row.render_success = !!m.probe.ok && !!m.probe.video_codec && m.audio.present;
    if (!row.render_success) row.error = 'output has no playable video+audio';
  } catch (e) {
    row.error = String(e.stack ?? e).split('\n').slice(0, 6).join(' | ').slice(0, 600);
  }
  console.log(`${row.render_success ? 'ok  ' : 'FAIL'} r/${id}  ${row.render_s ?? '-'}s  dur=${row.duration_s ?? '-'}s  sync=${row.audio?.in_sync ?? '-'}  ${row.error ?? ''}`);
}

writeResults(args.results, 'r', { generated_at: new Date().toISOString(), remotion: '4.0.551', summary: summarize(rows), runs: rows });
console.log(JSON.stringify(summarize(rows)));
