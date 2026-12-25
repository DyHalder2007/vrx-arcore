// Low-Latency Live Voice Translator:
// Streams partial + final native Android speech directly to /api/translate (~80-150 ms)
// with continuous live subtitle loop, language swap, and optional TTS voice output.
import { makeWindow, pillButton, placeInFront, Presence, roundRect, font } from '../ui.js';

const LANGS = [
  { code: 'en', speech: 'en-US', name: 'English' },
  { code: 'hi', speech: 'hi-IN', name: 'Hindi' },
  { code: 'bn', speech: 'bn-IN', name: 'Bengali' },
  { code: 'ja', speech: 'ja-JP', name: 'Japanese' },
  { code: 'es', speech: 'es-ES', name: 'Spanish' },
  { code: 'fr', speech: 'fr-FR', name: 'French' },
  { code: 'de', speech: 'de-DE', name: 'German' },
];

function wrapLines(c, text, maxW, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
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
  return out.slice(0, maxLines);
}

export function createTranslatorApp(ctx) {
  let srcIdx = 1; // Default: Hindi -> English (tap From/To or Swap anytime)
  let dstIdx = 0;
  let active = false;
  let continuous = true;
  let autoSpeak = false;
  let heardText = '';
  let translatedText = '';
  let lastMs = 0;
  let partialTimer = 0;
  let loopTimer = 0;
  let inflight = null;
  let reqSeq = 0;

  const srcLang = () => LANGS[srcIdx];
  const dstLang = () => LANGS[dstIdx];

  async function translateNow(text, isFinal) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (inflight) { try { inflight.abort(); } catch (_) {} inflight = null; }
    const ac = new AbortController();
    inflight = ac;
    const mySeq = ++reqSeq;
    try {
      const r = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, from: srcLang().code, to: dstLang().code }),
        signal: ac.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (mySeq !== reqSeq) return;
      if (r.ok && data.text) {
        translatedText = data.text;
        lastMs = Number(data.ms) || 0;
        win.redraw();
        if (isFinal && autoSpeak) speakOut(translatedText);
      } else if (isFinal && data.error) {
        ctx.toast(`🌐 ${data.error}`, 2200);
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  function speakOut(text) {
    if (!text || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = dstLang().speech;
      u.rate = 1.08;
      // Briefly pause mic while TTS speaks so it doesn't hear itself
      if (active && ctx.stopDictation) ctx.stopDictation();
      u.onend = () => { if (active && continuous) scheduleNextListen(220); };
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  function scheduleNextListen(delayMs = 180) {
    clearTimeout(loopTimer);
    if (!active || !continuous || !api.isOpen) return;
    loopTimer = setTimeout(() => {
      if (active && api.isOpen) startOneTurn();
    }, delayMs);
  }

  function startOneTurn() {
    if (!ctx.startDictation) {
      active = false;
      ctx.toast('Voice dictation unavailable', 2000);
      redrawAll();
      return;
    }
    const ok = ctx.startDictation({
      lang: srcLang().speech,
      onPartial: (txt) => {
        heardText = txt;
        win.redraw();
        clearTimeout(partialTimer);
        partialTimer = setTimeout(() => translateNow(txt, false), 240);
      },
      onFinal: (txt) => {
        clearTimeout(partialTimer);
        if (txt) {
          heardText = txt;
          win.redraw();
          translateNow(txt, true);
        }
        if (active && continuous && !autoSpeak) scheduleNextListen(180);
        else if (!continuous) { active = false; redrawAll(); }
      },
      onError: (msg) => {
        clearTimeout(partialTimer);
        // On silence/no-match in continuous mode, silently re-arm so live captions stay seamless
        if (active && continuous && /No speech|timed out/i.test(msg)) {
          scheduleNextListen(260);
          return;
        }
        active = false;
        redrawAll();
        ctx.toast(`🌐 ${msg}`, 2200);
      },
    });
    if (!ok) { active = false; redrawAll(); }
  }

  function stopAll() {
    active = false;
    clearTimeout(partialTimer);
    clearTimeout(loopTimer);
    if (inflight) { try { inflight.abort(); } catch (_) {} inflight = null; }
    if (ctx.stopDictation) ctx.stopDictation();
    redrawAll();
  }

  function toggleListen() {
    if (active) { stopAll(); return; }
    active = true;
    redrawAll();
    ctx.toast(`🌐 Listening (${srcLang().name} → ${dstLang().name})`, 1800);
    startOneTurn();
  }

  const win = makeWindow(ctx, {
    w: 1.02, h: 0.56,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      // Header
      c.fillStyle = active ? '#30d158' : '#5fd8ff';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = font(700, 2.55 * u);
      c.fillText(active ? '🌐 LIVE Translator · Listening…' : '🌐 Low-Latency Voice Translator', 3.5 * u, 4.2 * u);

      c.textAlign = 'right';
      c.fillStyle = 'rgba(180,240,255,0.85)';
      c.font = font(600, 1.8 * u);
      const lat = lastMs > 0 ? `${lastMs} ms` : 'Ready';
      c.fillText(`${srcLang().name} → ${dstLang().name}  ·  ${lat}`, W - 3.5 * u, 4.2 * u);

      // Top box: Heard speech (source)
      roundRect(c, 3.4 * u, 7.6 * u, W - 6.8 * u, 11.2 * u, 1.4 * u);
      c.fillStyle = 'rgba(255,255,255,0.08)';
      c.fill();
      c.lineWidth = 1.4;
      c.strokeStyle = active ? 'rgba(48,209,88,0.65)' : 'rgba(255,255,255,0.18)';
      c.stroke();

      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.font = font(600, 1.45 * u);
      c.fillText(`HEARD (${srcLang().name.toUpperCase()})`, 5.0 * u, 8.8 * u);
      c.fillStyle = heardText ? '#ffffff' : 'rgba(255,255,255,0.4)';
      c.font = font(500, 2.05 * u);
      const hLines = wrapLines(c, heardText || 'Tap Start Live and speak…', W - 10.4 * u, 2);
      hLines.forEach((ln, i) => c.fillText(ln, 5.0 * u, 11.4 * u + i * 3.0 * u));

      // Bottom box: Translated subtitle (large, crisp AR subtitle style)
      roundRect(c, 3.4 * u, 20.2 * u, W - 6.8 * u, 17.5 * u, 1.6 * u);
      c.fillStyle = 'rgba(6, 18, 34, 0.85)';
      c.fill();
      c.lineWidth = 1.8;
      c.strokeStyle = 'rgba(95, 216, 255, 0.55)';
      c.stroke();

      c.fillStyle = '#5fd8ff';
      c.font = font(700, 1.45 * u);
      c.fillText(`TRANSLATION (${dstLang().name.toUpperCase()})`, 5.0 * u, 21.5 * u);
      c.fillStyle = '#ffffff';
      c.font = font(600, 2.55 * u);
      const tLines = wrapLines(c, translatedText || 'Live translated subtitles appear here…', W - 10.4 * u, 3);
      tLines.forEach((ln, i) => c.fillText(ln, 5.0 * u, 24.6 * u + i * 3.8 * u));
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  const btns = [];
  function redrawAll() {
    win.redraw();
    btns.forEach((b) => b.userData && b.userData.redraw && b.userData.redraw());
  }

  const yRow = -0.215;
  const liveBtn = pillButton(ctx, {
    w: 0.175, h: 0.056, label: () => (active ? '⏹ Stop Live' : '🎙️ Start Live'),
    active: () => active, accent: '#30d158',
    onSelect: () => toggleListen(),
  });
  liveBtn.position.set(-0.395, yRow, 0);

  const fromBtn = pillButton(ctx, {
    w: 0.155, h: 0.056, label: () => `In: ${srcLang().name}`,
    onSelect: () => {
      srcIdx = (srcIdx + 1) % LANGS.length;
      if (srcIdx === dstIdx) srcIdx = (srcIdx + 1) % LANGS.length;
      if (active) { if (ctx.stopDictation) ctx.stopDictation(); scheduleNextListen(120); }
      redrawAll();
    },
  });
  fromBtn.position.set(-0.218, yRow, 0);

  const swapBtn = pillButton(ctx, {
    w: 0.085, h: 0.056, label: '⇄',
    onSelect: () => {
      const tmp = srcIdx; srcIdx = dstIdx; dstIdx = tmp;
      if (active) { if (ctx.stopDictation) ctx.stopDictation(); scheduleNextListen(120); }
      redrawAll();
    },
  });
  swapBtn.position.set(-0.088, yRow, 0);

  const toBtn = pillButton(ctx, {
    w: 0.165, h: 0.056, label: () => `Out: ${dstLang().name}`,
    onSelect: () => {
      dstIdx = (dstIdx + 1) % LANGS.length;
      if (dstIdx === srcIdx) dstIdx = (dstIdx + 1) % LANGS.length;
      if (heardText) translateNow(heardText, false);
      redrawAll();
    },
  });
  toBtn.position.set(0.048, yRow, 0);

  const loopBtn = pillButton(ctx, {
    w: 0.145, h: 0.056, label: '🔁 Loop',
    active: () => continuous, accent: '#5fd8ff',
    onSelect: () => { continuous = !continuous; redrawAll(); },
  });
  loopBtn.position.set(0.215, yRow, 0);

  const speakBtn = pillButton(ctx, {
    w: 0.145, h: 0.056, label: '🔊 Speak',
    active: () => autoSpeak, accent: '#ffd60a',
    onSelect: () => { autoSpeak = !autoSpeak; redrawAll(); },
  });
  speakBtn.position.set(0.372, yRow, 0);

  btns.push(liveBtn, fromBtn, swapBtn, toBtn, loopBtn, speakBtn);
  win.content.add(...btns);

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, win.group, 1.32, { y: -0.14 });
      redrawAll();
      presence.show();
      ctx.sound.whoosh();
    },
    close() {
      stopAll();
      presence.hide();
    },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
