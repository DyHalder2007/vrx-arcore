@echo off
setlocal
cd /d "%~dp0"

if not exist "movies3d" mkdir "movies3d"
if not exist "tools" mkdir "tools"

echo ============================================================
echo   VR-X Free Open-Source AI 2D-to-3D Movie Converter (iw3)
echo ============================================================
echo.

if not exist "tools\nunif\iw3\__main__.py" (
  echo [1/2] First-time setup: cloning open-source nunif / iw3...
  git clone --depth 1 https://github.com/nagadomi/nunif.git tools\nunif
  if errorlevel 1 (
    echo Failed to clone nunif. Check your internet connection.
    pause
    exit /b 1
  )
  echo.
  echo [2/2] Installing Python dependencies for iw3 (one-time)...
  python -m pip install --upgrade pip
  python -m pip install -r tools\nunif\requirements-torch.txt
  python -m pip install -r tools\nunif\requirements.txt
  python -m pip install -r tools\nunif\requirements-gui.txt
  echo.
  echo Setup complete!
)

if "%~1"=="" (
  echo Launching iw3 GUI...
  echo TIP: Set Output Folder to:  %CD%\movies3d
  echo      Set 3D Format to:      Half-SBS  ^(VR-X Cinema auto-detects 3D SBS!^)
  echo      Depth Model:           Any_V2_S  ^(fast^) or Any_V2_B ^(sharper^)
  echo.
  cd tools\nunif
  python -m iw3.gui
) else (
  set "INFILE=%~1"
  set "OUTNAME=%~n1_3D_SBS.mp4"
  echo Converting "%INFILE%" -> "movies3d\%OUTNAME%" (Half-SBS 3D)...
  cd tools\nunif
  python -m iw3 --method row_flow_v3_sym --depth-model Any_V2_S --video-format mp4 --sbs-format half -i "%INFILE%" -o "%~dp0movies3d\%OUTNAME%"
  echo.
  echo Done! Saved to: %~dp0movies3d\%OUTNAME%
  echo Open VR-X Cinema on your headset to stream it in 3D IMAX!
  pause
)
