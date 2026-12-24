// YouTube & Web Quick-Pin Panel: voice-search YouTube, open pinned links on your PC screen,
// or save custom voice/keyboard searches as 1-tap spatial pins.
import { makeWindow, makeButton, pillButton, placeInFront, Presence, roundRect, font, fitText } from '../ui.js';

const PINS_KEY = 'neoview.web.pins.v1';
const DEFAULT_PINS = [
  { name: 'YouTube', url: 'https://www.youtube.com', color: '#ff3b30' },
  { name: 'Lo-Fi Beats', url: 'https://www.youtube.com/results?search_query=lofi+hip+hop+radio', color: '#af52de' },
  { name: '4K Space', url: 'https://www.youtube.com/results?search_query=4k+space+documentary', color: '#5856d6' },
  { name: 'Google', url: 'https://www.google.com', color: '#0a84ff' },
  { name: 'Gemini', url: 'https://gemini.google.com', color: '#32ade6' },
  { name: 'GitHub', url: 'https://github.com', color: '#636366' },
];

function loadPins() {
  try {
    const saved = JSON.parse(localStorage.getItem(PINS_KEY) || 'null');
    if (Array.isArray(saved) && saved.length) return saved;
  } catch (_) {}
  return DEFAULT_PINS.slice();
}

function savePins(list) {
  try { localStorage.setItem(PINS_KEY, JSON.stringify(list.slice(0, 6))); } catch (_) {}
}

export function createWebPanel(ctx) {
  let pins = loadPins();
  let lastQuery = '';
  let listening = false;
  let rec = null;

  function openLink(url, title) {
    fetch('/pc/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }).then((r) => {
      if (r.status === 403) ctx.toast('Switch on "Allow control from VR" on laptop page', 2600);
      else ctx.toast(`🌐 Opening ${title || 'link'} on PC`, 1800);
    }).catch(() => {});
    if (!ctx.apps.desktop || !ctx.apps.desktop.isOpen) ctx.launch('desktop');
  }

  function searchYouTube(query) {
    const q = String(query || '').trim();
    if (!q) return;
    lastQuery = q;
    win.redraw();
    const url = /^https?:\/\//i.test(q) ? q : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    openLink(url, `YouTube: ${q}`);
  }

  function voiceSearch() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      ctx.toast('Voice search not supported in this browser', 2200);
      return;
    }
    if (listening && rec) {
      try { rec.stop(); } catch (_) {}
      listening = false;
      voiceBtn.userData.redraw();
      return;
    }
    try {
      rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = false;
      listening = true;
      voiceBtn.userData.redraw();
      ctx.toast('🎙️ Say a YouTube video or website to open…', 2400);
      rec.onresult = (e) => {
        const text = e.results && e.results[0] && e.results[0][0] ? e.results[0][0].transcript.trim() : '';
        if (text) searchYouTube(text);
      };
      rec.onerror = () => { listening = false; voiceBtn.userData.redraw(); };
      rec.onend = () => { listening = false; voiceBtn.userData.redraw(); };
      rec.start();
    } catch (_) {
      listening = false;
      voiceBtn.userData.redraw();
    }
  }

  function pinLastQuery() {
    const q = (lastQuery || (ctx.apps.keyboard && ctx.apps.keyboard.text) || '').trim();
    if (!q) {
      ctx.toast('Voice-search or type something first to pin it', 2000);
      return;
    }
    const url = /^https?:\/\//i.test(q) ? q : `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    pins = [{ name: q.slice(0, 14), url, color: '#ff453a' }, ...pins.slice(0, 5)];
    savePins(pins);
    rebuildPinBtns();
    ctx.toast(`📌 Pinned "${q.slice(0, 14)}"`, 1800);
  }

  const win = makeWindow(ctx, {
    w: 0.84, h: 0.62,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      c.fillStyle = '#fff';
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.font = font(700, 3.0 * u);
      c.fillText('▶ YouTube & Quick-Pin', 3.5 * u, 4.8 * u);
      c.fillStyle = 'rgba(255,255,255,0.62)';
      c.font = font(500, 1.75 * u);
      const sub = lastQuery ? `Last search: "${lastQuery}"` : 'Voice-search YouTube or tap any pinned shortcut';
      c.fillText(sub.slice(0, 56), 3.5 * u, 8.4 * u);
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  // Top action buttons: Voice Search YouTube, Keyboard, Pin Last Search
  const voiceBtn = pillButton(ctx, {
    w: 0.28, h: 0.062, label: () => (listening ? '⏹ Listening…' : '🎙️ Voice YouTube'),
    active: () => listening, accent: '#ff453a',
    onSelect: () => voiceSearch(),
  });
  voiceBtn.position.set(-0.24, 0.12, 0);

  const kbBtn = pillButton(ctx, {
    w: 0.22, h: 0.062, label: '⌨️ Keyboard',
    onSelect: () => ctx.launch('keyboard'),
  });
  kbBtn.position.set(0.03, 0.12, 0);

  const pinBtn = pillButton(ctx, {
    w: 0.22, h: 0.062, label: '📌 Pin Search',
    onSelect: () => pinLastQuery(),
  });
  pinBtn.position.set(0.27, 0.12, 0);
  win.content.add(voiceBtn, kbBtn, pinBtn);

  // 2x3 grid of pinned shortcuts
  const pinMeshes = [];
  function rebuildPinBtns() {
    for (const m of pinMeshes) {
      if (m.userData.face) ctx.gaze.remove(m.userData.face);
      win.content.remove(m);
    }
    pinMeshes.length = 0;
    const cols = 3;
    const cw = 0.235;
    const ch = 0.135;
    const gx = 0.025;
    const gy = 0.025;
    pins.slice(0, 6).forEach((p, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = (col - 1) * (cw + gx);
      const y = -0.02 - row * (ch + gy);
      const b = makeButton(ctx, {
        w: cw, h: ch, ppm: 750,
        onSelect: () => openLink(p.url, p.name),
        draw: (c, pw, ph) => {
          roundRect(c, 2, 2, pw - 4, ph - 4, ph * 0.2);
          c.fillStyle = 'rgba(18, 28, 46, 0.82)';
          c.fill();
          c.lineWidth = 2;
          c.strokeStyle = 'rgba(255,255,255,0.32)';
          c.stroke();
          // Color accent pill on left
          roundRect(c, 12, ph * 0.24, 10, ph * 0.52, 5);
          c.fillStyle = p.color || '#0a84ff';
          c.fill();
          c.fillStyle = '#fff';
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          const sz = fitText(c, p.name, 700, ph * 0.26, pw - 42);
          c.font = font(700, sz);
          c.fillText(p.name, 32, ph * 0.44);
          c.fillStyle = 'rgba(255,255,255,0.5)';
          c.font = font(500, ph * 0.16);
          c.fillText('Tap to open →', 32, ph * 0.72);
        },
      });
      b.position.set(x, y, 0);
      win.content.add(b);
      pinMeshes.push(b);
    });
  }
  rebuildPinBtns();

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, win.group, 1.48, { y: 0.0 });
      win.redraw();
      presence.show();
      ctx.sound.whoosh();
    },
    close() {
      if (listening && rec) { try { rec.stop(); } catch (_) {} listening = false; }
      presence.hide();
    },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
