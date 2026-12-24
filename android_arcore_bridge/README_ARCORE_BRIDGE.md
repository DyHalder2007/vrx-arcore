# VR-X Native Android ARCore 6-DOF Pose Bridge

This lightweight Android Studio app runs **Google ARCore Visual-Inertial SLAM** natively at 60 Hz for true room-scale **6-DOF walking tracking and room-persistent wall panels**—no printed markers and no extra sensors needed.

## How it works
1. **Bottom layer (`GLSurfaceView`)**: ARCore owns the back camera natively and renders crisp side-by-side stereo passthrough at 60 FPS.
2. **Top layer (`WebView`)**: Loads your exact VR-X web app with `?arcore=1` and a transparent background.
3. **60 Hz 6-DOF Bridge**: `StereoPassthroughRenderer.kt` streams `[x, y, z, qx, qy, qz, qw, tracking, fovY]` directly into `window.__arcorePose(...)` in `public/app.js`. Every panel you place stays locked to its exact real-world spot in your house—walk into another room and come back, and it's still there.

## Build & Install (3 steps)
1. Open **`D:\Dy\gemini\VR-X\android_arcore_bridge`** in **Android Studio**.
2. Wait for Gradle Sync, connect your ARCore-supported Android phone via USB, and click **Run (▶)** to install **`VR-X ARCore`**.
3. Run `node server.js` on your laptop:
   - **USB mode (default):** run `adb reverse tcp:8080 tcp:8080`, then tap **Start VR** inside `VR-X ARCore`.
   - **Wi-Fi mode:** tap the small top-left **gear icon** inside the app and enter the Wi-Fi HTTPS address printed by `node server.js` (with `?arcore=1` appended automatically). Self-signed certificates are accepted automatically.
