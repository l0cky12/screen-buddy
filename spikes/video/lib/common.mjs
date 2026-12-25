// Shared helpers for the three render scripts. Node built-ins only.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseArgs(argv = process.argv.slice(2)) {
  const a = { dir: null, ids: null, results: path.join(SPIKE, 'results.json'), work: path.join(SPIKE, 'work'), format: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dir') a.dir = path.resolve(argv[++i]);
    else if (k === '--ids') a.ids = argv[++i].split(',');
    else if (k === '--results') a.results = path.resolve(argv[++i]);
    else if (k === '--work') a.work = path.resolve(argv[++i]);
    else if (k === '--format') a.format = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

export function loadPrompts() {
  return JSON.parse(fs.readFileSync(path.join(SPIKE, 'prompts.json'), 'utf8'));
}

/** Pull raw source out of a model reply. Strips one markdown fence if present; reports whether it did. */
export function extractSource(text) {
  const t = text.trim();
  const m = t.match(/^```[a-zA-Z]*\r?\n([\s\S]*?)\r?\n```$/);
  if (m) return { source: m[1], fenced: true };
  const open = t.match(/^```[a-zA-Z]*\r?\n([\s\S]*)$/);
  if (open && !t.slice(3).includes('```')) return { source: open[1], fenced: true };
  return { source: t, fenced: false };
}

export function readWavSeconds(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF') throw new Error(`not a WAV: ${file}`);
  let off = 12, byteRate = 0, dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), len = b.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(off + 16);
    if (id === 'data') { dataLen = Math.min(len, b.length - off - 8); break; }
    off += 8 + len + (len % 2);
  }
  return dataLen / byteRate;
}

/** SAPI narration via PowerShell. Returns [{file, seconds}] and the wall time. */
export function synthesize(lines, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonFile = path.join(outDir, 'lines.json');
  fs.writeFileSync(jsonFile, JSON.stringify(lines));
  const t0 = performance.now();
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(SPIKE, 'lib', 'tts.ps1'), '-Json', jsonFile, '-OutDir', outDir], { encoding: 'utf8' });
  const ms = performance.now() - t0;
  if (r.status !== 0) throw new Error(`tts failed: ${r.stderr || r.stdout}`);
  const clips = lines.map((_, i) => {
    const file = path.join(outDir, `line${String(i).padStart(2, '0')}.wav`);
    return { file, seconds: readWavSeconds(file) };
  });
  return { clips, ms };
}

export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const p = spawn(cmd, args, { ...opts, windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ code: -1, out, err: err + String(e), ms: performance.now() - t0 }));
    p.on('close', (code) => resolve({ code, out, err, ms: performance.now() - t0 }));
  });
}

/** Read-modify-write one pipeline's block in results.json so the three scripts share the file. */
export function writeResults(file, pipeline, block) {
  let all = {};
  if (fs.existsSync(file)) all = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  all[pipeline] = block;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
}

export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
