@echo off
title VR-X Wireless Firewall Setup
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting Administrator permission to add Windows Firewall rules for VR-X...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo ======================================================
echo   VR-X / NeoView - Wireless Windows Firewall Setup
echo ======================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$rules = @(" ^
  "  @{ Name = 'VR-X HTTPS (8443)'; Proto = 'TCP'; Port = 8443 }," ^
  "  @{ Name = 'VR-X HTTP (8080)'; Proto = 'TCP'; Port = 8080 }," ^
  "  @{ Name = 'VR-X ESP32 UDP (5005)'; Proto = 'UDP'; Port = 5005 }," ^
  "  @{ Name = 'VR-X Hand Offload UDP (5006)'; Proto = 'UDP'; Port = 5006 }" ^
  ");" ^
  "foreach ($r in $rules) {" ^
  "  Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue;" ^
  "  New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Protocol $r.Proto -LocalPort $r.Port -Action Allow -Profile Private,Public | Out-Null;" ^
  "  Write-Host ('  [OK] Allowed ' + $r.Name + ' (' + $r.Proto + ' ' + $r.Port + ' on Private & Public)');" ^
  "}"

echo.
echo Done! Your phone and ESP32 can now connect wirelessly over Wi-Fi or Windows Mobile Hotspot.
echo Open http://localhost:8080/desktop.html on this laptop and scan the Wireless QR code with your phone.
echo.
pause
