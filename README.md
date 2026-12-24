# VR-X ARCore Edition — 6-DOF Mixed-Reality Spatial OS for Android

A heavily upgraded **6-DOF mixed-reality spatial OS** that turns an everyday Android phone and a 45 mm biconvex lens VR box into an Apple Vision Pro–style headset—featuring **native Android ARCore 6-DOF head tracking**, **native MediaPipe two-hand tracking**, **5 GHz wireless PC screen streaming**, **true hardware camera toggle**, **floating room-pinned windows**, and an optional **ESP32 + MPU6050 laser controller**.

> Built on top of [SJbuilds04/VR-X](https://github.com/SJbuilds04/VR-X) with major native Android, 6-DOF, hand-tracking, wireless, UI, and 60 FPS performance upgrades.

---

## Screenshots

<!-- Screenshots coming soon! Drop images into docs/images/ and link them below -->
*Screenshots and demo clips coming soon.*

---

## What's New (Improvements Over Original VR-X)

| Area | Original VR-X | VR-X ARCore Edition (This Repo) |
|---|---|---|
| **Head Tracking** | Browser 3-DOF gyro only (rotation only; windows couldn't be walked/leaned around) | **Native Android ARCore 6-DOF SLAM Bridge** (`android_arcore_bridge/`): true positional + rotational tracking so panels stay physically anchored in your room |
| **Passthrough Camera** | Browser `getUserMedia` `<video>` quad | **Native OpenGL ES 2.0 stereo passthrough** selecting the phone's highest-res **60 FPS** GPU camera stream (e.g. 1080p @ 60 fps) with built-in Contrast-Adaptive Sharpening (CAS) |
| **Hand Tracking** | Browser WASM only (broken when ARCore holds the camera) | **Native Android MediaPipe Hand Landmarker** (`NativeHandTracker.kt`) running on a background thread (~27 Hz active) simultaneously with 6-DOF ARCore, smooth One-Euro 60 FPS interpolation, dual-hand pinch-to-resize, and subtle **light-grey** finger lines |
| **Camera ON/OFF** | Only hid/stopped browser video | **True hardware camera OFF** (`setCameraActive(false)`): pauses ARCore & releases the physical camera for extra battery & 60 FPS, automatically falling back to gyro 3-DOF until turned back ON |
| **APK Build Pipeline** | No native Android app | **Free GitHub Actions Cloud Build** (`.github/workflows/build-arcore-apk.yml`): compiles `app-debug.apk` with `hand_landmarker.task` bundled in ~2 minutes—no Android Studio required |
| **Wireless 5 GHz Setup** | Manual IP typing + firewall issues | **Offline SVG QR Connect** (`public/js/qr.js`), `GET /network-info` prioritizing Windows 5 GHz Mobile Hotspot (`192.168.137.1`), auto-accepted self-signed HTTPS in the Android app, and one-click `setup-wireless-firewall.bat` |
| **Window Management** | Close-only windows | **Minimize (`−`) button** on every panel + dedicated **Minimized Panels restore bar** on the look-down dock, **6-DOF head-anchored dock & panel placement**, **Save/Load Layouts** (`layouts.js`), in-VR **Keyboard**, **Web/YouTube panel**, and **Calibration Wizard** |
| **Cinema Local Videos** | Broken file picker inside Android WebView | Full **Android WebView `onShowFileChooser`** integration (`MainActivity.kt`) + aspect-ratio sync so local phone videos open and play directly on the floating Cinema screen |
| **Optics & Resolution** | Fixed DPR, ignored ARCore FOV/size sliders | **45 mm lens Brown-Conrady barrel distortion + zero-pass CAS sharpening**, auto-climbing dynamic resolution (`1.75× → 2.5×`), `2.0×` panel canvas sharpness, and live **Camera Image Size**, **Lens Spacing**, and **FOV Correction** synced to native OpenGL |
| **OS-Wide Optimization** | Per-second dock icon redraws & every-frame mesh rebuilds | Eliminated redundant per-second dock texture uploads, throttled 6-DOF panel curve rebuilds, skipped unused shader/cast work in ARCore mode |
| **Hardware Controller** | None | **ESP32 + MPU6050 + push-button** wireless 6-DOF laser pointer over UDP port `5005` (`esp32_controller/`, `public/js/tracker.js`) |

---

## Hardware Setup

- **Phone:** Android phone with **Google Play Services for AR (ARCore)** installed.
- **VR Box / Lenses:** Any Cardboard-style headset with **45 mm focal length**, **34 mm – 37 mm diameter** biconvex lenses (mount the flatter side toward your eyes if asymmetric).
- **Network:** 5 GHz Wi-Fi router or **Windows 5 GHz Mobile Hotspot** (recommended for lowest latency), or USB cable via `adb reverse`.
- **Optional Controller:** ESP32 + MPU6050 + tactile button (`esp32_controller/`).

---

## Quick Start

### 1. Install the Android APK (No Android Studio Needed)
1. Open this repository's **Actions** tab on GitHub and click the latest green **Build VR-X ARCore APK** run.
2. Download **`VR-X-ARCore-debug-apk`** under **Artifacts** and unzip `app-debug.apk`.
3. Install on your phone over USB (with USB Debugging enabled):
   ```powershell
   adb install -r path\to\app-debug.apk
   ```
   *(If updating from a different GitHub Actions run, run `adb uninstall com.vrx.arcorebridge` first because each CI run uses a fresh debug signing key.)*

### 2. Start the Laptop Server (Windows)
1. Install [Node.js](https://nodejs.org) (LTS).
2. Run **`setup-wireless-firewall.bat`** once (as Administrator) to allow ports `8443` (HTTPS), `8080` (HTTP), and UDP `5005` (ESP32).
3. Double-click **`start.bat`** to launch the VR-X server.

### 3. Connect Wirelessly over 5 GHz Wi-Fi (or USB)
- **5 GHz Wi-Fi / Windows 5 GHz Hotspot:**
  1. Connect your laptop and phone to the same 5 GHz network (or your laptop's 5 GHz Mobile Hotspot).
  2. Open **VR-X ARCore** on your phone, tap the **top-left gear icon**, and enter your laptop's HTTPS address on port `8443` with `?arcore=1` (e.g., `192.168.137.1:8443/?arcore=1` for Windows Hotspot, or open `localhost:8080/desktop.html` on the laptop to see your current LAN IP).
  3. Tap **Connect** → **Enter VR**, pan your phone for 2–3 seconds to lock 6-DOF, and slide it into your headset.
- **USB Cable (Zero-Latency Fallback):**
  ```powershell
  adb reverse tcp:8080 tcp:8080
  ```
  Use the default loopback address on port `8080` with `?arcore=1`.

---

## Key Features Included
- **Spatial Apps:** Home Launcher, PC Screen (wireless desktop mirror + remote mouse/click control), Cinema (local phone videos + streaming), YouTube/Web Panel, On-Screen Keyboard, Environments (360° worlds), ARC 3D Holograms, Showroom, Planets, Music, Widgets, Display Settings, Calibration Wizard, Repulsor Strike, Heavyweight Boxing, Walk, and **JARVIS** voice assistant.
- **Controls:** Dual-hand pinch-to-select & 2-hand pinch-to-resize, gaze dwell + tap, ESP32 laser pointer, and look-down Dock (with Home, Camera ON/OFF, Worlds, Focus Dim, Keyboard, Hands ON/OFF, Follow ON/OFF, PC Screen, JARVIS, Close All, Recenter, Exit, plus Minimized Panels bar).

---

## Credits
- Original web spatial OS concept & core apps by [SJbuilds04/VR-X](https://github.com/SJbuilds04/VR-X).
- Native ARCore 6-DOF bridge, native MediaPipe hand tracking, wireless 5 GHz tooling, ESP32 controller integration, window management, and mobile performance architecture by **Debayan Halder (`DyHalder2007`)**.
