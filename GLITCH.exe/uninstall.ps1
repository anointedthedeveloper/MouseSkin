<# .SYNOPSIS Restores the cursors you had before install.ps1 and removes GLITCH.exe for the current user. #>
$ErrorActionPreference = 'Stop'
$dest = Join-Path $env:LOCALAPPDATA 'GLITCH.exe'
$backup = Join-Path $dest 'backup.json'
$key = 'HKCU:\Control Panel\Cursors'

$engine = Join-Path $dest 'engine\GlitchLive.exe'
if (Test-Path -LiteralPath $engine) { & $engine --stop; Start-Sleep -Milliseconds 700 }
Remove-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'GLITCH.exe' -ErrorAction SilentlyContinue

Add-Type -Namespace Glitch -Name User32 -MemberDefinition '[DllImport("user32.dll", SetLastError = true)] public static extern bool SystemParametersInfo(uint action, uint p, IntPtr v, uint ini);'
if (Test-Path -LiteralPath $backup) {
  $old = Get-Content -Raw -LiteralPath $backup | ConvertFrom-Json
  foreach ($p in $old.PSObject.Properties) {
    if ($p.Name -eq '(default)') { Set-Item -LiteralPath $key -Value ([string]$p.Value) }
    elseif ($null -eq $p.Value) { Remove-ItemProperty -LiteralPath $key -Name $p.Name -ErrorAction SilentlyContinue }
    elseif ($p.Name -in 'Scheme Source', 'CursorBaseSize') { Set-ItemProperty -LiteralPath $key -Name $p.Name -Value ([int]$p.Value) -Type DWord }
    else { Set-ItemProperty -LiteralPath $key -Name $p.Name -Value $p.Value -Type ExpandString }
  }
  $size = if ($old.CursorBaseSize) { [int]$old.CursorBaseSize } else { 32 }
  [void][Glitch.User32]::SystemParametersInfo(0x2029, 0, [IntPtr]$size, 1)
} else { Write-Warning 'No backup found. Pick another scheme under Mouse Properties > Pointers.' }

if (Test-Path -LiteralPath "$key\Schemes") {
  (Get-Item -LiteralPath "$key\Schemes").Property | Where-Object { $_ -like 'GLITCH.exe *' } | ForEach-Object { Remove-ItemProperty -LiteralPath "$key\Schemes" -Name $_ }
}
[void][Glitch.User32]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 3)
if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
Write-Host 'Previous cursors restored.'
