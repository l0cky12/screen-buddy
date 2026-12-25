# Screen Buddy video spike · Windows 11 · 24 December 2026

**Use H with deterministic MP4 export.** Have the student's local CLI produce validated scene JSON. Synthesize each line locally, plan the scene boundaries from the actual WAV lengths, then draw at fixed frame times. Before encoding, check the total against 20–45 seconds. If it runs long, ask the same local CLI to shorten the narration and measure again. Keep the full last sentence. The mitosis sample shows why a word limit alone fails.

| Pipeline | Rendered | Median render | With speech synthesis | In range | Rough sync | Both | Runtime footprint (MiB) | Extra student steps¹ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| H · canvas, fixed frames | 5/5 | 19.8 s | 21.0 s | 4/5 | 5/5 | 4/5 | 135.90 tested stack, 27.09 proposed | 0 |
| R · Remotion | 5/5 | 46.4 s | 48.4 s | 5/5 | 4/5 | 4/5 | 585.70 | 0 bundled, 2 manual |
| K · Manim | 5/5 | 21.2 s | 22.5 s | 5/5 | 3/5 | 3/5 | 488.46 tested stack, 393.15 with native mixer host | 0 bundled, 2 manual |

H and R tied on usable outputs by these two tests. H saved 26.6 seconds per median render, needed less disk and lets Screen Buddy interpret data without running model-written TSX or Python. R offers more expressive drawings, as the leaf below shows. K was close to H on speed but adds a Python environment. These five examples do not establish accuracy or general model reliability.

¹ **Setup is a projection.** Assume Screen Buddy already has its webview, an installed OS voice and the student's CLI. With all runtime components delivered by the app, none requires a separate student action. With only the host and encoder bundled, H still needs none. R needs a Node/dependency install and a browser download. K needs a Python environment and a Manim install. These are the two recorded setup operations per alternative assuming package managers are available. Installing package managers separately would add steps. No student installer or usability trial was available.

## What happened

All 15 MP4s contain audible-level speech and video. [Per-item times, durations, narration and sync](results-tables.md) and [raw measurements with file paths and timestamps](results.json) include five additional WebMs. All 20 final videos are in [samples](samples/), totaling 35,453,962 bytes. [Two frames per file](stills/) bring the total below 37 MB. Only silent intermediates and duplicate renders were omitted.

- **H** matched 32/32 speech starts and 32/32 nearby picture changes. [Mitosis](samples/h/mitosis.mp4) took 50.27 s to play despite having 91 spoken words, the same count as Newton's law at 38.73 s.
- **R and K** both scheduled five lines too close together in [R WWI](samples/r/ww1.mp4) and [K WWI](samples/k/ww1.mp4). Both detected 6/8 planned speech starts. The WAV lengths show overlaps before lines 3–7.
- **K** [photosynthesis](samples/k/photosynthesis.mp4) hit all seven speech starts within 0.16 s, but only three had a detected visual change nearby. Fine motion may escape this test. The audio streams in photosynthesis and mitosis also extend roughly 0.3 and 0.85 s beyond the picture.
- **H real-time control** produced 5/5 WebMs, 48.1 s median render, 49.9 s including synthesis, 3/5 in range and 0/5 matching planned timing. Audio tracks began 1.25–1.50 s after video started. The player also follows the audio clock, so a delayed start can move both narration and animation together. This is a schedule failure, not proof of sustained audiovisual drift. Avoid relying on MediaRecorder for export.

### Photosynthesis at roughly 29% of playback

| [H · 11.98 s](samples/h/photosynthesis.mp4) | [R · 12.25 s](samples/r/photosynthesis.mp4) | [K · 11.70 s](samples/k/photosynthesis.mp4) |
|---|---|---|
| ![Inputs pointing to a leaf block](stills/h-photosynthesis-1.jpg) | ![Plant with water and a labeled pore](stills/r-photosynthesis-1.jpg) | ![Sunlight and chloroplast diagram](stills/k-photosynthesis-1.jpg) |

## Measurements and limits

The Windows scratch mirror already contained the installs and a serial run was finishing when checked. Its 15 cached replies and render sources matched the checkout byte for byte. The [generation log](outputs/generation-log.json) has 15 successful Claude Opus 5.6 replies plus 10 unsuccessful attempts. No generation was repeated. Results measure rendering conditional on having a reply. This was one run per item on an Intel Core Ultra 7 165H, with Microsoft Zira Desktop at rate +1. No other CLI, Mac, packaged Tauri build or low-end device was benchmarked.

