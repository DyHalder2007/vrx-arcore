@echo off
title VR-X Laptop Hand Tracking Server
cd /d "%~dp0"
echo ============================================================
echo   VR-X Laptop Offloaded Hand Tracking Server (0%% Phone AI)
echo ============================================================
echo   Mode: Phone Camera Offload (default - no extra hardware)
echo   Tip:  To use a clip-on USB webcam instead, run:
echo         python hand_server.py --webcam 0
echo ============================================================
echo.
python hand_server.py
pause
