<#
  Builds the Windows app from a WSL checkout.

  Cargo and the Tauri bundler are slow over the \\wsl.localhost share, and Windows Node cannot
  follow the workspace symlinks that `npm install` made inside WSL. So this script:
    1. expects the frontend to be built already, in WSL:  npm run build -w @screen-buddy/desktop
    2. mirrors only what Tauri needs (src-tauri, dist, package.json, notices.txt) to C:\sb-spike\build
    3. runs cargo or the Tauri bundler there, with its target folder in C:\sb-spike\target

  Usage (PowerShell, any folder):
    spikes\install\build-windows.ps1 -Task test        # cargo test for the native host
    spikes\install\build-windows.ps1 -Task installer   # NSIS installer, release build
#>
param([ValidateSet('test', 'installer', 'check')] [string]$Task = 'test')

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).ProviderPath
$mirror = 'C:\sb-spike\build'
$env:CARGO_TARGET_DIR = 'C:\sb-spike\target'
$tauriCli = 'C:\sb-spike\tauri-cli'

function Sync-Folder($from, $to, $exclude = @()) {
  robocopy $from $to /MIR /XD @exclude /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy $from failed ($LASTEXITCODE)" }
}

Sync-Folder "$repo\apps\desktop\src-tauri" "$mirror\apps\desktop\src-tauri" @('target', 'gen')
New-Item -ItemType Directory -Force "$mirror\apps\web\public" | Out-Null
Copy-Item "$repo\apps\web\public\notices.txt" "$mirror\apps\web\public\notices.txt" -Force
# tauri.conf.json reads the app version from ../package.json.
Copy-Item "$repo\apps\desktop\package.json" "$mirror\apps\desktop\package.json" -Force

Push-Location "$mirror\apps\desktop\src-tauri"
try {
  switch ($Task) {
    'check' { cargo check --locked --all-targets }
    'test' { cargo test --locked }
    'installer' {
      if (-not (Test-Path "$repo\apps\desktop\dist\index.html")) { throw 'Build the frontend in WSL first.' }
      Sync-Folder "$repo\apps\desktop\dist" "$mirror\apps\desktop\dist"
      if (-not (Test-Path "$tauriCli\node_modules\.bin\tauri.cmd")) {
        New-Item -ItemType Directory -Force $tauriCli | Out-Null
        Push-Location $tauriCli
        npm install --no-audit --no-fund @tauri-apps/cli@2.13.1
        Pop-Location
      }
      $started = Get-Date
      # The frontend is already built, so the bundler's own `beforeBuildCommand` is switched off.
      & "$tauriCli\node_modules\.bin\tauri.cmd" build --ci --bundles nsis --config '{\"build\":{\"beforeBuildCommand\":\"\"}}' -- --locked
      if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
      "build took {0:n0} s" -f ((Get-Date) - $started).TotalSeconds
      Get-ChildItem "$env:CARGO_TARGET_DIR\release\bundle\nsis\*.exe" | Select-Object Name, Length, LastWriteTime
    }
  }
} finally {
  Pop-Location
}
