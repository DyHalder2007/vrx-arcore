@echo off
setlocal
cd /d "%~dp0"

if not exist "movies3d" mkdir "movies3d"
if not exist "tools" mkdir "tools"

echo ============================================================
echo   VR-X High-Quality AI 2D-to-3D Movie Converter [iw3]
echo   Preset: Full-SBS 1080p/eye ^| VDA_Metric_S ^| RTX NVENC
echo ============================================================
echo.

if exist "tools\nunif\iw3\__main__.py" goto :run

echo [1/2] First-time setup: cloning open-source nunif / iw3...
git clone --depth 1 https://github.com/nagadomi/nunif.git tools\nunif
if errorlevel 1 (
  echo.
  echo ERROR: git clone failed. Check your internet connection.
  pause
  exit /b 1
)

echo.
echo [2/2] Installing Python dependencies for iw3 - one-time setup...
python -m pip install --upgrade pip
python -m pip install -r tools\nunif\requirements-torch.txt
if errorlevel 1 (
  echo.
  echo ERROR: PyTorch install failed. Trying standard CPU/CUDA torch...
  python -m pip install torch torchvision torchaudio
)
python -m pip install -r tools\nunif\requirements.txt
python -m pip install -r tools\nunif\requirements-gui.txt
echo.
echo Setup complete!
echo.

:run
if "%~1"=="" goto :gui
goto :convert_loop

:gui
echo Launching iw3 GUI...
echo TIP: Just drag-and-drop any 2D movie file onto convert-2d-to-3d.bat
echo      to auto-convert in High-Quality Full-SBS 3D directly to movies3d\
echo.
cd /d "%~dp0tools\nunif"
python -m iw3.gui
if errorlevel 1 (
  echo.
  echo ERROR: iw3 GUI exited with an error. See the message above.
  pause
)
exit /b

:convert_loop
if "%~1"=="" goto :all_done
set "INFILE=%~1"
set "OUTNAME=%~n1_3D_Full_SBS.mp4"
echo ------------------------------------------------------------
echo Converting: "%INFILE%"
echo Output:     "%~dp0movies3d\%OUTNAME%"
echo Settings:   Full-SBS (max 3840x1080) ^| VDA_Metric_S ^| mlbw_l2s
echo             3D Strength 2.0 ^| Convergence 0.5 ^| NVENC H.264 CRF 18
echo ------------------------------------------------------------
echo.
cd /d "%~dp0tools\nunif"
python -m iw3 --gpu 0 --depth-model VDA_Metric_S --method mlbw_l2s --synthetic-view both --divergence 2.0 --convergence 0.5 --scene-detect --max-output-width 3840 --max-output-height 1080 --keep-aspect-ratio --video-format mp4 --video-codec h264_nvenc --preset p6 --crf 18 --pix-fmt yuv420p --colorspace bt709 --hwaccel cuda_hwdownload --yes -i "%INFILE%" -o "%~dp0movies3d\%OUTNAME%"
echo.
if errorlevel 1 (
  echo ERROR: Conversion failed for "%INFILE%". See the message above.
) else (
  echo Done! Saved to: %~dp0movies3d\%OUTNAME%
)
echo.
shift
goto :convert_loop

:all_done
echo ============================================================
echo   All conversions finished!
echo   Open VR-X Cinema on your headset to stream in 3D IMAX.
echo ============================================================
pause
exit /b