The runners time rendering separately from generation, installation, probing and still extraction. H uses headless Edge via Playwright, excluding shared browser startup, and includes WAV mixing. R includes bundling, rendering and muxing. K includes Manim and muxing. R and K omit separate WAV mixing time. The speech column adds SAPI time, so it is an approximate production time. Re-probing every copied file reproduced the recorded codec, duration, byte count and audio/sync results. The automated test requires average audio above −45 dBFS, a distinct speech onset within ±0.5 s of every planned start and a visual change from 0.5 s before to 1.5 s after at least 75% of those onsets. It cannot establish wording, intelligibility or semantic alignment. The sample frames above were visually inspected.

### Disk accounting

[Measured logical file sizes](results/install-sizes.json) exclude the base app, OS components, model CLI, generated media, package-manager caches and analysis-only tools. Figures are sums of runtime components, not installer downloads or allocated disk blocks. Small orchestration scripts and future host integration are outside the totals.

- H has a 10,735-byte player. The tested harness adds 13.50 MiB Playwright and 95.31 MiB Node. Moving frame capture into Tauri would remove both. The measured FFmpeg 7.1 executable and all adjacent DLLs add 27.08 MiB for H and K. This conservative set may include unused DLLs. Real-time playback alone needs just the player and host speech integration.
- R has 490.38 MiB of modules including 302.95 MiB Chrome Headless Shell and 28.44 MiB compositor, plus Node. After rendering, the separate build cache occupied **1,282.85 MiB**. Plan for temporary space and cleanup.
- K has 61.37 MiB managed CPython 3.12.13 and a 304.70 MiB post-render environment including Manim 0.22.1, PyAV and Pycairo. The prompt targeted 0.19, but the original unpinned install resolved 0.22.1. No LaTeX was on PATH. The shared mixer/muxer adds FFmpeg and Node. The smaller projection moves Node's orchestration into Tauri. System FFmpeg was available, so a clean-machine test is still needed to rule out incidental dependencies.
- The original [H](results/setup-h.json), [R](results/setup-r.json) and [K](results/setup-k.json) setup logs recorded 5.1 s for the H harness, 42.6 s for R and 36.0 s for K before rendering. The benchmark borrows R's FFmpeg for all three. H and K would need a separately packaged encoder with redistribution terms checked before release.

### macOS feasibility · untested

