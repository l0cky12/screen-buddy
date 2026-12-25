// Pipeline K: model-written Manim Community scene (Python) -> `manim render` (uv venv, no LaTeX) -> silent MP4,
// then the separate narration step (local SAPI TTS mixed at each line's `at`) is muxed in.
//   node k/render-k.mjs [--ids a,b] [--dir outputs/k]
import fs from 'node:fs';
import path from 'node:path';
import { SPIKE, parseArgs, loadPrompts, extractSource, run, writeResults } from '../lib/common.mjs';
import { narrationTrack, muxNarration } from '../lib/narrate.mjs';
import { measureRun, summarize } from '../lib/results.mjs';

const args = parseArgs();
const outDir = path.join(SPIKE, 'renders', 'k');
const kWork = path.join(SPIKE, 'k', 'work');
const VENV = path.join(SPIKE, 'k', '.venv', 'Scripts');
const PY = path.join(VENV, 'python.exe'), MANIM = path.join(VENV, 'manim.exe');
fs.mkdirSync(outDir, { recursive: true });

const READ_NARRATION = `import ast, json, sys
tree = ast.parse(open(sys.argv[1], encoding='utf-8').read())
for n in tree.body:
    if isinstance(n, ast.Assign) and any(getattr(t, 'id', '') == 'NARRATION' for t in n.targets):
        print(json.dumps(ast.literal_eval(n.value)))
        break
else:
    print('null')
`;

async function readContract(file, src) {
  const errors = [], warnings = [];
  if (!/class\s+Explainer\s*\(\s*Scene\s*\)/.test(src)) errors.push('no `class Explainer(Scene)`');
  const r = await run(PY, ['-I', '-c', READ_NARRATION, file]);
  let lines = null;
  try { const raw = JSON.parse(r.out.trim() || 'null'); if (raw) lines = raw.map(([at, text]) => ({ at, text })); } catch { /* handled below */ }
  if (!lines) errors.push(`NARRATION missing or not a plain literal ${r.err.trim().split('\n').pop() ?? ''}`.trim());
  const imports = [...src.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)].map((m) => m[1].split('.')[0]).filter((m) => !['manim', 'math', 'numpy', 'random', 'itertools', 'typing', 'colorsys', 'functools'].includes(m));
  if (imports.length) warnings.push(`imports outside the contract: ${[...new Set(imports)].join(', ')}`);
  const words = lines ? lines.map((l) => l.text.split(/\s+/).filter(Boolean).length).reduce((a, b) => a + b, 0) : null;
  if (words !== null && (words < 60 || words > 100)) warnings.push(`${words} spoken words (asked for 60-100)`);
  return { errors, warnings, lines, words };
}

const rows = [];
for (const { id, topic } of loadPrompts()) {
  if (args.ids && !args.ids.includes(id)) continue;
  const row = { id, topic, render_success: false };
  rows.push(row);
  const srcFile = path.join(args.dir ?? path.join(SPIKE, 'outputs', 'k'), `${id}.txt`);
  if (!fs.existsSync(srcFile)) { row.error = 'no cached source (generation failed or not run)'; row.infra_missing = true; continue; }
  const { source, fenced } = extractSource(fs.readFileSync(srcFile, 'utf8'));
  row.fenced_reply = fenced;
  const dir = path.join(kWork, id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const py = path.join(dir, `explainer_${id.replaceAll('-', '_')}.py`);
  fs.writeFileSync(py, source);
  const c = await readContract(py, source);
  row.words = c.words; row.warnings = c.warnings;
  if (c.errors.length) { row.error = `contract: ${c.errors.join('; ')}`; continue; }
  const silent = path.join(outDir, `${id}.silent.mp4`);
  const final = path.join(outDir, `${id}.mp4`);
  try {
    const t0 = performance.now();
    const r = await run(MANIM, ['render', '-qm', '--disable_caching', '--progress_bar', 'none', '--media_dir', path.join(dir, 'media'), py, 'Explainer'], { cwd: dir, env: { ...process.env, PYTHONUTF8: '1' } });
    row.manim_s = +((performance.now() - t0) / 1000).toFixed(1);
    const produced = path.join(dir, 'media', 'videos', path.basename(py, '.py'), '720p30', 'Explainer.mp4');
    if (r.code !== 0 || !fs.existsSync(produced)) {
      const tail = (r.err + '\n' + r.out).trim().split(/\r?\n/).filter(Boolean).slice(-6).join(' | ');
      throw new Error(`manim exited ${r.code}: ${tail.slice(-500)}`);
    }
    fs.copyFileSync(produced, silent);
    const nar = await narrationTrack(c.lines, path.join(args.work, 'k', id));
    row.tts_s = +(nar.tts_ms / 1000).toFixed(1);
    row.overlapping_narration_lines = nar.overlapping_lines;
    const t2 = performance.now();
    await muxNarration(silent, nar.file, final);
    row.mux_s = +((performance.now() - t2) / 1000).toFixed(1);
    row.render_s = +(row.manim_s + row.mux_s).toFixed(1);
    row.render_incl_tts_s = +(row.render_s + row.tts_s).toFixed(1);
    row.speech_end_s = +nar.speech_end_s.toFixed(1);
    row.planned_starts_s = c.lines.map((l) => l.at);
    const m = await measureRun({ pipeline: 'k', id, file: final, plannedStarts: row.planned_starts_s });
    Object.assign(row, { file: path.relative(SPIKE, final).replaceAll('\\', '/'), ...m.probe, audio: m.audio, stills: m.stills });
    row.render_success = !!m.probe.ok && !!m.probe.video_codec && m.audio.present;
    if (!row.render_success) row.error = 'output has no playable video+audio';
  } catch (e) {
    row.error = String(e.message ?? e).slice(0, 700);
  }
  console.log(`${row.render_success ? 'ok  ' : 'FAIL'} k/${id}  ${row.render_s ?? '-'}s  dur=${row.duration_s ?? '-'}s  sync=${row.audio?.in_sync ?? '-'}  ${row.error ?? ''}`);
}

writeResults(args.results, 'k', { generated_at: new Date().toISOString(), manim: '0.22.1', latex_installed: false, summary: summarize(rows), runs: rows });
console.log(JSON.stringify(summarize(rows)));
