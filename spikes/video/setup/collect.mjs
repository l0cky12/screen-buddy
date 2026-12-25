import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { SPIKE, loadPrompts } from '../lib/common.mjs';

const src = path.resolve(process.argv[2], 'src');
const remotion = path.join(src, 'r/node_modules/@remotion');
const bin = path.join(remotion, fs.readdirSync(remotion).find(d => d.startsWith('compositor-win32')));
process.env.FFMPEG = path.join(bin, 'ffmpeg.exe');
process.env.FFPROBE = path.join(bin, 'ffprobe.exe');
const { measureRun, summarize } = await import('../lib/results.mjs');
const data = JSON.parse(fs.readFileSync(path.join(src, 'results.json'), 'utf8'));
for (const p of ['h','r','k']) {
  for (const {id} of loadPrompts()) {
    const file = 'outputs/' + p + '/' + id + '.txt';
    assert(fs.readFileSync(path.join(src,file)).equals(fs.readFileSync(path.join(SPIKE,file))), file);
  }
  fs.copyFileSync(path.join(src,'results/setup-'+p+'.json'),path.join(SPIKE,'results/setup-'+p+'.json'));
}
const manim = fs.readdirSync(path.join(src,'k/.venv/Lib/site-packages')).find(d=>/^manim-.*\.dist-info$/.test(d));
data.k.manim = manim.slice(6,-10);
for (const key of ['h','r','k','h_realtime']) {
  const block = data[key];
  assert.deepEqual(block.runs.map(x=>x.id),loadPrompts().map(x=>x.id));
  for (const row of block.runs) {
    if (!row.render_success) continue;
    const file = row.file.replace(/^renders\//,'samples/');
    const target = path.join(SPIKE,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(src,row.file),target);
    const m = await measureRun({ pipeline:key,id:row.id,file:target,plannedStarts:row.planned_starts_s });
    assert.equal(m.probe.size_bytes,row.size_bytes);
    assert.equal(m.probe.duration_s,row.duration_s);
    assert.equal(m.probe.video_codec,row.video_codec);
    assert.deepEqual(m.audio,row.audio);
    assert.equal(m.stills.length,2);
    Object.assign(row,{file,...m.probe,audio:m.audio,stills:m.stills});
    console.log(file,m.probe.duration_s,m.audio.in_sync);
  }
  block.summary = summarize(block.runs);
}
fs.writeFileSync(path.join(SPIKE,'results.json'),JSON.stringify(data,null,2)+'\n');
