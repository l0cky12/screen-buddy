# Clean-machine install run (Windows Sandbox)

Windows Sandbox gives a throwaway Windows with no Claude, Codex, Grok, Node or Git on it, which is
what a student's laptop looks like. It was **not enabled** on the machine that built this, so the
run below is still to do.

## Turn Windows Sandbox on (once, needs an administrator and a reboot)

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
```

Restart when asked. Windows 11 Pro/Enterprise/Education only; Home cannot run it.

## Run

1. Build the installer: `spikes\install\build-windows.ps1 -Task installer` (needs the frontend built
   in WSL first; see `../REPORT.md`).
2. `spikes\install\sandbox\prepare.ps1 -Start` copies the newest installer and
   `run-in-sandbox.ps1` to `C:\sb-spike\sandbox\in` and starts `screen-buddy.wsb`.
3. In the Sandbox, a PowerShell window starts and logs the clean baseline, then opens the installer.
   Click through it, then go through the wizard as a student would. Sign in with a real account
   in the Sandbox browser. Nothing is typed or clicked for you.
4. The script stops by itself when the wizard finishes (it sees `setup-complete.txt`).
5. Close the Sandbox. Back on the host:
   `spikes\install\sandbox\summarize.ps1` prints every step with the seconds since the installer
   opened and the seconds the step took. The raw log is `C:\sb-spike\sandbox\out\timeline.log`.

To time only the installer, add `-Silent` (and `-Launch`) to the command in the `.wsb` file's
`<Command>`.

## What the timeline contains

- `baseline.*`: administrator or not, Windows version, which AI tools exist (expect all missing),
  WebView2 version, Git and Node present, the user PATH.
- `installer.started` / `installer.finished`.
- `app.running`, then every `tool.appeared` (a vendor installer put `claude`, `codex` or `grok`
  where it lives).
- `app ...` lines: the wizard's own step log, copied from
  `%LOCALAPPDATA%\com.screenbuddy.app\setup-log.txt`.
- `wizard.completed`, then the user PATH and tool locations again.

The Sandbox user is an administrator account, so this run cannot prove that nothing needs admin.
The installer is per-user (`installMode: currentUser`) and the vendor installers write only under
the user's profile; check `baseline.elevated` and that no UAC prompt appeared.

## Questions the run has to answer

See "What remains for the Sandbox run" in `../REPORT.md`.
