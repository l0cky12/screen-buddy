# Installers and first-run setup

A student goes from download to a first answer with no terminal and no admin rights. The installer
puts Screen Buddy in the student's own profile. On first launch a wizard
(`apps/desktop/src/wizard`, native side `apps/desktop/src-tauri/src/setup.rs`) finds or installs
the AI program, shows the vendor's terms, opens the vendor's own sign-in, checks it worked, and asks
a first question.

| File | What it does |
| --- | --- |
| `package.mts` | `npm run package:windows` (NSIS for students, MSI for IT departments) and `npm run package:macos` (`.app` and `.dmg`) |
| `build-windows.ps1` | The Windows build. In place on a Windows checkout; from WSL it mirrors to `C:\sb-build\<checkout>\` first. `-Task test`, `lint`, `check`, `installer` |
| `sandbox/` | The clean-machine acceptance run: [sandbox/README.md](sandbox/README.md) |

The Phase 0 spike this came from: [spikes/install/REPORT.md](../../spikes/install/REPORT.md).

## Building

- **Windows, from WSL:** `npm run package:windows`. Tauri's Windows build cannot run inside WSL, so
  this builds the frontend in WSL and hands the rest to Windows PowerShell. Rust tests:
  `scripts\install\build-windows.ps1 -Task test` (and `-Task lint` for `cargo fmt` and clippy, as CI
  runs them).
- **Windows, CI:** `.github/workflows/release-windows.yml` runs the same `npm run package:windows`.
- **macOS:** `npm run package:macos` on a Mac, or `.github/workflows/release-macos.yml`, which builds
  for Intel and Apple silicon (`-- --target universal-apple-darwin`) and runs the Rust tests on macOS.
  Nothing here has run on a Mac yet: no Mac was available.

## The vendor installers

All three are the vendors' own no-admin installers, checked 2026-12-24 (sources in
`setup::installer`). The app runs them hidden: PowerShell `-Command` on Windows, `/bin/bash -c` with
`pipefail` on macOS.

| | Windows | macOS | Installs to |
| --- | --- | --- | --- |
| Claude Code | `irm https://claude.ai/install.ps1 \| iex` | `curl -fsSL https://claude.ai/install.sh \| bash` | `~/.local/bin` |
| Codex | `irm https://chatgpt.com/codex/install.ps1 \| iex` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | Windows `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, macOS `~/.local/bin` |
| Grok Build | `irm https://x.ai/cli/install.ps1 \| iex` | `curl -fsSL https://x.ai/cli/install.sh \| bash` | `~/.grok/bin` |

The app also searches those folders itself (`search_path::install_dirs`). On Windows that catches a
CLI whose installer could not update PATH. On macOS it is the only way: an app opened from Finder gets
`/usr/bin:/bin:/usr/sbin:/sbin`, not the Terminal's PATH.

**Manual fallback.** When the app's install fails, the wizard reads the output. A school laptop that
blocks scripts, antivirus or a filtering proxy shows "This computer blocked the download" and leads
with "Show me how to add it": open PowerShell or Terminal, paste the same command, press Enter, click
Check again. Other routes are listed under it (Claude Code: a Command Prompt `curl` route that needs
no PowerShell, and `winget`; Codex: a GitHub download for networks that block releases.openai.com),
with the vendor's install page and a line asking the school's IT team to install the program by name.

## Test switches

| Variable | Effect |
| --- | --- |
| `SCREEN_BUDDY_SETUP=1` or `--setup` | Open the wizard even after it finished once |
| `SCREEN_BUDDY_SKIP_SETUP=1` | Never open it (developers) |
| `SCREEN_BUDDY_SEARCH_PATH=<dirs>` | Look for the CLIs only there, to test the "missing" screens without uninstalling anything |
| `SCREEN_BUDDY_DRY_RUN_INSTALL=1` | Installs print what they would run and succeed after 1.5 s |

A yellow "Test mode" bar shows while either of the last two is on. The wizard logs each step with a
UTC time to `<local app data>/com.screenbuddy.app/setup-log.txt`.

## Signing

Both installers are unsigned today. What signing needs from the owner:

**Windows (SmartScreen).** An unsigned download shows "Windows protected your PC"; the student clicks
More info, then Run anyway. Some school-managed PCs hide Run anyway altogether. To sign:

- A code-signing identity. Either Microsoft's managed signing service (Azure Trusted Signing, a
  monthly subscription with identity checks on the organization), or an OV or EV certificate from a
  certificate authority. Since June 2023 a CA certificate's private key must live on a hardware token
  or a cloud HSM, so CI signs through the CA's cloud signing tool rather than a `.pfx` file.
- Neither removes the warning on day one. SmartScreen builds reputation per file and publisher as
  people download it; Microsoft stopped giving EV certificates instant reputation in 2024.
- Wiring: `bundle.windows.signCommand` in `tauri.conf.json` (a command Tauri runs on the app and on
  the installer, for Trusted Signing or a cloud HSM), or `certificateThumbprint` with a timestamp URL
  for a certificate installed on the build machine, plus the secrets in GitHub.

**macOS (Gatekeeper).** The `.dmg` is ad-hoc signed (`signingIdentity: "-"`) so Apple silicon will run
it, but Gatekeeper cannot verify the developer. Since macOS 15, Control-click > Open no longer gets
past that: the student has to open System Settings > Privacy & Security, click Open Anyway and enter
their Mac password, which a school-managed Mac may not allow. To sign and notarize:

- An Apple Developer Program membership (yearly fee; an organization needs a D-U-N-S number) and a
  Developer ID Application certificate.
- Notarization credentials: an Apple ID with an app-specific password and the team ID, or an App Store
  Connect API key.
- Secrets in GitHub: `APPLE_CERTIFICATE` (the `.p12`, base64), `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. `release-macos.yml` passes
  them to Tauri, which signs, notarizes and staples when they are set.

Check current prices and program names with Microsoft and Apple before buying; they change.
