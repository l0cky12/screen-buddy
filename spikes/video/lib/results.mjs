// Shared tail of every render script: probe the video, check audio sync, take stills, build one result row,
// and summarize a pipeline's rows into the block written to results.json.
import path from 'node:path';
import { SPIKE, median } from './common.mjs';
import { probe, syncReport, stills } from './measure.mjs';

const DURATION_RANGE = [20, 45];

export async function measureRun({ pipeline, id, file, plannedStarts, stillsDir = path.join(SPIKE, 'stills') }) {
  const p = await probe(file);
  if (!p.ok) return { probe: p, audio: { present: false }, stills: [] };
  const audio = { present: !!p.audio_codec, mean_db: p.audio_mean_db ?? null, loud_enough: (p.audio_mean_db ?? -120) > -45 };
  if (p.audio_codec) {
    audio.sync = syncReport(plannedStarts, p.speech_onsets_s ?? [], p.visual_bursts_s ?? null);
    // in sync = every narration line lands within 0.5 s of plan AND the picture reacts near >=75% of them
    audio.in_sync = audio.loud_enough && audio.sync.matched_within_tol === audio.sync.planned && audio.sync.visual_matched >= Math.ceil(0.75 * audio.sync.planned);
  }
  const s = await stills(file, p.duration_s, stillsDir, `${pipeline}-${id}`, 2);
  return { probe: p, audio, stills: s };
}

export function summarize(rows) {
  const ok = rows.filter((r) => r.render_success);
  const inRange = (r) => r.duration_s >= DURATION_RANGE[0] && r.duration_s <= DURATION_RANGE[1];
  return {
    render_success: `${ok.length}/${rows.length}`,
    render_success_n: ok.length,
    total: rows.length,
    median_render_s: median(ok.map((r) => r.render_s)),
    median_render_incl_tts_s: median(ok.map((r) => r.render_incl_tts_s)),
    median_duration_s: median(ok.map((r) => r.duration_s)),
    median_size_mb: median(ok.map((r) => r.size_bytes / 1048576)),
    duration_in_20_45s: `${ok.filter(inRange).length}/${ok.length}`,
    audio_present: `${ok.filter((r) => r.audio?.present).length}/${ok.length}`,
    audio_in_sync: `${ok.filter((r) => r.audio?.in_sync).length}/${ok.length}`,
  };
}
