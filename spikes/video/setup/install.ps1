# Install one pipeline's environment into the scratch mirror and record time + size.
# Everything lands under $Scratch (npm cache, uv cache, uv-managed Python, venv), so deleting $Scratch removes it all.
#   powershell -File setup/install.ps1 -Which r|k|h
param([Parameter(Mandatory)][ValidateSet('h','r','k')][string]$Which, [string]$Scratch = 'C:\sb-video')
$ErrorActionPreference = 'Continue'
function Get-DirMB($p) {
  if (-not (Test-Path $p)) { return 0 }
  $s = (Get-ChildItem $p -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
  [math]::Round($s / 1MB, 1)
}
$env:npm_config_cache = "$Scratch\npm-cache"
$env:UV_CACHE_DIR = "$Scratch\uv\cache"
$env:UV_PYTHON_INSTALL_DIR = "$Scratch\uv\python"
$env:UV_PYTHON_PREFERENCE = 'only-managed'   # ignore the machine's Python, like a fresh student PC
$dir = "$Scratch\src\$Which"
$steps = @(); $sizes = [ordered]@{}
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew(); & $body; $sw.Stop()
  $script:steps += [ordered]@{ step = $name; seconds = [math]::Round($sw.Elapsed.TotalSeconds, 1) }
  Write-Host ("{0}: {1:N1}s" -f $name, $sw.Elapsed.TotalSeconds)
}
switch ($Which) {
  'h' { Step 'npm install (harness only)' { Push-Location $dir; npm install --no-audit --no-fund 2>&1 | Out-Host; if ($LASTEXITCODE -ne 0) { throw "npm install failed" }; Pop-Location }
        $sizes['node_modules_mb'] = Get-DirMB "$dir\node_modules" }
  'r' { Step 'npm install' { Push-Location $dir; npm install --no-audit --no-fund 2>&1 | Out-Host; if ($LASTEXITCODE -ne 0) { throw "npm install failed" }; Pop-Location }
        Step 'remotion browser ensure (Chrome Headless Shell)' { Push-Location $dir; node -e "import('@remotion/renderer').then(m=>m.ensureBrowser()).then(()=>console.log('browser ready'))" 2>&1 | Out-Host; Pop-Location }
        $sizes['node_modules_total_mb'] = Get-DirMB "$dir\node_modules"
        $sizes['chrome_headless_shell_mb'] = Get-DirMB "$dir\node_modules\.remotion"
        $sizes['node_modules_without_browser_mb'] = [math]::Round($sizes['node_modules_total_mb'] - $sizes['chrome_headless_shell_mb'], 1)
        $sizes['compositor_mb (ffmpeg+ffprobe+renderer)'] = Get-DirMB (Get-ChildItem "$dir\node_modules\@remotion" -Directory -Filter 'compositor-win32*' | Select-Object -First 1).FullName
        $sizes['node_exe_mb (sidecar runtime a student lacks)'] = [math]::Round((Get-Item (Get-Command node).Source).Length / 1MB, 1)
        $sizes['npm_cache_mb'] = Get-DirMB "$Scratch\npm-cache" }
  'k' { Step 'uv venv (downloads managed Python 3.12)' { Push-Location $dir; uv venv --python 3.12 .venv 2>&1 | Out-Host; Pop-Location }
        Step 'uv pip install manim' { Push-Location $dir; uv pip install --python .venv\Scripts\python.exe manim==0.22.1 2>&1 | Out-Host; Pop-Location }
        $sizes['venv_mb'] = Get-DirMB "$dir\.venv"
        $sizes['uv_managed_python_mb'] = Get-DirMB "$Scratch\uv\python"
        $sizes['uv_cache_mb'] = Get-DirMB "$Scratch\uv\cache" }
}
$rec = [ordered]@{ pipeline = $Which; installed_at = (Get-Date).ToString('o'); steps = $steps; sizes_mb = $sizes }
$out = "$Scratch\src\results\setup-$Which.json"
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
$rec | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $out
$rec | ConvertTo-Json -Depth 5
