# UNC paths break npm and Python tooling, so everything runs from a Windows-local mirror.
#   setup/sync.ps1         copy sources + cached model outputs  repo -> C:\sb-video\src
#   setup/sync.ps1 -Pull   verify and collect results.json, stills/ and samples/  C:\sb-video\src -> repo
param([string]$Scratch = 'C:\sb-video', [switch]$Pull)
$repo = Split-Path -Parent $PSScriptRoot
$mirror = "$Scratch\src"
function Mirror($from, $to, $extra) {
  robocopy $from $to /E /NFL /NDL /NJH /NJS /NP @extra | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy $from -> $to failed ($LASTEXITCODE)" }
}
if (-not $Pull) {
  Mirror $repo $mirror @('/XD', 'node_modules', '.venv', 'work', 'renders', 'stills', 'samples', 'results', '.git', '/XF', 'results.json', 'results-tables.md')
  "synced $repo -> $mirror"
} else {
  node "$repo\setup\collect.mjs" $Scratch
  if ($LASTEXITCODE -ne 0) { throw 'Sample verification failed' }
}
exit 0
