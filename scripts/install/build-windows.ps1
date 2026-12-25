<#
  Builds and tests the Windows app. `npm run package:windows` calls this with -Task installer.

  From a Windows checkout (CI) it builds in place. From a WSL checkout (a \\wsl.localhost path) it
  cannot: Cargo and the Tauri bundler are slow over the share, and Windows Node cannot follow the
  workspace symlinks that `npm install` made inside WSL. Then this script
    1. expects the frontend to be built already, in WSL (`npm run package:windows` does that),
    2. mirrors only what Tauri needs (src-tauri, dist, package.json, notices.txt) to <Root>\build,
    3. runs cargo or the Tauri bundler there, with its target folder in <Root>\target.
  <Root> is C:\sb-build\<checkout folder name>, one per checkout, so two worktrees building at
  the same time never overwrite each other's mirror.

  Usage (PowerShell, any folder):
    scripts\install\build-windows.ps1 -Task test        # cargo test --locked
    scripts\install\build-windows.ps1 -Task lint        # cargo fmt --check and clippy -D warnings
    scripts\install\build-windows.ps1 -Task installer   # release build, NSIS installer
    scripts\install\build-windows.ps1 -Task installer -Bundles nsis,msi
#>
param(
  [ValidateSet('test', 'lint', 'check', 'installer')] [string]$Task = 'test',
  [string[]]$Bundles = @('nsis'),
  [string]$Root
)

$ErrorActionPreference = 'Stop'
# GetFullPath, not Resolve-Path: Resolve-Path leaves `..` in a \\wsl.localhost path.
$repo = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
$fromWsl = $repo.StartsWith('\\')
if ($fromWsl -and -not $Root -and (Split-Path $repo -Leaf) -notmatch '^\w[\w.-]*$') { throw "Unexpected checkout folder name in $repo" }

function Sync-Folder($from, $to, $exclude = @()) {
  robocopy $from $to /MIR /XD @exclude /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy $from failed ($LASTEXITCODE)" }
}

function Invoke-Checked([scriptblock]$Command, [string]$What) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$What failed ($LASTEXITCODE)" }
}

if ($fromWsl) {
  if (-not $Root) { $Root = Join-Path 'C:\sb-build' (Split-Path $repo -Leaf) }
  $tree = Join-Path $Root 'build'
  $env:CARGO_TARGET_DIR = Join-Path $Root 'target'
  Sync-Folder "$repo\apps\desktop\src-tauri" "$tree\apps\desktop\src-tauri" @('target', 'gen')
  New-Item -ItemType Directory -Force "$tree\apps\web\public" | Out-Null
  Copy-Item "$repo\apps\web\public\notices.txt" "$tree\apps\web\public\notices.txt" -Force
  # tauri.conf.json reads the app version from ../package.json.
  Copy-Item "$repo\apps\desktop\package.json" "$tree\apps\desktop\package.json" -Force
  # `generate_context!` embeds frontendDist (../dist) in every build, tests included.
  if (Test-Path "$repo\apps\desktop\dist\index.html") { Sync-Folder "$repo\apps\desktop\dist" "$tree\apps\desktop\dist" }
  elseif (-not (Test-Path "$tree\apps\desktop\dist\index.html")) {
    New-Item -ItemType Directory -Force "$tree\apps\desktop\dist" | Out-Null
    Set-Content "$tree\apps\desktop\dist\index.html" '<!doctype html><title>Screen Buddy</title>'
  }
  # Windows Node cannot use the WSL node_modules, so the Tauri CLI lives beside the mirror,
  # pinned to the version in apps/desktop/package.json.
  $cliVersion = (Get-Content "$repo\apps\desktop\package.json" -Raw | ConvertFrom-Json).devDependencies.'@tauri-apps/cli'
  $cliHome = Join-Path 'C:\sb-build' "tauri-cli-$cliVersion"
  $tauri = Join-Path $cliHome 'node_modules\.bin\tauri.cmd'
} else {
  $tree = $repo
  $tauri = Join-Path $repo 'node_modules\.bin\tauri.cmd'
  if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = "$repo\apps\desktop\src-tauri\target" }
}

Push-Location "$tree\apps\desktop\src-tauri"
try {
  switch ($Task) {
    'check' { Invoke-Checked { cargo check --locked --all-targets } 'cargo check' }
    'test' { Invoke-Checked { cargo test --locked } 'cargo test' }
    'lint' {
      Invoke-Checked { cargo fmt --check } 'cargo fmt --check'
      Invoke-Checked { cargo clippy --locked --all-targets -- -D warnings } 'cargo clippy'
    }
    'installer' {
      if (-not (Test-Path "$repo\apps\desktop\dist\index.html")) { throw 'Build the frontend first: npm run build:desktop' }
      if ($fromWsl) {
        if (-not (Test-Path $tauri)) {
          New-Item -ItemType Directory -Force $cliHome | Out-Null
          Push-Location $cliHome
          try { Invoke-Checked { npm install --no-audit --no-fund "@tauri-apps/cli@$cliVersion" } 'npm install @tauri-apps/cli' }
          finally { Pop-Location }
        }
      }
      $started = Get-Date
      # The frontend is already built, so the bundler's own `beforeBuildCommand` is switched off.
      Invoke-Checked {
        & $tauri build --ci --bundles ($Bundles -join ',') --config '{\"build\":{\"beforeBuildCommand\":\"\"}}' -- --locked
      } 'tauri build'
      "build took {0:n0} s" -f ((Get-Date) - $started).TotalSeconds
      Get-ChildItem "$env:CARGO_TARGET_DIR\release\bundle\*\*" -Include *.exe, *.msi |
        Select-Object FullName, @{ n = 'MiB'; e = { [math]::Round($_.Length / 1MB, 2) } }, LastWriteTime
    }
  }
} finally {
  Pop-Location
}
