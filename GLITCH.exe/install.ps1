<#
.SYNOPSIS
  Installs the GLITCH.exe cursors for the current user. No administrator rights needed.
.EXAMPLE
  .\install.ps1
.EXAMPLE
  .\install.ps1 -Preset unstable -Size 64 -Live -Startup
#>
param(
  [ValidateSet('subtle', 'corrupted', 'unstable', 'custom')] [string] $Preset = 'corrupted',
  [ValidateSet(0, 32, 48, 64, 96, 128)] [int] $Size = 0,   # 0 keeps the Windows pointer size
  [switch] $Static,                                        # .cur files without animation
  [switch] $Live,                                          # also build and start the live engine
  [switch] $Startup                                        # start the live engine when you sign in
)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot "cursors\$Preset"
if (-not (Test-Path -LiteralPath $source)) { throw "Preset '$Preset' is not built. Expected $source" }

$dest = Join-Path $env:LOCALAPPDATA 'GLITCH.exe'
$backup = Join-Path $dest 'backup.json'
$key = 'HKCU:\Control Panel\Cursors'
$roles = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'source\roles.json') | ConvertFrom-Json).roles | Where-Object { $_.reg }

# Stop a running engine first, so its files can be replaced.
$engine = Join-Path $dest 'engine\GlitchLive.exe'
if (Test-Path -LiteralPath $engine) { & $engine --stop; Start-Sleep -Milliseconds 700 }
New-Item -ItemType Directory -Force -Path $dest | Out-Null

# Remember the current scheme once. Reinstalling must not overwrite it with our own values.
if (-not (Test-Path -LiteralPath $backup)) {
  $k = Get-Item -LiteralPath $key
  $old = [ordered]@{ '(default)' = [string]$k.GetValue(''); 'Scheme Source' = $k.GetValue('Scheme Source'); CursorBaseSize = $k.GetValue('CursorBaseSize') }
  foreach ($r in $roles) { $old[$r.reg] = $k.GetValue($r.reg, $null, 'DoNotExpandEnvironmentNames') }
  $old | ConvertTo-Json | Set-Content -LiteralPath $backup -Encoding UTF8
}

$target = Join-Path $dest "cursors\$Preset"
New-Item -ItemType Directory -Force -Path (Join-Path $target 'static') | Out-Null
Copy-Item -Path (Join-Path $source '*.ani') -Destination $target -Force
Copy-Item -Path (Join-Path $source 'static\*.cur') -Destination (Join-Path $target 'static') -Force

$files = foreach ($r in $roles) {
  $f = if ($Static) { Join-Path $target "static\$($r.file).cur" } else { Join-Path $target "$($r.file).ani" }
  if (-not (Test-Path -LiteralPath $f)) { throw "Missing $f" }
  Set-ItemProperty -LiteralPath $key -Name $r.reg -Value $f -Type ExpandString
  $f
}
$name = 'GLITCH.exe ' + (Get-Culture).TextInfo.ToTitleCase($Preset)
if ($Static) { $name += ' Static' }
if (-not (Test-Path -LiteralPath "$key\Schemes")) { New-Item -Path "$key\Schemes" | Out-Null }
Set-ItemProperty -LiteralPath "$key\Schemes" -Name $name -Value ($files -join ',') -Type ExpandString
Set-Item -LiteralPath $key -Value $name
Set-ItemProperty -LiteralPath $key -Name 'Scheme Source' -Value 1 -Type DWord

Add-Type -Namespace Glitch -Name User32 -MemberDefinition '[DllImport("user32.dll", SetLastError = true)] public static extern bool SystemParametersInfo(uint action, uint p, IntPtr v, uint ini);'
if ($Size) {
  Set-ItemProperty -LiteralPath $key -Name CursorBaseSize -Value $Size -Type DWord
  [void][Glitch.User32]::SystemParametersInfo(0x2029, 0, [IntPtr]$Size, 1)     # what the Settings size slider uses
}
[void][Glitch.User32]::SystemParametersInfo(0x0057, 0, [IntPtr]::Zero, 3)       # reload cursors
Write-Host "Installed '$name'. It is also listed under Mouse Properties > Pointers."

if ($Live -or $Startup) {
  & (Join-Path $PSScriptRoot 'engine\build.cmd')
  if ($LASTEXITCODE) { throw 'The live engine could not be built. The cursors above are installed and work without it.' }
  Copy-Item -Path (Join-Path $PSScriptRoot 'engine') -Destination $dest -Recurse -Force
  $config = Join-Path $dest 'engine\glitch.config.json'; $mine = Join-Path $PSScriptRoot 'glitch.config.json'
  if (Test-Path -LiteralPath $mine) { Copy-Item -LiteralPath $mine -Destination $config -Force }
  elseif (-not (Test-Path -LiteralPath $config) -or $PSBoundParameters.Keys -match '^(Preset|Size|Static)$') {
    # Options given on the command line replace what the tray menu saved earlier.
    $current = (Get-Item -LiteralPath $key).GetValue('CursorBaseSize')
    $s = if ($Size) { $Size } elseif ($current) { [int]$current } else { 32 }
    "{ ""preset"": ""$Preset"", ""size"": $s, ""staticMode"": $($Static.ToString().ToLower()) }" | Set-Content -LiteralPath $config -Encoding ASCII
  }
  if ($Startup) { Set-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'GLITCH.exe' -Value "`"$engine`"" }
  Start-Process -FilePath $engine
  Write-Host 'Live engine started. Right-click its tray icon for settings or to quit.'
}
