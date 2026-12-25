// Live "Look & Ask" AI HUD / Camera Vision Scanner:
// Grabs 1 live passthrough frame on demand (0 idle FPS cost) and sends it to Gemini Vision (/api/vision)
// for instant Identify, Solve Math/Circuits, Read & Translate, Debug Code, or custom Voice Ask.
import { makeWindow, pillButton, placeInFront, Presence, roundRect, font } from '../ui.js';

function wrapLines(c, text, maxW, maxLines) {
  const paras = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (const p of paras) {
    const words = p.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (c.measureText(test).width <= maxW) line = test;
      else {
        out.push(line);
        line = words[i];
        if (out.length >= maxLines) break;
      }
    }
    if (out.length < maxLines) out.push(line);
    if (out.length >= maxLines) break;
  }
  return out.slice(0, maxLines);
}

function captureCameraFrame() {
  if (window.VRXNative && typeof window.VRXNative.captureFrame === 'function') {
    try {
      const d = String(window.VRXNative.captureFrame() || '');
      if (d.length > 100) return d;
    } catch (_) {}
  }
  const vid = document.getElementById('cam');
  if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
    const cv = document.createElement('canvas');
    cv.width = 640;
    cv.height = Math.round(640 * (vid.videoHeight / vid.videoWidth));
    const c = cv.getContext('2d');
    c.drawImage(vid, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.78);
  }
  return '';
}

