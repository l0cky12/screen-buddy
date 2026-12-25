# Install spike: installer to first answer

Phase 0, workstream "install". Question: can a non-technical student go from a downloaded installer
to a first AI answer with no terminal, no admin rights and no API key?

**Short answer.** The mechanics work: a 3.75 MiB per-user installer, a wizard that finds the three
CLIs, a visible sign-in console that the vendor's own login drives, and a streamed first answer
through the same adapters the app will use. Two things are not proven yet and need the Sandbox
run: the real vendor installs on a clean machine, and a finished sign-in. On this machine nothing
was installed or overwritten, and no sign-in was finished (see "Needs the student").

## Numbers

| | |
| --- | --- |
| Installer | `Screen Buddy_0.1.0_x64-setup.exe`, **3,934,326 bytes (3.75 MiB)**, NSIS, per-user |
| Installed size | 13.3 MB under `%LOCALAPPDATA%\Screen Buddy` (`screen-buddy.exe` 13.3 MB) |
| Build | WSL: `npm run build -w @screen-buddy/desktop`; Windows: `spikes\install\build-windows.ps1 -Task installer` |
| Build time | release, cold deps: 387 s; rebuild after a frontend change, machine busy: 859 s (the LTO link dominates) |
| Bundler command | `tauri build --ci --bundles nsis --config {"build":{"beforeBuildCommand":""}} -- --locked`, run from a local mirror of `src-tauri` (script does this) |
| Tests | Rust: 31 pass (`cargo test --locked`). TypeScript: `npm run typecheck`, `npm run lint` clean; `npx vitest run`: 251 pass, including `packages/ai` contract tests (22) |

`npm run package:windows` as written was not used: the Windows Tauri CLI is not in the WSL
`node_modules` (npm installs only the Linux binary there) and Windows Node cannot follow the
workspace symlinks. `build-windows.ps1` installs `@tauri-apps/cli@2.13.1` into `C:\sb-spike\tauri-cli`
and builds from a robocopy mirror. `package:windows` also builds the MSI; this does not.

## Steps and clicks, happy path

Measured on this machine (not clean: all three CLIs installed, WebView2 present, Defender on,
heavily loaded). Clicks are the student's. Install-to-answer for a student whose CLI is already
installed:

| Stage | Screens | Clicks | Time here | Notes |
| --- | --- | --- | --- | --- |
| NSIS installer | Welcome, Location, progress, "Installation Complete", Finish | **4** (Next, Next/Install, Next, Finish) | copy 1.7 s; silent run 7.5 s start to exit | No UAC prompt. Installs to `%LOCALAPPDATA%\Screen Buddy`. "Run Screen Buddy" is ticked by default, so the app opens on Finish. |
| App start to wizard | 0 | 0 | 5 to 10 s | Existing Tauri/WebView2 start-up, cold more than warm. Wizard window opens by itself on first run (no `setup-complete.txt`). |
| Pick the AI | 1 | **1** (the card) | cards usable after 3 to 17 s here | See "Detection is slow in the app". Standalone, the three version checks take 1.0 s. |
| Sign in | 1 | **1** (Sign in), plus the vendor's browser page | console opens in 0.13 s, browser page about 5 s | **Needs the student.** Not finished here. |
| First question | 1 | **1** (Ask; the question is pre-filled) | answer time is the CLI's; recorded text runs: Claude 1.6 s, Codex 8.3 s, Grok 43 s | Times from `packages/ai/fixtures/*/text.json`, recorded through the same `cli::run`. |
| Done | 1 | **1** (Start using Screen Buddy) | 0 | Writes `setup-complete.txt`, closes the wizard, shows the pill. |
| **Total** | 4 installer pages + 4 wizard screens | **8**, plus the vendor's sign-in page (1 to 3 clicks, more if not signed in to the browser) | | |

If the CLI is missing, picking its card starts the vendor installer on its own: **0 extra clicks**,
but a wait (see the vendor table; the Claude download alone is 314 MiB). The installer was not run
on this machine, so install time is unknown until the Sandbox run.

