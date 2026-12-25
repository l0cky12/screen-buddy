# Local text-to-speech with Windows SAPI (System.Speech). No network, no cloud.
# Input: a JSON array of strings. Output: <OutDir>\line00.wav, line01.wav, ...
param(
  [Parameter(Mandatory)][string]$Json,
  [Parameter(Mandatory)][string]$OutDir,
  [string]$Voice = 'Microsoft Zira Desktop',
  [int]$Rate = 1
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$parsed = Get-Content -Raw -Encoding UTF8 $Json | ConvertFrom-Json
$lines = @($parsed | ForEach-Object { $_ })   # Windows PowerShell 5.1 does not unroll a top-level JSON array
New-Item -ItemType Directory -Force $OutDir | Out-Null
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $s.SelectVoice($Voice) } catch { }
$s.Rate = $Rate
for ($i = 0; $i -lt $lines.Count; $i++) {
  $path = Join-Path $OutDir ('line{0:D2}.wav' -f $i)
  $s.SetOutputToWaveFile($path)
  $s.Speak([string]$lines[$i])
  $s.SetOutputToNull()
}
$s.Dispose()

