// NeoView local HTTPS server.
// iPhone Safari only allows camera access on HTTPS, so this serves ./public over HTTPS
// with a self-signed certificate that covers every local IP (made with OpenSSL on first run).
// Run: node server.js   (or start.bat). JARVIS: put ANTHROPIC_API_KEY in a .env file next to this
// file, or have the Claude Code CLI logged in on this PC.

const https = require('https');
const http = require('http');
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

// .env next to this file (KEY=value lines): ANTHROPIC_API_KEY, JARVIS_MODEL, PORT ...
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch (_) { /* no .env */ }

const ROOT = path.join(__dirname, 'public');
const CERT_DIR = path.join(__dirname, 'cert');
const HTTPS_PORT = Number(process.env.PORT) || 8443;
const HTTP_PORT = Number(process.env.HTTP_PORT) || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.geojson': 'application/geo+json',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.geojson', '.wasm']);
const gzipCache = new Map(); // filePath -> { mtimeMs, buf }
let gzipCacheBytes = 0;
const GZIP_CACHE_MAX_BYTES = 25 * 1024 * 1024;

function localIPs() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

function findOpenSSL() {
  const candidates = [
    process.env.OPENSSL,
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: 'ignore' });
      return c;
    } catch (_) { /* try next */ }
  }
  return null;
}

function ensureCert(ips) {
  const keyFile = path.join(CERT_DIR, 'key.pem');
  const crtFile = path.join(CERT_DIR, 'cert.pem');
  const pfxFile = path.join(CERT_DIR, 'cert.pfx');
  const stampFile = path.join(CERT_DIR, 'ips.txt');
  const want = [...ips].sort().join(',');
  const fresh = fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === want;

  if (fresh && fs.existsSync(keyFile) && fs.existsSync(crtFile)) {
    return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(crtFile) };
  }
  if (fresh && fs.existsSync(pfxFile)) {
    return { pfx: fs.readFileSync(pfxFile), passphrase: PFX_PASS };
  }

  for (const f of [keyFile, crtFile, pfxFile]) fs.rmSync(f, { force: true });
  fs.mkdirSync(CERT_DIR, { recursive: true });

  const openssl = findOpenSSL();
  let creds;
  if (openssl) {
    creds = certWithOpenSSL(openssl, ips, keyFile, crtFile);
  } else if (process.platform === 'win32') {
    creds = certWithWindows(ips, pfxFile);
  } else {
    console.error('\n  OpenSSL not found. Install OpenSSL or set OPENSSL=/path/to/openssl\n');
    process.exit(1);
  }
  fs.writeFileSync(stampFile, want);
  console.log('  Created a new self-signed certificate for:', ips.join(', ') || 'localhost');
  return creds;
}

function certWithOpenSSL(openssl, ips, keyFile, crtFile) {
  const san = ['DNS:localhost', 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`)].join(',');
  const cnf = path.join(CERT_DIR, 'openssl.cnf');
  fs.writeFileSync(cnf, [
    '[req]',
    'distinguished_name = dn',
    'x509_extensions = v3',
    'prompt = no',
    '[dn]',
    'CN = NeoView Local',
    '[v3]',
    `subjectAltName = ${san}`,
    'basicConstraints = critical,CA:FALSE',
    'keyUsage = critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage = serverAuth',
    '',
  ].join('\n'));
  execFileSync(openssl, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365',
    '-keyout', keyFile, '-out', crtFile, '-config', cnf,
  ], { stdio: 'ignore' });
  return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(crtFile) };
}

// No OpenSSL on this Windows PC: make the certificate with Windows' built-in tools instead.
const PFX_PASS = 'neoview';
function certWithWindows(ips, pfxFile) {
  const san = ['DNS=localhost', 'IPAddress=127.0.0.1', ...ips.map((ip) => `IPAddress=${ip}`)].join('&');
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$c = New-SelfSignedCertificate -Subject "CN=NeoView Local" -TextExtension @("2.5.29.17={text}${san}") ` +
      '-CertStoreLocation Cert:\\CurrentUser\\My -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048 ' +
      '-HashAlgorithm SHA256 -NotAfter (Get-Date).AddDays(365)',
    `$pw = ConvertTo-SecureString -String "${PFX_PASS}" -Force -AsPlainText`,
    `Export-PfxCertificate -Cert $c -FilePath "${pfxFile}" -Password $pw | Out-Null`,
    'Remove-Item $c.PSPath',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { input: script, stdio: ['pipe', 'ignore', 'inherit'] });
  return { pfx: fs.readFileSync(pfxFile), passphrase: PFX_PASS };
}

function serveStatic(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'https://x').pathname);
  } catch (_) {
    res.writeHead(400).end('Bad request');
    return;
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const filePath = path.normalize(path.join(ROOT, urlPath));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    // Big files that never change (hand-tracking model, wasm, three.js, icons, panoramas,
    // videos, ARC textures) are cached; the app's own code is always fetched fresh.
    const ext = path.extname(filePath).toLowerCase();
    const stable = /^\/(vendor|assets|media|textures|geo)\//.test(urlPath);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': stable ? 'public, max-age=604800' : 'no-store',
      'Accept-Ranges': 'bytes',
    };
    // Byte ranges: Safari only plays video that it can fetch in pieces.
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
        return;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(filePath, { start, end }).on('error', () => res.destroy()).pipe(res);
      return;
    }
    // Fast gzip compression for JS/HTML/CSS/JSON/WASM/GeoJSON over Wi-Fi (~70-80% smaller).
    const canGzip = req.method === 'GET' && st.size >= 1024 && COMPRESSIBLE.has(ext) && /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
    if (canGzip) {
      const cached = stable ? gzipCache.get(filePath) : null;
      if (cached && cached.mtimeMs === st.mtimeMs) {
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': cached.buf.length });
        res.end(cached.buf);
        return;
      }
      if (stable && st.size <= 8 * 1024 * 1024) {
        fs.readFile(filePath, (rErr, data) => {
          if (rErr) { res.destroy(); return; }
          zlib.gzip(data, { level: 6 }, (zErr, gz) => {
            if (zErr) { res.destroy(); return; }
            if (gzipCacheBytes + gz.length <= GZIP_CACHE_MAX_BYTES) {
              if (cached) gzipCacheBytes -= cached.buf.length;
              gzipCache.set(filePath, { mtimeMs: st.mtimeMs, buf: gz });
              gzipCacheBytes += gz.length;
            }
            res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': gz.length });
            res.end(gz);
          });
        });
        return;
      }
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(zlib.createGzip({ level: 1 })).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
  });
}

