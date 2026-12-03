// THE WORLD IN ONE IMAGE — a one-page newspaper for Thursday 3 December 2026.
// Deterministic 1024x1024 PNG renderer. Node built-ins only, no network,
// no clock, no randomness: two runs produce byte-identical output.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

// ---------------------------------------------------------------------------
// PNG encoder (CRC32 + adaptive per-row filtering + zlib)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(w: number, h: number, rgb: Uint8Array): Buffer {
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  const cand = new Uint8Array(stride);
  const best = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const rowOff = y * stride;
    let bestScore = Infinity;
    let bestType = 0;
    for (let f = 0; f <= 4; f++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? rgb[rowOff + i - 3] : 0;
        const b = y > 0 ? rgb[rowOff - stride + i] : 0;
        const c = y > 0 && i >= 3 ? rgb[rowOff - stride + i - 3] : 0;
        let p = 0;
        if (f === 1) p = a;
        else if (f === 2) p = b;
        else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (rgb[rowOff + i] - p) & 0xff;
        cand[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = f;
        best.set(cand);
      }
    }
    const outOff = y * (stride + 1);
    raw[outOff] = bestType;
    raw.set(best, outOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Raster canvas: pixel buffer + rectangles, circles, lines, polygons
// ---------------------------------------------------------------------------
type RGB = [number, number, number];

const W = 1024;
const H = 1024;
const px = new Uint8Array(W * H * 3);

function setPx(x: number, y: number, col: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const o = (y * W + x) * 3;
  px[o] = col[0];
  px[o + 1] = col[1];
  px[o + 2] = col[2];
}

function fillRect(x: number, y: number, w: number, h: number, col: RGB): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w));
  const y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    let o = (yy * W + x0) * 3;
    for (let xx = x0; xx < x1; xx++) {
      px[o] = col[0];
      px[o + 1] = col[1];
      px[o + 2] = col[2];
      o += 3;
    }
  }
}

function fillCircle(cx: number, cy: number, r: number, col: RGB): void {
  const rr = r * r;
  for (let y = Math.floor(cy - r); y <= cy + r; y++)
    for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= rr) setPx(x, y, col);
    }
}

function drawLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  wdt: number,
  col: RGB,
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  const r = wdt / 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, col);
  }
}

// Scanline even-odd polygon fill.
function fillPoly(pts: Array<[number, number]>, col: RGB): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y))
        xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2)
      fillRect(Math.round(xs[i]), y, Math.round(xs[i + 1] - xs[i]), 1, col);
  }
}

function outlineRect(
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  col: RGB,
): void {
  fillRect(x, y, w, t, col);
  fillRect(x, y + h - t, w, t, col);
  fillRect(x, y, t, h, col);
  fillRect(x + w - t, y, t, h, col);
}