Screens (all in `screenshots/`):

| File | Screen |
| --- | --- |
| `installer-1.png`, `installer-2-location.png`, `installer-3-finish.png` | NSIS Welcome, location, finish. The folder path in the location screenshot is redacted |
| `wizard-1-choose.png` | Pick your AI, all three found |
| `wizard-6-choose-missing.png` | Pick your AI with Claude and Grok "We'll add it for you" (PATH pointed at a folder without them) |
| `wizard-7a-installing.png`, `wizard-7-install-failed.png` | Adding Claude; and the failure screen (the test mode only pretends to install, so the check afterwards fails) |
| `wizard-2-signin.png`, `wizard-3-signin-waiting.png` | Sign in; waiting for the student |
| `wizard-3-signin-console.png` | The visible sign-in console running the real `codex login` (it printed the local login server and the browser URL). The URL is redacted |
| `wizard-4-ask.png` | Ask screen. Reached by closing the sign-in console without signing in, which exits 0 (see "What failed") |
| `wizard-5-not-signed-in.png` | Real Codex, empty profile, Ask clicked: the adapter's `not_signed_in` sends the student back to sign-in in plain words |
| `wizard-8-answer.png` | Answer shown, "Start using Screen Buddy". Uses a stand-in `codex.cmd` that replays the recorded Codex transcript; no account |

## Needs the student

- **Codex sign-in (this machine has a consumer sign-in).** Launched for real from the wizard. The
  console showed "Starting local login server on http://localhost:1455", and the default browser
  opened `auth.openai.com` to "Choose an account to continue to Codex". Finishing it means
  authorizing the app profile with the person's own ChatGPT account, so it was stopped there and
  the console closed. Recorded as **needs the student**. No credentials were copied from `~/.codex`
  or anywhere else, and no API key was involved.
- **Grok sign-in:** same step, not launched (same mechanism, `grok login`).
- **Claude sign-in:** no consumer sign-in on this machine; not launched.
- **A real first answer through the wizard:** needs one of the above. Only the replayed transcript
  was shown (screenshot `wizard-8-answer.png`).

## What each vendor installer needs

Commands are the official PowerShell one-liners, run by the app as
`powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "irm <url> | iex"`
(`setup.rs`, `installer()`). **None was run on this machine.** I downloaded each script as data into a
scratch folder, read it, and did not execute it.