// ---------------------------------------------------------------------------
// Live view signalling: the headset (role=phone) and live viewers (role=viewer) find each
// other here, then stream directly to each other with WebRTC. Server-Sent Events carry
// messages to each page; pages send messages with POST /signal/send.
// ---------------------------------------------------------------------------
const peers = new Map(); // id -> { role, res }

function push(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

function handleSignal(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/signal/events') {
    const role = ['phone', 'desktop'].includes(url.searchParams.get('role')) ? url.searchParams.get('role') : 'viewer';
    const id = (url.searchParams.get('id') || '').replace(/[^\w-]/g, '').slice(0, 40) || crypto.randomUUID();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    req.socket.setTimeout(0);
    req.socket.setKeepAlive(true);
    const old = peers.get(id);
    if (old) old.res.end();
    peers.set(id, { role, res });
    push(res, { type: 'hello', id });
    // Introduce the new page to the others: phones meet viewers (live view) and desktops (PC screen).
    for (const [pid, p] of peers) {
      if (pid === id) continue;
      if (role === 'viewer' && p.role === 'phone') push(p.res, { type: 'viewer-join', from: id });
      if (role === 'desktop' && p.role === 'phone') { push(p.res, { type: 'desktop-join', from: id }); push(res, { type: 'phone-join', from: pid }); }
      if (role === 'phone' && p.role === 'viewer') { push(res, { type: 'viewer-join', from: pid }); push(p.res, { type: 'phone-join', from: id }); }
      if (role === 'phone' && p.role === 'desktop') { push(res, { type: 'desktop-join', from: pid }); push(p.res, { type: 'phone-join', from: id }); }
    }
    console.log(`  [live] ${role} connected (${[...peers.values()].filter((p) => p.role === 'viewer').length} viewer(s))`);
    const hb = setInterval(() => res.write(': hb\n\n'), 15000);
    req.on('close', () => {
      clearInterval(hb);
      if (peers.get(id) && peers.get(id).res === res) {
        peers.delete(id);
        for (const p of peers.values()) push(p.res, { type: 'peer-leave', from: id, role });
        console.log(`  [live] ${role} left`);
      }
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/signal/send') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 512 * 1024) req.destroy(); });
    req.on('end', () => {
      try {
        const { to, from, data } = JSON.parse(body);
        const msg = { ...data, from };
        if (to === 'viewers') {
          for (const p of peers.values()) if (p.role === 'viewer') push(p.res, msg);
        } else if (peers.has(to)) {
          push(peers.get(to).res, msg);
        }
        res.writeHead(204).end();
      } catch (_) {
        res.writeHead(400).end();
      }
    });
    return;
  }
  res.writeHead(404).end();
}

// ---------------------------------------------------------------------------
// Stage 3 UDP 5005 tracker bridge (ESP32 + MPU6050 + ArUco / MediaPipe webcam fallback)
// Listens on UDP 5005 and broadcasts latest JSON packets to the headset over SSE (/tracker/events).
// ---------------------------------------------------------------------------
const TRACKER_UDP_PORT = Number(process.env.TRACKER_UDP_PORT) || 5005;
const trackerClients = new Set();
let trackerLatest = null;
let trackerLastAt = 0;
let trackerLastPush = 0;
let trackerLastPeer = '';

try {
  const udp = dgram.createSocket('udp4');
  udp.on('error', (err) => console.warn(`  [tracker] UDP ${TRACKER_UDP_PORT} skipped (${err.code || err.message})`));
  udp.on('message', (buf, rinfo) => {
    try {
      const raw = buf.toString('utf8').trim();
      if (!raw || raw[0] !== '{') return;
      const peer = `${rinfo.address}:${rinfo.port}`;
      if (raw.includes('"discover"')) {
        const ack = Buffer.from('VRX_ACK');
        udp.send(ack, rinfo.port, rinfo.address);
        if (trackerLastPeer !== peer) {
          trackerLastPeer = peer;
          console.log(`  [tracker] ESP32 discovered at ${peer} -> sent VRX_ACK`);
        }
        return;
      }
      if (trackerLastPeer !== peer) {
        trackerLastPeer = peer;
        console.log(`  [tracker] Controller connected from ${peer}`);
      }
      trackerLatest = raw;
      const now = Date.now();
      trackerLastAt = now;
      // Low-latency 6 ms (~166 Hz) bridge; always flush tap/recenter pulses immediately.
      const urgent = /"(?:tap|recenter)"\s*:\s*[1-9]/.test(raw);
      if (trackerClients.size && (urgent || now - trackerLastPush >= 6)) {
        trackerLastPush = now;
        const payload = `data: ${raw}\n\n`;
        for (const res of trackerClients) res.write(payload);
      }
    } catch (_) { /* ignore malformed packet */ }
  });
  udp.bind(TRACKER_UDP_PORT, '0.0.0.0', () => {
    try { udp.setBroadcast(true); } catch (_) { /* optional */ }
    console.log(`  [tracker] UDP 6-DOF bridge listening on port ${TRACKER_UDP_PORT}`);
  });
} catch (err) {
  console.warn(`  [tracker] UDP init failed: ${err.message}`);
}

function handleTracker(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/tracker/state') {
    return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ port: TRACKER_UDP_PORT, active: Date.now() - trackerLastAt < 1000, clients: trackerClients.size }));
  }
  if (req.method === 'GET' && url.pathname === '/tracker/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true); // Disable TCP Nagle buffering for instant IMU delivery
    req.socket.setKeepAlive(true);
    trackerClients.add(res);
    if (trackerLatest && Date.now() - trackerLastAt < 1000) res.write(`data: ${trackerLatest}\n\n`);
    const hb = setInterval(() => res.write(': hb\n\n'), 15000);
    req.on('close', () => { clearInterval(hb); trackerClients.delete(res); });
    return;
  }
  res.writeHead(404).end();
}



