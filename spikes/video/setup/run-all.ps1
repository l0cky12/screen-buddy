# Render every cached output with all three pipelines, one after another (so they do not skew each other's timings),
# then build the report tables. Run from the scratch mirror after setup/sync.ps1 and setup/install.ps1.
#   powershell -File setup/run-all.ps1
param([string]$Scratch = 'C:\sb-video')
$ErrorActionPreference = 'Continue'
Set-Location "$Scratch\src"
[IO.File]::WriteAllText("$PWD\results.json", '{}')   # no BOM: Windows PowerShell 5.1 'Set-Content -Encoding UTF8' adds one and JSON.parse rejects it
node h\record-realtime.mjs --ids photosynthesis,mitosis,newton2,ww1,binary-search   # zero-install in-app variant (MediaRecorder); evidence for why render-h.mjs is the deterministic one
node h\render-h.mjs
node r\render-r.mjs
node k\render-k.mjs
node report.mjs
