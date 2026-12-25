// Generate each pipeline's source with the real Claude Code CLI (headless, no tools) and cache it.
//   node generate.mjs [--ids a,b] [--pipelines h,r,k]
// Cached files in outputs/<pipeline>/<id>.txt are never regenerated. Rate-limit / quota errors are
// infrastructure failures: logged in outputs/generation-log.json and retried, never counted against a pipeline.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { SPIKE, loadPrompts } from './lib/common.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const pipelines = opt('--pipelines', 'h,r,k').split(',');
const only = opt('--ids', null)?.split(',');
const MAX_ATTEMPTS = 6;
const WAIT_MS = 5 * 60 * 1000;

const logFile = path.join(SPIKE, 'outputs', 'generation-log.json');
const log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : [];
const save = () => fs.writeFileSync(logFile, JSON.stringify(log, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function callClaude(system, prompt) {
  return new Promise((resolve) => {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config', '--tools', '', '--no-session-persistence', '--system-prompt', system, prompt];
    const t0 = Date.now();
    const p = spawn('claude', args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => resolve({ ok: false, infra: false, error: String(e), ms: Date.now() - t0 }));
    p.on('close', () => {
      const ms = Date.now() - t0;
      const lines = out.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const res = [...lines].reverse().find((l) => l.type === 'result');
      if (res && !res.is_error && typeof res.result === 'string' && res.result.trim()) {
        return resolve({ ok: true, text: res.result, ms, usage: res.usage, cost_usd: res.total_cost_usd, model: Object.keys(res.modelUsage ?? {}) });
      }
      const msg = (res?.result ?? '') + ' ' + err + ' ' + out.slice(-600);
      resolve({ ok: false, infra: /429|rate limit|quota|overloaded|re-login|need re-login/i.test(msg), error: msg.slice(0, 400), ms });
    });
  });
}

for (const pl of pipelines) {
  const system = fs.readFileSync(path.join(SPIKE, 'contracts', `${pl}.md`), 'utf8');
  fs.mkdirSync(path.join(SPIKE, 'outputs', pl), { recursive: true });
  for (const { id, topic } of loadPrompts()) {
    if (only && !only.includes(id)) continue;
    const file = path.join(SPIKE, 'outputs', pl, `${id}.txt`);
    if (fs.existsSync(file)) { console.log(`cached  ${pl}/${id}`); continue; }
    const prompt = `Make a short explainer video for a student: ${topic}.`;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const r = await callClaude(system, prompt);
      log.push({ pipeline: pl, id, attempt, ok: r.ok, infra_failure: r.ok ? false : r.infra, ms: r.ms, model: r.model, usage: r.usage, cost_usd: r.cost_usd, error: r.error, at: new Date().toISOString() });
      save();
      if (r.ok) { fs.writeFileSync(file, r.text); console.log(`wrote   ${pl}/${id} (${r.text.length} chars, ${(r.ms / 1000).toFixed(1)}s)`); break; }
      console.log(`failed  ${pl}/${id} attempt ${attempt} infra=${r.infra}: ${r.error?.slice(0, 160)}`);
      if (!r.infra || attempt === MAX_ATTEMPTS) { console.log('giving up on this item'); break; }
      await sleep(WAIT_MS);
    }
  }
}
