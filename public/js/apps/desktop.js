// PC Screen: the computer's screen, streamed live into VR (YouTube, browser, anything).
// Point at it (hand or head) to move the PC's mouse; pinch or tap to click; pinch-and-hold
// to drag. The control bar has back/reload/scroll/media keys and quick links.
import * as THREE from 'three';
import { canvasPlane, drawGlass, font, makeWindow, registerCurvedPanel, iconButton, pillButton, placeInFront, Presence, damp, TEX } from '../ui.js';

const SIZES = [
  { name: 'Wall', w: 1.15, d: 1.4 },
  { name: 'Laptop', w: 1.35, d: 1.45 },
  { name: 'Monitor', w: 2.3, d: 1.75 },
  { name: 'Theater', w: 4.2, d: 3.6 },
];
const LINKS = [
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'Netflix', url: 'https://www.netflix.com' },
  { name: 'Google', url: 'https://www.google.com' },
];

export function createDesktop(ctx) {
  const group = new THREE.Group();
  ctx.world.add(group);
  const presence = new Presence(group);
  let sizeIdx = 2; // Default to full Monitor (2.3 m) size
  let open = false;
  let aspect = 16 / 9;
  let connected = false;
  let allowed = false;
  let deniedToastAt = 0;

  // The screen itself.
  const video = document.createElement('video');
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.autoplay = true;
  video.muted = true;
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(video);
  const tex = new THREE.VideoTexture(video);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.anisotropy = TEX.aniso;
  const STEREO_MODES = ['2D', '3D SBS', '3D OU'];
  let stereoMode = 0;
  // Crisp GPU unsharp-mask + optional stereoscopic 3D SBS/OU shader.
  const screenMat = new THREE.ShaderMaterial({
    transparent: true,
    toneMapped: false,
    uniforms: {
      uMap: { value: tex },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
      uOpacity: { value: 0 },
      uEye: ctx.stereoEye || { value: 0 },
      uStereo: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform vec2 uTexel; uniform float uOpacity; uniform float uEye; uniform float uStereo;
      varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        if (uStereo > 0.5 && uStereo < 1.5) uv.x = uv.x * 0.5 + uEye * 0.5;
        else if (uStereo >= 1.5) uv.y = uv.y * 0.5 + (1.0 - uEye) * 0.5;
        vec3 c = texture2D(uMap, uv).rgb;
        vec3 n = texture2D(uMap, uv + vec2(0.0, uTexel.y)).rgb;
        vec3 s = texture2D(uMap, uv - vec2(0.0, uTexel.y)).rgb;
        vec3 e = texture2D(uMap, uv + vec2(uTexel.x, 0.0)).rgb;
        vec3 w = texture2D(uMap, uv - vec2(uTexel.x, 0.0)).rgb;
        vec3 lo = min(c, min(min(n, s), min(e, w)));
        vec3 hi = max(c, max(max(n, s), max(e, w)));
        vec3 sharp = clamp(c + (c - 0.25 * (n + s + e + w)) * 0.22, lo, hi);
        gl_FragColor = vec4(sharp, uOpacity);
      }`,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 32, 1), screenMat);
  group.add(screen);

  // Shown until the PC is sharing.
  const placeholder = canvasPlane(1.2, 0.675, null, { ppm: 900, segsX: 24 });
  placeholder.position.z = 0.002;
  group.add(placeholder);
  function drawPlaceholder(msg) {
    placeholder.userData.redraw((c, W, H, u) => {
      drawGlass(c, W, H, 3 * u, { alpha: 0.88 });
      c.textAlign = 'center';
      c.fillStyle = '#fff';
      c.font = font(700, 4.2 * u);
      c.fillText('PC Screen', W / 2, H * 0.3);
      c.font = font(500, 2.3 * u);
      c.fillStyle = 'rgba(255,255,255,0.8)';
      const lines = msg.split('\n');
      lines.forEach((l, i) => c.fillText(l, W / 2, H * 0.48 + i * 3.6 * u));
    });
  }
  const WAIT_MSG = 'On your laptop, open  http://localhost:8080/desktop.html\nand click "Share screen" → Entire screen.\nSwitch on "Allow control from VR" to use the mouse.';
  drawPlaceholder(WAIT_MSG);

  function layout() {
    const s = SIZES[sizeIdx];
    const h = s.w / aspect;
    screen.geometry.dispose();
    screen.geometry = new THREE.PlaneGeometry(s.w, h, 32, 1);
    placeholder.scale.setScalar(Math.min(1.4, s.w / 1.2));
    bar.group.position.set(0, -h / 2 - 0.16 * (s.w / 2.1) - 0.05, 0.05);
    bar.group.scale.setScalar(Math.max(1, s.w / 2.1));
    if (group.userData.refreshCurve) group.userData.refreshCurve();
  }

  // --- PC control ---
  const uvOf = (hit) => (hit && hit.uv ? { x: hit.uv.x, y: 1 - hit.uv.y } : null);
  function input(msg) {
    if (!connected) return;
    fetch('/pc/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg) })
      .then((r) => {
        if (r.status === 403 && performance.now() - deniedToastAt > 6000) {
          deniedToastAt = performance.now();
          allowed = false;
          ctx.toast('Switch on "Allow control from VR" on the PC page', 3000);
        } else if (r.ok) allowed = true;
      }).catch(() => {});
  }
  // Smart pinch gestures on PC Screen:
  //  · Short pinch = Left-Click
  //  · Pinch + Vertical Drag = Smooth Scroll wheel
  //  · Long Pinch held steady (>= 0.55 s) = Right-Click
  let pressStart = null; // { x, y, lastY, at, scrolled, rightClicked }
  let rClickTimer = 0;
  ctx.gaze.add(screen, {
    dwell: false,
    onSelect: () => { const p = uvOf(ctx.gaze.hit); if (p) input({ type: 'click', ...p }); },
    onPress: (hit) => {
      const p = uvOf(hit);
      if (!p) return;
      clearTimeout(rClickTimer);
      pressStart = { x: p.x, y: p.y, lastY: p.y, at: performance.now(), scrolled: false, rightClicked: false };
      rClickTimer = setTimeout(() => {
        if (pressStart && !pressStart.scrolled) {
          pressStart.rightClicked = true;
          input({ type: 'click', button: 'right', x: pressStart.x, y: pressStart.y });
          ctx.sound.blip(640, 0.06, 0.03, 'triangle', 1.2);
          ctx.toast('🖱️ Right-Click', 1000);
        }
      }, 550);
    },
    onRelease: (hit) => {
      clearTimeout(rClickTimer);
      const p = uvOf(hit);
      if (pressStart && !pressStart.scrolled && !pressStart.rightClicked) {
        input({ type: 'click', ...(p || { x: pressStart.x, y: pressStart.y }) });
      }
      pressStart = null;
    },
    enabled: () => connected,
    hitOnly: true,
  });

  // --- control bar ---
  const bar = makeWindow(ctx, { w: 1.50, h: 0.13, dragTarget: group, onClose: () => api.close() });
  group.add(bar.group);
  let curvedOn = true;
  const curveEntry = registerCurvedPanel(group, { meshes: [screen, placeholder], childGroups: [], radiusScale: 0.95 });
  const key = (k) => () => input({ type: 'key', key: k });
  const btns = [
    { i: 'back', a: key('back') }, { i: 'reload', a: key('f5') },
    { i: 'up', a: () => input({ type: 'scroll', delta: 480 }) }, { i: 'down', a: () => input({ type: 'scroll', delta: -480 }) },
    { i: 'playpause', a: key('play-pause') }, { i: 'voldown', a: key('vol-down') }, { i: 'volup', a: key('vol-up') },
    { i: 'keyboard', a: () => ctx.launch('keyboard') },
  ];
  btns.forEach((b, i) => {
    const btn = iconButton(ctx, { size: 0.054, icon: b.i, onSelect: b.a });
    btn.position.set(-0.69 + i * 0.062, 0, 0);
    bar.content.add(btn);
  });
  let dictating = false;
  const dictBtn = pillButton(ctx, {
    w: 0.115, h: 0.054, label: () => (dictating ? '⏹ Stop' : '🎙️ Dictate'),
    active: () => dictating, accent: '#30d158',
    onSelect: () => {
      if (dictating) {
        dictating = false;
        if (ctx.stopDictation) ctx.stopDictation();
        dictBtn.userData.redraw();
        return;
      }
      if (!ctx.startDictation) { ctx.toast('Voice dictation unavailable', 2000); return; }
      dictating = true;
      dictBtn.userData.redraw();
      ctx.toast('🎙️ Speak to type on your PC…', 2000);
      const ok = ctx.startDictation({
        onFinal: (txt) => {
          dictating = false;
          dictBtn.userData.redraw();
          if (txt) {
            input({ type: 'type', text: txt });
            ctx.toast(`Typed: "${txt}"`, 1800);
          }
        },
        onError: (msg) => {
          dictating = false;
          dictBtn.userData.redraw();
          ctx.toast(`🎙️ ${msg}`, 2400);
        },
      });
      if (!ok) { dictating = false; dictBtn.userData.redraw(); }
    },
  });
  dictBtn.position.set(-0.155, 0, 0);
  bar.content.add(dictBtn);

  LINKS.forEach((l, i) => {
    const b = pillButton(ctx, { w: 0.092, h: 0.054, label: l.name, onSelect: () => api.openUrl(l.url) });
    b.position.set(-0.042 + i * 0.098, 0, 0);
    bar.content.add(b);
  });
  const stereoBtn = pillButton(ctx, {
    w: 0.108, h: 0.054, label: () => `🕶️ ${STEREO_MODES[stereoMode]}`,
    active: () => stereoMode > 0, accent: '#5fd8ff',
    onSelect: () => {
      stereoMode = (stereoMode + 1) % STEREO_MODES.length;
      screenMat.uniforms.uStereo.value = stereoMode;
      stereoBtn.userData.redraw();
      ctx.toast(`🕶️ PC Screen: ${STEREO_MODES[stereoMode]}`, 1500);
    },
  });
  stereoBtn.position.set(0.268, 0, 0);
  bar.content.add(stereoBtn);

  const curveBtn = pillButton(ctx, {
    w: 0.104, h: 0.054, label: () => (curvedOn ? '🌀 Curved' : '▭ Flat'),
    active: () => curvedOn, accent: '#5fd8ff',
    onSelect: () => {
      curvedOn = !curvedOn;
      curveEntry.radiusScale = curvedOn ? 0.95 : 0;
      if (group.userData.refreshCurve) group.userData.refreshCurve();
      curveBtn.userData.redraw();
      ctx.toast(curvedOn ? '🌀 Curved Ultrawide PC Screen ON' : '▭ Flat PC Screen ON', 1600);
    },
  });
  curveBtn.position.set(0.382, 0, 0);
  bar.content.add(curveBtn);

  const switchBtn = pillButton(ctx, {
    w: 0.102, h: 0.054, label: '🖥️ Switch',
    onSelect: () => {
      if (cast.desktopId) {
        cast.send(cast.desktopId, { type: 'screen-switch' });
        ctx.toast('🖥️ Monitor switch sent to laptop', 2200);
      } else {
        ctx.toast('Open desktop.html on your laptop first', 2200);
      }
    },
  });
  switchBtn.position.set(0.494, 0, 0);
  bar.content.add(switchBtn);
  const sizeBtn = pillButton(ctx, {
    w: 0.092, h: 0.054, label: () => SIZES[sizeIdx].name,
    onSelect: () => { sizeIdx = (sizeIdx + 1) % SIZES.length; layout(); place(); sizeBtn.userData.redraw(); },
  });
  sizeBtn.position.set(0.600, 0, 0);
  bar.content.add(sizeBtn);

  // --- WebRTC (receiving side) ---
  let pc = null;
  let pending = [];
  let remoteSet = false;
  const cast = ctx.cast;
  function request() {
    if (cast.desktopId) cast.send(cast.desktopId, { type: 'screen-request' });
  }
  function closePc() {
    if (pc) { try { pc.close(); } catch (_) { /* closed */ } }
    pc = null;
    connected = false;
    screenMat.uniforms.uOpacity.value = 0;
  }
  cast.on(async (m) => {
    if (m.type === 'desktop-join' && open) request();
    else if (m.type === 'screen-status' && !m.sharing) { closePc(); drawPlaceholder(WAIT_MSG); }
    else if (m.type === 'peer-leave' && m.role === 'desktop') { closePc(); drawPlaceholder(WAIT_MSG); }
    else if (m.type === 'screen-offer') {
      closePc();
      remoteSet = false;
      pending = [];
      const from = m.from;
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.ontrack = (e) => {
        try { e.receiver.jitterBufferTarget = 0; } catch (_) { /* optional */ }
        try { e.receiver.playoutDelayHint = 0; } catch (_) { /* optional */ }
        if (video.srcObject !== e.streams[0]) video.srcObject = e.streams[0];
        video.play().catch(() => {});
      };
      pc.onicecandidate = (e) => { if (e.candidate) cast.send(from, { type: 'screen-ice', candidate: e.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => {
        if (pc && pc.connectionState === 'connected') { connected = true; ctx.toast('🖥️ PC screen connected', 1800); }
        if (pc && ['failed', 'closed'].includes(pc.connectionState)) { closePc(); drawPlaceholder(WAIT_MSG); }
      };
      await pc.setRemoteDescription(m.sdp);
      remoteSet = true;
      for (const c of pending) await pc.addIceCandidate(c).catch(() => {});
      pending = [];
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      cast.send(from, { type: 'screen-answer', sdp: pc.localDescription.toJSON() });
      if (m.surface && m.surface !== 'monitor') ctx.toast('Tip: share "Entire screen" so clicks land correctly', 3500);
    } else if (m.type === 'screen-ice' && pc) {
      if (remoteSet) await pc.addIceCandidate(m.candidate).catch(() => {});
      else pending.push(m.candidate);
    }
  });
  const syncVideoSize = () => {
    if (video.videoWidth && video.videoHeight) {
      aspect = video.videoWidth / video.videoHeight;
      screenMat.uniforms.uTexel.value.set(1 / video.videoWidth, 1 / video.videoHeight);
      layout();
    }
  };
  video.addEventListener('loadedmetadata', syncVideoSize);
  video.addEventListener('resize', syncVideoSize);

  function place() {
    if (group.userData.userPlaced) return;
    placeInFront(ctx, group, SIZES[sizeIdx].d, { y: 0.05 });
  }

  // Pointer → PC mouse, ~15 times a second while you point at the screen.
  let lastMove = 0;
  let lastKey = '';
  let lastPoll = 0;

  const api = {
    group,
    get isOpen() { return open; },
    get connected() { return connected; },
    open() {
      if (!open) place();
      open = true;
      presence.show();
      bar.redraw();
      layout();
      if (!connected) request();
      fetch('/pc/state').then((r) => r.json()).then((j) => { allowed = !!j.allowed; }).catch(() => {});
      ctx.sound.whoosh();
    },
    close() {
      open = false;
      presence.hide();
      video.muted = true;
      if (cast.desktopId) cast.send(cast.desktopId, { type: 'screen-close' });
      closePc();
      video.pause();
      video.srcObject = null;
      drawPlaceholder(WAIT_MSG);
    },
    openUrl(url) {
      fetch('/pc/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })
        .then((r) => {
          if (r.status === 403) ctx.toast('Switch on "Allow control from VR" on the PC page', 3000);
          else if (/netflix|primevideo|hotstar|disney/.test(url)) ctx.toast('Opening on the PC · DRM sites show black when shared', 3500);
          else ctx.toast(`Opening ${new URL(url).hostname.replace('www.', '')} on the PC`, 2000);
        }).catch(() => {});
      if (!open) api.open();
    },
    input,
    unlockSound() { if (open && video.muted && video.srcObject) { video.muted = false; video.play().catch(() => {}); } },
    update(t, dt) {
      presence.update(dt);
      const has = connected && video.readyState >= 2;
      screenMat.uniforms.uOpacity.value = damp(screenMat.uniforms.uOpacity.value, has ? 1 : 0, 6, dt);
      screen.visible = screenMat.uniforms.uOpacity.value > 0.01 && group.visible;
      placeholder.visible = !has;
      if (open && connected && performance.now() - lastPoll > 3000) {
        lastPoll = performance.now();
        fetch('/pc/state').then((r) => r.json()).then((j) => { allowed = !!j.allowed; }).catch(() => {});
      }
      if (!open || !connected || !allowed) return;
      // The mouse follows whichever pointer (head or either hand) is on the screen; the one that
      // pressed wins while a button is held.
      const ptr = ctx.gaze.pointers.find((q) => q.active && q.pressed === screen) || ctx.gaze.pointerOn(screen);
      if (ptr) {
        const now = performance.now();
        const p = uvOf(ptr.hit);
        if (p && pressStart && ptr.pressed === screen) {
          const dy = p.y - pressStart.lastY;
          if (Math.abs(p.y - pressStart.y) > 0.022 || pressStart.scrolled) {
            if (!pressStart.scrolled) {
              pressStart.scrolled = true;
              clearTimeout(rClickTimer);
            }
            if (Math.abs(dy) > 0.008 && now - lastMove > 50) {
              pressStart.lastY = p.y;
              lastMove = now;
              input({ type: 'scroll', delta: Math.round(-dy * 4200) });
            }
          }
        } else if (p && now - lastMove > 66) {
          const k = `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
          if (k !== lastKey) { lastKey = k; lastMove = now; input({ type: 'move', ...p }); }
        }
      }
    },
  };
  group.visible = false;
  return api;
}
