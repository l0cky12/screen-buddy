<#
  Runs inside a clean Windows Sandbox (or on any Windows machine for a dry comparison).
  It does not click anything: the student's part (installer pages, wizard, browser sign-in) is
  done by a person. This script only
    - records what a clean machine looks like before the install,
    - starts the installer when asked and times it,
    - watches for the app, for each AI tool appearing, and for the wizard's own step log
      (<local app data>\com.screenbuddy.app\setup-log.txt), copying every line to the timeline,
    - keeps the timeline in the mapped folder so it survives the Sandbox closing.

  Parameters (defaults are for the Sandbox):
    -Installer   the NSIS installer
    -Out         folder for timeline.log and snapshot files
    -Silent      run the installer with /S instead of letting the person click through it
    -Launch      start the app after a silent install (the interactive installer offers a
                 "Run Screen Buddy" box instead)
    -AppData     where the app keeps its files (default: %LOCALAPPDATA%\com.screenbuddy.app)
    -NoMarkOfTheWeb  skip marking the installer as downloaded (no SmartScreen check)
#>
param(
  [string]$Installer = 'C:\SBIn\ScreenBuddy-setup.exe',
  [string]$Out = 'C:\SBOut',
  [switch]$Silent,
  [switch]$Launch,
  [string]$AppData = (Join-Path $env:LOCALAPPDATA 'com.screenbuddy.app'),
  [int]$GiveUpMinutes = 90,
  [switch]$NoMarkOfTheWeb
)

$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force $Out | Out-Null
$timeline = Join-Path $Out 'timeline.log'
$stamp = { [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ') }
function Log($step, $detail = '') { "$(& $stamp) $step $detail".TrimEnd() | Add-Content -Path $timeline -Encoding utf8 }

$tools = 'claude', 'codex', 'grok'
function Where-Tools { $tools | ForEach-Object { $c = Get-Command $_ -ErrorAction SilentlyContinue; "$_=" + $(if ($c) { $c.Source } else { 'missing' }) } }
function Machine-Path { [Environment]::GetEnvironmentVariable('Path', 'Machine') }
function User-Path { [Environment]::GetEnvironmentVariable('Path', 'User') }

Log 'sandbox.started' "user=$env:USERNAME"
$counter = Join-Path $PSScriptRoot 'count-clicks.ps1'
$clicks = if (Test-Path $counter) {
  Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $counter, '-Log', (Join-Path $Out 'clicks.log'))
}
Log 'clicks.counting' $(if ($clicks) { "pid $($clicks.Id), in clicks.log" } else { 'no (count-clicks.ps1 missing)' })
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Log 'baseline.elevated' "$admin (the Sandbox user is an administrator account; the installer itself must not need it)"
Log 'baseline.os' ((Get-CimInstance Win32_OperatingSystem).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).Version)
Log 'baseline.tools' ((Where-Tools) -join ' ')
$webview = Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue
Log 'baseline.webview2' $(if ($webview) { $webview.pv } else { 'missing (the installer will download it)' })
Log 'baseline.git' $(if (Get-Command git -ErrorAction SilentlyContinue) { 'present' } else { 'missing' })
Log 'baseline.node' $(if (Get-Command node -ErrorAction SilentlyContinue) { 'present' } else { 'missing' })
Log 'baseline.userpath' (User-Path)
Log 'installer.size' ("{0:n0} bytes" -f (Get-Item $Installer).Length)

# The installer from the person's point of view: copied to Downloads, then started.
$downloads = Join-Path $env:USERPROFILE 'Downloads'
New-Item -ItemType Directory -Force $downloads | Out-Null
$local = Join-Path $downloads 'ScreenBuddy-setup.exe'
Copy-Item $Installer $local -Force
Log 'installer.copied' $local
if (-not $NoMarkOfTheWeb) {
  # The mark a browser puts on a download. It is what makes SmartScreen check the installer, so
  # the run counts the clicks a student really makes ("More info", then "Run anyway" while unsigned).
  Set-Content -Path $local -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"
  Log 'installer.motw' 'ZoneId=3 (from the internet), as a browser download'
}

if ($Silent) {
  Log 'installer.started' 'silent (/S)'
  $p = Start-Process $local -ArgumentList '/S' -PassThru -Wait
  Log 'installer.finished' "exit=$($p.ExitCode)"
} else {
  Log 'installer.ready' 'waiting for a person to double-click ScreenBuddy-setup.exe in Downloads'
  # Opening it ourselves keeps the timeline honest: the clock starts when the window appears.
  $p = Start-Process $local -PassThru
  Log 'installer.started' 'interactive'
  $p.WaitForExit()
  Log 'installer.finished' "exit=$($p.ExitCode)"
}
Log 'after-install.userpath' (User-Path)
Log 'after-install.files' ((Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Screen Buddy') -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name) -join ',')

if ($Silent -and $Launch) {
  $exe = Join-Path $env:LOCALAPPDATA 'Screen Buddy\screen-buddy.exe'
  Start-Process $exe
  Log 'app.launched' $exe
}

# Watch until the wizard is finished (or the person gives up).
$logFile = Join-Path $AppData 'setup-log.txt'
$marker = Join-Path $AppData 'setup-complete.txt'
$seen = 0
$seenTools = @{}
$appSeen = $false
$deadline = (Get-Date).AddMinutes($GiveUpMinutes)
while ((Get-Date) -lt $deadline) {
  if (-not $appSeen -and (Get-Process screen-buddy -ErrorAction SilentlyContinue)) { $appSeen = $true; Log 'app.running' }
  foreach ($t in $tools) {
    $cmd = Get-Command $t -ErrorAction SilentlyContinue
    # A fresh process does not see PATH changes, so also look where each vendor installs.
    $known = @{
      claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
      codex  = Join-Path $env:LOCALAPPDATA 'Programs\OpenAI\Codex\bin\codex.exe'
      grok   = Join-Path $env:USERPROFILE '.grok\bin\grok.exe'
    }[$t]
    if (-not $seenTools[$t] -and (($cmd) -or (Test-Path $known))) {
      $seenTools[$t] = $true
      Log "tool.appeared" "$t at $(if ($cmd) { $cmd.Source } else { $known })"
    }
  }
  if (Test-Path $logFile) {
    $lines = Get-Content $logFile
    if ($lines.Count -gt $seen) {
      # The app writes "<utc time> <what happened>"; the timeline wants "<utc time> app <what>".
      $lines[$seen..($lines.Count - 1)] | ForEach-Object { Add-Content $timeline ($_ -replace '^(\S+) ', '$1 app ') -Encoding utf8 }
      $seen = $lines.Count
    }
  }
  if (Test-Path $marker) { Log 'wizard.completed' (Get-Content $marker -Raw).Trim(); break }
  Start-Sleep -Milliseconds 500
}
Log 'after-wizard.userpath' (User-Path)
Log 'after-wizard.tools' ((Where-Tools) -join ' ')
if ($clicks) { Stop-Process -Id $clicks.Id -ErrorAction SilentlyContinue }
Log 'done'
