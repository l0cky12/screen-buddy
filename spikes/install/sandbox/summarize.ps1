<#
  Turns timeline.log (from run-in-sandbox.ps1) into a table of step durations.
    spikes\install\sandbox\summarize.ps1 [-Timeline C:\sb-spike\sandbox\out\timeline.log]
  Time is measured from `installer.started`, i.e. from the moment the installer window opens.
#>
param([string]$Timeline = 'C:\sb-spike\sandbox\out\timeline.log')

$rows = Get-Content $Timeline | ForEach-Object {
  if ($_ -match '^(?<t>\d{4}-\d\d-\d\dT[\d:.]+Z) (?<step>\S+) ?(?<detail>.*)$') {
    [pscustomobject]@{ At = [DateTime]::Parse($Matches.t, $null, 'RoundtripKind'); Step = $Matches.step; Detail = $Matches.detail }
  }
}
$start = ($rows | Where-Object Step -eq 'installer.started' | Select-Object -First 1).At
if (-not $start) { throw 'installer.started is missing from the timeline.' }
$previous = $start
$rows | Where-Object { $_.At -ge $start } | ForEach-Object {
  [pscustomobject]@{
    'Since start (s)' = '{0,7:n1}' -f ($_.At - $start).TotalSeconds
    'Step took (s)'   = '{0,7:n1}' -f ($_.At - $previous).TotalSeconds
    Step              = $_.Step
    Detail            = if ($_.Detail.Length -gt 90) { $_.Detail.Substring(0, 90) + '...' } else { $_.Detail }
  }
  $previous = $_.At
} | Format-Table -AutoSize
