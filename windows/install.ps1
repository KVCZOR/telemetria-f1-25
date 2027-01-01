param([switch]$FirewallOnly)
# Jednorazowa instalacja: Node.js (jesli brak), reguly zapory (tylko siec lokalna) i skrot "Telemetry" na pulpicie.
$ErrorActionPreference = 'Stop'

function Test-Admin {
  ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Add-FirewallRules {
  $rules = @(
    @('F1 Telemetry WWW (TCP 8080)', 'TCP', 8080),
    @('F1 Telemetry gra (UDP 20777)', 'UDP', 20777)
  )
  foreach ($r in $rules) {
    Remove-NetFirewallRule -DisplayName $r[0] -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName $r[0] -Direction Inbound -Action Allow -Protocol $r[1] -LocalPort $r[2] -RemoteAddress LocalSubnet -Profile Any | Out-Null
  }
}

# --- tryb pomocniczy: uruchomiony jako administrator tylko po to, by dodac reguly zapory
if ($FirewallOnly) {
  Add-FirewallRules
  exit 0
}

Write-Host ''
Write-Host ' F1 Telemetria - instalacja' -ForegroundColor Cyan
Write-Host ''

# 1) Node.js
$nodeOk = [bool](Get-Command node -ErrorAction SilentlyContinue) -or (Test-Path "$env:ProgramFiles\nodejs\node.exe")
if (-not $nodeOk) {
  Write-Host ' Nie znaleziono Node.js, instaluje (winget)...'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    $nodeOk = Test-Path "$env:ProgramFiles\nodejs\node.exe"
  }
  if (-not $nodeOk) {
    Write-Host ' Nie udalo sie zainstalowac automatycznie.' -ForegroundColor Yellow
    Write-Host ' Pobierz Node.js (wersja LTS) ze strony https://nodejs.org , zainstaluj i uruchom Zainstaluj.bat ponownie.'
    Start-Process 'https://nodejs.org'
    exit 1
  }
}
Write-Host ' [OK] Node.js'

# 2) Zapora Windows: tylko siec lokalna, dowolny profil sieci (Prywatna/Publiczna)
try {
  if (Test-Admin) {
    Add-FirewallRules
  } else {
    Write-Host ' Zaraz pojawi sie pytanie o uprawnienia administratora (reguly zapory)...'
    Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-FirewallOnly'
  }
  $present = @(Get-NetFirewallRule -DisplayName 'F1 Telemetry*' -ErrorAction SilentlyContinue).Count
  if ($present -ge 2) { Write-Host ' [OK] Zapora (porty 8080 TCP i 20777 UDP, tylko siec lokalna)' }
  else { Write-Host ' [!] Nie dodano regul zapory (odmowa uprawnien?). iPad moze nie moc sie polaczyc.' -ForegroundColor Yellow }
} catch {
  Write-Host " [!] Zapora: $($_.Exception.Message)" -ForegroundColor Yellow
}

# 3) Skrot na pulpicie
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop 'Telemetry.lnk'
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = Join-Path $PSScriptRoot 'Telemetry.bat'
$lnk.WorkingDirectory = Split-Path -Parent $PSScriptRoot
$lnk.IconLocation = (Join-Path $PSScriptRoot 'telemetry.ico') + ',0'
$lnk.WindowStyle = 1
$lnk.Description = 'F1 25 - ekran telemetrii'
$lnk.Save()
Write-Host " [OK] Skrot 'Telemetry' na pulpicie"

Write-Host ''
Write-Host ' Gotowe. Przed grq klikasz ikone Telemetry na pulpicie i tyle.' -ForegroundColor Green
Write-Host ' (Folder z programem nie moze byc potem przenoszony. Jesli przeniesiesz, uruchom Zainstaluj.bat ponownie.)'
