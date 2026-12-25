// Probes a finished video: duration, size, streams, audio level, speech onsets, visual-change bursts, and stills.
// Uses the ffmpeg/ffprobe that ship inside @remotion/compositor so no system ffmpeg is assumed. That build is
// stripped (no rawvideo/null-video muxer, no volumedetect/showinfo/fps filters), so analysis is done in Node
// on decoded WAV and tiny grayscale PNG frames instead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { SPIKE, run } from './common.mjs';

function findTool(name) {
  if (process.env[name.toUpperCase()]) return process.env[name.toUpperCase()];
  const dir = path.join(SPIKE, 'r', 'node_modules', '@remotion');
  if (fs.existsSync(dir)) {
    for (const d of fs.readdirSync(dir)) {
      const f = path.join(dir, d, `${name}.exe`);
      if (d.startsWith('compositor-win32') && fs.existsSync(f)) return f;
    }
  }
  return name; // fall back to PATH
}
export const FFMPEG = findTool('ffmpeg');
export const FFPROBE = findTool('ffprobe');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sbv-'));

/** Last packet timestamp (+ its duration) of a stream: MediaRecorder WebM has no duration header. */
async function streamSeconds(file, sel) {
  const r = await run(FFPROBE, ['-v', 'error', '-select_streams', sel, '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file]);
  const rows = r.out.split(/\r?\n/).filter(Boolean).map((l) => l.split(',').map(Number)).filter((x) => Number.isFinite(x[0]));
  if (!rows.length) return null;
  const last = rows.reduce((a, b) => (b[0] > a[0] ? b : a));
  return last[0] + (Number.isFinite(last[1]) ? last[1] : 0);
}

/** Decode audio to 8 kHz mono WAV and return 20 ms RMS windows in dBFS. */
async function audioEnvelope(file) {
  const dir = tmpDir(), wav = path.join(dir, 'a.wav');
  const r = await run(FFMPEG, ['-y', '-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-c:a', 'pcm_s16le', wav]);
  if (r.code !== 0 || !fs.existsSync(wav)) { fs.rmSync(dir, { recursive: true, force: true }); return null; }
  const b = fs.readFileSync(wav);
  let off = 12, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), len = b.readUInt32LE(off + 4);
    if (id === 'data') { data = b.subarray(off + 8, Math.min(b.length, off + 8 + len)); break; }
    off += 8 + len + (len % 2);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (!data) return null;
  const n = data.length >> 1, win = 160, db = [];
  for (let i = 0; i + win <= n; i += win) {
    let s = 0;
    for (let j = 0; j < win; j++) { const v = data.readInt16LE((i + j) * 2) / 32768; s += v * v; }
    db.push(10 * Math.log10(s / win + 1e-12));
  }
  return db; // one value per 20 ms
}

/** Mean level over the whole clip and the times (stream-relative) where speech rises out of >=0.25 s of silence. */
function analyzeAudio(db, silenceDb = -45, minSilence = 0.25) {
  const hop = 0.02, minWin = Math.round(minSilence / hop);
  const mean = db.length ? 10 * Math.log10(db.reduce((a, v) => a + Math.pow(10, v / 10), 0) / db.length) : -120;
  const onsets = [];
  let quiet = minWin; // treat clip start as silence
  db.forEach((v, i) => {
    if (v < silenceDb) quiet++;
    else { if (quiet >= minWin) onsets.push(+(i * hop).toFixed(2)); quiet = 0; }
  });
  return { mean_db: +mean.toFixed(1), onsets };
}

/** Minimal 8-bit grayscale PNG decoder (non-interlaced), enough for ffmpeg's `-pix_fmt gray` output. */
function decodeGrayPng(buf) {
  let off = 8, w = 0, h = 0; const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IHDR') { w = buf.readUInt32BE(off + 8); h = buf.readUInt32BE(off + 12); }
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(w * h);
  const prev = new Uint8Array(w), cur = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)], line = raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1));
    for (let x = 0; x < w; x++) {
      const a = x ? cur[x - 1] : 0, b = prev[x], c = x ? prev[x - 1] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 255;
    }
    out.set(cur, y * w); prev.set(cur);
  }
  return out;
}