// ---------------------------------------------------------------------------
// PC control: the headset can move/click the mouse, scroll, press media keys and open
// websites on this PC, but only while /desktop.html (opened on this PC) has
// "Allow control from VR" switched on. That switch only works from this PC itself.
// ---------------------------------------------------------------------------
const { spawn } = require('child_process');
const pc = { allowed: false, bounds: null, ps: null, lastMove: '' };

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > limit) { req.destroy(); reject(new Error('too big')); } });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// One long-lived PowerShell that knows the Windows mouse/keyboard functions.
function inputHost() {
  if (pc.ps || process.platform !== 'win32') return pc.ps;
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const cs = 'using System; using System.Runtime.InteropServices; public static class NV { ' +
    '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); ' +
    '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e); ' +
    '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e); ' +
    '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }';
  ps.stdin.write(`Add-Type -TypeDefinition '${cs}'\n`);
  ps.stdin.write('[void][NV]::SetProcessDPIAware(); Add-Type -AssemblyName System.Windows.Forms\n');
  ps.stdin.write('$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "BOUNDS $($b.X) $($b.Y) $($b.Width) $($b.Height)"\n');
  ps.stdout.on('data', (d) => {
    const m = /BOUNDS (-?\d+) (-?\d+) (\d+) (\d+)/.exec(String(d));
    if (m) { pc.bounds = { x: +m[1], y: +m[2], w: +m[3], h: +m[4] }; console.log(`  [pc] control ready, screen ${m[3]}x${m[4]}`); }
  });
  ps.stderr.on('data', (d) => console.warn('  [pc]', String(d).trim()));
  ps.on('exit', () => { pc.ps = null; });
  pc.ps = ps;
  return ps;
}

function ps(line) { const h = inputHost(); if (h) h.stdin.write(`${line}\n`); }

const VK = {
  space: 0x20, enter: 0x0d, esc: 0x1b, left: 0x25, up: 0x26, right: 0x27, down: 0x28, f5: 0x74, f: 0x46, k: 0x4b, m: 0x4d,
  'vol-up': 0xaf, 'vol-down': 0xae, mute: 0xad, 'play-pause': 0xb3, 'next-track': 0xb0, 'prev-track': 0xb1,
  back: 0xa6, forward: 0xa7, home: 0x24, end: 0x23, pgup: 0x21, pgdn: 0x22, tab: 0x09, backspace: 0x08,
};
const KEYUP = 2;

function toScreen(x, y) {
  const b = pc.bounds || { x: 0, y: 0, w: 1920, h: 1080 };
  return [Math.round(b.x + Math.min(1, Math.max(0, x)) * (b.w - 1)), Math.round(b.y + Math.min(1, Math.max(0, y)) * (b.h - 1))];
}

// SendKeys treats + ^ % ~ ( ) { } [ ] as commands: wrap them in braces to type them literally.
const sendKeysText = (t) => String(t).replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`).replace(/'/g, "''").replace(/[\r\n]+/g, ' ');

function pcInput(m) {
  const n = (v) => Number(v) || 0;
  switch (m.type) {
    case 'move': {
      const [x, y] = toScreen(n(m.x), n(m.y));
      const key = `${x},${y}`;
      if (key !== pc.lastMove) { pc.lastMove = key; ps(`[void][NV]::SetCursorPos(${x}, ${y})`); }
      break;
    }
    case 'down': case 'up': case 'click': {
      if (m.x !== undefined) { const [x, y] = toScreen(n(m.x), n(m.y)); ps(`[void][NV]::SetCursorPos(${x}, ${y})`); }
      const right = m.button === 'right';
      const down = right ? 0x08 : 0x02;
      const up = right ? 0x10 : 0x04;
      if (m.type !== 'up') ps(`[NV]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)`);
      if (m.type !== 'down') ps(`[NV]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)`);
      break;
    }
    case 'scroll':
      ps(`[NV]::mouse_event(0x0800, 0, 0, ${Math.round(Math.max(-2400, Math.min(2400, n(m.delta))))}, [UIntPtr]::Zero)`);
      break;
    case 'key': {
      const vk = VK[m.key];
      if (vk) ps(`[NV]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero); [NV]::keybd_event(${vk}, 0, ${KEYUP}, [UIntPtr]::Zero)`);
      break;
    }
    case 'type':
      if (m.text) ps(`[System.Windows.Forms.SendKeys]::SendWait('${sendKeysText(String(m.text).slice(0, 500))}')`);
      break;
    default:
  }
}

function openUrl(u) {
  let url;
  try { url = new URL(u); } catch (_) { return false; }
  if (!['http:', 'https:'].includes(url.protocol)) return false;
  // No shell involved, so nothing in the URL can run as a command.
  spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url.href], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return true;
}

let speakProc = null;
function speakOnPc(text) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Windows only'));
    if (speakProc) { try { speakProc.kill(); } catch (_) {} speakProc = null; }
    const safe = String(text || '').slice(0, 600).replace(/'/g, "''");
    const script = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = 1; $s.Speak('${safe}')`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: 'ignore', windowsHide: true });
    speakProc = child;
    child.on('error', (e) => { if (speakProc === child) speakProc = null; reject(e); });
    child.on('close', () => { if (speakProc === child) speakProc = null; resolve(); });
  });
}

