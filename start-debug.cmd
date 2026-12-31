@echo off
title Marknotes startup log
echo Launching Marknotes with a persistent console...
powershell.exe -NoLogo -NoExit -ExecutionPolicy Bypass -Command "Set-Location -LiteralPath '%~dp0'; Write-Host '=== Marknotes startup ==='; Write-Host 'This window stays open so you can copy the full error.'; npm.cmd start 2>&1 | Tee-Object -FilePath \"$env:TEMP\marknotes-startup.log\"; Write-Host ''; Write-Host '=== Marknotes exited. Copy the output above and send it back. ==='"
