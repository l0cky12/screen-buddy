// Turns results.json (+ results/setup-*.json, results/install-sizes.json) into markdown tables: results-tables.md.
//   node report.mjs
import fs from 'node:fs';
import path from 'node:path';
import { SPIKE, median } from './lib/common.mjs';

const read = (f) => (fs.existsSync(path.join(SPIKE, f)) ? JSON.parse(fs.readFileSync(path.join(SPIKE, f), 'utf8').replace(/^\uFEFF/, '')) : null);
const R = read('results.json') ?? {};
const f1 = (x) => (x === null || x === undefined ? '-' : (+x).toFixed(1));
const NAMES = { h: 'H (canvas, offline render)', h_realtime: 'H (canvas, in-app real-time)', r: 'R (Remotion)', k: 'K (Manim)' };
const short = (s, n = 90) => (s ? String(s).replace(/\s+/g, ' ').slice(0, n) : '');

const out = [];
out.push('### Per-item results\n');
out.push('| pipeline | topic | rendered | render s (excl. TTS) | TTS s | duration s | narration | in sync | note |');
out.push('|---|---|---|---|---|---|---|---|---|');
for (const key of ['h', 'h_realtime', 'r', 'k']) {
  for (const x of R[key]?.runs ?? []) {
    const nar = x.audio?.present ? (x.audio.loud_enough ? 'yes' : 'silent') : 'no';
    const sync = x.audio?.sync ? `${x.audio.in_sync ? 'yes' : 'NO'} (audio ${x.audio.sync.matched_within_tol}/${x.audio.sync.planned}, picture ${x.audio.sync.visual_matched ?? '-'}/${x.audio.sync.planned})` : '-';
    out.push(`| ${NAMES[key]} | ${x.id} | ${x.render_success ? 'yes' : 'FAIL'} | ${f1(x.render_s)} | ${f1(x.tts_s)} | ${f1(x.duration_s)} | ${nar} | ${sync} | ${x.render_success ? short((x.warnings ?? []).join('; '), 60) : short(x.error, 140)} |`);
  }
}
out.push('\n### Per-pipeline summary\n');
out.push('| pipeline | rendered / 5 | median render s | median render + TTS s | median duration s | in 20-45 s | narration present | narration in sync | median file MB |');
out.push('|---|---|---|---|---|---|---|---|---|');
for (const key of ['h', 'h_realtime', 'r', 'k']) {
  const s = R[key]?.summary; if (!s) continue;
  out.push(`| ${NAMES[key]} | ${s.render_success_n}/${s.total} | ${f1(s.median_render_s)} | ${f1(s.median_render_incl_tts_s)} | ${f1(s.median_duration_s)} | ${s.duration_in_20_45s} | ${s.audio_present} | ${s.audio_in_sync} | ${f1(s.median_size_mb)} |`);
}
const sizes = read('results/install-sizes.json');
if (sizes) {
  out.push('\n### Install footprint (measured)\n');
  out.push('```json\n' + JSON.stringify(sizes, null, 2) + '\n```');
}
fs.writeFileSync(path.join(SPIKE, 'results-tables.md'), out.join('\n') + '\n');
console.log(out.join('\n'));