async function handlePc(req, res, url) {
  const json = (code, obj) => res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));
  try {
    if (req.method === 'GET' && url.pathname === '/pc/state') return json(200, { allowed: pc.allowed, bounds: pc.bounds });
    const body = await readBody(req);
    if (url.pathname === '/pc/speak') {
      if (!body.text) return json(400, { error: 'empty' });
      await speakOnPc(body.text);
      return json(200, { ok: true });
    }
    if (url.pathname === '/pc/allow') {
      if (!isLoopback(req)) return json(403, { error: 'Only the PC itself can allow control.' });
      pc.allowed = !!body.on;
      if (pc.allowed) inputHost();
      console.log(`  [pc] control from VR ${pc.allowed ? 'ALLOWED' : 'off'}`);
      return json(200, { allowed: pc.allowed, bounds: pc.bounds });
    }
    if (!pc.allowed) return json(403, { error: 'Control is off. Switch on "Allow control from VR" on the PC.' });
    if (url.pathname === '/pc/input') { pcInput(body); return json(200, { ok: true }); }
    if (url.pathname === '/pc/open') return json(openUrl(body.url) ? 200 : 400, { ok: true });
    return json(404, { error: 'unknown' });
  } catch (err) {
    return json(400, { error: String(err.message || err) });
  }
}

// ---------------------------------------------------------------------------
// JARVIS: the headset sends what you said (plus what's on screen); Claude answers with a
// short spoken reply and a list of actions from a fixed menu, which the headset performs.
// Two ways to reach Claude:
//  · an Anthropic API key (ANTHROPIC_API_KEY in .env): the official SDK, with web search for tasks;
//  · otherwise the Claude Code CLI that is logged in on this PC (no API key needed).
// ---------------------------------------------------------------------------
const JARVIS_MODEL = process.env.JARVIS_MODEL || 'claude-opus-5-5';

function findClaude() {
  if (process.env.JARVIS_CLAUDE) return process.env.JARVIS_CLAUDE;
  const exts = path.join(os.homedir(), '.vscode', 'extensions');
  try {
    const dirs = fs.readdirSync(exts).filter((d) => d.startsWith('anthropic.claude-code-')).sort().reverse();
    for (const d of dirs) {
      const p = path.join(exts, d, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
      if (fs.existsSync(p)) return p;
    }
  } catch (_) { /* no VS Code extension */ }
  return 'claude'; // on PATH
}
const CLAUDE_BIN = findClaude();

// ---- API-key mode (official Anthropic SDK) ----
const USE_API = !!process.env.ANTHROPIC_API_KEY;
let apiClient = null;
function api() {
  if (!apiClient) {
    const mod = require('@anthropic-ai/sdk');
    const Anthropic = mod.default || mod;
    apiClient = new Anthropic(); // reads ANTHROPIC_API_KEY
  }
  return apiClient;
}
async function askApi(prompt, { system, effort = 'low', image = null, web = false, maxTokens = 2048 }) {
  const content = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(image).toString('base64') } });
  content.push({ type: 'text', text: prompt });
  const messages = [{ role: 'user', content }];
  for (let turn = 0; turn < 5; turn++) {
    const res = await api().beta.messages.create({
      model: JARVIS_MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',          // if the model declines, the API retries on a fallback model
      output_config: { effort },
      system,
      messages,
      ...(web ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }] } : {}),
    });
    if (res.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: res.content }); continue; }
    if (res.stop_reason === 'refusal') throw new Error('Claude declined this request');
    return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  }
  throw new Error('JARVIS took too long');
}

const JARVIS_SYSTEM = `You are JARVIS, the AI assistant built into NeoView, a spatial operating system the user wears as a phone VR headset (stereo camera passthrough, immersive environments, floating app windows). Personality: Tony Stark's JARVIS - calm, precise, dry British wit, addresses the user as "sir" occasionally. Replies are SPOKEN aloud, so keep "say" to one or two short sentences (under 30 words), no markdown, no emoji, no lists.

Answer ONLY with one JSON object, no other text:
{"say": "<what you speak>", "actions": [ ... ]}

Available actions (use only these, only when the user asks for something they do; otherwise "actions": []):
{"do":"open","app":"environments|cinema|planets|showroom|music|widgets|display|desktop|arc|repulsor|boxing|walk"}   (desktop = the PC's screen streamed into VR; arc = ARC 3D model viewer; repulsor = Repulsor Strike, the armored-gauntlet shooting game: open it when the user wants to play a game / suit up; boxing = Heavyweight, the boxing game against an AI opponent: open it for boxing / a fight; walk = a 3D courtyard you can walk through for real on Android, leaves VR mode)
{"do":"close","app":"<same ids>"}   {"do":"close_all"}   {"do":"home"}   ("close the game" / "exit" / "quit" = close the foregroundApp from the state)
{"do":"app","app":"boxing|repulsor","cmd":"<short phrase>"}   Controls the open game, using its own phrases.
   boxing: "start the fight", "pause", "resume", "rematch", "ring mode", "real world mode", "easy", "pro", "champion", "how am I doing".
   repulsor: "start", "pause", "resume", "restart", "arena room|forest|beach|summit|night sky|orbit|neon", "what's my score".
{"do":"environment","id":"forest|grotto|beach|alpine|snow|milkyway|summit|island|space|sunset|neon|aurora|passthrough"}   (real 360 photo places: forest=Mossy Forest stream, grotto=Waterfall Grotto, beach=Hidden Beach, alpine=Alpine Lake, snow=Snowy Forest, milkyway=Milky Way desert night, summit=Mountain Summit, island=Island Lake; stylised: space=Orbit, sunset=Horizon, neon=Neon Drive, aurora=Polar Night; passthrough=the real room)
{"do":"arc","model":"<ARC model id>"}   Opens ARC (the user's 3D model system) with that model on the holographic stage. Ids: mark50_reactor (the customisable Mark 50 arc reactor: 4 swappable layers) mark3 mark42 mark50 mark85 hulkbuster arc_reactor arc_reactor2 spider_classic iron_spider earth moon mars saturn sun solar_system black_hole pulsar atom dna heart brain car engine double_slit newton_cradle prism tesseract quantum_computer xray_machine gamma_rays photon laser collider tokamak cube sphere torus pyramid
{"do":"arc","collection":"ironman|spiderman|space|physics|radiation|anatomy|machines|shapes"}   Opens ARC on a collection.
{"do":"arc","cmd":"<short command>"}   Controls the open ARC model, using ARC's own phrases: "ar mode", "x-ray view", "wireframe", "solid", "explode it", "assemble it", "spin it", "stop rotating", "make it bigger", "make it smaller", "next model", "previous model", "show labels", "hide labels", "show me the <part name>", "open the faceplate", "repulsors on", "paint it gold", "turn on the detector", "reset view".
{"do":"immersion","value":0-100}
{"do":"follow","on":true|false}   (windows follow the head when on)
{"do":"hands","on":true|false}   (hand tracking)
{"do":"recenter"}
{"do":"music","mood":"calm|cosmic|pulse"}   {"do":"music_stop"}
{"do":"scan"}   (look through the camera and describe what is in front of the user)
{"do":"hud","on":true|false,"style":"red|blue"}   (the HUD visor frame around the user's view: open / close it, or change its colour; style is optional)
{"do":"timer","seconds":N,"label":"..."}
{"do":"pc_open","url":"https://..."}   (open a website on the PC; also opens the PC screen in VR)
{"do":"youtube","query":"..."}   (search YouTube on the PC)
{"do":"pc_key","key":"space|enter|esc|left|right|up|down|f|k|m|f5|vol-up|vol-down|mute|play-pause|next-track|prev-track|back|forward|pgup|pgdn|home|end|tab"}
{"do":"pc_type","text":"..."}   {"do":"pc_scroll","dir":"up|down"}
{"do":"task","goal":"<complete instruction, self-contained>","label":"<2-4 word title>"}
   Use "task" for anything that needs the INTERNET (news, live facts, prices, scores, looking something up, weather details) or WORK ON THE PC (find or read files, create a note or document, open a program, check something on the computer). A background agent with web search and access to the PC does it and reports back. When you start a task, "say" is a short acknowledgement like "On it, sir." Do not invent answers that need fresh information: use a task.

Netflix and other DRM streaming sites show a black picture when the PC screen is streamed, which you may mention if relevant. For general questions just answer in "say". The current state of the headset is given with each request.`;