| | Claude Code | OpenAI Codex | xAI Grok Build |
| --- | --- | --- | --- |
| Official command | `irm https://claude.ai/install.ps1 \| iex` | `irm https://chatgpt.com/codex/install.ps1 \| iex` | `irm https://x.ai/cli/install.ps1 \| iex` |
| Docs | <https://code.claude.com/docs/en/setup> | <https://github.com/openai/codex> (README, Windows), <https://learn.chatgpt.com/docs/codex/cli> | <https://github.com/xai-org/grok-build> (README) |
| Admin | No. Docs: "You do not need to run as Administrator." | No (script writes under `%LOCALAPPDATA%` and the user PATH) | No (script writes under `%USERPROFILE%\.grok` and the user PATH) |
| Node.js | No (native binary) | No | No |
| Git | Optional (Bash tool only; PowerShell is the fallback) | No | No |
| Download | `claude.exe` 328.5 MB (313 MiB), SHA-256 checked against a signed manifest | Standalone package from `releases.openai.com`, GitHub Releases as fallback. On disk here: `codex.exe` 393 MB plus two helper exes (65 MB, 83 MB) | `grok.exe`, 180 MB on disk here |
| Installs to | Downloads `claude.exe`, runs `claude.exe install`: launcher in `%USERPROFILE%\.local\bin`, versions in `%USERPROFILE%\.local\share\claude` | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` (a junction into `%USERPROFILE%\.codex\packages\standalone\current`) | `%USERPROFILE%\.grok\bin` (`GROK_BIN_DIR` overrides) |
| PATH | Adds to the **user** PATH (registry) | Prepends to the **user** PATH | Prepends to the **user** PATH |
| Reboot | No | No | No |
| PATH refresh | A process already running does **not** see the change. The app re-reads the registry PATH on every lookup (`search_path.rs`) and gives children that PATH, so the wizard finds the new CLI without restarting. Unit-tested; **not yet proven against a real install** | same | same |
| Prompts | None seen in the script | Asks questions when run interactively; `CODEX_NON_INTERACTIVE=1` (set by the app) turns them off | None seen |
| Auth in the script | Anonymous download | Anonymous download | Anonymous download; `GROK_DEPLOYMENT_KEY` is only for managed deployments and is not used |

Risks that only show on a student's machine: a school-managed laptop may block PowerShell web
downloads or `irm | iex` (AppLocker, Constrained Language Mode, a proxy). The wizard shows "We
couldn't add X" with the raw output under "Details for support", and today has no manual fallback.
The installer is **unsigned**, so a downloaded copy will show SmartScreen's "Windows protected your PC".
My copy had no mark-of-the-web, so I did not see it.

## What failed or surprised

1. **Closing the sign-in console without signing in exits 0.** Windows Terminal hosts the console,
   and `start /wait` returns 0 when the tab is closed, so the exit code cannot say whether
   sign-in worked. The wizard moves on to the question screen; Ask then returns the adapter's
   `not_signed_in`, and the wizard sends the student back (tested with real Codex,
   `wizard-5-not-signed-in.png`). It works but costs a click and about 5 s. A real fix needs a
   status command in the `AiProvider` contract. Measured: `codex login status` exits 1 and prints
   "Not logged in" with an empty profile; `claude auth status` prints JSON with `loggedIn`
   (and in this session it said `true` for an empty profile, because the agent's own
   `ANTHROPIC_AUTH_TOKEN` is in the environment; the adapter's `envRemove` strips it, so the app is
   not affected, but a status check must run with the same `envRemove`); Grok has no status
   command (see 3).
2. **Detection is slow in the app, fast outside it.** The three `--version` checks take 1.0 s from
   a plain executable (a throwaway timing example, parallel), but 3 to 17 s inside the Tauri app.
   Four runs, each check's own time: 3.0 to 9.2 s; 10.7 to 17.5 s; 3.3 to 10.7 s; 6.1 to 9.5 s.
   Even `codex` is slow (6 to 11 s in the app, 119 ms in a terminal). The slow part starts while WebView2 is still starting; Defender scanning
   of the new unsigned `screen-buddy.exe` spawning 100 to 400 MB binaries is my guess, not
   confirmed. Mitigation done: each card unlocks when its own check finishes. Better: show cards
   from `resolve` alone (instant) and run the version command afterwards, or only when needed.
3. **`grok <unknown word>` starts the interactive terminal UI** with the word as the prompt.
   `grok whoami` hung until I stopped it. Detection only uses `--version`; anything else added to
   the adapter must be a real subcommand.
4. **App start takes 5 to 10 s before the wizard opens** (WebView2 profile creation on the first
   run). That is the existing app, not the wizard, but it is the longest dead time in the flow.
5. **NSIS Finish ignored an accessibility click.** A real mouse click worked. Automation only.
6. **`CLAUDE_CODE_OAUTH_TOKEN` is not in `claude.envRemove`.** I did not verify it against the
   docs. A student who ran `claude setup-token` could have it set globally and bypass the app
   profile. Worth a look.
7. Two cards both show "C" as the badge (Claude, ChatGPT). Cosmetic.
8. A console that fails shows its own message and waits for a key; a console that succeeds closes
   at once, so the student never sees the vendor's "you're signed in" text. Probably fine; the
   browser page says it.

## What was built

- **Native** (`apps/desktop/src-tauri/src`):
  - `setup.rs`: Tauri commands `detect_clis`, `prepare_dirs`, `run_cli`, `start_sign_in`,
    `install_cli`, `setup_mode`, `log_step`, `finish_setup`; first-run window logic. The webview
    only names a provider (one of three) or passes an `Invocation` for one of three programs
    inside the app's own `work` folder. `run_cli` deletes the working folder afterwards.
  - `search_path.rs`: PATH read again from the registry (HKLM then HKCU, `%VAR%` expanded) on every
    lookup, merged after the process PATH. `SCREEN_BUDDY_SEARCH_PATH` replaces it for tests.
  - `cli.rs` (small, additive): `resolve` now uses that PATH, `resolve_in`, absolute paths accepted,
    children get the same PATH. `error.rs`: `AppError::Setup`. `lib.rs`: modules, commands, wizard
    window, pill hidden while the wizard is open. `capabilities/setup.json`.
- **Wizard** (`apps/desktop/src/wizard`): `Wizard.tsx`, `native.ts` (IPC, a `Spawn` for the
  `ask(...)` contract over a Tauri `Channel`), `messages.ts` (plain-language errors, tested),
  `wizard.css`. Opens on first run, or with `--setup` or `SCREEN_BUDDY_SETUP=1`; never with
  `SCREEN_BUDDY_SKIP_SETUP=1`. Developers running `npm run desktop` will see it once.
- **Test switches:** `SCREEN_BUDDY_SEARCH_PATH`, `SCREEN_BUDDY_DRY_RUN_INSTALL=1` (prints what it
  would run, then succeeds after 1.5 s). A yellow "Test mode" bar shows when either is on.
- **Data:** `%LOCALAPPDATA%\com.screenbuddy.app\` holds `profiles\<provider>` (each CLI's sign-in),
  `work\` (per-request, deleted after), `setup-log.txt` (UTC step log) and `setup-complete.txt`.
  Local, not roaming, because the profiles hold sign-ins.
- **Scripts** (`spikes/install`): `build-windows.ps1`; `sandbox/` (`screen-buddy.wsb`, `prepare.ps1`,
  `run-in-sandbox.ps1`, `summarize.ps1`, `README.md`). `run-in-sandbox.ps1 -Silent -Launch` was run
  here as a check: it logged the baseline, the 7.5 s silent install, `app.running`, every wizard
  step and the final PATH, and exited at its give-up time.

How the "missing" path was tested without touching the real CLIs: the app was started with
`SCREEN_BUDDY_SEARCH_PATH=C:\sb-spike\fake-clis;C:\Windows\System32` (only a stand-in `codex.cmd`
that replays the recorded transcript) and `SCREEN_BUDDY_DRY_RUN_INSTALL=1`. Claude and Grok showed
as missing, "installing" ran, and the failure screen appeared, then Codex went through sign-in
(3 s stand-in), question, answer, Finish. A second launch without flags skipped the wizard. Afterwards
the app was uninstalled silently (`uninstall.exe /S`) and its data folder deleted; no shortcut,
registry entry or PATH change was left behind.

## What remains for the Sandbox run

Run `sandbox/README.md`. It must settle:

1. **Real installs, timed.** Seconds and clicks for each vendor installer from "We'll add it for you"
   to "Ready", on a connection like a student's. Expect the Claude download (314 MiB) to dominate.
2. **PATH refresh live:** after an install the wizard must find the CLI without a restart
   (`tool.appeared` in the timeline, then `signin` on the same wizard run).
3. **No admin, no Node, no Git, no reboot** on a machine with none of them (`baseline.*`, any UAC
   prompt). The Sandbox user is an administrator, so also try a standard-user VM if it matters.
4. **WebView2:** is it present (`baseline.webview2`), and if not, how long does the installer's
   bootstrapper take?
5. **Sign-in on a clean browser:** clicks and time for each vendor's page when the student is not
   already signed in; does `start /wait` behave when conhost, not Windows Terminal, is the default?
6. **A finished sign-in and a real first answer** for each of Claude, Codex, Grok, with the wall
   time from installer start to answer (`summarize.ps1`).
7. **SmartScreen** on a downloaded installer (add the mark-of-the-web) and whether a signing
   certificate is needed before students see it.
8. Whether the 3 to 17 s detection delay appears on a clean machine (Defender cold start) and
   whether showing cards from `resolve` alone removes it.
