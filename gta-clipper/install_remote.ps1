# Rejestruje zadanie "GTA clipper zdalne sterowanie": `clipper remote` przy logowaniu, w ukrytym oknie,
# z restartem po awarii. Mozna uruchamiac wielokrotnie. Usuniecie: .\install_remote.ps1 -Uninstall
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$TaskName = 'GTA clipper zdalne sterowanie'

if ($Uninstall) {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "Usunieto zadanie '$TaskName'."
    } else {
        Write-Host "Zadanie '$TaskName' nie istnieje."
    }
    return
}

$Root = $PSScriptRoot
$Python = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $Python)) { throw "Brak $Python. Najpierw przygotuj .venv (setup_windows.ps1)." }

# powershell trzyma ukryta konsole; python.exe dziedziczy ja, dzieki czemu CTRL_BREAK ("stop") dziala.
$Cmd = "Set-Location -LiteralPath '$Root'; & '$Python' -m clipper.cli remote"
$Action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$Cmd`"" `
    -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$Settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -MultipleInstances IgnoreNew
$Principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings `
    -Principal $Principal -Description 'Nasluchuje komend start/stop/status z ntfy (clipper remote).' -Force | Out-Null
Write-Host "Zarejestrowano '$TaskName'. Ruszy przy nastepnym logowaniu; teraz: Start-ScheduledTask -TaskName '$TaskName'"
