# Run after rendering. Count logical bytes once per shipped file, excluding build caches.
param([string]$Scratch = 'C:\sb-video')
$ErrorActionPreference = 'Stop'
$src = "$Scratch\src"
function Measure-TreeBytes($p) {
  (Get-ChildItem -LiteralPath $p -Recurse -File -Force | Measure-Object Length -Sum).Sum
}
function ConvertTo-MiB($bytes) { [math]::Round($bytes / 1MB, 2) }
$r = "$src\r\node_modules"
$bin = (Get-ChildItem "$r\@remotion" -Directory -Filter 'compositor-win32*' | Select-Object -First 1).FullName
$ff = (Get-ChildItem "$bin\*" -File -Include '*.dll','ffmpeg.exe' | Measure-Object Length -Sum).Sum
$node = (Get-Item (Get-Command node).Source).Length
$player = (Get-Item "$src\h\player.html").Length
$cache = if (Test-Path "$r\.cache") { Measure-TreeBytes "$r\.cache" } else { 0 }
$modules = (Measure-TreeBytes $r) - $cache
$venv = Measure-TreeBytes "$src\k\.venv"
$python = Measure-TreeBytes "$Scratch\uv\python"
$voices = powershell.exe -NoProfile -Command 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices().VoiceInfo.Name'
[ordered]@{
  measured_at = (Get-Date).ToString('o')
  unit = 'MiB unless specified'
  voices = @($voices)
  node_exe = ConvertTo-MiB $node
  ffmpeg_with_all_sibling_dlls = ConvertTo-MiB $ff
  h = [ordered]@{
    player_bytes = $player
    harness_only_playwright = ConvertTo-MiB (Measure-TreeBytes "$src\h\node_modules")
    export_with_host_webview = ConvertTo-MiB ($player + $ff)
    export_with_node_playwright = ConvertTo-MiB ($player + $ff + $node + (Measure-TreeBytes "$src\h\node_modules"))
  }
  r = [ordered]@{
    modules_including_browser_and_compositor = ConvertTo-MiB $modules
    chrome = ConvertTo-MiB (Measure-TreeBytes "$r\.remotion")
    compositor = ConvertTo-MiB (Measure-TreeBytes $bin)
    excluded_build_cache = ConvertTo-MiB $cache
    total = ConvertTo-MiB ($modules + $node)
  }
  k = [ordered]@{
    venv_after_render = ConvertTo-MiB $venv
    managed_python = ConvertTo-MiB $python
    latex_on_path = [bool](Get-Command latex -ErrorAction SilentlyContinue)
    total_with_node_mixer = ConvertTo-MiB ($venv + $python + $ff + $node)
    total_with_native_host = ConvertTo-MiB ($venv + $python + $ff)
  }
} | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$PSScriptRoot\..\results\install-sizes.json"

