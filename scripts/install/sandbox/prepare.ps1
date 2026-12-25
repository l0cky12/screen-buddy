<#
  Host side of the clean-machine run. Stages the installer and the in-Sandbox script where
  screen-buddy.wsb expects them, then (optionally) starts the Sandbox.

    scripts\install\sandbox\prepare.ps1 [-Installer <path to the NSIS .exe>] [-Start]

  Without -Installer it uses the newest NSIS installer that build-windows.ps1 made, in
  C:\sb-build\<checkout>\target or in the checkout's own apps\desktop\src-tauri\target.
#>
param(
  [string]$Installer,
  [string]$Root = 'C:\sb-sandbox',
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
if (-not $Installer) {
  $built = @('C:\sb-build\*\target\release\bundle\nsis\*-setup.exe', (Join-Path $PSScriptRoot '..\..\..\apps\desktop\src-tauri\target\release\bundle\nsis\*-setup.exe'))
  $Installer = Get-ChildItem $built -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $Installer -or -not (Test-Path $Installer)) { throw 'No installer found. Build it first (scripts\install\build-windows.ps1 -Task installer).' }

$in = Join-Path $Root 'in'
$out = Join-Path $Root 'out'
New-Item -ItemType Directory -Force $in, $out | Out-Null
Get-ChildItem $in | Remove-Item -Force -Recurse
Get-ChildItem $out | Remove-Item -Force -Recurse
Copy-Item $Installer (Join-Path $in 'ScreenBuddy-setup.exe')
Copy-Item (Join-Path $PSScriptRoot 'run-in-sandbox.ps1'), (Join-Path $PSScriptRoot 'count-clicks.ps1') $in
(Get-FileHash (Join-Path $in 'ScreenBuddy-setup.exe') -Algorithm SHA256).Hash | Set-Content (Join-Path $in 'installer.sha256')

# Get-WindowsOptionalFeature needs an administrator; the Sandbox program exists only once it is on.
$enabled = Test-Path (Join-Path $env:SystemRoot 'System32\WindowsSandbox.exe')
Write-Host "Staged $Installer ($([math]::Round((Get-Item $Installer).Length / 1MB, 1)) MB) in $in"
if (-not $enabled) {
  Write-Warning 'Windows Sandbox is not enabled on this machine. Enabling it needs an administrator and a reboot:'
  Write-Warning '  Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All'
  return
}
if ($Start) { Start-Process (Join-Path $PSScriptRoot 'screen-buddy.wsb') }
else { Write-Host "Ready. Double-click $PSScriptRoot\screen-buddy.wsb to start the Sandbox." }
