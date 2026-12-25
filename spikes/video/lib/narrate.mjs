// The separate narration step that every pipeline needs: local SAPI text-to-speech, each line placed at its start
// time on one WAV track, then muxed under the silent video. No cloud TTS.
import fs from 'node:fs';
import path from 'node:path';
import { run, synthesize } from './common.mjs';
import { FFMPEG } from './measure.mjs';

/** lines: [{at, text}] with `at` in seconds. Returns the mixed track plus overlap/overrun diagnostics. */
/** Place each clip at atSeconds[i] on one mono 44.1 kHz WAV. */
export async function mixTrack(clips, atSeconds, out) {
  const ms = (i) => Math.round(Math.max(0, atSeconds[i]) * 1000);
  const filter = clips.map((_, i) => `[${i}:a]aresample=44100,adelay=${ms(i)}|${ms(i)}[a${i}]`).join(';')
    + ';' + clips.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${clips.length}:normalize=0:duration=longest[out]`;
  const r = await run(FFMPEG, ['-y', '-v', 'error', ...clips.flatMap((c) => ['-i', c.file]), '-filter_complex', filter, '-map', '[out]', '-ac', '1', '-c:a', 'pcm_s16le', out]);
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`narration mix failed: ${r.err.slice(0, 300)}`);
}

export async function narrationTrack(lines, workDir) {
  const tts = synthesize(lines.map((l) => l.text), workDir);
  const out = path.join(workDir, 'narration.wav');
  const n = lines.length;
  await mixTrack(tts.clips, lines.map((l) => l.at), out);
  const overlaps = lines.map((l, i) => (i + 1 < n && l.at + tts.clips[i].seconds > lines[i + 1].at + 0.05 ? i : null)).filter((x) => x !== null);
  return { file: out, tts_ms: tts.ms, clips: tts.clips, overlapping_lines: overlaps, speech_end_s: Math.max(...lines.map((l, i) => l.at + tts.clips[i].seconds)) };
}

/** Copy the silent video stream and add the narration as AAC. */
export async function muxNarration(videoFile, wavFile, outFile) {
  const r = await run(FFMPEG, ['-y', '-v', 'error', '-i', videoFile, '-i', wavFile, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outFile]);
  if (r.code !== 0 || !fs.existsSync(outFile)) throw new Error(`mux failed: ${r.err.slice(0, 300)}`);
}