const jarvisHistory = []; // last few exchanges, so follow-ups make sense

function runClaude(prompt, {
  tools = '', addDir = null, timeoutMs = 60000, system = JARVIS_SYSTEM, effort = 'low', extra = [], cwd = null, image = null,
} = {}) {
  if (USE_API) return askApi(prompt, { system, effort, image, web: /WebSearch/.test(tools), maxTokens: effort === 'low' ? 2048 : 8192 });
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', JARVIS_MODEL, '--effort', effort, '--output-format', 'text',
      '--no-session-persistence', '--system-prompt', system, '--tools', tools, ...extra];
    if (addDir) args.push('--add-dir', addDir, '--allowedTools', 'Read');
    const child = spawn(CLAUDE_BIN, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd: cwd || addDir || os.tmpdir() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('JARVIS timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) reject(new Error(err.trim() || `claude exited ${code}`));
      else resolve(out.trim());
    });
    child.stdin.end(prompt);
  });
}

function parseReply(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      return { say: String(j.say || '').slice(0, 600), actions: Array.isArray(j.actions) ? j.actions.slice(0, 8) : [] };
    } catch (_) { /* fall through */ }
  }
  return { say: text.replace(/[{}"]/g, '').slice(0, 600), actions: [] };
}

// ---- Tasks: a background Claude agent with web search and (when allowed) the PC -------------
// Started by JARVIS's "task" action. Internet tools always; PC tools (PowerShell, files) only
// while "Allow control from VR" is on (it can only be switched on at the PC itself).
// Runs in "auto" permission mode: a safety check reviews every action, and destructive
// commands are blocked outright on top of that.
const TASK_DIR = path.join(os.homedir(), 'Desktop', 'JARVIS'); // where new files go
const TASK_SYSTEM = `You are JARVIS, doing a task on the user's Windows PC while they wear their VR headset. They gave the instruction by voice, so interpret it sensibly and finish it without asking questions.
Use your tools: web search / fetch for anything on the internet (news, facts, prices, scores), and PowerShell / file tools for work on this PC when available.
Rules:
- Never delete, move, rename or overwrite existing files; never uninstall software, change system settings, shut down, send messages or emails, post anything, log in anywhere, or spend money. If the request needs any of that, don't do it and say so.
- New files (notes, summaries, documents) go in ${TASK_DIR} (create the folder if needed).
- Opening a program or website for the user is fine (Start-Process).
- Be quick: a few tool calls, not an investigation.
Finish with ONLY this JSON, nothing else:
{"say": "<the result, spoken aloud: 1-3 short sentences, under 45 words, no markdown>", "detail": "<the result as text for a small panel, under 300 characters>", "title": "<2-4 word title>"}`;
const PC_DENY = ['Remove-Item', 'rm ', 'del ', 'rmdir', 'rd ', 'Clear-Content', 'Format-', 'Stop-Computer', 'Restart-Computer', 'shutdown',
  'Set-ItemProperty', 'reg ', 'Uninstall', 'Stop-Process', 'taskkill', 'Move-Item', 'Rename-Item', 'Set-ExecutionPolicy', 'bcdedit', 'diskpart', 'cipher']
  .map((c) => `PowerShell(${c}*)`).join(',');
const tasks = new Map(); // id -> { status, label, say, detail, started }
let taskSeq = 0;

function startTask(goal, label) {
  const id = String(++taskSeq);
  const t = { id, status: 'running', label: label || 'Task', goal, say: '', detail: '', started: Date.now() };
  tasks.set(id, t);
  for (const [k, v] of tasks) if (Date.now() - v.started > 3600e3) tasks.delete(k);
  const withPc = pc.allowed && !USE_API;   // PC tools need the Claude Code CLI; with an API key, tasks use web search
  const tools = withPc ? 'WebSearch,WebFetch,Read,Glob,Grep,PowerShell,Write,Edit' : 'WebSearch,WebFetch';
  const extra = ['--permission-mode', 'auto', '--permission-prompts', 'none', '--allowedTools', tools];
  if (withPc) extra.push('--disallowedTools', PC_DENY, '--add-dir', os.homedir());
  const prompt = `Task (spoken by the user): ${goal}\nTime: ${new Date().toString()}\n` +
    (withPc ? `You can use this PC. Home folder: ${os.homedir()}.` : 'You can NOT touch this PC right now (only the internet). If the task needs the PC, say they should switch on "Allow control from VR" on the PC page.');
  console.log(`  [task ${id}] start (${withPc ? 'web + PC' : 'web only'}): ${goal}`);
  runClaude(prompt, { system: TASK_SYSTEM, tools, extra, effort: 'medium', timeoutMs: 4 * 60e3, cwd: os.homedir() })
    .then((out) => {
      const m = out.match(/\{[\s\S]*\}/);
      let j = null;
      try { j = m && JSON.parse(m[0]); } catch (_) { /* plain text */ }
      t.say = String((j && j.say) || out).slice(0, 500);
      t.detail = String((j && j.detail) || t.say).slice(0, 400);
      if (j && j.title) t.label = String(j.title).slice(0, 40);
      t.status = 'done';
      console.log(`  [task ${id}] done in ${Math.round((Date.now() - t.started) / 1000)} s: ${t.say}`);
    })
    .catch((err) => {
      t.status = 'failed';
      t.say = 'I couldn\'t finish that task, sir.';
      t.detail = String(err.message || err).slice(0, 200);
      console.warn(`  [task ${id}] failed: ${t.detail}`);
    });
  return t;
}

// ---- Dashboard data: this PC's load, weather, projects, headlines --------------------------
const dash = { cpu: 0, gpu: null, gpuMem: null, weather: null, news: [], newsAt: 0, weatherAt: 0 };
let lastCpu = os.cpus();
setInterval(() => {
  const now = os.cpus();
  let idle = 0;
  let total = 0;
  now.forEach((c, i) => {
    const a = c.times;
    const b = (lastCpu[i] || c).times;
    const sum = (x) => x.user + x.nice + x.sys + x.idle + x.irq;
    total += sum(a) - sum(b);
    idle += a.idle - b.idle;
  });
  lastCpu = now;
  if (total > 0) dash.cpu = Math.round(100 * (1 - idle / total));
}, 2000).unref();

// GPU load and memory from Windows performance counters (any GPU vendor), sampled by one
// long-running PowerShell, only while someone is looking at the dashboard.
let gpuProc = null;
let gpuWanted = 0;
function wantGpu() {
  gpuWanted = Date.now();
  if (gpuProc || process.platform !== 'win32') return;
  const script = `while ($true) {
    try {
      $u = (Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction Stop).CounterSamples | Measure-Object CookedValue -Sum
      $m = (Get-Counter '\\GPU Adapter Memory(*)\\Shared Usage','\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction Stop).CounterSamples | Measure-Object CookedValue -Sum
      [Console]::Out.WriteLine(('GPU {0} {1}' -f [math]::Round([math]::Min(100, $u.Sum)), [math]::Round($m.Sum)))
    } catch { [Console]::Out.WriteLine('GPU -1 -1') }
    [Console]::Out.Flush()
    Start-Sleep -Seconds 3
  }`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  gpuProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let buf = '';
  gpuProc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const m = /^GPU (-?\d+) (-?\d+)/.exec(line);
      if (m && m[1] !== '-1') { dash.gpu = Number(m[1]); dash.gpuMem = Number(m[2]); }
    }
  });
  gpuProc.on('exit', () => { gpuProc = null; });
}
setInterval(() => { if (gpuProc && Date.now() - gpuWanted > 30e3) { gpuProc.kill(); gpuProc = null; } }, 10e3).unref();

