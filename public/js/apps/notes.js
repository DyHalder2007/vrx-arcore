// Spatial Notes: floating voice-dictated sticky notes persisted in localStorage,
// with 1-tap Send-to-PC typing. Redraws only on user interaction (0 idle FPS cost).
import { makeWindow, pillButton, placeInFront, Presence, roundRect, font } from '../ui.js';

const STORAGE_KEY = 'neoview.notes.v1';

function loadNotes() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (Array.isArray(arr) && arr.length) return arr;
  } catch (_) {}
  return [{ title: 'Note 1', text: 'Tap Dictate to speak a note, or send it directly to your laptop.' }];
}

function saveNotes(list) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch (_) {}
}

function wrapLines(c, text, maxW, maxLines) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (c.measureText(test).width <= maxW) line = test;
      else {
        lines.push(line);
        line = words[i];
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) lines.push(line);
    if (lines.length >= maxLines) break;
  }
  return lines.slice(0, maxLines);
}

export function createNotesApp(ctx) {
  let notes = loadNotes();
  let idx = 0;
  let listening = false;
  let interim = '';

  const cur = () => notes[idx] || notes[0];

  function stopListening() {
    listening = false;
    interim = '';
    if (ctx.stopDictation) ctx.stopDictation();
    dictBtn.userData.redraw();
    win.redraw();
  }

  function toggleDictate() {
    if (listening) { stopListening(); return; }
    if (!ctx.startDictation) { ctx.toast('Voice dictation unavailable', 2000); return; }
    listening = true;
    interim = '';
    dictBtn.userData.redraw();
    win.redraw();
    ctx.toast('🎙️ Speak to add to your note…', 2000);
    const ok = ctx.startDictation({
      onPartial: (txt) => { interim = txt; win.redraw(); },
      onFinal: (txt) => {
        listening = false;
        interim = '';
        if (txt) {
          const n = cur();
          const base = n.text === 'Tap Dictate to speak a note, or send it directly to your laptop.' ? '' : n.text;
          n.text = base ? `${base}\n${txt}` : txt;
          saveNotes(notes);
          ctx.toast('📝 Note saved', 1400);
        }
        dictBtn.userData.redraw();
        win.redraw();
      },
      onError: (msg) => {
        listening = false;
        interim = '';
        dictBtn.userData.redraw();
        win.redraw();
        ctx.toast(`🎙️ ${msg}`, 2400);
      },
    });
    if (!ok) { listening = false; dictBtn.userData.redraw(); win.redraw(); }
  }

  const win = makeWindow(ctx, {
    w: 0.78, h: 0.64,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      const n = cur();
      c.fillStyle = '#ffd60a';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = font(700, 2.7 * u);
      c.fillText(`📝 ${n.title}`, 3.6 * u, 4.6 * u);

      c.textAlign = 'right';
      c.fillStyle = 'rgba(255,255,255,0.6)';
      c.font = font(600, 1.8 * u);
      c.fillText(`${idx + 1} / ${notes.length}`, W - 3.6 * u, 4.6 * u);

      // Note card area
      roundRect(c, 3.4 * u, 7.6 * u, W - 6.8 * u, 37.5 * u, 1.8 * u);
      c.fillStyle = 'rgba(255, 224, 102, 0.10)';
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = listening ? '#30d158' : 'rgba(255, 214, 10, 0.38)';
      c.stroke();

      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.font = font(500, 2.05 * u);
      const body = interim ? `${n.text ? `${n.text}\n` : ''}${interim}…` : (n.text || 'Empty note — tap Dictate to speak.');
      const lines = wrapLines(c, body, W - 11.2 * u, 11);
      lines.forEach((ln, i) => {
        c.fillStyle = (interim && i === lines.length - 1) ? '#7ef0a6' : (n.text ? '#ffffff' : 'rgba(255,255,255,0.45)');
        c.fillText(ln, 5.4 * u, 10.0 * u + i * 3.1 * u);
      });
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  const yBtn = -0.235;
  const prevBtn = pillButton(ctx, {
    w: 0.085, h: 0.056, label: '◀',
    onSelect: () => { idx = (idx - 1 + notes.length) % notes.length; win.redraw(); },
  });
  prevBtn.position.set(-0.315, yBtn, 0);

  const nextBtn = pillButton(ctx, {
    w: 0.085, h: 0.056, label: '▶',
    onSelect: () => { idx = (idx + 1) % notes.length; win.redraw(); },
  });
  nextBtn.position.set(-0.220, yBtn, 0);

  const dictBtn = pillButton(ctx, {
    w: 0.165, h: 0.056, label: () => (listening ? '⏹ Stop' : '🎙️ Dictate'),
    active: () => listening, accent: '#30d158',
    onSelect: () => toggleDictate(),
  });
  dictBtn.position.set(-0.082, yBtn, 0);

  const newBtn = pillButton(ctx, {
    w: 0.105, h: 0.056, label: '+ New',
    onSelect: () => {
      notes.push({ title: `Note ${notes.length + 1}`, text: '' });
      idx = notes.length - 1;
      saveNotes(notes);
      win.redraw();
    },
  });
  newBtn.position.set(0.068, yBtn, 0);

  const sendBtn = pillButton(ctx, {
    w: 0.135, h: 0.056, label: '📋 To PC', accent: '#5fd8ff',
    onSelect: () => {
      const txt = (cur().text || '').trim();
      if (!txt) { ctx.toast('Note is empty', 1400); return; }
      fetch('/pc/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'type', text: txt.replace(/\n+/g, ' ') }),
      }).then((r) => {
        if (r.status === 403) ctx.toast('Enable "Allow control from VR" on laptop page', 2400);
        else ctx.toast('📋 Sent note to laptop', 1600);
      }).catch(() => {});
    },
  });
  sendBtn.position.set(0.198, yBtn, 0);

  const clrBtn = pillButton(ctx, {
    w: 0.085, h: 0.056, label: 'Clr',
    onSelect: () => {
      cur().text = '';
      saveNotes(notes);
      win.redraw();
    },
  });
  clrBtn.position.set(0.318, yBtn, 0);

  win.content.add(prevBtn, nextBtn, dictBtn, newBtn, sendBtn, clrBtn);

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    open() {
      placeInFront(ctx, win.group, 1.32, { yaw: 0.34, y: -0.02 });
      win.redraw();
      presence.show();
      ctx.sound.whoosh();
    },
    close() {
      if (listening) stopListening();
      presence.hide();
    },
    update(t, dt) { presence.update(dt); },
  };
  return api;
}
