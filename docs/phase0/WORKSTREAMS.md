# Phase 1 workstreams

Five threads build on the Phase 0 commit on `t3/multi-topic-study-app-redesign`. Each one starts
from that commit in its own worktree and builds on the contracts below and nothing else. Read
[REPORT.md](REPORT.md) first: it holds the owner's decisions and the evidence behind every choice.

## Shared ground rules

- **Product:** Screen Buddy, a desktop study app (Tauri, Windows and macOS) for high school and
  college students. The student's own Claude, Codex (ChatGPT) or Grok subscription runs the AI
  through that vendor's local CLI. No API keys. The Vercel web app is a demo and download page with
  no live AI.
- **Users are non-technical.** Plain words in the UI, no jargon, no raw CLI output.
- **No age gate, no birthday question.** The sign-in screen shows each vendor's terms and age rule,
  and the student confirms it.
- **Contracts (do not fork them):**
  - [`packages/workspace`](../../packages/workspace/src/index.ts): Topic → Sources (pdf, image, note,
    text) → Artifacts (chat, diagram, video, notes, flashcards, annotations). Zod schemas, a local store
    ([store.ts](../../packages/workspace/src/store.ts)) that serializes writes per topic, a
    `FileSystemPort`, and an in-memory port for tests ([memory.ts](../../packages/workspace/src/memory.ts)).
  - [`packages/ai`](../../packages/ai/src/index.ts): `AiProvider`, `ask()`, `signIn()`, `Spawn`,
    `AiEvent`, `AiError`. Claude, Codex and Grok adapters in `src/providers/`.
  - Fixtures: [`packages/ai/fixtures/{claude,codex,grok}`](../../packages/ai/fixtures), 14 real CLI
    transcripts. Replay them through a fake `Spawn` the way
    [contract.test.ts](../../packages/ai/src/contract.test.ts) does. No workstream except (b) spawns a
    real CLI in its tests.
- **Changing a contract:** add, don't break. If a workstream needs a new field or kind, add it with a
  test in the owning package and say so in the hand-back. Workstream (b) owns `packages/ai`; (a) owns
  `packages/workspace`. Others propose changes there in their hand-back and keep a local shim until
  merge.
- **Shared files:** `apps/desktop/src-tauri/src/lib.rs`, `apps/desktop/src/main.tsx`,
  `package.json`, `package-lock.json` and `apps/desktop/src-tauri/Cargo.toml` will conflict. Only
  register commands, add an entry point or add a dependency there. Keep logic in your own files.
- **Done for every workstream:** `npm run check` passes, `cargo test --locked` passes in
  `apps/desktop/src-tauri`, your acceptance test passes, and every UI you add has a Playwright test
  with 0 axe violations. Commit on your own branch. Don't push and don't open a PR unless the owner
  asks.
- **Hand-back:** what you built, the acceptance test output, contract changes, and anything that
  needs the owner (a sign-in, a signing certificate, a Mac).

## (a) Multi-topic workspace UI with drag and drop

**Goal:** the main app window. A topic sidebar, a drop zone and a chat, following layout A from the
bakeoff ([layouts/REPORT.md](../../spikes/layouts/REPORT.md); prototype in
[spikes/layouts/src](../../spikes/layouts/src)). Only A kept the answer and the diagram on screen at
1280x800 without scrolling.

**Owns:** `apps/desktop/src/workspace/**` (new), `packages/workspace/**`, `apps/desktop/src/main.tsx`
(the entry point that picks the wizard, the companion pill or the workspace), a Tauri-backed
`FileSystemPort` in the app's local data folder, `e2e/workspace.spec.ts`.

**Builds:**
- Create, rename, reorder and delete topics. Topic order stays stable while a chat streams.
- Drop or pick PDFs, images, notes and pasted text into a topic (`store.attachFile`). Show limits in
  plain words (`MAX_FILE_BYTES`, `MAX_TEXT_CHARS`).
- Chat per topic over `ask()` with a `Spawn` passed in. Persist the `streaming` state so a reload
  keeps a half-received answer and marks it interrupted.
- An artifact panel with one slot per artifact kind. Diagram, video, art, notes, flashcards and source
  viewers come from (c) and (d); render a simple placeholder for each kind until they merge. Each view
  takes `{ topic, artifact, store }`.

**Acceptance:** a Playwright run against the desktop frontend with an in-memory store and a fixture
`Spawn`: create a topic, drop `fixtures` PDF and PNG files, ask a question and see the replayed
answer stream, reload and see it persisted. 0 axe violations. Report clicks and steps against the
layout spike's numbers (3 clicks, 6 steps).

## (b) Local CLI provider bridge

**Goal:** the one path from the UI to the student's CLI, production-ready on Windows and macOS.

**Owns:** `packages/ai/**`, `apps/desktop/src-tauri/src/cli.rs`, a new
`apps/desktop/src-tauri/src/ai.rs` (move `run_cli` and `prepare_dirs` out of `setup.rs` into it),
a new `apps/desktop/src/ai/**` (move `tauriSpawn` and `toNative` out of `wizard/native.ts` into it and
re-export so the wizard keeps working), `apps/desktop/src-tauri/examples/record_cli.rs`.

**Builds:**
- `AiProvider.status`: a sign-in check per provider. Measured: `codex login status` exits 1 with
  "Not logged in"; `claude auth status` prints JSON with `loggedIn` and must run with the same
  `envRemove`; Grok has no status command, so fall back to a tiny `ask()` and classify
  `not_signed_in`. Never run an unknown Grok subcommand: it opens the interactive UI.
