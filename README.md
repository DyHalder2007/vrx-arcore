# VR-X: NeoView

![VR-X: NeoView](docs/images/banner.jpg)

**Turn any phone and a cheap VR box into a mixed-reality headset**, with an Iron Man-style JARVIS assistant, hand tracking, games, 3D worlds and your PC's screen floating in front of you. It all runs in the phone's browser, served from your PC. No app store, no headset to buy.

- **Passthrough VR:** the phone's camera in split-screen stereo, with floating apps on top
- **Hand tracking:** pinch to click, and your hands become armored gauntlets or boxing gloves
- **JARVIS:** say "Hey Jarvis" for a voice assistant with a helmet-visor HUD, web search and PC control
- **Repulsor Strike:** fire repulsor blasts at drones with your fists, and walk around inside 3D worlds while you fight
- **Heavyweight:** a boxing match against an AI opponent, in a full arena
- **Walk:** real walking through a palace courtyard, a forest, a beach and a meadow (Android tracks your steps in 6DoF)
- **ARC:** 3D holographic models (arc reactors, suits, planets, anatomy) you can explode, X-ray and customise
- **360° worlds, Cinema, PC Screen, Music, Widgets** and a **Live view** that records your VR session as an MP4

## Quick start (Windows)

1. **Download:** on this page, click the green **Code** button, then **Download ZIP**, and unzip it anywhere. Or run `git clone` on this repo.
2. **Install [Node.js](https://nodejs.org)** (the LTS version), if you don't have it.
3. **Double-click `start.bat`.** The first run installs what it needs, then it prints an address like `https://192.168.1.5:8443`.
4. **On your phone**, connected to the same Wi-Fi or hotspot as the PC, open that address:
   - **iPhone:** Safari. **Android:** Chrome.
   - You'll see a certificate warning, because the PC makes its own certificate. **iPhone:** Show Details → visit this website → Visit Website. **Android:** Advanced → Proceed.
   - Allow **Camera**, **Motion** and **Microphone**, then tap **Start VR** and put the phone in the VR box.

macOS / Linux: run `./start.sh` instead (or `npm install` then `npm start`).

> If the phone can't open the page, Windows Firewall is usually blocking it. Allow **Node.js** when Windows asks, or check that your Wi-Fi is the network you allowed it on (Public or Private).

### JARVIS: add your API key

JARVIS's brain is Claude. To turn him on:
1. Get an API key at [console.anthropic.com](https://console.anthropic.com).
2. Open the `.env` file in the NeoView folder (start.bat creates it on the first run) and paste your key: `ANTHROPIC_API_KEY=sk-ant-...`
3. Restart `start.bat`. The window shows **"JARVIS: using your Anthropic API key"**.

With an API key, JARVIS answers questions, controls NeoView, scans what the camera sees and looks things up on the web. PC tasks (files, programs) need the [Claude Code CLI](https://claude.com/claude-code) logged in on the PC instead: leave the key empty and it uses the CLI.

Optional, also in `.env`: `JARVIS_CITY`, `JARVIS_LAT` and `JARVIS_LON` set the HUD's weather location.

## Gallery

| | |
|---|---|
| ![JARVIS HUD](docs/images/jarvis-hud.jpg) **JARVIS HUD** | ![Repulsor Strike in the forest](docs/images/repulsor-forest.jpg) **Repulsor Strike** in a 3D world |
| ![Heavyweight boxing](docs/images/boxing.jpg) **Heavyweight** boxing | ![ARC reactor](docs/images/arc-reactor.jpg) **ARC**: customisable Mark 50 reactor |
| ![Walk: forest](docs/images/walk-forest.jpg) **Walk**: Mossy Forest | ![Walk: beach](docs/images/walk-beach.jpg) **Walk**: Hidden Beach |

<p align="center">
  <img src="docs/images/repulsor-courtyard.jpg" width="32%" alt="Repulsor Strike in the courtyard">
  <img src="docs/images/arc-hologram.jpg" width="32%" alt="ARC hologram">
  <img src="docs/images/repulsor-mountain.jpg" width="32%" alt="Repulsor Strike">
</p>

## What you need

- A PC (Windows, macOS or Linux) with [Node.js](https://nodejs.org) 18 or newer
- A phone: **iPhone** (Safari) or **Android** (Chrome), on the same Wi-Fi or hotspot as the PC
- Any phone VR box / Cardboard-style headset. You can also try it without one.
- For JARVIS: an Anthropic API key, or the Claude Code CLI

## Run (details)

```
npm install
npm start
```

Open the printed `https://<pc-ip>:8443` address on the phone. The phone and the PC must be on the same hotspot or Wi-Fi.
Accept the certificate warning: Show Details → visit this website → Visit Website. Allow Camera, Motion and (for JARVIS) Microphone.

**Android (Chrome):** Start VR switches to full screen and locks landscape automatically. If a permission prompt or a swipe takes you out of full screen, tap the screen once to go back. To open in full screen every time, use Chrome's menu ⋮ → **Add to Home screen** (or **Install app**) and launch NeoView from its icon.

## Controls

- **Hands (on by default):** hold one or both hands in front of the phone camera. Each hand gets its own ring, which follows the point between your thumb and index finger:
  - **Pinch** to select, with either hand.
  - **Magnetic lock (hands only):** when a hand's ring comes near a button or icon, it glides most of the way onto it (the ring tightens and turns blue) and lets go smoothly once you move away. Small shakes and the pinch itself won't lose the target.
  - **Pinch the bar under a window and hold** to carry it, then open your fingers to drop it.
  - **Resize:** while carrying a window, pinch with your other hand too, then spread or close your hands.
  - When the environment is fully immersive and you can't see your real hands, glowing hand skeletons show instead.
- **Head:** with no hand in view, the centre of your view is the pointer (no magnet). Look at a button until the ring fills (1 second), or tap the screen, press the headset button, or press Enter/Space on a Bluetooth remote.
- **Dock:** look down to open it. It has these buttons, in order: Home · Environments · immersion − / + · Hands · Follow · PC Screen · JARVIS · Close all · Recenter · Exit.
- **Closing things:** every window has a ✕ next to its grab bar (it turns red when you point at it). Home has one too, and the JARVIS dashboard closes with its power button. **Close all** in the Dock clears everything. **Exit** in the Dock needs a second select within 3 s, so a stray glance can't throw you out of VR. Leaving VR closes every app, hangs up the PC Screen link and turns off the microphone.
- **Follow mode:** windows come with you when you turn your head, and drift back in front of you when you stop. When it's off, they stay where you put them.
- **Double-tap:** recenter. **Hold 1 s:** exit.
- **Keyboard (testing on a PC):** arrows look around · Enter selects · H Home · R recenter · F follow · G hands · J JARVIS.

## JARVIS

JARVIS listens through the phone's microphone and answers out loud from the phone's speaker.
- **Say "Hey Jarvis", then your command.** This is on by default. The phone asks for the microphone when you tap Start VR, so allow it before putting the phone in the headset. The Dock status line shows “Hey Jarvis” on while it's listening.
  - Wherever you are, a slim notification bar slides in at the top of your view. It shows what he heard and what he's doing, then his answer underneath. It slides away on its own. Pinch or tap the bar to open the HUD.
- **HUD:** say *"open the HUD"* (or "HUD on") and a helmet-visor frame appears around your view, so everything else stays usable through it. Say *"close the HUD"* (or "HUD off") to remove it. It stays open until you close it. The frame shows:
  - a compass along the top that turns with your head
  - a suit status panel: power, reactor, frame rate, hand tracking and the current world
  - a power gauge
  - location, temperature and humidity (London by default; set `JARVIS_CITY`, `JARVIS_LAT` and `JARVIS_LON` in `.env` to your city)
  - the time
  - what JARVIS heard and said, as a subtitle
  - **Two styles:** say *"red HUD"* (red and blue, the default) or *"blue HUD"*. Your choice is remembered.
- **JARVIS mode:** tap the JARVIS button in the Dock or on Home (or press J), and he starts listening.
- Say "that's all", "close" or "never mind", or just wait, to dismiss him. The HUD stays until you close it.
- UI sounds drop in volume while he speaks, and the audio restarts itself if iOS interrupts it. While the wake word is on, iOS keeps the microphone open, which can make other audio sound slightly quieter or lower quality. Turn off "always listen" if that bothers you.

**Internet and PC tasks:** ask for anything that needs the web or the PC, for example "what's the latest tech news", "what's the Bitcoin price" or "how much space is left on my C drive". He acknowledges, works on it in the background through Claude (with web search), and when it's done the notification shows **Task Completed: …** and he reads out the result.
- Web lookups always work.
- PC tasks (reading files, running commands, writing notes to `Desktop\JARVIS`) need **Allow control from VR** switched on in desktop.html on the PC.
- **The open app or game:** while a game is open, JARVIS knows which one it is and passes commands straight to it: "pause", "resume", "restart", "what's my score", "ring mode" and the like. "Close the game" (or "exit" or "quit") closes whatever is in front of you.
- PC tasks can't delete, move or rename files, uninstall anything, change system settings, send messages, log in or spend money.

If he doesn't respond on an iPhone:
- Tap the screen once. iOS sometimes needs a tap before it lets the page restart the microphone.
- Turn on Dictation: Settings › General › Keyboard › Enable Dictation. Safari's speech recognition needs it.
- Allow the microphone for the site: Settings › Apps › Safari › Microphone.

Short commands run instantly on the phone, for example:
- "take me to Neon"
- "close cinema"
- "immersion 50"
- "hand tracking off"
- "follow me on"
- "scan"
- "search YouTube for lofi"

Everything else goes to Claude on the PC, through the Claude Code CLI that is logged in there, with no API key needed. Claude answers out loud in a British voice and can carry out actions from a fixed list:
- open or close apps and environments
- set immersion
- play music
- set timers
- scan
- open websites on the PC, search YouTube, press media keys, type, scroll

**Scan** sends one camera frame to Claude, which describes what's in front of you and lists the objects it sees. Each object gets a label pinned where it is in the room: a dot on the object, a line out to the side, and a card with its name and a short note. The labels stay for 30 seconds, or until the next scan.

The model defaults to `claude-opus-5-5`. Change it with the `JARVIS_MODEL` environment variable, and point to a different `claude` executable with `JARVIS_CLAUDE`.

## PC Screen (YouTube, browser, anything)

1. On the PC running the server, open **https://localhost:8443/desktop.html**, click **Share screen** and choose **Entire screen**. Tick "Also share system audio" to hear it in the headset.
2. Switch on **Allow control from VR** if you want to use the PC from the headset. This switch only works from the PC itself.
3. In VR, open **PC Screen** from Home or the Dock.

With control on:
- Pointing at the screen moves the PC's mouse.
- Pinch or tap to click, and pinch and hold to drag.
- The bar under the screen has Back, Reload, scroll, play/pause, volume, fullscreen, quick links (YouTube, Netflix, Google) and the screen size (Laptop / Monitor / Theater).

Netflix, Prime Video and other DRM services appear **black** when shared, because of their copy protection. YouTube and normal websites work.

## Live view (for recording)

On the PC that runs the server, open **https://localhost:8443/live.html**. When the phone enters VR, its view appears there as a normal single picture instead of the split screen, with its sound. Screen-record that window, or press **Record**. The recording is saved as an **MP4** (H.264 + AAC, constant 30 fps) that you can scrub through in any player: the browser records, then the server converts it with ffmpeg (`POST /rec/mp4`). Without ffmpeg on the PC you get the browser's own file instead.

- **1** Single view (one eye; the sides are filled with a steady, soft blur of the picture, smoothed over time so it doesn't flicker) · **2** Fill screen · **3** VR split
- **H** hide controls · **F** fullscreen · **R** record · click once to turn on sound

## Apps

| App | What it does |
|---|---|
| Environments | **Real places:** eight 360° photos (Mossy Forest, Waterfall Grotto, Hidden Beach, Alpine Lake, Snowy Forest, Milky Way, Mountain Summit, Island Lake). **Dream worlds:** Orbit, Horizon, Neon Drive and Polar Night. Immersion blends each one into your room through a portal in front of you |
| Cinema | A huge curved screen that dims the world around it. It plays a playlist of real nature films, each into the next, with ‹ › to skip. A video you pick on the start screen plays first |
| ARC | The 3D models from ARC on a holographic turntable (see below) |
| Planets | A tabletop solar system. Look at a planet to read about it |
| Showroom | Six futuristic products on holographic pedestals around you |
| Music | Generative ambient music with a light ring around you that reacts to the sound |
| Widgets | A clock, a world clock and system stats |
| Display | Lens distance, picture size, field of view, camera, plus Hands / Follow / "Jarvis" switches |
| PC Screen | Your computer's screen, live, with mouse control |
| Walk | A courtyard you walk through for real on Android (see below) |
| JARVIS | The voice assistant |

## ARC (3D models)

ARC's own model code is bundled into `public/js/arc/arc-models.js`: the 38 models, the catalog and collections, the hologram looks and the studio lighting. In NeoView they look and behave the same as in ARC.

- **Panels:** the library is on the left; ‹ › switches collection. Deep Dive is on the right: facts, looks (Solid / AR / Wire / X-ray), Explode, Spin, Labels, Reset, and the model's own controls (faceplate, repulsors, detector…).
- **Hands (ARC's gestures):**
  - Pinch the model to grab and move it; turn your hand to roll it.
  - A quick pinch on a part triggers it (for example the faceplate).
  - Make a fist to rotate the model freely.
  - Pinch with both hands and pull apart or together to scale.
  - Hold an open palm still to stop the model.
  - Swipe an open palm sideways for the next or previous model.
- **Voice:**
  - "Jarvis, show me the Mark 42", "deep dive into the heart", "everything on Iron Man"
  - While ARC is open: "AR mode", "x-ray", "wireframe", "explode it", "assemble it", "spin it", "stop rotating", "make it bigger", "next model", "show labels", "show me the left ventricle", "open the faceplate", "repulsors on", "reset view"
- **Your own models:** `.glb` files in ARC's `models/` folder appear under "Your models". The default folder is `Desktop/ARC-main/models`; set `ARC_MODELS_DIR` to use a different one.
- **Rebuilding the bundle after changing ARC:** run esbuild from ARC's `node_modules`, with three.js external and the aliases `@shared`, `@arc` and `@three-jsm` and `tools/arc-bundle/entry.ts` as the entry. From the project folder, in PowerShell:
  ```
  $arc = "$HOME\Desktop\ARC-main"
  & "$arc\node_modules\.bin\esbuild.cmd" tools\arc-bundle\entry.ts --bundle --format=esm --target=es2020 --minify --external:three "--alias:@shared=$arc\shared" "--alias:@arc=$arc\client\src" "--alias:@three-jsm=$arc\node_modules\three\examples\jsm" --outfile=public\js\arc\arc-models.js --legal-comments=none
  ```

### Mark 50 Arc Reactor (customisable)

A reactor built from 4 swappable layers, at the top of ARC's library (also in the Iron Man collection). Say *"Hey Jarvis, show me the Mark 50 arc reactor"*.

- **Open it:** pinch it, or say "open it". The reactor turns 90° to show its side, then the layers slide apart one at a time with a click each, and it settles at an angle so you can see every layer. The side panels fold away.
- **Customise:** pinch a layer. It pops forward with its 3 options beside it; pick one to swap it. You can also say "change the core to red overcharge".
- **Layers and options:** shaped after the Mark 50 chest reactor (inverted triangle, machined crown, V lattice).
  - Housing: Mark 50 Silver, Stealth Black, Red and Gold
  - Bezel: Silver Bezel, Gold Bezel, Copper Coil
  - Frame: V Lattice, Tri Spoke, Turbine
  - Core: Blue Field, Arc Plasma, Red Overcharge. The core colour also lights the rest of the reactor.
- **Saving:** your build is remembered. "Close it" puts the reactor back together.
- **Files:** model in `public/js/arc/reactor50.js`; textures `public/assets/game/reactor-*.jpg` (made with Codex).

## Repulsor Strike (game)

An original armored-gauntlet shooter, played with both hands. Open it from Home (**Repulsor**) or say *"Hey Jarvis, let's play a game"* / *"suit up"*.

- Your hands become armored gauntlets that follow every finger joint in real time.
- **Close a fist to fire** a repulsor blast where that fist points. Keep it closed to keep firing.
- **Lock-on:** point a hand at a drone and it locks on (the reticle snaps onto it with a beep). The lock holds until that hand leaves view or the drone is destroyed, and every blast from that hand homes in on it.
- **Lower your hands** out of view and the armor dissolves; raise them and it suits up again.
- Drones come in waves and fire slow red bolts at you. Shoot the drones, or shoot the bolts down. Heavy drones from wave 3.
- Hold both open palms to pause. Hold both fists for a moment on the menu to start.
- **Arena**: play in your room (passthrough) or inside a **3D world** from Walk: Courtyard, Forest, Beach or Meadow (Forest is the default; your last pick is remembered).
  - In a 3D world the drones rise out of the middle of the map and fly out to hunt you.
  - You can roam the whole map while you fight: **step on the spot** to walk the way you're looking (the phone counts your steps). On a PC: WASD / arrow keys, Shift to run. Trees, rocks, walls and the sea stop you.
  - Drones, blasts and their bolts stay put in the world as you move, so you can walk out of a bolt's path.
  - Closing the game puts back the environment you had before.
  - You can also say *"switch to the beach"*, *"meadow arena"*, *"take me to the courtyard"* or *"room"*.
- While you play, the same visor frame as the JARVIS HUD shows your shield, wave, score, combo, hostiles left, best score and arena. In the game it shows only game status: no clock, PC stats, news or notifications.
- The textures (armor paint, gold, drone hull, normal maps) and effects (blasts, explosions) in `public/assets/game/` were generated with Codex.

## Heavyweight (boxing)

A boxing match against an original AI opponent, fought with your own fists. Open it from Home (**Boxing**) or say *"Hey Jarvis, let's box"*.

- **Two modes**, picked on the start panel:
  - **Boxing Ring:** a full arena around you, with the ring, ropes, lighting rig and a crowd. You get a boxer's arms from the shoulders: gloves, taped wrists and sleeves.
  - **Real World:** he squares up to you in your own room, and you punch with your bare hands.
- **Punching in the Ring:** hold a hand **open** to aim. It locks his head or body, and a ring marks the spot. **Close it into a fist** and that arm throws at the locked spot: the left hand jabs, the right throws a cross, and a fist that closes while moving sideways throws a hook. Close both hands at the same moment to cover up instead of punching.
- **Punching in the Real World:** snap a fist forward for a jab or cross, or swing it across for a hook.
- **Hitting him:** aim at his head (more damage) or body. With his guard up he blocks head shots but not body shots. Hitting him during his wind-up is a counter and does extra damage.
- **How it feels:**
  - A clean hit freezes him for a split second and your view kicks.
  - Three or more punches landed in a row show a combo and get the crowd going.
  - **Stamina** is the thin blue bar under your health. Every punch costs some, and it comes back when you stop. Tired punches are weaker and slower.
  - Knockdowns play in slow motion.
  - He varies his reactions to straight shots, hooks and body shots.
  - On Pro and Champion he throws jab-cross combinations and sometimes feints a big punch.
- **Defending:** every punch he throws starts with a visible wind-up.
  - **Block:** raise both fists in front of your face.
  - **Slip:** turn or duck your head before the punch lands.
  - Clean hits drain your health, with a red flash and a jolt.
- **Scoring:** 3 rounds of 90 seconds, with a TV-style scoreboard (health bars, round, clock and knockdowns) and a referee's count on knockdowns.
  - Get knocked down and raise both fists to beat the count.
  - Three knockdowns ends it.
  - If neither boxer is knocked out, the fight goes to a decision.
- **Opponent levels:** Easy, Pro and Champion.
- **Starting and pausing:** hold both fists up to start ("touch gloves"). Hold both open palms to pause. In the Ring, open palms aim, so this only pauses when you aren't aiming at him, and you hold them for 2 seconds.
- **Voice:** while the fight is open, JARVIS passes commands to it:
  - "start the fight", "pause", "resume" and "rematch"
  - "ring mode" and "real world mode"
  - "easy", "pro", "champion", "harder" and "easier"
  - "how am I doing"
  - "close the game" ends it
- **Art:** the boxer is 9 photographic poses generated with Codex and animated in between. The crowd, ring canvas, rope tape and glove leather are Codex photos too. They are in `public/assets/boxing/`. Game code: `public/js/apps/boxing.js`.

## Walk (Android: real walking)

Places you can walk through. Open it from Home (**Walk**) or say *"Hey Jarvis, take me for a walk"*. It opens as its own page, `walk.html`, outside NeoView. Pick a place on the start page:

- **Courtyard:** a Renaissance atrium (Sponza).
- **Mossy Forest:** young firs and pines, ferns, mossy rocks, stumps, fallen logs and floating motes of light, on a leafy forest floor.
- **Hidden Beach:** a sandy cove with coastal rocks, plants, crates and barrels. The sea has rolling surf along the shore, and you can wade in up to about waist deep.
- **Lake Meadow:** trees, mossy rocks, cliffs, shrubs, ferns, dandelions and grass on gentle hills by a lake.

In the nature places:
- Each one sits inside the matching 360° photo, which forms the far horizon.
- Plants sway in the wind, and grass and ferns part as you walk through them.
- Butterflies fly off when you come close.
- Footsteps sound different on leaves, sand, grass and in the water. The beach has the sound of surf.
- Trees, rocks and logs block you.

Controls:

- **Android Chrome with ARCore:** the phone tracks where it is through its camera, so your real steps move you through the courtyard. Keep the camera uncovered.
  - The camera picture is never shown. The courtyard covers the whole screen, split into two eyes using NeoView's lens distance.
  - **Each real step moves you** 1×, 2× or 3× as far (you choose on the start page), so a small room goes further.
  - Hold the VR box's button (a screen tap) to glide forward when the room runs out.
- **iPhone and other browsers:** Safari can't track position. Here you look around with the phone and **step on the spot** to walk: the motion sensor counts your steps. You can also hold the box's button to glide.
- **Desktop:** use WASD or the arrow keys, and drag to look. Hold Shift to run.
- **Collisions:** walls, columns, pots and the low curtains block you. The collision map is `public/assets/walk/sponza-grid.json`, made from the model at knee-to-chest height.
- **Sound:** footsteps on stone, wind and birds, all synthesised.
- **Files:** `public/walk.html`, `public/js/walk.js` (the page) and `public/js/walk-nature.js` (the nature places). The courtyard model is in `public/assets/walk/sponza/`. The nature models are in `public/assets/walk/nature/`: Poly Haven scans shrunk for phones, with fewer polygons, thinned leaves and 1K or 512 textures. The ground textures are in `public/assets/walk/ground/`. The glTF loader is in `public/vendor/addons/`.

## Credits

- **Walk nature places:** scanned plant, rock and prop models and ground textures from [Poly Haven](https://polyhaven.com) (CC0).
- **Walk courtyard:** Sponza by Frank Meinl, Crytek (CC BY 3.0), from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Sponza).

- **360° environments:** [Poly Haven](https://polyhaven.com) (CC0): mossy_forest, blue_grotto, secluded_beach, lago_disola, snowy_forest_path_01, rogland_clear_night, pizzo_pernice and lakeside. Each is resized to 4096×2048.
- **Nature films:** from Wikimedia Commons, re-encoded to 1080p H.264. The first 150 seconds of each are used.

| Film | Author | Licence |
|---|---|---|
| Whitewater Falls | Paul King (Nature In 4K) | CC BY 3.0 |
| Northern Lights | Naztronomy | CC BY 3.0 |
| Swiss Alps · Piz Neir | Capricorn4049 | CC BY-SA 4.0 |
| Brúarfoss, Iceland | Polfux | CC BY-SA 4.0 |
| Seals of Rauðisandur | Giles Laurent | CC BY-SA 4.0 |
| Kalaloch Beach waves | Joe Mabel | CC BY-SA 4.0 |
| Sunset at Pantai Kukup | Joaquim Baeta | CC BY 4.0 |

Source links are in `public/media/nature/playlist.json`. Cinema shows each film's author and licence while it plays.

## Performance

- **Skies and planet surface:** the sky shaders are rendered once into a cube map, and animated skies refresh one face per frame. The planet's surface is baked into a texture. Each frame only samples these images, so it does very little work.
- **Render resolution:** this is automatic. It starts at the screen's full sharpness (3× on iPhones) and steps down if the frame rate drops below 50 fps. It steps back up when there's headroom. The current value is shown in Widgets and in JARVIS's SYS panel.
- **Hand tracking:** this runs in a Web Worker (MediaPipe, on the GPU), so it never stalls a frame.

## Files

- `start.bat` / `start.sh`: one-click start (installs on the first run). `.env`: your settings and API key (see `.env.example`).
- `docs/images/`: the screenshots in this README.
- `server.js`: the HTTPS server. It handles:
  - the self-signed certificate
  - signalling for the live view and PC Screen
  - PC control: mouse and keys through Windows' own functions, only while it's allowed
  - JARVIS, which calls Claude with your API key (official Anthropic SDK) or through the Claude Code CLI
- `public/app.js`: the engine. It handles the camera, head tracking, follow mode, stereo rendering, the immersion portal, automatic resolution and the app launcher.
- `public/js/ui.js`: glass panels, buttons, the pointer (gaze or hand), window moving, toasts and UI sounds.
- `public/js/hands.js` and `hand-worker.js`: hand tracking, pinch detection and the hand skeleton.
- `public/js/jarvis.js`: JARVIS's voice, commands, scan and tasks.
- `public/js/jarvis-hud.js`: the slide-in notification.
- `public/js/hud-frame.js`: the HUD visor frame (JARVIS and Repulsor Strike).
- `public/js/scan-labels.js`: the labels pinned on scanned objects.
- `public/js/environments.js`: the photo environments and the procedural ones (with the baked sky and planet).
- `public/js/arena3d.js`: the Walk worlds as walkable environments inside NeoView (used by Repulsor Strike).
- `public/js/arc/arc-models.js`: ARC's models, catalog and looks, bundled from ARC's source. `public/textures/` and `public/geo/` hold ARC's planet textures and country outlines.
- `public/assets/env/`: the 360° photos and their thumbnails.
- `public/media/nature/`: the nature films and `playlist.json`.
- `public/js/home.js`: the Home launcher and the Dock.
- `public/js/apps/`: one file per app.
- `public/desktop.html` and `desktop.js`: the PC page that shares the screen.
- `public/js/icons.js`: the line icons used everywhere (vectors, so they stay crisp).
- `public/assets/hud/`: JARVIS artwork, generated with Codex, including the HUD visor frames `frame-redblue.jpg` and `frame-blue.jpg`.
- `public/vendor/fonts/`: Orbitron and Rajdhani for the HUD (SIL Open Font License).
- `public/vendor/`: local copies of three.js and MediaPipe Tasks Vision (with the hand model), so the page needs no internet.

Add `?debug` to the URL to expose the app as `window.__neo`, for automated tests.