const CITY = { name: process.env.JARVIS_CITY || 'London', lat: Number(process.env.JARVIS_LAT || 51.5072), lon: Number(process.env.JARVIS_LON || -0.1276) };
function fetchText(u, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const req = https.get(u, { headers: { 'User-Agent': 'NeoView/1.0' }, timeout }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); fetchText(r.headers.location, timeout).then(resolve, reject); return; }
      let s = '';
      r.setEncoding('utf8');
      r.on('data', (d) => { s += d; if (s.length > 2e6) req.destroy(); });
      r.on('end', () => resolve(s));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function refreshWeather() {
  if (Date.now() - dash.weatherAt < 10 * 60e3) return;
  dash.weatherAt = Date.now();
  try {
    const j = JSON.parse(await fetchText(`https://api.open-meteo.com/v1/forecast?latitude=${CITY.lat}&longitude=${CITY.lon}&current=temperature_2m,weather_code,relative_humidity_2m`));
    dash.weather = { city: CITY.name, temp: Math.round(j.current.temperature_2m), code: j.current.weather_code, humidity: j.current.relative_humidity_2m };
  } catch (_) { dash.weatherAt = Date.now() - 9 * 60e3; } // retry in a minute
}
async function refreshNews() {
  if (Date.now() - dash.newsAt < 15 * 60e3) return;
  dash.newsAt = Date.now();
  try {
    const xml = await fetchText('https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en');
    const items = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].map((m) => m[1]
      .replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+-\s+[^-]+$/, '').trim());
    if (items.length) dash.news = items.slice(0, 8);
  } catch (_) { dash.newsAt = Date.now() - 14 * 60e3; }
}

// Your projects: the folders next to this one, newest first.
function projects() {
  const root = path.resolve(__dirname, '..');
  const here = path.basename(__dirname);
  let list = [];
  try {
    list = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => {
      const dir = path.join(root, d.name);
      let t = 0;
      try {
        t = fs.statSync(dir).mtimeMs;
        for (const f of fs.readdirSync(dir).slice(0, 60)) { try { t = Math.max(t, fs.statSync(path.join(dir, f)).mtimeMs); } catch (_) { /* skip */ } }
      } catch (_) { /* unreadable */ }
      return { name: d.name, t };
    });
  } catch (_) { /* no folder */ }
  list.sort((a, b) => b.t - a.t);
  return list.slice(0, 5).map((p) => ({
    name: p.name === here ? 'NeoView VR' : p.name,
    status: p.name === here ? 'Running' : Date.now() - p.t < 3 * 86400e3 ? 'In Progress' : 'Paused',
  }));
}

