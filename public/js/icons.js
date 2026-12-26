// Minimal line icons, drawn as vectors (crisp at any size). One style for everything:
// 24-unit grid, round 1.8-unit strokes, no fills except tiny accents.
const P = {};
const path = (d) => (P[d] || (P[d] = new Path2D(d)));

function circle(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke(); }
function dot(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
function rrect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
  c.stroke();
}
const s = (c, d) => c.stroke(path(d));
const f = (c, d) => c.fill(path(d));

const ICONS = {
  home: (c) => { s(c, 'M3.5 11.2 12 4l8.5 7.2'); s(c, 'M6 9.6V20h12V9.6'); s(c, 'M10 20v-5h4v5'); },
  environments: (c) => { s(c, 'M2.5 19.5 9 9.5l4.2 6.3 2.6-3.6 5.7 7.3z'); circle(c, 17.2, 6, 2); },
  cinema: (c) => { rrect(c, 3, 5.5, 18, 13, 2.5); f(c, 'M10 9.2v5.6l4.8-2.8z'); },
  planets: (c) => {
    circle(c, 12, 12, 5);
    c.save(); c.translate(12, 12); c.rotate(-0.42);
    c.beginPath(); c.ellipse(0, 0, 10, 3, 0, -0.12, Math.PI + 0.12, false); c.stroke();
    c.restore();
  },
  showroom: (c) => { s(c, 'M12 3 20 7.5v9L12 21l-8-4.5v-9z'); s(c, 'M4 7.5l8 4.5 8-4.5'); s(c, 'M12 12v9'); },
  // ARC: a cube on a holographic turntable
  arc: (c) => {
    s(c, 'M12 2.8 17.5 5.9v6.2L12 15.2l-5.5-3.1V5.9z'); s(c, 'M6.5 5.9 12 9l5.5-3.1M12 9v6.2');
    c.beginPath(); c.ellipse(12, 18.2, 8.5, 2.6, 0, 0, Math.PI * 2); c.stroke();
  },
  explode: (c) => { rrect(c, 9, 9, 6, 6, 1.2); s(c, 'M3.5 3.5l3.5 3.5M20.5 3.5 17 7M3.5 20.5 7 17M20.5 20.5 17 17'); },
  spin: (c) => { s(c, 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3'); s(c, 'M19.8 3.8v3.6h-3.6'); },
  label: (c) => { s(c, 'M4 12.5V5a1 1 0 0 1 1-1h7.5l8 8-8.5 8.5z'); dot(c, 8.5, 8.5, 1.5); },
  // gauntlet: a raised palm with a glowing emitter
  repulsor: (c) => { s(c, 'M7 21v-6.5L5 9.5a1.4 1.4 0 0 1 2.5-1.2L9 11V4.8a1.4 1.4 0 0 1 2.8 0V10V3.8a1.4 1.4 0 0 1 2.8 0V10V5.2a1.4 1.4 0 0 1 2.8 0v8.3c0 2.2-.8 3.8-2.2 5V21'); circle(c, 12.4, 14.6, 1.9); },
  // boxing glove: padded fist, thumb seam and cuff
  boxing: (c) => { s(c, 'M7.5 20.5v-3.6C5.6 15.6 4.5 13.4 4.5 10.8 4.5 6.6 7.6 3.5 11.8 3.5h.9c3.9 0 6.8 2.9 6.8 6.7 0 2.9-1.3 5.2-3.3 6.6v3.7z'); s(c, 'M7.5 16.9h8.7'); s(c, 'M8.6 10.6c1.6-.9 3.6-.4 4.4 1.2'); },
  // walking figure
  walk: (c) => { circle(c, 13.2, 4.6, 1.8); s(c, 'M12.6 8.2l-1.9 5.6 3.1 3.1.6 4.6M10.7 13.8L8 21M12.4 8.6l3.4 3 2.9.6M11.8 9.4l-3.3 2.4-.6 3.1'); },
  music: (c) => { s(c, 'M9 17.5V6l11-2.2v11.5'); circle(c, 6.6, 17.6, 2.4); circle(c, 17.6, 15.4, 2.4); },
  widgets: (c) => { rrect(c, 4, 4, 7, 7, 2); rrect(c, 13, 4, 7, 7, 2); rrect(c, 4, 13, 7, 7, 2); rrect(c, 13, 13, 7, 7, 2); },
  display: (c) => { s(c, 'M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20'); circle(c, 15, 7, 2.4); circle(c, 9, 17, 2.4); },
  desktop: (c) => { rrect(c, 3, 4, 18, 12, 2); s(c, 'M9 20h6M12 16v4'); },
  jarvis: (c) => { circle(c, 12, 12, 8.5); circle(c, 12, 12, 3.2); s(c, 'M12 3.5V6.3M19.4 16.3l-2.4-1.4M4.6 16.3 7 14.9'); },
  hand: (c) => {
    s(c, 'M8 13V6.2a1.5 1.5 0 0 1 3 0V11M11 11V4.7a1.5 1.5 0 0 1 3 0V11M14 11V6.2a1.5 1.5 0 0 1 3 0V12');
    s(c, 'M17 12V9.2a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a6.2 6.2 0 0 1-4.8-2.3L3.8 15.6a1.6 1.6 0 0 1 2.4-2.1L8 15.2');
  },
  follow: (c) => { s(c, 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z'); s(c, 'M5 8h4M15 8h4'); },
  minus: (c) => { s(c, 'M6 12h12'); },
  plus: (c) => { s(c, 'M6 12h12M12 6v12'); },
  recenter: (c) => { circle(c, 12, 12, 6.5); s(c, 'M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4'); dot(c, 12, 12, 1.4); },
  exit: (c) => { s(c, 'M13.5 4.5h-7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7'); s(c, 'M10.5 12H20.5M17 8.5l3.5 3.5-3.5 3.5'); },
  clear: (c) => { s(c, 'M8 6V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-1'); rrect(c, 3, 8, 15, 13, 2); s(c, 'M8.2 12.3l4.6 4.6M12.8 12.3l-4.6 4.6'); },
  close: (c) => { s(c, 'M7 7l10 10M17 7 7 17'); },
  mic: (c) => { rrect(c, 9, 3, 6, 11, 3); s(c, 'M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21'); },
  back: (c) => { s(c, 'M15 5l-7 7 7 7'); },
  reload: (c) => { s(c, 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3'); s(c, 'M19.8 3.8v4.3h-4.3'); },
  up: (c) => { s(c, 'M5.5 15 12 8.5l6.5 6.5'); },
  down: (c) => { s(c, 'M5.5 9 12 15.5 18.5 9'); },
  playpause: (c) => { f(c, 'M5 6.5v11l8-5.5z'); s(c, 'M16 7v10M20 7v10'); },
  play: (c) => { f(c, 'M8 5.5v13l10.5-6.5z'); },
  voldown: (c) => { f(c, 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z'); s(c, 'M15.5 9.5a3.5 3.5 0 0 1 0 5'); },
  volup: (c) => { f(c, 'M3 9.5h3.5L11 5.5v13l-4.5-4H3z'); s(c, 'M14.5 9.5a3.5 3.5 0 0 1 0 5M17.5 6.5a8 8 0 0 1 0 11'); },
  fullscreen: (c) => { s(c, 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'); },
  camera: (c) => { s(c, 'M3.5 8.5a2 2 0 0 1 2-2h2.2l1.6-2h5.4l1.6 2h2.2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z'); circle(c, 12, 12.5, 3.6); },
  cameraOff: (c) => { s(c, 'M3.5 8.5a2 2 0 0 1 2-2h2.2l1.6-2h5.4l1.6 2h2.2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z'); circle(c, 12, 12.5, 3.2); s(c, 'M4 4l16 16'); },
  chart: (c) => { s(c, 'M4 20h16M7 16.5V12M11 16.5V7M15 16.5v-6M19 16.5V9'); },
  power: (c) => { s(c, 'M12 3.5V11'); s(c, 'M7.2 6.3a7.5 7.5 0 1 0 9.6 0'); },
  folder: (c) => { s(c, 'M3.5 7a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z'); },
  bell: (c) => { s(c, 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z'); s(c, 'M10 20.5a2 2 0 0 0 4 0'); },
  check: (c) => { s(c, 'M5 12.5l4.5 4.5L19 7.5'); },
  code: (c) => { s(c, 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5'); },
  bulb: (c) => { s(c, 'M9 18h6M10 21h4'); s(c, 'M8.5 15a6.5 6.5 0 1 1 7 0c-.6.5-1 1.2-1 2v1h-5v-1c0-.8-.4-1.5-1-2z'); },
  roomMap: (c) => { s(c, 'M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z'); s(c, 'M9 4v13.5M15 6.5V20'); },
  keyboard: (c) => { rrect(c, 2.5, 6, 19, 12, 2); s(c, 'M6 10h1.5M10 10h1.5M14 10h1.5M17.5 10h1M6 13.5h1.5M10 13.5h4M16.5 13.5h1.5'); },
  youtube: (c) => { rrect(c, 2.5, 5.5, 19, 13, 3.2); f(c, 'M10 9.2v5.6l5.2-2.8z'); },
  control: (c) => { s(c, 'M4 7h6M14 7h6M4 12h10M18 12h2M4 17h4M12 17h8'); circle(c, 12, 7, 2); circle(c, 16, 12, 2); circle(c, 10, 17, 2); },
  notes: (c) => { rrect(c, 4.5, 3.5, 15, 17, 2.2); s(c, 'M8 8.5h8M8 12.5h8M8 16.5h5'); },
  photos: (c) => { rrect(c, 3.5, 5, 17, 14, 2.2); circle(c, 9, 10, 1.8); s(c, 'M4.5 17.5l4.8-4.8 3.2 3.2 3.2-3.8 3.8 5.4'); },
  vision: (c) => { s(c, 'M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16'); s(c, 'M6 12s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4z'); circle(c, 12, 12, 1.8); },
  translate: (c) => { circle(c, 12, 12, 8.5); s(c, 'M3.8 12h16.4M12 3.5c2.6 2.5 4 5.4 4 8.5s-1.4 6-4 8.5M12 3.5C9.4 6 8 8.9 8 12s1.4 6 4 8.5'); },
  pinWall: (c) => {
    s(c, 'M12 3a5 5 0 0 1 5 5c0 3.8-5 8.8-5 8.8S7 11.8 7 8a5 5 0 0 1 5-5z');
    circle(c, 12, 8, 1.8);
    s(c, 'M4.5 20.5h15');
  },
  mindfulness: (c) => {
    circle(c, 12, 12, 2.2);
    for (let i = 0; i < 6; i++) {
      c.save();
      c.translate(12, 12);
      c.rotate((i * Math.PI) / 3);
      c.beginPath();
      c.ellipse(0, -5.2, 2.4, 4.2, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }
  },
  settings: (c) => {
    circle(c, 12, 12, 3.2);
    circle(c, 12, 12, 6.8);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      c.beginPath();
      c.moveTo(12 + Math.cos(a) * 6.8, 12 + Math.sin(a) * 6.8);
      c.lineTo(12 + Math.cos(a) * 9.6, 12 + Math.sin(a) * 9.6);
      c.stroke();
    }
  },
};

export const ICON_NAMES = Object.keys(ICONS);

// Draw icon `name` centred at (x, y), `size` pixels across.
export function drawIcon(c, name, x, y, size, { color = '#fff', weight = 1.8 } = {}) {
  const fn = ICONS[name];
  if (!fn) return false;
  c.save();
  c.translate(x - size / 2, y - size / 2);
  c.scale(size / 24, size / 24);
  c.strokeStyle = color;
  c.fillStyle = color;
  c.lineWidth = weight;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  fn(c);
  c.restore();
  return true;
}
