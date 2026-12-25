<#
  Turns timeline.log (from run-in-sandbox.ps1) and clicks.log (from count-clicks.ps1) into a table:
  for each step, the seconds since the installer opened, the seconds the step took, and the clicks
  made during it. Then the total clicks per program, and the time from installer to first answer.

    scripts\install\sandbox\summarize.ps1 [-Out C:\sb-sandbox\out]
#>
param([string]$Out = 'C:\sb-sandbox\out')

function Read-Log($path) {
  if (-not (Test-Path $path)) { return @() }
  Get-Content $path | ForEach-Object {
    if ($_ -match '^(?<t>\d{4}-\d\d-\d\dT[\d:.]+Z) (?<step>\S+) ?(?<detail>.*)$') {
      [pscustomobject]@{ At = [DateTime]::Parse($Matches.t, $null, 'RoundtripKind'); Step = $Matches.step; Detail = $Matches.detail }
    }
  }
}

$rows = @(Read-Log (Join-Path $Out 'timeline.log'))
$clicks = @(Read-Log (Join-Path $Out 'clicks.log') | Where-Object Step -eq 'click')
$start = ($rows | Where-Object Step -eq 'installer.started' | Select-Object -First 1).At
if (-not $start) { throw 'installer.started is missing from the timeline.' }

$previous = $start
$rows | Where-Object { $_.At -ge $start } | ForEach-Object {
  $row = $_
  $during = @($clicks | Where-Object { $_.At -gt $previous -and $_.At -le $row.At })
  [pscustomobject]@{
    'Since start (s)' = '{0,7:n1}' -f ($row.At - $start).TotalSeconds
    'Step took (s)'   = '{0,7:n1}' -f ($row.At - $previous).TotalSeconds
    Clicks            = $during.Count
    Step              = $row.Step
    Detail            = if ($row.Detail.Length -gt 80) { $row.Detail.Substring(0, 80) + '...' } else { $row.Detail }
  }
  $previous = $row.At
} | Format-Table -AutoSize

$counted = @($clicks | Where-Object { $_.At -ge $start })
"Clicks from the installer opening to the end: $($counted.Count)"
$counted | Group-Object { ($_.Detail -split ' ')[1] } | Sort-Object Count -Descending |
  Select-Object @{ n = 'Program'; e = { $_.Name } }, Count | Format-Table -AutoSize
$answer = $rows | Where-Object { $_.Step -eq 'app' -and $_.Detail -like 'first answer shown*' } | Select-Object -First 1
if ($answer) { 'Installer opened to first answer: {0:n0} s' -f ($answer.At - $start).TotalSeconds }
else { 'No first answer in the timeline.' }