- Decide and test `CLAUDE_CODE_OAUTH_TOKEN` in `claude.envRemove` against Anthropic's docs.
- Cancellation (kill the process tree), a timeout, one CLI run per profile at a time, and clean
  removal of each request's `work` folder.
- PDF input for Codex: it has no PDF reader without the student's plugins. Convert PDF pages to
  images or text before sending, and add a recorded fixture for it.
- Re-record any fixture whose format changes, with the recorder and app-owned profile folders. Strip
  credentials and personal data from transcripts before committing.
- A macOS spawn path (`PATH` from the login shell, since a Finder-launched app doesn't get it).

**Acceptance:** contract tests replay all fixtures, whole and byte by byte. A Rust test spawns a fake
CLI script and covers cancel, timeout and exit-code handling. One real recorded `status` transcript per
provider where the CLI is signed in on this machine (Codex and Grok are; Claude has no subscription
sign-in here, so mark it as needing the owner).

## (c) Visuals: diagrams, short videos, art

**Goal:** turn a question or a source into a diagram, a short narrated video or (for Codex users) a
picture, saved as an artifact.

**Owns:** `packages/visuals/**` (new), `apps/desktop/src/visuals/**` (new), any native video or
narration code in `apps/desktop/src-tauri/src/visuals.rs` (new), `e2e/visuals.spec.ts`.

**Builds, following the bakeoffs:**
- **Diagrams:** the model writes an Excalidraw element skeleton → `convertToExcalidrawElements`
  ([diagrams/REPORT.md](../../spikes/diagrams/REPORT.md), prompt in `system-skeleton.md`). Skeleton
  was legible 20/20 against Mermaid's 15/20 and 17/20. Repair arrows with missing endpoints in code.
  Fall back to Mermaid → `@excalidraw/mermaid-to-excalidraw` when the skeleton doesn't parse. Store
  `origin` so a diagram can be regenerated. Tell the student it takes 20-40 s.
- **Video:** pipeline H, a canvas scene script drawn at fixed frames and exported to MP4
  ([video/REPORT.md](../../spikes/video/REPORT.md)). Never run model-written code. Enforce the 45 s
  ceiling. Narration: Windows SAPI was used in the spike; macOS needs its own voice (`say` or
  AVSpeechSynthesizer); test WebView2's `speechSynthesis` in a real window. Try WebCodecs plus a small
  muxer before shipping ffmpeg.
- **Art:** Codex only ([art/RESULT.md](../../spikes/art/RESULT.md)). Hide the button for Claude and
  Grok. Record a real Codex image-generation transcript as a fixture for the parser.

**Acceptance:** run the 20 diagram prompts from `spikes/diagrams/prompts.json` through the fixture
or recorded outputs and render 20/20. Render the 5 video scripts from `spikes/video` to MP4 within the
ceiling. A Playwright test opens each artifact kind with 0 axe violations.

## (d) Organizing notes and annotating sources

**Goal:** students keep notes, make flashcards and mark up their PDFs and photos inside a topic.

**Owns:** `packages/study/**` (new: note and flashcard logic, Leitner review), `apps/desktop/src/study/**`
(new: notes editor, flashcard review, PDF and image viewer with marks), `e2e/study-notes.spec.ts`.
Leave `packages/annotations` alone; it is the old screenshot-explainer protocol.

**Builds:**
- Notes artifacts in Markdown: create, edit, link to sources, search across a topic.
- Flashcards (`kind: "flashcards"`, Leitner boxes 0-4): make them by hand or from a source or chat
  with `ask()`, review them, move cards between boxes.
- A PDF and image viewer that draws `annotations` marks with the existing `Anchor` shapes (PDF page
  plus rect, image rect, text range). Add, edit and delete marks. "Ask about this" sends the marked
  region to the chat.

**Acceptance:** vitest covers the review schedule and note search. A Playwright test with a fixture
`Spawn`: open a PDF source, draw a mark, make 3 flashcards from it, review one, write a note. 0 axe
violations.

## (e) Installer and first-run setup

**Goal:** a student goes from download to a first answer with no terminal and no admin rights, on
Windows and macOS.

**Owns:** `apps/desktop/src-tauri/src/setup.rs`, `apps/desktop/src-tauri/src/search_path.rs`,
`apps/desktop/src/wizard/**`, `apps/desktop/src-tauri/capabilities/setup.json`, the `bundle` section of
`apps/desktop/src-tauri/tauri.conf.json`, `spikes/install/**` (promote what ships to
`scripts/install/**`), release workflows in `.github/workflows/`.

**Starts from** [install/REPORT.md](../../spikes/install/REPORT.md): 3.75 MiB per-user NSIS installer,
8 clicks on the happy path.

**Builds:**
- The terms disclosure at sign-in: each vendor's third-party-use and age wording from
  [terms.md](terms.md). The student confirms it. No age gate.
- Use (b)'s `status` check after sign-in instead of trusting the console's exit code (closing it
  exits 0).
- Fix the 3-17 s detection delay: show cards from `resolve` alone and check versions afterwards.
- A manual fallback when a school laptop blocks `irm | iex`.
- macOS: a `.dmg`, the vendor install commands for macOS, and the same wizard.
- Make `npm run package:windows` work, or replace it with `build-windows.ps1`.

**Acceptance:** the clean Windows Sandbox run in `spikes/install/sandbox/README.md`, from download to
a first answer on a subscription login, timed with every step counted. This needs the owner: Sandbox
must be enabled (admin rights and a reboot) and the student's sign-in clicked through. Until then,
hand back the scripted run ready to go and the wizard's Playwright test with 0 axe violations. Note
what a signing certificate would take for SmartScreen and macOS Gatekeeper.
