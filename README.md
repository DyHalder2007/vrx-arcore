<p align="center">
  <img src="public/assets/logo.svg" alt="VR-X ARCore Logo" width="160" height="160" />
</p>

<h1 align="center">VR-X ARCore Edition</h1>

<p align="center">
  <strong>6-DOF Mixed-Reality Spatial OS for Android</strong><br/>
  Native ARCore 6-DOF SLAM · MediaPipe Two-Hand Gestures · Gemini AI J.A.R.V.I.S. 3D Hologram · Real-World Wall &amp; Desk Pinning · 5 GHz Wireless PC Streaming
</p>

---

A heavily upgraded **6-DOF mixed-reality spatial OS** that turns an everyday Android phone and a 42–45 mm lens VR headset into an Apple Vision Pro–style spatial computer—featuring **native Android ARCore 6-DOF head tracking**, **real-world wall & desk ARCore Anchors**, **native MediaPipe two-hand tracking with Vision-Pro gestures**, a **Gemini-powered 3D holographic J.A.R.V.I.S. AI assistant**, **live phone notifications & hardware diagnostics HUD**, **seamless camera ON/OFF pose lock**, **5 GHz wireless PC screen streaming**, and an optional **ESP32 + MPU6050 laser controller**.

> Built on top of [SJbuilds04/VR-X](https://github.com/SJbuilds04/VR-X) with major native Android, 6-DOF, hand-gesture, Gemini AI, wireless, UI, and 60 FPS performance upgrades.

## What's New (Improvements Over Original VR-X)

| Area | Original VR-X | VR-X ARCore Edition (This Repo) |
|---|---|---|
| **Head Tracking** | Browser 3-DOF gyro only (rotation only; windows couldn't be walked/leaned around) | **Native Android ARCore 6-DOF SLAM Bridge** (`android_arcore_bridge/`): true positional + rotational tracking so windows stay physically anchored in your room |
| **Passthrough Camera** | Browser `getUserMedia` `<video>` quad | **Native OpenGL ES 2.0 stereo passthrough** selecting the phone's highest-res **60 FPS** GPU camera stream (e.g. 1080p @ 60 fps) with built-in Contrast-Adaptive Sharpening (CAS) |
| **Seamless Camera ON/OFF** | Only hid browser video; panels shifted on toggle | **True hardware camera OFF + Pose Lock** (`setCameraActive(false)`): releases the physical camera for battery & 60 FPS while locking yaw & world position across ARCore ↔ 3-DOF gyro transitions so open panels never jump |
| **Hand Tracking & Gestures** | Browser WASM only (broken when ARCore holds the camera) | **Native Android MediaPipe Hand Landmarker** (`NativeHandTracker.kt`) on **GPU 60 Hz** (automatic CPU fallback) with `320 px` 2×2 box downsampling, **3D pinch + 2-frame debounce**, **head-rotation lag compensation**, **adaptive 60 FPS per-joint smoothing**, optional **Vision-Pro Gaze-Aim + Hand-Pinch mode** (`👁 Gaze-Pinch`), **Palm-Up Quick Menu** (0.45 s hold), **Two-Hand Pinch-Spread Resize**, and subtle **light-grey** 21-joint skeleton lines |
| **AI Assistant (J.A.R.V.I.S.)** | Anthropic/Claude API + flat visor HUD | **Google Gemini REST API** (`gemini-2.5-flash`, zero extra npm deps) with Google Search grounding, automatic AI Studio + Vertex AI Express (`AQ.`) routing, live ARCore **Gemini Vision** room scanning (`VRXNative.captureFrame()`), and a **3D Holographic J.A.R.V.I.S. Control Panel** (5 depth-layered counter-rotating rings + 4 interactive buttons: Talk, Scan Room, Wake ON/OFF, Stop/Clear) |
| **Notifications & Diagnostics** | None | **Live Android Notification Listener** (`VRXNotificationService.kt`) pushing incoming phone notifications into VR, native **Battery / Temperature / Wi-Fi Mbps telemetry**, and a toggleable 2 Hz **Quick Performance / Diagnostics Pill** (`FPS · ARCore OK/LIM · Battery/Temp · Wi-Fi · Hands`) |
| **Window Management** | Close-only windows | **Minimize (`−`) button** on every panel + **Minimized Panels restore bar** on the look-down dock, **6-DOF head-anchored dock & panel placement**, **Save/Load Layouts** (`layouts.js`), **Auto-Restore Workspace on Boot** (`💾 Auto-Boot`), in-VR **Keyboard**, **Web/YouTube panel**, and **Calibration Wizard** |
| **Quick Hardware Controls** | None | In-VR **Phone Volume `−`/`+`** (`AudioManager`), **GPU Low-Light Passthrough Boost** (OpenGL ES shadow-lift shader for dim rooms), and one-tap **VR Screenshot** saved directly to `Pictures/VR-X/` via Android `MediaStore` (with browser PNG fallback) |
| **PC Screen Controls** | Single left-click only, single display | **Smart Pinch Gestures** (short pinch = left-click, vertical pinch-drag = smooth scroll wheel, 0.55 s long-pinch = right-click) + one-tap **`🖥️ Switch`** button to switch shared monitors or app windows from inside VR |
| **Cinema Local Videos** | Broken file picker inside Android WebView | Full **Android WebView `onShowFileChooser`** integration (`MainActivity.kt`) + aspect-ratio sync so local phone videos open and play directly on the floating Cinema screen |
| **Optics & Resolution** | Fixed DPR, ignored ARCore FOV/size sliders | **42–45 mm lens Brown-Conrady barrel distortion + zero-pass CAS sharpening**, auto-climbing dynamic resolution (`1.75× → 2.5×`), `2.0×` panel canvas sharpness, and live **Camera Image Size**, **Lens Spacing**, and **FOV Correction** synced to native OpenGL |
| **Server & Runtime Speed** | Uncompressed static files & per-frame allocations | Built-in **Gzip compression + 25 MB RAM cache** (`server.js`), cached matrix inversions, pooled gaze/raycast buffers, and zero-GC per-frame hand/window loops |
| **APK Build Pipeline** | No native Android app | **Free GitHub Actions Cloud Build** (`.github/workflows/build-arcore-apk.yml`): compiles `app-debug.apk` with `hand_landmarker.task` and adaptive VR-X launcher icon bundled in ~2 minutes—no Android Studio required |
| **Wireless 5 GHz Setup** | Manual IP typing + firewall issues | **Offline SVG QR Connect** (`public/js/qr.js`), `GET /network-info` prioritizing Windows 5 GHz Mobile Hotspot (`192.168.137.1`), auto-accepted self-signed HTTPS in the Android app, and one-click `setup-wireless-firewall.bat` |
| **Hardware Controller** | None | **ESP32 + MPU6050 + push-button** wireless 6-DOF laser pointer over UDP port `5005` (`esp32_controller/`, `public/js/tracker.js`) |

## Hardware Setup

- **Phone:** Android phone with **Google Play Services for AR (ARCore)** installed (tested on **iQOO Z9x**: 6.72" `2408×1080` IPS LCD, 393 PPI, `155.74 × 69.85 mm` active display).
- **VR Box / Lenses:** Any Cardboard-style headset with **42 mm PMMA aspheric (`f = 40–45 mm`)** or **37–42 mm biconvex (`f = 45 mm`)** lenses (mount the flatter/less-curved side toward your eyes; leave ~15–20 mm eye relief and ~40–44 mm lens-to-screen distance).
- **Network:** 5 GHz Wi-Fi router or **Windows 5 GHz Mobile Hotspot** (recommended for lowest latency), or USB cable via `adb reverse`.
- **Optional Controller:** ESP32 + MPU6050 + tactile button (`esp32_controller/`).

## Quick Start

### 1. Install the Android APK (No Android Studio Needed)
1. Open this repository's **Actions** tab on GitHub and click the latest green **Build VR-X ARCore APK** run.
2. Download **`VR-X-ARCore-debug-apk`** under **Artifacts** and unzip `app-debug.apk`.
3. Install on your phone over USB (with USB Debugging enabled):
   ```powershell
   adb install -r path\to\app-debug.apk
   ```
   *(If updating from a different GitHub Actions run, run `adb uninstall com.vrx.arcorebridge` first because each CI run uses a fresh debug signing key.)*
4. *(Optional — for Live Phone Notifications in VR)* On your phone, open **Settings → Notifications → Notification Access** and enable **VR-X Live Notifications**.

### 2. Configure Gemini API Key & Start the Laptop Server (Windows)
1. Install [Node.js](https://nodejs.org) (LTS).
2. Create a `.env` file in the project root (ignored by git) with your Google Gemini API key (supports both Google AI Studio `AIza...` keys and Vertex AI Express `AQ....` keys):
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```
3. Run **`setup-wireless-firewall.bat`** once (as Administrator) to allow ports `8443` (HTTPS), `8080` (HTTP), and UDP `5005` (ESP32).
4. Double-click **`start.bat`** to launch the VR-X server.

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

## Key Features Included

- **Spatial Apps:** Home Launcher, **3D J.A.R.V.I.S. Hologram Panel** (Gemini voice + Vision room scan), PC Screen (wireless desktop mirror + remote mouse/click control), Cinema (local phone videos + streaming), YouTube/Web Panel, On-Screen Keyboard, Environments (360° worlds), ARC 3D Holograms, Showroom, Planets, Music, Widgets, Display Settings, Calibration Wizard, Repulsor Strike, Heavyweight Boxing, and Walk.
- **Controls & Gestures:**
  - **Palm-Up Quick Menu:** Hold an open upright palm steady for ~0.45 s to toggle the Home menu & summon the Dock.
  - **Pinch & Two-Hand Resize:** Pinch to select/drag windows; pinch with both hands and spread/bring together to resize any window.
  - **Wall & Desk Pinning:** Tap **Pin Wall** on the Dock (or inside the J.A.R.V.I.S. panel) while looking at a wall or desk to lock the active window to a real-world ARCore Anchor.
  - **Look-Down Dock:** Home, Camera ON/OFF (pose-locked), Pin Wall, Stats HUD, Worlds, Focus Dim, Keyboard, Hands ON/OFF, Follow ON/OFF, PC Screen, J.A.R.V.I.S., Close All, Recenter, Exit, plus the Minimized Panels restore bar.
  - **Gaze Dwell + Tap** and optional **ESP32 Laser Pointer** fallback.

## Credits

- Original web spatial OS concept & core apps by [SJbuilds04/VR-X](https://github.com/SJbuilds04/VR-X).
- Native ARCore 6-DOF bridge, ARCore surface anchoring, native MediaPipe hand tracking & Vision-Pro gestures, Gemini AI & 3D J.A.R.V.I.S. hologram panel, live Android notifications & diagnostics HUD, seamless camera pose lock, wireless 5 GHz tooling, ESP32 controller integration, and mobile performance architecture by **Debayan Halder (`DyHalder2007`)**.
