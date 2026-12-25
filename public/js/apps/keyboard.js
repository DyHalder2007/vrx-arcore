// Virtual Floating Spatial Keyboard + Voice Dictation for PC (/pc/input) and in-VR text entry.
import { makeWindow, makeButton, pillButton, placeInFront, Presence, roundRect, font, fitText } from '../ui.js';

const ROWS_LOWER = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '/'],
];
const ROWS_UPPER = [
  ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '?', ':'],
];

export function createKeyboardApp(ctx) {
  let shift = false;
  let buffer = '';
  let interim = '';
  let listening = false;

  function sendPc(payload) {
    fetch('/pc/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => {
      if (r.status === 403) ctx.toast('Enable "Allow control from VR" on laptop page', 2400);
    }).catch(() => {});
  }

  function typeText(str) {
    if (!str) return;
    buffer = (buffer + str).slice(-120);
    sendPc({ type: 'type', text: str });
    win.redraw();
  }

  function pressKey(keyName) {
    if (keyName === 'backspace') {
      buffer = buffer.slice(0, -1);
      sendPc({ type: 'key', key: 'backspace' });
    } else if (keyName === 'space') {
      buffer = (buffer + ' ').slice(-120);
      sendPc({ type: 'key', key: 'space' });
    } else if (keyName === 'enter') {
      sendPc({ type: 'key', key: 'enter' });
      buffer = '';
    }
    win.redraw();
  }

  function stopListening() {
    listening = false;
    interim = '';
    if (ctx.stopDictation) ctx.stopDictation();
    dictBtn.userData.redraw();
    win.redraw();
  }

  function toggleDictation() {
    if (listening) {
      stopListening();
      return;
    }
    if (!ctx.startDictation) {
      ctx.toast('Voice dictation unavailable', 2200);
      return;
    }
    listening = true;
    interim = '';
    dictBtn.userData.redraw();
    win.redraw();
    ctx.toast('🎙️ Listening… speak to type on PC', 2200);
    const ok = ctx.startDictation({
      onPartial: (txt) => {
        interim = txt;
        win.redraw();
      },
      onFinal: (txt) => {
        listening = false;
        interim = '';
        if (txt) {
          typeText(txt);
          ctx.toast(`Typed: "${txt}"`, 1800);
        }
        dictBtn.userData.redraw();
        win.redraw();
      },
      onError: (msg) => {
        listening = false;
        interim = '';
        dictBtn.userData.redraw();
        win.redraw();
        ctx.toast(`🎙️ ${msg}`, 2600);
      },
    });
    if (!ok) {
      listening = false;
      dictBtn.userData.redraw();
      win.redraw();
    }
  }

  const win = makeWindow(ctx, {
    w: 0.96, h: 0.56,
    onClose: () => api.close(),
    draw: (c, W, H, u) => {
      c.fillStyle = '#fff';
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.font = font(700, 2.4 * u);
      c.fillText(listening ? '🎙️ Listening… speak now' : '⌨️ Spatial Keyboard (PC Input)', 3.5 * u, 3.8 * u);
      // Live text buffer bar
      roundRect(c, 3.2 * u, 6.2 * u, W - 6.4 * u, 5.2 * u, 1.4 * u);
      c.fillStyle = 'rgba(10, 18, 32, 0.72)';
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = listening ? '#30d158' : 'rgba(95, 216, 255, 0.45)';
      c.stroke();
      const liveText = interim ? (buffer ? `${buffer} ${interim}` : interim) : buffer;
      const shown = liveText || (listening ? 'Listening for your voice…' : 'Tap keys or Dictate to type on your laptop…');
      c.fillStyle = interim ? '#7ef0a6' : (buffer ? '#ffffff' : 'rgba(255,255,255,0.45)');
      c.font = font(500, fitText(c, shown, 500, 2.0 * u, W - 10 * u));
      c.fillText(shown, 5 * u, 8.8 * u);
    },
  });
  ctx.world.add(win.group);
  const presence = new Presence(win.group);

  const keyButtons = [];
  const keyW = 0.080;
  const keyH = 0.068;
  const gapX = 0.009;
  const gapY = 0.010;

  ROWS_LOWER.forEach((row, rIdx) => {
    const y = 0.105 - rIdx * (keyH + gapY);
    row.forEach((_, cIdx) => {
      const x = (cIdx - (row.length - 1) / 2) * (keyW + gapX);
      const getChar = () => (shift ? ROWS_UPPER[rIdx][cIdx] : ROWS_LOWER[rIdx][cIdx]);
      const btn = makeButton(ctx, {
        w: keyW, h: keyH, ppm: 750,
        onSelect: () => {
          typeText(getChar());
          if (shift) {
            shift = false;
            redrawKeys();
          }
        },
        draw: (c, pw, ph) => {
          roundRect(c, 2, 2, pw - 4, ph - 4, ph * 0.22);
          c.fillStyle = 'rgba(255,255,255,0.14)';
          c.fill();
          c.lineWidth = 1.5;
          c.strokeStyle = 'rgba(255,255,255,0.28)';
          c.stroke();
          c.fillStyle = '#fff';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.font = font(600, ph * 0.46);
          c.fillText(getChar(), pw / 2, ph / 2 + 1);
        },
      });
      btn.position.set(x, y, 0);
      win.content.add(btn);
      keyButtons.push(btn);
    });
  });

  function redrawKeys() {
    for (const b of keyButtons) b.userData.redraw();
    shiftBtn.userData.redraw();
  }

  // Bottom action row: Shift, Dictate, Space, Backspace, Enter, Search YT
  const yBot = -0.215;
  const shiftBtn = pillButton(ctx, {
    w: 0.115, h: 0.064, label: '⇧ Shift', active: () => shift,
    onSelect: () => { shift = !shift; redrawKeys(); },
  });
  shiftBtn.position.set(-0.39, yBot, 0);

  const dictBtn = pillButton(ctx, {
    w: 0.155, h: 0.064, label: () => (listening ? '⏹ Stop' : '🎙️ Dictate'),
    active: () => listening, accent: '#30d158',
    onSelect: () => toggleDictation(),
  });
  dictBtn.position.set(-0.245, yBot, 0);

  const spaceBtn = pillButton(ctx, {
    w: 0.24, h: 0.064, label: 'Space',
    onSelect: () => pressKey('space'),
  });
  spaceBtn.position.set(-0.035, yBot, 0);

  const backBtn = pillButton(ctx, {
    w: 0.115, h: 0.064, label: '⌫ Del',
    onSelect: () => pressKey('backspace'),
  });
  backBtn.position.set(0.155, yBot, 0);

  const enterBtn = pillButton(ctx, {
    w: 0.125, h: 0.064, label: '↵ Enter', active: () => true, accent: '#0a84ff',
    onSelect: () => pressKey('enter'),
  });
  enterBtn.position.set(0.285, yBot, 0);

  const clrBtn = pillButton(ctx, {
    w: 0.09, h: 0.064, label: 'Clr',
    onSelect: () => { buffer = ''; win.redraw(); },
  });
  clrBtn.position.set(0.405, yBot, 0);

  win.content.add(shiftBtn, dictBtn, spaceBtn, backBtn, enterBtn, clrBtn);

  const api = {
    group: win.group,
    get isOpen() { return presence.open; },
    get text() { return buffer; },
    open() {
      placeInFront(ctx, win.group, 1.25, { y: -0.26 });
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