Use [Apple speech synthesis](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer) to write local audio buffers and remeasure every line. H needs canvas, font and frame-transfer tests in [Tauri's WKWebView](https://v2.tauri.app/reference/webview-versions/) and a Mac encoder. R needs a matching Node runtime, [headless browser](https://www.remotion.dev/docs/renderer/ensure-browser) and compositor per architecture. K needs a distributable Python environment with [Manim's native dependencies](https://docs.manim.community/en/stable/installation/uv.html), including Cairo and Pango. Validate signing, offline startup and timing on both target architectures before promising zero setup.

## Reproduce on Windows

Run from this directory in PowerShell 7 with Windows PowerShell 5.1, Edge, Zira, Node 26.15.0 with npm, and uv 0.12.0 on PATH. Use a fresh user-writable local scratch path. Only installation needs downloads. The renderers execute cached TSX and Python, so use the reviewed fixtures. The setup now pins the observed Manim release. Transitive dependencies and installed voices can vary.

~~~powershell
$s = Join-Path $env:LOCALAPPDATA ("sb-video-" + [guid]::NewGuid().ToString('N'))
pwsh -NoProfile -ExecutionPolicy Bypass -File setup/sync.ps1 -Scratch $s
foreach ($p in 'h','r','k') {
  pwsh -NoProfile -ExecutionPolicy Bypass -File "$s\src\setup\install.ps1" -Scratch $s -Which $p
  if ($LASTEXITCODE) { throw "Install failed for $p" }
}
pwsh -NoProfile -ExecutionPolicy Bypass -File "$s\src\setup\run-all.ps1" -Scratch $s
pwsh -NoProfile -ExecutionPolicy Bypass -File setup/sync.ps1 -Scratch $s -Pull
if ($LASTEXITCODE) { throw "Collection failed" }
pwsh -NoProfile -ExecutionPolicy Bypass -File setup/measure-install.ps1 -Scratch $s
node report.mjs
~~~

The pull verifies cached inputs, copies final videos, re-probes them and extracts two stills apiece. It replaces local evidence. The numeric summary above records the original run.

---

## Addendum: license, shipping and root causes

Added after the main report. It fills the requested table columns (license, ships offline) and records diagnostics.

| | H canvas + fixed frames | R Remotion | K Manim |
|---|---|---|---|
| Render success, first try, no fixes | 5/5 | 5/5 | 5/5 |
| Median render (excl. speech) | 19.8 s | 46.4 s | 21.2 s |
| Runtime install on Windows | 27.1 MiB ffmpeg stack, or 0 MiB if encoded in-page (see below) | 585.7 MiB (490.4 modules incl. 303 MiB browser, plus 95 MiB Node), plus a 1,283 MiB build cache | 393–488 MiB (61 MiB Python, 305 MiB venv, plus ffmpeg and Node mixer) |
| Setup steps | none for the student | Node, `npm install` (24.8 s), browser download (17.8 s) | `uv venv` + managed Python (12.2 s), `uv pip install manim` (23.8 s); LaTeX only for math typesetting |
| Separate narration step | none, the timeline is built from the voice clips | yes, voice clips placed at the model's `at` times | yes, same |
| Ships offline in the NSIS installer | yes (a 10 KB player) | only by bundling Node + headless shell; not tested | only by bundling Python + venv; not tested |
| License | ours | Remotion License (below) | MIT (manim, manimpango); pycairo LGPL-2.1 or MPL-1.1; PyAV BSD-3-Clause |

Times in this table come from the final serial batch. My earlier single runs overlapped with other agents' work and were slower (H 44 s, R 109 s, K 80 s for photosynthesis). Absolute times move with machine load. The ordering (H fastest) did not change.

### Remotion license (primary source)

Quoted from `r/node_modules/remotion/LICENSE.md` (v4.0.551, identical to github.com/remotion-dev/remotion/blob/main/LICENSE.md):

> "Individuals and small companies are allowed to use Remotion to create videos for free (even commercial), while a company license is required for for-profit organizations of a certain size."
>
> "You are eligible to use Remotion for free if you are: an individual; a for-profit organization with up to 3 employees; a non-profit or not-for-profit organization; evaluating whether Remotion is a good fit, and are not yet using it in a commercial way"
>
> "You are required to obtain a Company License to use Remotion if you are not within the group of entities eligible for a Free License."
>
> "It is not allowed to copy or modify Remotion code for the purpose of selling, renting, licensing, relicensing, or sublicensing your own derivate of Remotion."

It also says: "In Remotion 5.0, the license will slightly change." The license has no clause about embedding Remotion in a distributed app. Whether shipping Remotion inside Screen Buddy counts as "creating videos" for the licensee, or as a derivative, needs a legal answer from Remotion or counsel, and the answer depends on whether the publishing organization qualifies for the free tier. This spike did not fetch Remotion's FAQ or pricing pages (the `remotion.pro/license` URL redirects to a dashboard). H and K carry no such question.

### Why H does not use real-time capture

Measured in headless Edge (the WebView2 engine), `h/record-realtime.mjs`:

- `AudioContext.currentTime` stays at 0 for the first ~2 s of wall time while `requestAnimationFrame` already runs (first tick with a running audio clock at 1.977 s).
- The recorded file starts the audio stream 1.25–1.92 s after the video (1.79 and 1.92 s in my two diagnostic runs, 1.25–1.50 s in the final batch), and one early run's video stream was blank for the first ~10 s (6 s in a repeat), so the opening scene was missing. The visible timeline varies from run to run.
- Result across five prompts: audio starts matched 0/5, with 1.4–1.7 s offsets (`results.json`, key `h_realtime`).
- A fixed-frame render does not depend on a clock or on a visible window, so it is repeatable: audio onsets within 0.19 s, picture cues 6/6 to 7/7.

### Encoding H without ffmpeg

In Edge 159, `VideoEncoder.isConfigSupported` returned true for H.264 (avc1), VP9 and VP8, and `AudioEncoder` for Opus and AAC. This is the same engine as WebView2. Encoding frames in the page with a small JavaScript muxer would remove the 27 MiB ffmpeg stack. I did not build that muxer. `speechSynthesis.getVoices()` returned 0 voices in headless Edge, so narration here uses Windows SAPI (`lib/tts.ps1`). Whether WebView2's own `speechSynthesis` has voices in a real window was not tested.

### Why R and K narration breaks

The model sets each line's start time without knowing how long the voice takes. In the WWI videos, five lines overlapped the next line for both R and K (the model asked for 2.5 words per second, the voice is slower). H derives its scene timing from the measured clip lengths, so the problem cannot occur. K also lags visually when the model adds up `run_time` and `wait` values by hand: in photosynthesis the picture trails the narration by about 2.5–3 s from line 4 onward (3 of 7 picture cues matched).

### Legibility (stills inspected)

- H: clean, large text, simple shapes; no layout lint hits in 5/5.
- R: the richest drawings (labeled organelles, spindle fibers); legible at 960 px.
- K: legible, but it uses Manim's default serif font, one grid line cuts through "One empire" in WWI, and some layouts sit left of center. Math typesetting is untested because LaTeX is not installed.