export function createVisionHud(ctx) {
  let busy = false;
  let listening = false;
  let modeLabel = 'Ready';
  let statusMs = 0;
  let answerText = 'Look at any object, circuit, equation, sign, or screen — then tap a scan mode or Voice Ask.';
  let thumbImg = null;

  function speakAnswer() {
    if (!answerText || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(answerText.slice(0, 320));
      u.rate = 1.08;
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  async function runScan(mode, customPrompt = '', label = 'Scanning…') {
    if (busy) return;
    const frame = captureCameraFrame();
    if (!frame) {
      ctx.toast('📷 Camera passthrough must be ON to scan', 2400);
      return;
    }
    // Load thumbnail preview once (0 FPS cost)
    const img = new Image();
    img.onload = () => { thumbImg = img; win.redraw(); };
    img.src = frame.startsWith('data:') ? frame : `data:image/jpeg;base64,${frame}`;

    busy = true;
    modeLabel = label;
    answerText = 'Analyzing live camera view with Gemini Vision…';
    statusMs = 0;
    win.redraw();
    ctx.sound.tick();

    try {
      const r = await fetch('/api/vision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: frame, mode, prompt: customPrompt }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) {
        answerText = data.error || `Scan error (${r.status})`;
        ctx.toast(`👁️ ${answerText}`, 2600);
      } else {
        answerText = String(data.answer || '').trim() || 'No details detected.';
        statusMs = Number(data.ms) || 0;
        ctx.sound.blip(980, 0.08, 0.04, 'sine', 1.25);
      }
    } catch (e) {
      answerText = 'Network error reaching laptop server.js';
      ctx.toast('👁️ Could not reach server.js', 2200);
    } finally {
      busy = false;
      win.redraw();
    }
  }

  function voiceAsk() {
    if (listening) {
      listening = false;
      if (ctx.stopDictation) ctx.stopDictation();
      askBtn.userData.redraw();
      return;
    }
    if (!ctx.startDictation) { ctx.toast('Voice dictation unavailable', 2000); return; }
    // Capture the exact frame right when you look & tap Voice Ask!
    const snap = captureCameraFrame();
    if (!snap) { ctx.toast('📷 Turn ON camera passthrough first', 2200); return; }
    const img = new Image();
    img.onload = () => { thumbImg = img; win.redraw(); };
    img.src = snap.startsWith('data:') ? snap : `data:image/jpeg;base64,${snap}`;

    listening = true;
    modeLabel = '🎙️ Listening…';
    answerText = 'Ask anything about what you are looking at…';
    askBtn.userData.redraw();
    win.redraw();
    const ok = ctx.startDictation({
      onPartial: (t) => { answerText = `"${t}…"`; win.redraw(); },
      onFinal: async (q) => {
        listening = false;
        askBtn.userData.redraw();
        if (!q) { modeLabel = 'Ready'; win.redraw(); return; }
        busy = true;
        modeLabel = `Q: ${q.slice(0, 26)}`;
        answerText = 'Analyzing with Gemini Vision…';
        win.redraw();
        try {
          const r = await fetch('/api/vision', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: snap, mode: 'identify', prompt: q }),
          });
          const data = await r.json().catch(() => ({}));
          answerText = (!r.ok || data.error) ? (data.error || 'Vision scan failed') : String(data.answer || '');
          statusMs = Number(data.ms) || 0;
        } catch (_) {
          answerText = 'Network error reaching server.js';
        } finally {
          busy = false;
          win.redraw();
        }
      },
      onError: (msg) => {
        listening = false;
        modeLabel = 'Ready';
        askBtn.userData.redraw();
        win.redraw();
        ctx.toast(`🎙️ ${msg}`, 2200);
      },
    });
    if (!ok) { listening = false; askBtn.userData.redraw(); }
  }

  const win = makeWindow(ctx, {
    w: 1.04, h: 0.68,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      // Header
      c.fillStyle = '#5fd8ff';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = font(700, 2.7 * u);
      c.fillText('👁️ Look & Ask · AI Vision HUD', 3.6 * u, 4.4 * u);

      c.textAlign = 'right';
      c.fillStyle = busy ? '#ffd60a' : 'rgba(180,240,255,0.8)';
      c.font = font(600, 1.8 * u);
      const badge = statusMs > 0 ? `${modeLabel} · ${(statusMs / 1000).toFixed(1)}s` : modeLabel;
      c.fillText(badge, W - 3.6 * u, 4.4 * u);

      // Left camera snapshot frame
      const tx = 3.6 * u;
      const ty = 8.0 * u;
      const tw = 27.5 * u;
      const th = 34.0 * u;
      roundRect(c, tx, ty, tw, th, 1.6 * u);
      c.fillStyle = 'rgba(8, 18, 32, 0.85)';
      c.fill();
      c.lineWidth = 1.6;
      c.strokeStyle = busy ? '#ffd60a' : 'rgba(95, 216, 255, 0.5)';
      c.stroke();

      if (thumbImg) {
        c.save();
        roundRect(c, tx + 2, ty + 2, tw - 4, th - 4, 1.4 * u);
        c.clip();
        const ar = thumbImg.width / Math.max(1, thumbImg.height);
        const boxAr = tw / th;
        let dw = tw; let dh = th; let dx = tx; let dy = ty;
        if (ar > boxAr) { dw = th * ar; dx = tx - (dw - tw) / 2; }
        else { dh = tw / ar; dy = ty - (dh - th) / 2; }
        c.drawImage(thumbImg, dx, dy, dw, dh);
        c.restore();
      } else {
        c.fillStyle = 'rgba(255,255,255,0.45)';
        c.textAlign = 'center';
        c.font = font(500, 1.75 * u);
        c.fillText('Live Frame', tx + tw / 2, ty + th * 0.45);
        c.fillText('Preview', tx + tw / 2, ty + th * 0.55);
      }

      // Right AI Answer panel
      const ax = tx + tw + 2.4 * u;
      const aw = W - ax - 3.6 * u;
      roundRect(c, ax, ty, aw, th, 1.6 * u);
      c.fillStyle = 'rgba(10, 20, 36, 0.72)';
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = 'rgba(255,255,255,0.18)';
      c.stroke();

      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.fillStyle = '#ffffff';
      c.font = font(500, 1.95 * u);
      const lines = wrapLines(c, answerText, aw - 3.6 * u, 11);
      lines.forEach((ln, i) => {
        c.fillText(ln, ax + 1.8 * u, ty + 1.8 * u + i * 2.85 * u);
      });
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  // Row 1: Scan modes
  const y1 = -0.185;
  const idBtn = pillButton(ctx, { w: 0.175, h: 0.052, label: '👁️ Identify', accent: '#5fd8ff', onSelect: () => runScan('identify', '', 'Identify') });
  idBtn.position.set(-0.385, y1, 0);
  const solveBtn = pillButton(ctx, { w: 0.165, h: 0.052, label: '🧮 Solve', accent: '#ffd60a', onSelect: () => runScan('solve', '', 'Solve') });
  solveBtn.position.set(-0.202, y1, 0);
  const transBtn = pillButton(ctx, { w: 0.185, h: 0.052, label: '🌐 Read Text', accent: '#30d158', onSelect: () => runScan('translate', '', 'Read & Translate') });
  transBtn.position.set(-0.015, y1, 0);
  const codeBtn = pillButton(ctx, { w: 0.175, h: 0.052, label: '💻 Debug Code', accent: '#bf5af2', onSelect: () => runScan('code', '', 'Debug Code') });
  codeBtn.position.set(0.178, y1, 0);
  const askBtn = pillButton(ctx, {
    w: 0.185, h: 0.052, label: () => (listening ? '⏹ Stop' : '🎙️ Voice Ask'),
    active: () => listening, accent: '#30d158',
    onSelect: () => voiceAsk(),
  });
  askBtn.position.set(0.372, y1, 0);

  // Row 2: Output actions
  const y2 = -0.255;
  const speakBtn = pillButton(ctx, { w: 0.18, h: 0.048, label: '🔊 Read Aloud', onSelect: () => speakAnswer() });
  speakBtn.position.set(-0.20, y2, 0);
  const pcBtn = pillButton(ctx, {
    w: 0.20, h: 0.048, label: '📋 Send to PC', accent: '#5fd8ff',
    onSelect: () => {
      if (!answerText) return;
      fetch('/pc/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'type', text: answerText.replace(/\n+/g, ' ').slice(0, 400) }),
      }).then((r) => {
        if (r.status === 403) ctx.toast('Enable "Allow control from VR" on laptop page', 2400);
        else ctx.toast('📋 Vision answer typed to laptop', 1600);
      }).catch(() => {});
    },
  });
  pcBtn.position.set(0.02, y2, 0);
  const clearBtn = pillButton(ctx, {
    w: 0.15, h: 0.048, label: 'Clr',
    onSelect: () => { thumbImg = null; answerText = 'Ready for next scan.'; statusMs = 0; modeLabel = 'Ready'; win.redraw(); },
  });
  clearBtn.position.set(0.22, y2, 0);

  win.content.add(idBtn, solveBtn, transBtn, codeBtn, askBtn, speakBtn, pcBtn, clearBtn);

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, win.group, 1.38, { y: 0.03 });
      win.redraw();
      presence.show();
      ctx.sound.whoosh();
    },
    close() {
      if (listening && ctx.stopDictation) ctx.stopDictation();
      listening = false;
      presence.hide();
    },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
