# Phase 0 report: Screen Buddy as a multi-topic study app

Date: 2026-12-24. Machine: Windows 11 (Intel Core Ultra 7 165H) with the repo in WSL Debian.
Every claim below links to the evidence it rests on.

## Decisions (made by the owner after seeing the evidence)

| Question | Decision |
|---|---|
| Providers in v1 | Claude (Claude Code), Codex (ChatGPT), Grok (Grok Build) |
| Unclear vendor terms | Ship, with a terms disclosure the student confirms at sign-in |
| Students under a vendor's minimum age | No birthday question and no age gate. The sign-in disclosure states each vendor's age rule |
| Platforms | Windows and macOS |
| Web app | Stays as a demo and download page only. No live AI |
| Name | Screen Buddy |
| v1 features | Diagrams, short videos, art (Codex users only), flashcards, notes |

Gemini is out: its consumer sign-in for `gemini -p` was shut off on 2026-06-18 ([terms.md](terms.md), section 3).

## 1. Feasibility

### CLI transcripts

14 real transcripts in [packages/ai/fixtures](../../packages/ai/fixtures), recorded by
[record_cli.rs](../../apps/desktop/src-tauri/examples/record_cli.rs), which spawns each CLI the way
the desktop app does.

| CLI | text | image | PDF | not signed in | rate limited |
|---|---|---|---|---|---|
| Claude Code | yes | yes | yes | yes | yes (stub server) |
| Codex | yes | yes | none: no PDF reader without plugins, so the app must convert PDFs first (not built yet) | yes | yes (stub server) |
| Grok Build | yes | yes | yes | yes | yes (stub server) |

Findings that shaped the contract:

- **Claude answers went through a gateway token.** This machine has no Claude subscription
  sign-in. The CLI and its output format are real, but the subscription path itself is untested.
- **Inherited environment changes billing.** The recorder first inherited this session's proxy and
  API key variables, and Claude answered "signed out" runs through them. A student with
  `ANTHROPIC_API_KEY` set would be billed per use. Each provider now declares `envRemove`, and the
  spawner strips those variables.
- **Every CLI loads the user's global instructions.** Codex followed a planted "end every reply
  with BANANA" from `~/.codex/AGENTS.md` and no flag disables it. Grok read local skill files into
  its answers (29,280 input tokens for one sentence). Each CLI now runs with its home folder inside
  the app's data folder (Grok: 4,041 tokens; Codex: 13,902 to 12,335). Cost: students sign in once
  through the app even if they already use the CLI.
- **Long lines.** Grok returns an image as one 170 KB JSON line. The line splitter was quadratic and
  timed out when replayed a byte at a time; it is fixed and covered by a test.

### Vendor terms

Full quotes: [terms.md](terms.md).

| Vendor | (a) third-party app drives a consumer plan | (b) minimum age |
|---|---|---|
| Anthropic | Unclear | 18+, no parental route (blocks under-18s on the text) |
| OpenAI | Unclear for `codex exec` on the cached login | 13+, under 18 with a parent's permission |
| Google | Blocks (`gemini -p` consumer sign-in shut off) | 18+ |
| xAI | OK at the documentation level | Conflicting: 13+ with permission vs 18+ |

The owner chose to ship Claude, Codex and Grok with a disclosure and no age gate. That is a business
decision on unclear terms, not a finding that the terms allow it.

### Web app

A page on a public HTTPS origin cannot reach a local helper. Chromium 161 refused
`http://127.0.0.1:47123/` from `https://example.com` with a loopback address-space error, even with
`Access-Control-Allow-Private-Network: true` ([web-bridge/RESULT.md](../../spikes/web-bridge/RESULT.md)).
**Architecture: the Tauri desktop app is the product; the Vercel site is a demo and download page.**

### Raster images

Only Codex makes them: a legible 1536x1024 PNG, headless, in about a minute. Grok wrote and ran a
Python drawing script (222 s, needs Python). Claude has no image tool
([art/RESULT.md](../../spikes/art/RESULT.md)).

## 2. Contracts

- [packages/workspace](../../packages/workspace): Topic → Sources (PDF, image, note, pasted text) →
  Artifacts (chat, Excalidraw diagram, video, notes, annotations), Zod schemas, a local store that
  serializes writes per topic, file attach and orphan cleanup, a persisted streaming state, and an
  in-memory file system for tests.
- [packages/ai](../../packages/ai): one `AiProvider` interface (program, profile folder, `envRemove`,
  argument builder, stream parser, error classifier), implemented by Claude, Codex and Grok.
  [contract.test.ts](../../packages/ai/src/contract.test.ts) replays every fixture, whole and one
  byte at a time.

44 contract and workspace tests pass.

## 3. Experiments

### Workspace layout: recommend A (sidebar)

All three layouts took 3 clicks and 6 steps for the four tasks, and all had 0 axe violations. Only
the sidebar layout kept the whole answer and the whole diagram on screen at 1280x800 without
scrolling ([layouts/REPORT.md](../../spikes/layouts/REPORT.md), with screenshots).

### Diagrams: recommend the element skeleton

