// QR code encoder.
import { esc } from './format.js';

/* QR code
   A small dependency-free encoder: byte mode, error correction level M, versions
   1 to 10 (up to 213 bytes). Enough for addresses and EIP-681 payment links.
   qrSvg(text) returns an inline SVG (black on white, with the 4-module quiet zone
   scanners need, so it also works on dark themes) or '' when the text is too long. */
// Per version at level M: [data codewords, EC codewords per block, blocks in group 1, data per block in group 1, blocks in group 2].
const QR_M = [null, [16, 10, 1, 16, 0], [28, 16, 1, 28, 0], [44, 26, 1, 44, 0], [64, 18, 2, 32, 0], [86, 24, 2, 43, 0], [108, 16, 4, 27, 0], [124, 18, 4, 31, 0], [154, 22, 2, 38, 2], [182, 22, 3, 36, 2], [216, 26, 4, 43, 1]];
const QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const QR_EXP = new Uint8Array(512);
const QR_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  QR_EXP[i] = x;
  QR_LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255];
const qrMul = (a, b) => a && b ? QR_EXP[QR_LOG[a] + QR_LOG[b]] : 0;
function qrReedSolomon(data, degree) {
  let gen = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= qrMul(c, QR_EXP[i]);
    });
    gen = next;
  }
  const rest = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    for (let j = 0; j < degree; j++) rest[j] ^= qrMul(gen[j + 1], factor);
  }
  return rest;
}
function qrBch(value, poly, bits) {
  let r = value << bits;
  for (let i = 31 - Math.clz32(r); i >= bits; i = 31 - Math.clz32(r)) r ^= poly << (i - bits);
  return (value << bits) | r;
}
const QR_MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];
function qrPenalty(m) {
  const n = m.length;
  let score = 0;
  const runs = line => {
    let s = 0, run = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) s += run - 2;
        run = 1;
      }
    }
    return s;
  };
  const finder = line => {
    let s = 0;
    const a = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], b = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let i = 0; i + 11 <= line.length; i++) {
      if (a.every((v, j) => line[i + j] === v)) s += 40;
      if (b.every((v, j) => line[i + j] === v)) s += 40;
    }
    return s;
  };
  for (let i = 0; i < n; i++) {
    const row = m[i], col = m.map(r => r[i]);
    score += runs(row) + runs(col) + finder(row) + finder(col);
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) {
    if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
  }
  const dark = m.reduce((s, row) => s + row.reduce((t, v) => t + v, 0), 0);
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}
function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = QR_M.findIndex((v, i) => v && bytes.length <= v[0] - (i < 10 ? 2 : 3));
  if (version < 1) return null;
  const [total, ecLen, g1, d1, g2] = QR_M[version];
  // Bit stream: mode 0100, length, data, terminator, padding.
  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach(b => push(b, 8));
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; words.length < total; pad ^= 0xec ^ 0x11) words.push(pad);
  // Split into blocks, add EC, interleave.
  const blocks = [];
  let at = 0;
  for (let i = 0; i < g1 + g2; i++) {
    const size = i < g1 ? d1 : d1 + 1;
    const data = words.slice(at, at + size);
    at += size;
    blocks.push({ data, ec: qrReedSolomon(data, ecLen) });
  }
  const stream = [];
  for (let i = 0; i < d1 + 1; i++) blocks.forEach(b => { if (i < b.data.length) stream.push(b.data[i]); });
  for (let i = 0; i < ecLen; i++) blocks.forEach(b => stream.push(b.ec[i]));
  // Function patterns.
  const n = 17 + 4 * version;
  const m = Array.from({ length: n }, () => new Array(n).fill(0));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (r, c, v) => { m[r][c] = v ? 1 : 0; fixed[r][c] = true; };
  const finderAt = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr, c = c0 + dc;
      if (r < 0 || c < 0 || r >= n || c >= n) continue;
      const edge = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      set(r, c, edge !== 2 && edge !== 4);
    }
  };
  finderAt(0, 0);
  finderAt(0, n - 7);
  finderAt(n - 7, 0);
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const centers = QR_ALIGN[version];
  centers.forEach(cr => centers.forEach(cc => {
    const last = centers[centers.length - 1];
    if ((cr === 6 && (cc === 6 || cc === last)) || (cr === last && cc === 6)) return; // overlaps a finder
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }));
  // Reserve format and version areas, and the dark module.
  for (let i = 0; i < 9; i++) { fixed[8][i] = true; fixed[i][8] = true; }
  for (let i = 0; i < 8; i++) { fixed[8][n - 1 - i] = true; fixed[n - 1 - i][8] = true; }
  set(n - 8, 8, true);
  if (version >= 7) {
    const info = qrBch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const bit = (info >> i) & 1, a = Math.floor(i / 3), b = (i % 3) + n - 11;
      set(a, b, bit);
      set(b, a, bit);
    }
  }
  // Data bits in the zig-zag order, right to left in column pairs.
  const dataBits = [];
  stream.forEach(w => { for (let i = 7; i >= 0; i--) dataBits.push((w >> i) & 1); });
  const cells = [];
  for (let right = n - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) {
      const r = up ? n - 1 - k : k;
      for (const c of [right, right - 1]) if (!fixed[r][c]) cells.push([r, c]);
    }
  }
  cells.forEach(([r, c], i) => { m[r][c] = dataBits[i] || 0; });
  // Pick the mask with the lowest penalty and write the format bits.
  let best = null;
  QR_MASKS.forEach((mask, id) => {
    const t = m.map(row => row.slice());
    cells.forEach(([r, c]) => { if (mask(r, c)) t[r][c] ^= 1; });
    const format = qrBch((0 << 3) | id, 0x537, 10) ^ 0x5412; // level M = 00
    writeFormat(t, n, format);
    const score = qrPenalty(t);
    if (!best || score < best.score) best = { score, t };
  });
  return best.t;
}
// Format bits (15): copy 1 around the top-left finder, copy 2 split between the other two.
function writeFormat(t, n, format) {
  for (let i = 0; i < 15; i++) {
    const bit = (format >> i) & 1;
    // Copy 1.
    if (i < 6) t[i][8] = bit;
    else if (i < 8) t[i + 1][8] = bit;
    else if (i === 8) t[8][7] = bit;
    else t[8][14 - i] = bit;
    // Copy 2.
    if (i < 8) t[8][n - 1 - i] = bit;
    else t[n - 15 + i][8] = bit;
  }
  t[n - 8][8] = 1;
}
export function qrSvg(text, label = 'QR code') {
  const m = qrMatrix(text);
  if (!m) return '';
  const n = m.length, size = n + 8;
  let path = '';
  m.forEach((row, r) => {
    for (let c = 0; c < n; c++) {
      if (!row[c]) continue;
      let end = c;
      while (end + 1 < n && row[end + 1]) end++;
      path += `M${c + 4} ${r + 4}h${end - c + 1}v1h-${end - c + 1}z`;
      c = end;
    }
  });
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
