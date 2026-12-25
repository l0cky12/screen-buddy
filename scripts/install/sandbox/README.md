# Clean-machine install run (Windows Sandbox)

This is the acceptance test for the installer and first-run wizard: from a downloaded installer to
a first answer on a student's own subscription, on a Windows with no Claude, Codex, Grok, Node or
Git. Every step is timed and every click is counted.

Two things need the owner: turning Windows Sandbox on (administrator rights and a reboot), and
clicking through a real sign-in in the Sandbox browser. Nothing is typed or clicked for you.

## 1. Turn Windows Sandbox on (once)

In an administrator PowerShell:

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
```

Restart when asked. Windows 11 Pro, Enterprise or Education only; Home cannot run it.

## 2. Build the installer

From the WSL checkout: `npm run package:windows`. It builds the frontend in WSL, then the Windows
build in `C:\sb-build\<checkout>\` through `scripts\install\build-windows.ps1`, and prints the
installer's path.

## 3. Run it

1. In PowerShell: `scripts\install\sandbox\prepare.ps1 -Start`. It copies the newest installer,
   `run-in-sandbox.ps1` and `count-clicks.ps1` to `C:\sb-sandbox\in` and opens
   `screen-buddy.wsb`.
2. In the Sandbox a PowerShell window logs the clean baseline, marks the installer as downloaded
   from the internet (so SmartScreen checks it, as it would for a student) and opens it.
3. Be the student: get past SmartScreen (**More info**, then **Run anyway** while the installer is
   unsigned), click through the installer, then the wizard. Pick an AI, let it install, read and
   confirm the terms, sign in with a real account in the Sandbox browser, and ask the first
   question.
4. The script stops by itself when the wizard finishes (it sees `setup-complete.txt`).
5. Close the Sandbox. On the host: `scripts\install\sandbox\summarize.ps1`.

To time only the installer, add `-Silent -Launch` to the command in `screen-buddy.wsb`.
To skip the SmartScreen check, add `-NoMarkOfTheWeb`.

## What you get

`summarize.ps1` prints every step with the seconds since the installer opened, the seconds the step
took and the clicks made during it, then the clicks per program and the time from installer to
first answer. The raw files are `C:\sb-sandbox\out\timeline.log` and `clicks.log`:

- `baseline.*`: administrator or not, Windows version, which AI tools exist (expect all missing),
  WebView2, Git and Node, the user PATH.
- `installer.motw`, `installer.started`, `installer.finished`.
- `app.running`, then every `tool.appeared` (a vendor installer put `claude`, `codex` or `grok`
  where it lives).
- `app ...`: the wizard's own log, copied from `%LOCALAPPDATA%\com.screenbuddy.app\setup-log.txt`.
  `found ... (N ms)` is the card check, `version ...` the slower version check that runs after it,
  `terms confirmed for ...` the student's confirmation, `sign-in ended for ...: console N, status
  signed_in` the sign-in and the check after it, `first answer shown`.
- `clicks.log`: one line per click with the program in front (no positions, titles or keys).
- `wizard.completed`, then the user PATH and tool locations again.

The Sandbox user is an administrator, so this run cannot prove that nothing needs admin rights. The
installer is per-user (`installMode: currentUser`) and the vendor installers write only under the
user's profile: check `baseline.elevated` and that no UAC prompt appeared. A standard-user VM would
settle it.

## Questions the run answers

1. Seconds and clicks for each vendor installer, from "We'll add it for you" to the sign-in screen.
   Expect the Claude download (about 300 MiB) to take longest.
2. The wizard finds a CLI the moment its installer finishes, without a restart (`tool.appeared`,
   then `installed ...` on the same run).
3. No admin rights, no Node, no Git, no reboot.
4. Whether WebView2 is already there (`baseline.webview2`) and, if not, how long the installer's
   download of it takes.
5. Clicks and time on each vendor's sign-in page with a clean browser, and whether `start /wait`
   behaves when the old console host, not Windows Terminal, opens the sign-in window.
6. A finished sign-in and a real first answer, and the wall time from installer to answer.
7. SmartScreen's warning on the unsigned installer, and its clicks.
8. Whether the cards still appear at once on a clean machine (`found ... (N ms)` against the
   `version ...` times; the Phase 0 version checks took 3 to 17 s).
9. The manual route, in a second run. Make the app's install fail: an AppLocker rule that blocks
   PowerShell shows "This computer blocked the download"; turning the Sandbox network off during
   the install shows "We couldn't reach ...". (An execution policy alone does not block it: the
   app runs PowerShell with `-ExecutionPolicy Bypass`.) Then follow the manual steps, paste the
   command, and check that Check again finds the CLI.