// Five-pointed star (outer radius R, inner radius r), point facing up.
function fillStar(cx: number, cy: number, R: number, r: number, col: RGB): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? R : r;
    pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
  }
  fillPoly(pts, col);
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font. Every glyph is 7 rows of 5 pixels, drawn at integer scale.
// ---------------------------------------------------------------------------
const FONT: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  J: [".####", "....#", "....#", "....#", "....#", "#...#", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", ".#.#.", "..#..", "..#..", "..#..", ".#.#.", "#...#"],
  Y: ["#...#", ".#.#.", "..#..", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "0": [".###.", "#..##", "#.#.#", "##..#", "#...#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", "#####"],
  "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", ".##..", ".#..."],
  "'": [".##..", ".##..", ".#...", ".....", ".....", ".....", "....."],
  '"': ["#.#..", "#.#..", "#.#..", ".....", ".....", ".....", "....."],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  ";": [".....", ".##..", ".##..", ".....", ".##..", ".##..", ".#..."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "?": [".###.", "#...#", "....#", "..##.", "..#..", ".....", "..#.."],
  "%": ["##..#", "##.#.", "...#.", "..#..", ".#...", "#.##.", "#..##"],
  $: ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
  "€": [".###.", "#....", "#####", "#....", "#####", "#....", ".###."],
  "£": ["..##.", ".#.#.", "#....", "####.", "#....", "#....", "#####"],
  "+": [".....", "..#..", "..#..", ".###.", "..#..", "..#..", "....."],
  "-": [".....", ".....", ".....", ".###.", ".....", ".....", "....."],
  "/": ["....#", "....#", "..#..", ".#...", ".#...", "#....", "#...."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "....#", "...#.", "..#..", ".#..."],
  "&": [".##..", "#..#.", "#.#..", ".#...", "#.##.", "#..#.", ".##.#"],
  "•": [".....", ".....", ".###.", ".###.", ".###.", ".....", "....."],
  "—": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

function normText(s: string): string {
  return s
    .toUpperCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/–/g, "—");
}

function drawChar(x: number, y: number, ch: string, scale: number, col: RGB): void {
  const g = FONT[ch] || FONT["?"];
  for (let r = 0; r < 7; r++) {
    const row = g[r];
    for (let c = 0; c < 5; c++)
      if (row[c] === "#") fillRect(x + c * scale, y + r * scale, scale, scale, col);
  }
}

function boldOff(scale: number): number {
  return Math.max(1, Math.floor(scale / 3));
}

function textWidth(s: string, scale: number, bold = false): number {
  const t = normText(s);
  if (t.length === 0) return 0;
  return t.length * 6 * scale - scale + (bold ? boldOff(scale) : 0);
}

function drawText(
  x: number,
  y: number,
  s: string,
  scale: number,
  col: RGB,
  bold = false,
): void {
  const t = normText(s);
  const off = bold ? boldOff(scale) : 0;
  let cx = x;
  for (const ch of t) {
    drawChar(cx, y, ch, scale, col);
    if (off) drawChar(cx + off, y, ch, scale, col);
    cx += 6 * scale;
  }
}

function drawTextRight(
  xr: number,
  y: number,
  s: string,
  scale: number,
  col: RGB,
  bold = false,
): void {
  drawText(xr - textWidth(s, scale, bold), y, s, scale, col, bold);
}

function drawTextCentered(
  cx: number,
  y: number,
  s: string,
  scale: number,
  col: RGB,
  bold = false,
): void {
  drawText(cx - Math.floor(textWidth(s, scale, bold) / 2), y, s, scale, col, bold);
}

// Greedy word wrap on spaces; returns the lines that fit maxW.
function wrapText(s: string, scale: number, maxW: number): string[] {
  const words = normText(s).split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, scale) <= maxW || !cur) cur = t;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Draw wrapped text; returns the number of lines used.