Both pipelines rendered 20/20 with both models. Legibility, judged on every render:

| Model | Mermaid legible | Skeleton legible | Output tokens p50 | Seconds p50 |
|---|---|---|---|---|
| Claude | 15/20 | 20/20 | 425 → 2948 | 7 → 23 |
| Codex | 17/20 | 20/20 | 196 → 1457 | 13 → 40 |

Mermaid tangled busy graphs and broke non-flowcharts (supply and demand, forces on a ramp). Skeleton
costs 4-7x more output tokens and about 3x the time. Arrows need explicit endpoints in the prompt and
a repair step in the app. Mermaid stays as the fallback
([diagrams/REPORT.md](../../spikes/diagrams/REPORT.md)).

### Video: recommend H (canvas, fixed-frame MP4 export)

| Pipeline | Rendered | Median render | Runtime size | Narration in sync |
|---|---|---|---|---|
| H, canvas | 5/5 | 19.8 s | 135.9 MiB tested, ~27 MiB using Tauri's webview | 5/5 |
| R, Remotion | 5/5 | 46.4 s | 585.7 MiB (+1.28 GiB build cache) | 4/5 |
| K, Manim | 5/5 | 21.2 s | 488.5 MiB | 3/5 |

H was fastest, matched 32/32 narration starts, and never runs model-written TSX or Python. It needs
a length check: one video ran 50 s against a 45 s ceiling. Real-time MediaRecorder capture missed
every planned timing, so export must draw fixed frames. macOS and a packaged Tauri build are untested
([video/REPORT.md](../../spikes/video/REPORT.md)).

Open items for the video workstream, from the report's addendum:

- Narration used Windows SAPI (`lib/tts.ps1`) because `speechSynthesis.getVoices()` returned 0
  voices in headless Edge. macOS needs its own voice source, and WebView2's `speechSynthesis` in a
  real window is untested.
- Edge 159 supports `VideoEncoder` for H.264, VP9 and VP8 and `AudioEncoder` for Opus and AAC, so a
  small in-page muxer could drop the 27 MiB ffmpeg stack. The muxer was not built.
- Remotion's license has no clause about embedding it in a distributed app, and a company license is
  required above 3 employees. H avoids the question.

### Install: per-user NSIS installer plus a first-run wizard

Built and run on this machine, which is not clean ([install/REPORT.md](../../spikes/install/REPORT.md),
13 screenshots).

- `Screen Buddy_0.1.0_x64-setup.exe` is 3,934,326 bytes (3.75 MiB). It installs per user to
  `%LOCALAPPDATA%\Screen Buddy` with no admin prompt. A silent install took 7.5 s.
- Happy path with the CLI already installed: **8 clicks** (4 in the installer, 4 in the wizard: pick
  the AI, Sign in, Ask, Start), plus 1-3 clicks on the vendor's sign-in page. A missing CLI adds 0
  clicks because picking its card runs the vendor's official installer. None of the three vendor
  installers needs admin rights, Node or a reboot. All three change the user PATH, so the app re-reads
  PATH from the registry on every lookup (`search_path.rs`, unit-tested, not yet proven on a real
  install).
- **Not proven:** a finished sign-in and a real first answer through the wizard. The real
  `codex login` was launched and reached the browser's account chooser; finishing it would have
  authorized the owner's own account, so it was stopped. The answer screen was shown with a stand-in
  CLI replaying the recorded Codex transcript.

Findings the installer workstream inherits:

1. Closing the sign-in console without signing in exits 0, so the wizard can't tell whether sign-in
   worked. Ask then fails with `not_signed_in` and sends the student back. A fix needs a status check
   in `AiProvider`: `codex login status` and `claude auth status` exist (they must run with the same
   `envRemove`), and Grok has none.
2. CLI detection takes 3-17 s inside the app against 1.0 s from a plain executable. Cause unconfirmed
   (Defender scanning an unsigned exe is a guess).
3. `grok <unknown word>` opens Grok's interactive UI, so only real subcommands may be used.
4. `CLAUDE_CODE_OAUTH_TOKEN` is not in `claude.envRemove`. Unverified against Anthropic's docs.
5. The installer is unsigned, so a downloaded copy will hit SmartScreen.
6. `npm run package:windows` can't run from WSL as written; `spikes/install/build-windows.ps1` builds
   from a Windows-side mirror instead.

The clean Windows Sandbox run is scripted (`spikes/install/sandbox/`) but has not run: Sandbox is
not enabled on this machine and enabling it needs admin rights and a reboot. macOS install is not
started.

## Done criteria

| Criterion | Status |
|---|---|
| `npm run check` | Pass: lint, typecheck, 252 vitest tests, web and desktop builds |
| e2e and axe tests | Pass: 34 Playwright tests including axe (WSL, with `libasound` on the library path) |
| Contract tests on real fixtures | Pass (44/44); Claude answers recorded via gateway token |
| Rust tests | Pass: 31 `cargo test` on Windows (WSL lacks the GTK libraries to build Tauri) |
| Sandbox install to first answer on a subscription login | Not run: Sandbox disabled, needs the owner |