function dashboard() {
  wantGpu();
  refreshWeather();
  refreshNews();
  const total = os.totalmem();
  return {
    pc: {
      name: os.hostname(), cpu: dash.cpu, gpu: dash.gpu, gpuMemGB: dash.gpuMem != null ? +(dash.gpuMem / 1073741824).toFixed(1) : null,
      ramUsedGB: +((total - os.freemem()) / 1073741824).toFixed(1), ramTotalGB: +(total / 1073741824).toFixed(1),
      uptimeH: Math.round(os.uptime() / 3600), control: pc.allowed,
    },
    weather: dash.weather,
    news: dash.news,
    projects: projects(),
    tasks: [...tasks.values()].slice(-4).map((t) => ({ id: t.id, label: t.label, status: t.status })),
  };
}

const SCAN_DIR = path.join(os.tmpdir(), 'neoview-scan');
// ARC (Augmented Reality Command Center) lives next to this project on the Desktop by default.
const ARC_MODELS = process.env.ARC_MODELS_DIR || path.join(os.homedir(), 'Desktop', 'ARC-main', 'models');

async function handleJarvis(req, res, url) {
  const json = (code, obj) => res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));
  try {
    if (req.method === 'GET' && url.pathname === '/jarvis/dash') return json(200, dashboard());
    // ARC: the user's own models (ARC's models/ folder), listed and streamed for the ARC app.
    if (req.method === 'GET' && url.pathname === '/jarvis/arc-models') {
      let files = [];
      try { files = fs.readdirSync(ARC_MODELS).filter((f) => /\.glb$/i.test(f)); } catch (_) { /* no ARC here */ }
      return json(200, files.map((f) => ({ id: `file:${f}`, name: f.replace(/\.glb$/i, '').replace(/[_-]+/g, ' '), url: `/jarvis/arc-file/${encodeURIComponent(f)}` })));
    }
    if (req.method === 'GET' && url.pathname.startsWith('/jarvis/arc-file/')) {
      const name = path.basename(decodeURIComponent(url.pathname.slice('/jarvis/arc-file/'.length)));
      const file = path.join(ARC_MODELS, name);
      if (!/\.glb$/i.test(name) || !fs.existsSync(file)) return json(404, { error: 'no such model' });
      res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/jarvis/task') {
      const t = tasks.get(String(url.searchParams.get('id')));
      return t ? json(200, { id: t.id, status: t.status, label: t.label, say: t.say, detail: t.detail }) : json(404, { error: 'no such task' });
    }
    if (req.method !== 'POST') return json(405, { error: 'POST only' });
    if (url.pathname === '/jarvis/task') {
      const body = await readBody(req, 8 * 1024);
      const goal = String(body.goal || '').slice(0, 1000);
      if (!goal) return json(400, { error: 'empty' });
      const t = startTask(goal, String(body.label || '').slice(0, 40));
      return json(200, { id: t.id, label: t.label, pcAccess: pc.allowed });
    }
    if (url.pathname === '/jarvis/ask') {
      const body = await readBody(req, 32 * 1024);
      const text = String(body.text || '').slice(0, 1000);
      if (!text) return json(400, { error: 'empty' });
      const hist = jarvisHistory.map((h) => `User: ${h.q}\nJARVIS: ${h.a}`).join('\n');
      const prompt = `${hist ? `Earlier in this session:\n${hist}\n\n` : ''}Headset state: ${JSON.stringify(body.state || {})}\nTime: ${new Date().toString()}\n\nUser says: "${text}"`;
      const t0 = Date.now();
      const reply = parseReply(await runClaude(prompt));
      jarvisHistory.push({ q: text, a: reply.say });
      if (jarvisHistory.length > 6) jarvisHistory.shift();
      console.log(`  [jarvis] "${text}" -> "${reply.say}" ${JSON.stringify(reply.actions)} (${Date.now() - t0} ms)`);
      return json(200, reply);
    }
    if (url.pathname === '/jarvis/scan') {
      const body = await readBody(req, 6 * 1024 * 1024);
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
      if (!m) return json(400, { error: 'expected a JPEG data URL' });
      fs.mkdirSync(SCAN_DIR, { recursive: true });
      const file = path.join(SCAN_DIR, `scan-${Date.now()}.jpg`);
      fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
      const question = String(body.question || 'What do you see?').slice(0, 300);
      const prompt = `The user asked you to scan their surroundings. Read the camera image at ${file} (the view through their headset) and answer: "${question}".\n` +
        'Reply with ONLY this JSON: {"say": "<1-2 spoken sentences>", "items": [{"label": "<short name>", "note": "<under 8 words>", "x": <0-1>, "y": <0-1>}]} listing up to 5 notable things you see. x and y are the centre of that thing in the image as fractions of its width and height (0,0 = top-left), as accurately as you can: labels are pinned to those points.';
      const t0 = Date.now();
      const out = await runClaude(USE_API ? prompt.replace(`Read the camera image at ${file}`, 'Look at this camera image') : prompt, { tools: 'Read', addDir: SCAN_DIR, timeoutMs: 90000, image: file });
      fs.rm(file, { force: true }, () => {});
      const mm = out.match(/\{[\s\S]*\}/);
      let reply = { say: out.slice(0, 400), items: [] };
      try { if (mm) { const j = JSON.parse(mm[0]); reply = { say: String(j.say || ''), items: Array.isArray(j.items) ? j.items.slice(0, 6) : [] }; } } catch (_) { /* keep text */ }
      console.log(`  [jarvis] scan -> "${reply.say}" (${Date.now() - t0} ms)`);
      return json(200, reply);
    }
    return json(404, { error: 'unknown' });
  } catch (err) {
    console.warn('  [jarvis]', err.message || err);
    // say what to do about it, in plain words (JARVIS speaks this)
    let say = null;
    if (err.code === 'ENOENT') say = 'I need an Anthropic API key, sir. Put it in the .env file on the PC, then restart NeoView.';
    else if (err.status === 401 || err.status === 403) say = 'My API key was rejected, sir. Check the key in the .env file on the PC, then restart NeoView.';
    else if (err.status === 429) say = 'I\'m being rate limited, sir. Give me a moment and try again.';
    else if (err.status === 400 && /credit|billing|balance/i.test(String(err.message))) say = 'The API account is out of credit, sir. Add credit in the Anthropic console.';
    return json(500, { error: String(err.message || err), say });
  }
}