/** Bursts of visual change (stream time): first frame that differs after >=0.4 s of stillness. */
async function visualBursts(file, threshold = 0.25) {
  const dir = tmpDir(), fps = 10;
  const r = await run(FFMPEG, ['-y', '-v', 'error', '-i', file, '-map', '0:v:0', '-r', String(fps), '-vf', 'scale=64:36', '-pix_fmt', 'gray', '-c:v', 'png', path.join(dir, 'f%05d.png')]);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  if (r.code !== 0 || files.length < 2) { fs.rmSync(dir, { recursive: true, force: true }); return null; }
  const frames = files.map((f) => decodeGrayPng(fs.readFileSync(path.join(dir, f))));
  fs.rmSync(dir, { recursive: true, force: true });
  // Compare each frame with the one 0.3 s earlier so slow fades of small text still register.
  const LAG = 3;
  const diffs = frames.slice(LAG).map((fr, i) => { let s = 0; for (let k = 0; k < fr.length; k++) s += Math.abs(fr[k] - frames[i][k]); return s / fr.length; });
  // An event is a frame whose change clearly exceeds the recent background motion (drifting particles etc.),
  // at least 0.4 s after the previous event.
  const bursts = []; let last = -99;
  diffs.forEach((d, i) => {
    const recent = diffs.slice(Math.max(0, i - 10), Math.max(0, i - 2)).sort((a, b) => a - b);
    const base = recent.length ? recent[recent.length >> 1] : 0;
    const t = (i + 1) / fps;
    if (d > Math.max(threshold, 2 * base + 0.15) && t - last >= 0.4) { bursts.push(+t.toFixed(2)); last = t; }
  });
  const frameMean = frames.map((fr) => fr.reduce((a, v) => a + v, 0) / fr.length);
  const blank = frameMean.filter((m) => m < 3 || m > 252).length / frames.length;
  return { bursts, frames: frames.length, blank_fraction: +blank.toFixed(2) };
}

export async function probe(file) {
  const r = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (r.code !== 0) return { ok: false, error: r.err.trim() };
  const j = JSON.parse(r.out);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const out = {
    ok: !!v,
    size_bytes: fs.statSync(file).size,
    container: j.format.format_name,
    video_codec: v?.codec_name ?? null,
    audio_codec: a?.codec_name ?? null,
    width: v?.width ?? null,
    height: v?.height ?? null,
    container_duration_s: j.format.duration ? +(+j.format.duration) : null,
    audio_start_s: a ? +(+(a.start_time ?? 0)).toFixed(3) : null,
    video_start_s: v ? +(+(v.start_time ?? 0)).toFixed(3) : null,
  };
  out.video_s = v ? +(((await streamSeconds(file, 'v:0')) ?? 0)).toFixed(2) : null;
  out.audio_s = a ? +(((await streamSeconds(file, 'a:0')) ?? 0)).toFixed(2) : null;
  out.duration_s = +(out.container_duration_s ?? Math.max(out.video_s ?? 0, out.audio_s ?? 0)).toFixed(2);
  if (a) {
    const env = await audioEnvelope(file);
    if (env) {
      const an = analyzeAudio(env);
      out.audio_mean_db = an.mean_db;
      // onsets are relative to the audio stream; add its start offset to get file (video) time
      out.speech_onsets_s = an.onsets.map((t) => +(t + (out.audio_start_s ?? 0)).toFixed(2));
    }
  }
  const vb = v ? await visualBursts(file) : null;
  if (vb) { out.visual_bursts_s = vb.bursts; out.blank_frame_fraction = vb.blank_fraction; }
  return out;
}

/**
 * plannedStarts: when each narration line should start, in file time.
 * Audio check: a speech onset within +/-toleranceS of every planned start (catches offsets and dropped audio).
 * Visual check: a visual-change burst within [-0.5, +1.5] s of every planned start (the picture reacts to the line).
 */
export function syncReport(plannedStarts, onsets, bursts = null, toleranceS = 0.5) {
  const used = new Set();
  const deltas = plannedStarts.map((p) => {
    let best = null;
    onsets.forEach((o, i) => { if (!used.has(i) && (best === null || Math.abs(o - p) < Math.abs(onsets[best] - p))) best = i; });
    if (best === null) return null;
    used.add(best);
    return +(onsets[best] - p).toFixed(2);
  });
  const matched = deltas.filter((d) => d !== null && Math.abs(d) <= toleranceS).length;
  const abs = deltas.filter((d) => d !== null).map((d) => Math.abs(d));
  const rep = { planned: plannedStarts.length, matched_within_tol: matched, tolerance_s: toleranceS, max_abs_delta_s: abs.length ? Math.max(...abs) : null, deltas_s: deltas };
  if (bursts) {
    const vis = plannedStarts.map((p, i) => {
      const o = deltas[i] === null ? p : p + deltas[i]; // compare to when the audio actually starts
      const hit = bursts.filter((b) => b >= o - 0.5 && b <= o + 1.5).map((b) => +(b - o).toFixed(2));
      return hit.length ? hit.reduce((x, y) => (Math.abs(y) < Math.abs(x) ? y : x)) : null;
    });
    rep.visual_deltas_s = vis;
    rep.visual_matched = vis.filter((d) => d !== null).length;
  }
  return rep;
}

/** Extract n stills (evenly spaced, avoiding the first/last frame) as small JPEGs. */
export async function stills(file, durationS, outDir, prefix, n = 3) {
  fs.mkdirSync(outDir, { recursive: true });
  const made = [];
  for (let i = 0; i < n; i++) {
    const t = (durationS * (i + 0.7)) / (n + 0.4);
    const f = path.join(outDir, `${prefix}-${i + 1}.jpg`);
    const r = await run(FFMPEG, ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '4', f]);
    if (r.code === 0 && fs.existsSync(f)) made.push({ t: +t.toFixed(2), file: path.relative(SPIKE, f).replaceAll('\\', '/') });
  }
  return made;
}