function drawBlock(
  x: number,
  y: number,
  s: string,
  scale: number,
  col: RGB,
  maxW: number,
  pitch: number,
  bold = false,
): number {
  const lines = wrapText(s, scale, maxW);
  for (let i = 0; i < lines.length; i++)
    drawText(x, y + i * pitch, lines[i], scale, col, bold);
  return lines.length;
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
const PAPER: RGB = [246, 241, 231];
const PANEL_BG: RGB = [255, 253, 247];
const INK: RGB = [24, 22, 20];
const WHITE: RGB = [255, 255, 255];
const RED: RGB = [178, 32, 42];
const RED_DARK: RGB = [148, 26, 34];
const GOLD: RGB = [222, 170, 40];
const SUN: RGB = [232, 201, 106];
const GREY: RGB = [110, 104, 94];
const HAIRLINE: RGB = [198, 190, 170];
const MAP_BG: RGB = [224, 232, 240];
const MAP_DOT: RGB = [58, 88, 110];
const SKY: RGB = [221, 213, 194];
const GREEN: RGB = [30, 122, 70];
const SHADOW: RGB = [213, 205, 187];
const STEP1: RGB = [170, 163, 146];
const STEP2: RGB = [150, 144, 128];
const COL_AMERICAS: RGB = [31, 78, 121];
const COL_EUROPE: RGB = [91, 74, 138];
const COL_MIDEAST: RGB = [178, 95, 22];
const COL_ASIA: RGB = [30, 122, 70];
const COL_AFRICA: RGB = [138, 109, 31];

// ---------------------------------------------------------------------------
// Dot-grid world map: 25 rows x 100 columns of land (#) / water (.).
// Each row is written as ten 10-character chunks so it can be checked.
// ---------------------------------------------------------------------------
const MAP_ROWS: string[] = [
  ["..........", "####..####", ".##.......", ".#####....", "..........", "......####", "......####", "......####", ".....#####", ".........."].join(""),
  [".######...", "##########", "#######...", ".#######..", ".......###", "....######", "##########", "##########", "##########", "###......."].join(""),
  [".#######.#", "##########", "#########.", "..#####...", "..#....###", "####.#####", "##########", "##########", "##########", "####......"].join(""),
  ["..######..", "##########", "##########", "..........", "....##.###", "#####.####", "##########", "##########", "##########", "###......."].join(""),
  ["..........", ".#########", "#########.", "..........", "...#######", "######.###", "##########", "##########", "##########", "#........."].join(""),
  ["..........", "..########", "########..", "..........", "...#######", "#######.##", "##########", "##########", "#######...", ".........."].join(""),
  ["..........", ".#########", "#######...", "..........", ".....#####", "######.###", "##########", "##########", "######.###", ".........."].join(""),
  ["..........", "##########", "######....", "..........", ".....#####", "###.#####.", "##########", "##########", "#####.###.", ".........."].join(""),
  ["..........", "##########", "#####.....", "..........", "....######", "##########", "##########", ".#########", "####......", ".........."].join(""),
  ["..........", ".#######..", "..........", "..........", "...#######", "##########", "###.######", "...#######", "#.#.......", ".........."].join(""),
  ["..........", "..#####...", "..........", "..........", "..########", "#########.", "##..#####.", "....#####.", ".###......", ".........."].join(""),
  ["..........", "...####...", "..........", "..........", ".#########", "#######...", ".....###..", "....#####.", "..........", ".........."].join(""),
  ["..........", "......####", "##........", "..........", ".#########", "#######...", "..........", ".....#####", "###.......", ".........."].join(""),
  ["..........", "......####", "##........", "..........", "..########", "####......", "..........", "....##.##.", ".##..##...", ".........."].join(""),
  ["..........", ".........#", "########..", "..........", "......####", "####......", "..........", "......####", "#########.", ".........."].join(""),
  ["..........", ".........#", "########..", "..........", ".......###", "#####.....", "..........", "........##", "#######.##", "#........."].join(""),
  ["..........", "..........", "########..", "..........", "........##", "#####.....", "..........", "..........", "#########.", ".........."].join(""),
  ["..........", "..........", ".#######..", "..........", "........##", "######.#..", "..........", ".........#", "##########", ".........."].join(""),
  ["..........", "..........", ".######...", "..........", ".........#", "#####..#..", "..........", ".........#", "##########", ".........."].join(""),
  ["..........", "..........", "#####.....", "..........", ".........#", "####......", "..........", "..........", "#########.", ".........."].join(""),
  ["..........", "..........", "####......", "..........", ".........#", "###.......", "..........", "..........", ".#######..", ".........."].join(""),
  ["..........", "..........", "###.......", "..........", "..........", "..........", "..........", "..........", "..........", "...###...."].join(""),
  ["..........", ".........#", "##........", "..........", "..........", "..........", "..........", "..........", "..........", "..###....."].join(""),
  ["..........", ".........#", "#.........", "..........", "..........", "..........", "..........", "..........", "..........", ".........."].join(""),
  ["..........", ".........#", "..........", "..........", "..........", "..........", "..........", "..........", "..........", ".........."].join(""),
];

// [column, row, label] — 1 Washington, 2 California, 3 Haiti, 4 Kyiv,
// 5 London, 6 Tel Aviv, 7 Hormuz, 8 Beijing, 9 New Delhi, 10 Ottawa,
// 11 West African coast, 12 Omaha.
const PINS: Array<[number, number, string]> = [
  [24, 7, "1"],
  [11, 8, "2"],
  [20, 11, "3"],
  [54, 5, "4"],
  [44, 5, "5"],
  [57, 8, "6"],
  [62, 9, "7"],
  [78, 7, "8"],
  [66, 9, "9"],
  [23, 5, "10"],
  [42, 14, "11"],
  [17, 7, "12"],
];

// ---------------------------------------------------------------------------
// Composition helpers
// ---------------------------------------------------------------------------
function panel(x: number, y: number, w: number, h: number): void {
  fillRect(x + 5, y + 5, w, h, SHADOW);
  fillRect(x, y, w, h, PANEL_BG);
  outlineRect(x, y, w, h, 2, INK);
}

// One region block: coloured header bar + bulleted items. Returns end y.
function regionSection(
  x: number,
  y: number,
  w: number,
  title: string,
  col: RGB,
  items: string[],
): number {
  fillRect(x, y, w, 22, col);
  drawText(x + 8, y + 4, title, 2, WHITE, true);
  let cy = y + 30;
  for (const it of items) {
    fillRect(x + 1, cy + 4, 5, 5, col);
    const n = drawBlock(x + 12, cy, it, 2, INK, w - 14, 15);
    cy += (n - 1) * 15 + 14 + 7;
  }
  return cy;
}

// Newsprint grain: a deterministic per-pixel hash nudges the flat
// background tones by -2..+2 so large areas read as printed paper, not
// plastic. Pure function of (x, y) — output stays byte-identical.
function applyPrintGrain(): void {
  const flats: RGB[] = [PAPER, SKY];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      const r = px[o];
      const g = px[o + 1];
      const b = px[o + 2];
      let isFlat = false;
      for (const f of flats)
        if (r === f[0] && g === f[1] && b === f[2]) {
          isFlat = true;
          break;
        }
      if (!isFlat) continue;
      let n = (x * 374761393 + y * 668265263) >>> 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
      const d = ((n >> 8) % 3) - 1;
      px[o] = Math.max(0, Math.min(255, r + d));
      px[o + 1] = Math.max(0, Math.min(255, g + d));
      px[o + 2] = Math.max(0, Math.min(255, b + d));
    }
  }
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
function compose(): void {
  fillRect(0, 0, W, H, PAPER);
  outlineRect(10, 10, 1004, 1004, 3, INK);

  // Masthead
  drawText(28, 20, "THE WORLD IN ONE IMAGE", 7, INK, true);
  drawText(28, 76, "ALL THE DAY'S NEWS ON ONE PAGE", 2, GREY);
  drawTextRight(996, 74, "THURSDAY 3 DECEMBER 2026", 3, INK, true);
  fillRect(28, 104, 968, 4, INK);
  fillRect(28, 111, 968, 2, RED);
  drawTextCentered(
    512,
    120,
    "TOKYO • LONDON • NEW YORK • BEIJING • NEW DELHI • WASHINGTON • SYDNEY",
    2,
    INK,
  );
  fillRect(28, 141, 968, 1, HAIRLINE);

  // Hero, left: Xi / Kim state visit
  panel(28, 148, 476, 226);
  fillRect(404, 200, 48, 40, SKY);
  fillRect(452, 210, 30, 30, SKY);
  fillRect(48, 204, 54, 36, SKY);
  fillRect(112, 196, 40, 44, SKY);
  fillCircle(458, 178, 12, SUN);
  fillRect(196, 176, 5, 64, INK);
  fillRect(318, 176, 5, 64, INK);
  fillCircle(198, 171, 4, GOLD);
  fillCircle(320, 171, 4, GOLD);
  fillPoly([[201, 178], [248, 183], [248, 201], [201, 206]], RED);
  fillPoly([[323, 178], [370, 183], [370, 201], [323, 206]], RED);
  fillRect(182, 218, 156, 5, STEP1);
  fillRect(172, 224, 176, 5, STEP2);
  fillPoly([[150, 246], [370, 246], [330, 228], [190, 228]], RED_DARK);
  drawLine(150, 246, 190, 228, 2, GOLD);
  drawLine(370, 246, 330, 228, 2, GOLD);
  fillRect(42, 158, 94, 22, RED);
  drawText(48, 162, "BEIJING", 2, WHITE, true);
  drawBlock(42, 252, "XI ROLLS OUT THE RED CARPET FOR KIM", 4, INK, 444, 32, true);
  drawBlock(
    42,
    318,
    "FIRST STATE VISIT IN 15 YEARS — CHINA AND NORTH KOREA AGREE TO TIGHTEN TIES",
    2,
    INK,
    444,
    16,
  );
  drawTextRight(490, 350, "REUTERS / AFP", 2, RED, true);

  // Hero, right: Warren Buffett
  panel(520, 148, 476, 226);
  drawText(540, 162, "96", 13, INK, true);
  drawLine(700, 238, 962, 238, 2, HAIRLINE);
  const chart: Array<[number, number]> = [
    [706, 232],
    [744, 216],
    [782, 222],
    [820, 196],
    [858, 200],
    [896, 176],
    [928, 166],
  ];
  for (let i = 0; i + 1 < chart.length; i++)
    drawLine(chart[i][0], chart[i][1], chart[i + 1][0], chart[i + 1][1], 4, GREEN);
  for (const p of chart) fillCircle(p[0], p[1], 3, GREEN);
  fillStar(948, 164, 12, 5, GOLD);
  drawText(700, 246, "A LIFE OF COMPOUNDING", 2, GREY, true);
  drawBlock(534, 266, "WARREN BUFFETT DIES AT 96", 4, INK, 444, 32, true);
  drawBlock(534, 332, "GLOBAL TRIBUTES FOR THE ORACLE OF OMAHA", 2, INK, 444, 16);
  drawTextRight(982, 348, "OMAHA • MARKETS", 2, RED, true);

  // World map band
  fillRect(33, 389, 968, 176, SHADOW);
  fillRect(28, 384, 968, 176, MAP_BG);
  outlineRect(28, 384, 968, 176, 2, INK);
  drawText(44, 394, "THE DAY AROUND THE WORLD", 2, INK, true);
  drawTextRight(980, 394, "STORY MAP — 12 PINS", 2, MAP_DOT, true);
  const MX = 62;
  const MY = 418;
  for (let r = 0; r < MAP_ROWS.length; r++) {
    const row = MAP_ROWS[r];
    for (let c = 0; c < row.length && c < 100; c++)
      if (row[c] === "#") fillCircle(MX + c * 9, MY + r * 5, 3, MAP_DOT);
  }
  for (const [c, r, label] of PINS) {
    const x = MX + c * 9;
    const y = MY + r * 5;
    fillCircle(x, y, 8, WHITE);
    fillCircle(x, y, 7, RED);
    drawText(x - Math.floor(textWidth(label, 1) / 2), y - 3, label, 1, WHITE);
  }

  // Region columns
  fillRect(346, 572, 1, 388, HAIRLINE);
  fillRect(673, 572, 1, 388, HAIRLINE);
  regionSection(28, 572, 313, "AMERICAS", COL_AMERICAS, [
    "SENATE PASSES EPSTEIN FILES BILL, SENDS IT TO TRUMP — AP",
    "SUPREME COURT SPLIT ON ASSAULT-WEAPONS BANS — AP",
    "TRUMP AUTHORIZES US MILITARY AID TO SYRIA — AP",
    "EXTREME RAIN FLOODS SOUTHERN CALIFORNIA — AFP",
    "HAITI OPENS HOSPITAL IN TRIUMPH OVER GANGS — AP",
  ]);
  const euEnd = regionSection(355, 572, 313, "EUROPE", COL_EUROPE, [
    "UKRAINE SEEKS MORE AIR DEFENSES; 60 PATRIOT INTERCEPTORS AWAIT PENTAGON OK — REUTERS",
    "RUSSIAN GAINS IN UKRAINE STALLED IN NOVEMBER — AFP/ISW",
    "ACTOR MICHAEL CAINE DIES AT 93 — REPORTS",
  ]);
  regionSection(355, euEnd + 12, 313, "MIDDLE EAST", COL_MIDEAST, [
    "UN: EVIDENCE OF WAR CRIMES IN ISRAEL-HEZBOLLAH LEBANON FIGHTING — UN",
    "EISENKOT CLOSES IN ON FORMING ISRAELI GOVERNMENT — AFP",
    "BRENT CRUDE TOPS $96 ON HORMUZ SHIPPING FEARS — MARKETS",
  ]);
  const asEnd = regionSection(682, 572, 313, "ASIA-PACIFIC", COL_ASIA, [
    "INDIA EXPANDS PARLIAMENT: 850 SEATS AND A 33% WOMEN'S QUOTA — NEW DELHI",
    "CANADA GOVT NETWORKS HIT BY SUSPECTED AI CYBERATTACK — REPORTS",
    "OXFORD WORD OF THE YEAR 2026: 'SLOPAGANDA' — OXFORD",
  ]);
  regionSection(682, asEnd + 12, 313, "AFRICA & BEYOND", COL_AFRICA, [
    "200+ MIGRANTS DEAD OFF AFRICAN COAST — AGENCIES",
  ]);

  // Footer
  fillRect(28, 972, 968, 3, INK);
  drawText(28, 982, "SOURCES: REUTERS • AP • AFP • UN • ISW • OXFORD", 2, INK);
  drawTextRight(996, 982, "ONE IMAGE. ONE DAY. 3 DEC 2026.", 2, RED, true);

  applyPrintGrain();
}

function main(): void {
  compose();
  const png = encodePNG(W, H, px);
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
  console.log("wrote /output/entry.png:", png.length, "bytes");
}

main();