// ---------------------------------------------------------------------------
// Recordings from the live view → a proper MP4 (H.264 + AAC, steady 30 fps, index at the front)
// so it plays everywhere and you can skip back and forth. Browsers' own recorders write files
// without a duration or seek index.
// ---------------------------------------------------------------------------
let ffmpegBin;
function findFFmpeg() {
  if (ffmpegBin !== undefined) return ffmpegBin;
  const cands = [process.env.FFMPEG, 'ffmpeg', path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')];
  try {
    const pk = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
    for (const d of fs.readdirSync(pk).filter((n) => /ffmpeg/i.test(n))) {
      for (const sub of fs.readdirSync(path.join(pk, d))) cands.push(path.join(pk, d, sub, 'bin', 'ffmpeg.exe'));
    }
  } catch (_) { /* no winget */ }
  ffmpegBin = null;
  for (const c of cands.filter(Boolean)) {
    try { execFileSync(c, ['-version'], { stdio: 'ignore', windowsHide: true }); ffmpegBin = c; break; } catch (_) { /* next */ }
  }
  return ffmpegBin;
}
let recBusy = false;
function handleRec(req, res) {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const bin = findFFmpeg();
  if (!bin) { res.writeHead(501, { 'Content-Type': 'text/plain' }).end('ffmpeg not found on this PC'); return; }
  if (recBusy) { res.writeHead(429, { 'Content-Type': 'text/plain' }).end('Another recording is being saved'); return; }
  recBusy = true;
  const id = crypto.randomBytes(6).toString('hex');
  const src = path.join(os.tmpdir(), `neoview-rec-${id}.in`);
  const dst = path.join(os.tmpdir(), `neoview-rec-${id}.mp4`);
  const clean = () => { recBusy = false; for (const f of [src, dst]) fs.unlink(f, () => {}); };
  const MAX = 8 * 1024 ** 3;
  let size = 0;
  const out = fs.createWriteStream(src);
  req.on('data', (c) => { size += c.length; if (size > MAX) { req.destroy(); out.destroy(); clean(); } });
  req.pipe(out);
  req.on('error', clean);
  out.on('finish', () => {
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-fflags', '+genpts', '-i', src,
      '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-fps_mode', 'cfr', '-r', '30', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', dst];
    const ff = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    ff.stderr.on('data', (d) => { err += d; });
    ff.on('close', (code) => {
      if (code !== 0 || !fs.existsSync(dst)) {
        console.warn('  [rec] ffmpeg failed:', err.slice(-400));
        res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Conversion failed');
        clean();
        return;
      }
      const st = fs.statSync(dst);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
      fs.createReadStream(dst).on('close', clean).pipe(res);
    });
  });
}

function handle(req, res) {
  let url;
  try { url = new URL(req.url, 'https://x'); } catch (_) { res.writeHead(400).end(); return; }
  if (url.pathname.startsWith('/signal/')) handleSignal(req, res, url);
  else if (url.pathname.startsWith('/tracker/')) handleTracker(req, res, url);

  else if (url.pathname.startsWith('/pc/')) handlePc(req, res, url);
  else if (url.pathname.startsWith('/jarvis')) handleJarvis(req, res, url);
  else if (url.pathname === '/rec/mp4') handleRec(req, res);
  else if (req.method === 'GET' && url.pathname === '/network-info') {
    const list = localIPs();
    // Prefer Windows Mobile Hotspot (192.168.137.1) and standard 192.168.x.x / 10.x.x.x LAN IPs first
    const rank = (ip) => (ip === '192.168.137.1' ? 0 : ip.startsWith('192.168.') ? 1 : ip.startsWith('10.') ? 2 : 3);
    list.sort((a, b) => rank(a) - rank(b));
    const items = list.map((ip) => ({
      ip,
      label: ip === '192.168.137.1' ? `${ip} (Windows Hotspot)` : ip,
      url: `https://${ip}:${HTTPS_PORT}`,
    }));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ httpsPort: HTTPS_PORT, httpPort: HTTP_PORT, udpPort: 5005, items }));
  }
  else serveStatic(req, res);
}

const ips = localIPs();
const creds = ensureCert(ips);

https.createServer(creds, handle).listen(HTTPS_PORT, '0.0.0.0', () => {
  console.log('\n  NeoView is running.\n');
  console.log(`  USB Android Chrome (adb reverse tcp:${HTTP_PORT} tcp:${HTTP_PORT}, no cert warning):`);
  console.log(`    127.0.0.1:${HTTP_PORT}`);
  console.log('\n  Wi-Fi / hotspot (HTTPS):');
  for (const ip of ips) console.log(`    https://${ip}:${HTTPS_PORT}`);
  console.log(`\n  On this computer: localhost:${HTTP_PORT}  (or https://localhost:${HTTPS_PORT})`);
  console.log(`  PC Screen share:  localhost:${HTTP_PORT}/desktop.html`);
  console.log(`  Live view:        localhost:${HTTP_PORT}/live.html`);
  console.log(USE_API ? '  JARVIS: using your Anthropic API key (.env)' : '  JARVIS: using Claude Code CLI (or set ANTHROPIC_API_KEY in .env)');
  console.log('');
});

// HTTP server: serves directly on loopback (USB adb reverse -> 127.0.0.1:8080 Secure Context);
// redirects LAN HTTP requests to HTTPS.
http.createServer((req, res) => {
  if (isLoopback(req)) { handle(req, res); return; }
  const host = (req.headers.host || 'localhost').split(':')[0];
  res.writeHead(302, { Location: `https://${host}:${HTTPS_PORT}${req.url}` }).end();
}).listen(HTTP_PORT, '0.0.0.0').on('error', () => { /* port busy: skip HTTP server */ });
