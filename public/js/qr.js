// Minimal zero-dependency QR Code SVG generator (ISO/IEC 18004, Byte mode, ECC Level M, Versions 1-6).
// Works 100% offline on local Wi-Fi / Windows Mobile Hotspot with no external CDN.

// GF(256) tables with primitive polynomial 0x11d
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsCompute(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    for (let j = 0; j < ecLen - 1; j++) res[j] = res[j + 1];
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
  }
  return res;
}

// Version specs for ECC Level M: [version, size, totalDataBytes, ecPerBlock, blocks, alignPositions]
const SPECS = [
  [1, 21, 16, 10, 1, []],
  [2, 25, 28, 16, 1, [6, 18]],
  [3, 29, 44, 26, 1, [6, 22]],
  [4, 33, 64, 18, 2, [6, 26]],
  [5, 37, 86, 24, 2, [6, 30]],
  [6, 41, 108, 16, 4, [6, 34]],
];

function encodeBytes(text) {
  const bytes = new TextEncoder().encode(text);
  // Byte mode overhead: 4 bits mode + 8 bits len + 4 bits terminator = 2 bytes
  const spec = SPECS.find((s) => bytes.length + 2 <= s[2]);
  if (!spec) throw new Error('QR text too long (max 106 bytes)');
  const [ver, size, dataCap, ecPerBlock, numBlocks, align] = spec;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const capBits = dataCap * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < capBits) {
    pushBits(padBytes[pi++ & 1], 8);
  }

  const data = new Uint8Array(dataCap);
  for (let i = 0; i < dataCap; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    data[i] = v;
  }

  // Split into equal blocks (all Level M versions 1-6 have equal block sizes)
  const blockLen = dataCap / numBlocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let i = 0; i < numBlocks; i++) {
    const blk = data.subarray(i * blockLen, (i + 1) * blockLen);
    dataBlocks.push(blk);
    ecBlocks.push(rsCompute(blk, ecPerBlock));
  }

  // Interleave data codewords, then EC codewords
  const stream = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < numBlocks; b++) stream.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) stream.push(ecBlocks[b][i]);
  }
  return { ver, size, align, stream };
}

function makeMatrix(size) {
  return Array.from({ length: size }, () => new Uint8Array(size));
}

function drawFinder(m, isFn, row, col) {
  const size = m.length;
  for (let dy = -1; dy <= 7; dy++) {
    for (let dx = -1; dx <= 7; dx++) {
      const y = row + dy;
      const x = col + dx;
      if (y < 0 || y >= size || x < 0 || x >= size) continue;
      const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      m[y][x] = dist === 0 || dist === 1 || dist === 3 ? 1 : 0;
      isFn[y][x] = 1;
    }
  }
}

function drawAlign(m, isFn, cy, cx) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      m[cy + dy][cx + dx] = dist === 0 || dist === 2 ? 1 : 0;
      isFn[cy + dy][cx + dx] = 1;
    }
  }
}

function drawFormat(m, isFn, mask) {
  // ECC Level M = 00 (2 bits) + 3-bit mask -> BCH(15, 5) + XOR 0x5412
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  const bits = ((data << 10) | rem) ^ 0x5412;
  const size = m.length;

  for (let i = 0; i <= 5; i++) { m[8][i] = (bits >> (14 - i)) & 1; isFn[8][i] = 1; }
  m[8][7] = (bits >> 8) & 1; isFn[8][7] = 1;
  m[8][8] = (bits >> 7) & 1; isFn[8][8] = 1;
  m[7][8] = (bits >> 6) & 1; isFn[7][8] = 1;
  for (let i = 9; i < 15; i++) { m[14 - i][8] = (bits >> (14 - i)) & 1; isFn[14 - i][8] = 1; }

  for (let i = 0; i < 8; i++) { m[8][size - 1 - i] = (bits >> i) & 1; isFn[8][size - 1 - i] = 1; }
  for (let i = 8; i < 15; i++) { m[size - 15 + i][8] = (bits >> i) & 1; isFn[size - 15 + i][8] = 1; }
  m[size - 8][8] = 1; // Dark module
  isFn[size - 8][8] = 1;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r, c) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penaltyScore(m) {
  const n = m.length;
  let score = 0;
  // Rule 1: adjacent runs >= 5
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (m[r][c] === m[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (m[r][c] === m[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
    }
  }
  return score;
}

export function qrMatrix(text) {
  const { size, align, stream } = encodeBytes(text);
  const base = makeMatrix(size);
  const isFn = makeMatrix(size);

  drawFinder(base, isFn, 0, 0);
  drawFinder(base, isFn, 0, size - 7);
  drawFinder(base, isFn, size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    base[6][i] = base[i][6] = i % 2 === 0 ? 1 : 0;
    isFn[6][i] = isFn[i][6] = 1;
  }

  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      drawAlign(base, isFn, r, c);
    }
  }

  drawFormat(base, isFn, 0);

  // Place data bits in standard upward/downward 2-column zig-zag
  let bitIdx = 0;
  const totalBits = stream.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (isFn[y][x]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (stream[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        base[y][x] = bit;
      }
    }
  }

  // Pick the lowest-penalty mask
  let best = null;
  let bestScore = Infinity;
  for (let k = 0; k < 8; k++) {
    const m = base.map((row) => Uint8Array.from(row));
    const fn = MASKS[k];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFn[r][c] && fn(r, c)) m[r][c] ^= 1;
      }
    }
    drawFormat(m, isFn, k);
    const sc = penaltyScore(m);
    if (sc < bestScore) { bestScore = sc; best = m; }
  }
  return best;
}

export function qrSvg(text, { size = 164, margin = 3, fg = '#0a1220', bg = '#ffffff' } = {}) {
  const m = qrMatrix(text);
  const n = m.length;
  const total = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
}
