// THE WORLD IN ONE DAY — a one-image summary of Thursday 3 December 2026.
// Zero-dependency Node program: draws a 1024x1024 newspaper front page
// (masthead, hero stories, story grid, AND ALSO list, world map, date check)
// entirely from code — vector serif + stroke sans type, flat editorial
// scenes — and writes it to /output/entry.png. Deterministic: no clock,
// no randomness; two runs are byte-identical.
// @ts-nocheck
import * as fs from "node:fs";
import * as zlib from "node:zlib";

/* ============================== PNG writer ============================== */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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

function encodePNG(w: number, h: number, rgb: Uint8ClampedArray): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const ro = y * (1 + w * 3);
    raw[ro] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 3;
      const di = ro + 1 + x * 3;
      raw[di] = rgb[si];
      raw[di + 1] = rgb[si + 1];
      raw[di + 2] = rgb[si + 2];
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ============================ Raster canvas ============================= */
// Everything is drawn into a supersampled buffer (SS x per output pixel)
// and box-downsampled at the end, which anti-aliases every edge.

const W = 1024;
const H = 1024;
const SS = 3;
const BW = W * SS;
const BH = H * SS;

type RGB = [number, number, number];

const PAPER: RGB = [0xf6, 0xf1, 0xe7];
const INK: RGB = [0x16, 0x19, 0x1d];
const CRIMSON: RGB = [0xb5, 0x38, 0x2a];
const NAVY: RGB = [0x23, 0x4b, 0x73];
const TEAL: RGB = [0x2a, 0x6e, 0x66];
const OCHRE: RGB = [0xc4, 0x88, 0x29];
const SLATE: RGB = [0x5b, 0x54, 0x78];
const WHITE: RGB = [0xff, 0xfd, 0xf8];
const SAND: RGB = [0xea, 0xe2, 0xcf];
const MIST: RGB = [0xd8, 0xde, 0xe2];

const buf = new Uint8ClampedArray(BW * BH * 3);

function fillBackground(c: RGB) {
  for (let i = 0; i < BW * BH; i++) {
    buf[i * 3] = c[0];
    buf[i * 3 + 1] = c[1];
    buf[i * 3 + 2] = c[2];
  }
}

let clipX0 = 0;
let clipY0 = 0;
let clipX1 = BW;
let clipY1 = BH;
const clipStack: number[][] = [];

function pushClip(x: number, y: number, w: number, h: number) {
  clipStack.push([clipX0, clipY0, clipX1, clipY1]);
  const nx0 = Math.max(clipX0, Math.round(x * SS));
  const ny0 = Math.max(clipY0, Math.round(y * SS));
  const nx1 = Math.min(clipX1, Math.round((x + w) * SS));
  const ny1 = Math.min(clipY1, Math.round((y + h) * SS));
  clipX0 = nx0; clipY0 = ny0; clipX1 = nx1; clipY1 = ny1;
}
function popClip() {
  const p = clipStack.pop();
  if (p) { clipX0 = p[0]; clipY0 = p[1]; clipX1 = p[2]; clipY1 = p[3]; }
}

// Scene colours below are often written as a single packed hex number
// in a one-element array ([0xRRGGBB]); expand those to a true RGB triple.
function normC(c: RGB): RGB {
  if ((c as unknown as number[]).length === 1) {
    const n = (c as unknown as number[])[0];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return c;
}

function blendPx(px: number, py: number, cIn: RGB, a: number) {
  if (px < clipX0 || px >= clipX1 || py < clipY0 || py >= clipY1) return;
  if (px < 0 || px >= BW || py < 0 || py >= BH) return;
  const c = normC(cIn);
  const i = (py * BW + px) * 3;
  if (a >= 1) {
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
  } else if (a > 0) {
    buf[i] = buf[i] + (c[0] - buf[i]) * a;
    buf[i + 1] = buf[i + 1] + (c[1] - buf[i + 1]) * a;
    buf[i + 2] = buf[i + 2] + (c[2] - buf[i + 2]) * a;
  }
}

function fillSpanSS(y: number, x0: number, x1: number, c: RGB, a: number) {
  if (y < clipY0 || y >= clipY1) return;
  const sx0 = Math.max(Math.ceil(x0), clipX0);
  const sx1 = Math.min(Math.floor(x1), clipX1 - 1);
  for (let x = sx0; x <= sx1; x++) blendPx(x, y, c, a);
}

// Axis-aligned rect in output coordinates.
function rect(x: number, y: number, w: number, h: number, c: RGB, a = 1) {
  const X0 = Math.round(x * SS);
  const X1 = Math.round((x + w) * SS);
  const Y0 = Math.round(y * SS);
  const Y1 = Math.round((y + h) * SS);
  for (let yy = Y0; yy < Y1; yy++) fillSpanSS(yy, X0, X1 - 1, c, a);
}

// Vertical two-colour gradient rect (output coords).
function gradRect(x: number, y: number, w: number, h: number, topIn: RGB, botIn: RGB, a = 1) {
  const top = normC(topIn);
  const bot = normC(botIn);
  const Y0 = Math.round(y * SS);
  const Y1 = Math.round((y + h) * SS);
  const X0 = x * SS;
  const X1 = (x + w) * SS;
  for (let yy = Y0; yy < Y1; yy++) {
    const t = (yy - Y0) / Math.max(1, Y1 - Y0 - 1);
    const c: RGB = [
      Math.round(top[0] + (bot[0] - top[0]) * t),
      Math.round(top[1] + (bot[1] - top[1]) * t),
      Math.round(top[2] + (bot[2] - top[2]) * t),
    ];
    fillSpanSS(yy, X0, X1 - 1, c, a);
  }
}

// Filled polygon, NON-ZERO winding, points in output coordinates.
// Contours whose signed area is positive are "parts"; negative are cuts —
// but the rule is purely winding-based: overlapping same-direction parts
// union, opposite-direction contours cancel.
function fillPoly(pts: number[][], c: RGB, a = 1) {
  if (pts.length < 3) return;
  const P = pts.map((p) => [p[0] * SS, p[1] * SS]);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of P) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const y0 = Math.max(Math.floor(minY), clipY0);
  const y1 = Math.min(Math.ceil(maxY) - 1, clipY1 - 1);
  const n = P.length;
  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    const xs: { x: number; dir: number }[] = [];
    for (let i = 0; i < n; i++) {
      const p = P[i];
      const q = P[(i + 1) % n];
      if ((p[1] <= sy && sy < q[1]) || (q[1] <= sy && sy < p[1])) {
        const t = (sy - p[1]) / (q[1] - p[1]);
        xs.push({ x: p[0] + t * (q[0] - p[0]), dir: p[1] < q[1] ? 1 : -1 });
      }
    }
    if (xs.length < 2) continue;
    xs.sort((u, v) => u.x - v.x);
    let wsum = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      wsum += xs[i].dir;
      if (wsum !== 0) fillSpanSS(y, xs[i].x, xs[i + 1].x, c, a);
    }
  }
}

// Fill a set of contours as ONE nonzero-winding shape (parts + cuts).
// Crossings are computed across all contours together, which is exactly
// the nonzero rule: same-direction overlaps add up (union), reversed
// contours subtract. Cut contours must stay inside the parts they cut.
function fillShape(contours: number[][][], c: RGB, a = 1) {
  const all: number[][] = [];
  for (const ct of contours) for (const p of ct) all.push(p);
  if (all.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of all) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const y0 = Math.max(Math.floor(minY * SS), clipY0);
  const y1 = Math.min(Math.ceil(maxY * SS) - 1, clipY1 - 1);
  for (let y = y0; y <= y1; y++) {
    const sy = (y + 0.5) / SS;
    const xs: { x: number; dir: number }[] = [];
    for (const ct of contours) {
      const n = ct.length;
      for (let i = 0; i < n; i++) {
        const p = ct[i];
        const q = ct[(i + 1) % n];
        if ((p[1] <= sy && sy < q[1]) || (q[1] <= sy && sy < p[1])) {
          const t = (sy - p[1]) / (q[1] - p[1]);
          xs.push({ x: p[0] + t * (q[0] - p[0]), dir: p[1] < q[1] ? 1 : -1 });
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((u, v) => u.x - v.x);
    let wsum = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      wsum += xs[i].dir;
      if (wsum !== 0) fillSpanSS(y, xs[i].x * SS, xs[i + 1].x * SS, c, a);
    }
  }
}

// Ellipse (output coords) via scanline spans.
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1) {
  const Y0 = Math.max(Math.round((cy - ry) * SS), clipY0);
  const Y1 = Math.min(Math.round((cy + ry) * SS), clipY1 - 1);
  for (let y = Y0; y <= Y1; y++) {
    const oy = (y + 0.5) / SS;
    const t = (oy - cy) / ry;
    if (t < -1 || t > 1) continue;
    const dx = rx * Math.sqrt(1 - t * t);
    fillSpanSS(y, (cx - dx) * SS, (cx + dx) * SS, c, a);
  }
}

function circle(cx: number, cy: number, r: number, c: RGB, a = 1) {
  ellipse(cx, cy, r, r, c, a);
}

// Thick line with round caps (output coords): quad + end discs.
function strokeSeg(x0: number, y0: number, x1: number, y1: number, wdt: number, c: RGB, a = 1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) { circle(x0, y0, wdt / 2, c, a); return; }
  const nx = (-dy / len) * (wdt / 2);
  const ny = (dx / len) * (wdt / 2);
  fillPoly([
    [x0 + nx, y0 + ny],
    [x1 + nx, y1 + ny],
    [x1 - nx, y1 - ny],
    [x0 - nx, y0 - ny],
  ], c, a);
  circle(x0, y0, wdt / 2, c, a);
  circle(x1, y1, wdt / 2, c, a);
}

function strokePath(pts: number[][], wdt: number, c: RGB, a = 1) {
  for (let i = 0; i < pts.length - 1; i++) {
    strokeSeg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wdt, c, a);
  }
}

function downsample(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 3);
  const n = SS * SS;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * BW + (x * SS + dx)) * 3;
          r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
        }
      }
      const o = (y * W + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

/* ========================= Vector serif type ============================ */
// Glyphs live on a 100-unit em grid, y=0 baseline, y up. capHeight 72,
// xHeight 50, ascender 76, descender -22. Each glyph is a set of contours
// filled with the NON-ZERO winding rule: parts are wound CCW (positive
// signed area) so overlapping parts union automatically; counters are
// wound CW and subtract. Every part contour is normalised to positive
// area at build time (a part swept the other way would cancel its
// neighbours and cut white wedges out of the letter).

type Contour = number[][];

function signedArea(ct: Contour): number {
  let a = 0;
  for (let i = 0; i < ct.length; i++) {
    const p = ct[i];
    const q = ct[(i + 1) % ct.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
function ccw(ct: Contour): Contour {
  return signedArea(ct) < 0 ? [...ct].reverse() : ct;
}
function cw(ct: Contour): Contour {
  return signedArea(ct) > 0 ? [...ct].reverse() : ct;
}

// Path builder with lines and quadratic Beziers (flattened).
function pathBuilder() {
  const pts: number[][] = [];
  let cur: number[] = [0, 0];
  return {
    m(x: number, y: number) { cur = [x, y]; pts.push([x, y]); return this; },
    l(x: number, y: number) { cur = [x, y]; pts.push([x, y]); return this; },
    q(cx: number, cy: number, x: number, y: number) {
      const [x0, y0] = cur;
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        pts.push([
          mt * mt * x0 + 2 * mt * t * cx + t * t * x,
          mt * mt * y0 + 2 * mt * t * cy + t * t * y,
        ]);
      }
      cur = [x, y];
      return this;
    },
    done(): Contour { return ccw(pts); },
  };
}

function rectC(x: number, y: number, w: number, h: number): Contour {
  return ccw([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
}
function ellC(cx: number, cy: number, rx: number, ry: number): Contour {
  const pts: number[][] = [];
  const steps = 30;
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return ccw(pts);
}
function holeC(cx: number, cy: number, rx: number, ry: number): Contour {
  return cw(ellC(cx, cy, rx, ry));
}
// Bowl: outer ellipse + counter.
function bowl(cx: number, cy: number, rx: number, ry: number, tx: number, ty: number): Contour[] {
  return [ellC(cx, cy, rx, ry), holeC(cx, cy, rx - tx, ry - ty)];
}
// Bracketed vertical stem as ONE contour: slabs at both ends, small
// bracket steps where slab meets stem. x = stem left, w = stem width.
function stemC(x: number, y0: number, y1: number, w: number, ext: number, slab: number): Contour {
  const br = 4; // bracket vertical run
  return ccw([
    [x - ext, y0], [x + w + ext, y0], [x + w + ext, y0 + slab], [x + w, y0 + slab + br],
    [x + w, y1 - slab - br], [x + w + ext, y1 - slab], [x + w + ext, y1], [x - ext, y1],
    [x - ext, y1 - slab], [x, y1 - slab - br], [x, y0 + slab + br], [x - ext, y0 + slab],
  ]);
}
// Thick diagonal bar between two points (font units), square ends.
function barC(x0: number, y0: number, x1: number, y1: number, w: number): Contour {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (w / 2);
  const ny = (dx / len) * (w / 2);
  return ccw([
    [x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny],
  ]);
}

interface Glyph { a: number; c: Contour[] }
const SERIF: Record<string, Glyph> = {};
function def(ch: string, adv: number, contours: Contour[]) {
  SERIF[ch] = { a: adv, c: contours };
}

const CS = 12.5; // cap stem weight
const CT = 5;    // cap thin weight
const SL = 5;    // serif slab thickness
const EX = 6;    // serif extension

/* ---- Capitals ---- */
def("A", 70, [
  pathBuilder().m(-3, 0).l(17, 0).l(24, 24).l(46, 24).l(53, 0).l(73, 0).l(41, 72).l(29, 72).done(),
  cw(pathBuilder().m(26, 11).l(35, 43).l(44, 11).done()),
  rectC(19, 23, 32, 5.5),
]);
def("B", 68, [
  stemC(6, 0, 72, CS, EX, SL),
  pathBuilder().m(18, 37).l(18, 72).l(37, 72).q(59, 72, 59, 54.5).q(59, 37, 37, 37).done(),
  cw(pathBuilder().m(30, 45).l(30, 64).l(36, 64).q(47, 64, 47, 54.5).q(47, 45, 36, 45).done()),
  pathBuilder().m(18, 0).l(18, 38).l(39, 38).q(63, 38, 63, 19).q(63, 0, 39, 0).done(),
  cw(pathBuilder().m(30, 8).l(30, 30).l(38, 30).q(51, 30, 51, 19).q(51, 8, 38, 8).done()),
  rectC(18, 33.5, 36, 8), // waist bridge: bowls must meet the stem solidly
]);
def("C", 66, [
  pathBuilder().m(61, 53).q(52, 69, 33, 71).q(9, 73, 7, 39).q(5, 6, 29, 1.5).q(48, -1, 62, 15)
    .l(52, 21).q(44, 10, 31, 11).q(17, 13, 17, 38).q(17, 62, 33, 62).q(47, 62, 52, 47).done(),
]);
def("D", 72, [
  stemC(6, 0, 72, CS, EX, SL),
  pathBuilder().m(18, 0).l(18, 72).l(35, 72).q(68, 72, 68, 36).q(68, 0, 35, 0).done(),
  cw(pathBuilder().m(30, 9).l(30, 63).l(34, 63).q(56, 63, 56, 36).q(56, 9, 34, 9).done()),
]);
def("E", 62, [
  stemC(6, 0, 72, CS, EX, SL),
  rectC(12, 66.5, 48, 5.5), rectC(57, 61, 5, 11),
  rectC(12, 33.5, 38, 5.5),
  rectC(12, 0.5, 50, 5), rectC(57, 0, 5, 11),
]);
def("F", 58, [
  stemC(6, 0, 72, CS, EX, SL),
  rectC(12, 66.5, 44, 5.5), rectC(51, 61, 5, 11),
  rectC(12, 33.5, 34, 5.5),
]);
def("G", 70, [
  pathBuilder().m(63, 53).q(54, 69, 34, 71).q(10, 73, 8, 39).q(6, 6, 30, 1.5).q(52, -1, 64, 14)
    .l(64, 30).l(52, 30).l(52, 17).q(46, 10, 32, 11).q(18, 13, 18, 38).q(18, 62, 34, 62).q(49, 62, 54, 47).done(),
  rectC(38, 29, 26, 6.5),
]);
def("H", 74, [stemC(6, 0, 72, CS, EX, SL), stemC(55, 0, 72, CS, EX, SL), rectC(18, 33, 38, 6)]);
def("I", 34, [stemC(11, 0, 72, CS, EX, SL)]);
def("J", 42, [
  pathBuilder().m(14, 72).l(40, 72).l(40, 20).q(40, -3, 19, -3).q(0, -3, 1, 13).l(13, 13)
    .q(13, 7, 19, 7).q(28, 7, 28, 20).l(28, 72).done(),
  rectC(8, 66.5, 38, 5.5),
]);
def("K", 70, [
  stemC(6, 0, 72, CS, EX, SL),
  barC(31, 31, 60, 72, 12), barC(33, 29, 66, 0, 12.5), rectC(17, 29, 15, 11),
]);
def("L", 60, [
  stemC(6, 0, 72, CS, EX, SL),
  rectC(12, 0.5, 46, 5), rectC(53, 0, 5, 11),
]);
def("M", 88, [
  stemC(4, 0, 72, 12, EX, SL), stemC(72, 0, 72, 12, EX, SL),
  barC(21, 72, 44, 33, 11), barC(67, 72, 44, 33, 11),
]);
def("N", 74, [
  stemC(6, 0, 72, 12, EX, SL), stemC(56, 0, 72, 12, EX, SL),
  barC(17, 72, 57, 4, 13),
]);
def("O", 76, [...bowl(38, 36, 34, 38.5, 12, 12)]);
def("P", 66, [
  stemC(6, 0, 72, CS, EX, SL),
  pathBuilder().m(18, 33).l(18, 72).l(37, 72).q(61, 72, 61, 52.5).q(61, 33, 37, 33).done(),
  cw(pathBuilder().m(30, 42).l(30, 63).l(36, 63).q(49, 63, 49, 52.5).q(49, 42, 36, 42).done()),
]);
def("Q", 76, [...bowl(38, 37, 34, 38.5, 12, 12), barC(44, 15, 74, -5, 10)]);
def("R", 68, [
  stemC(6, 0, 72, CS, EX, SL),
  pathBuilder().m(18, 33).l(18, 72).l(37, 72).q(61, 72, 61, 52.5).q(61, 33, 37, 33).done(),
  cw(pathBuilder().m(30, 42).l(30, 63).l(36, 63).q(49, 63, 49, 52.5).q(49, 42, 36, 42).done()),
  barC(38, 34, 65, 0, 11), rectC(56, 0, 12, 4.5),
]);
def("S", 58, [
  pathBuilder().m(51, 59).q(45, 71, 29, 71).q(9, 71, 8.5, 54).q(8, 41, 25, 36)
    .q(46, 31, 47, 19).q(48, 3, 31, 1).q(13, -0.5, 6, 12).l(16, 16).q(20, 8.5, 30, 9)
    .q(38.5, 9.5, 38, 18.5).q(37.5, 26, 21, 30).q(3, 35, 3.5, 52).q(4, 64, 16, 66)
    .q(20, 66.5, 24, 63).l(38, 51).q(44, 55, 51, 59).done(),
]);
def("T", 66, [
  stemC(26.5, 0, 66, CS, EX, SL),
  rectC(2, 66.5, 62, 5.5), rectC(2, 58, 5, 14), rectC(59, 58, 5, 14),
]);
def("U", 74, [
  pathBuilder().m(6, 72).l(19, 72).l(19, 22).q(19, 8, 31, 8).q(43, 8, 43, 22).l(43, 72).l(56, 72)
    .l(56, 20).q(56, -2.5, 31, -2.5).q(6, -2.5, 6, 20).done(),
  rectC(0, 66.5, 25, 5.5), rectC(37, 66.5, 25, 5.5),
]);
def("V", 70, [barC(3, 72, 33, 0, 13), barC(67, 72, 37, 0, 13), rectC(27, 0, 16, 8)]);
def("W", 94, [
  barC(3, 72, 22, 0, 12), barC(45, 72, 26, 0, 12),
  barC(49, 72, 68, 0, 12), barC(91, 72, 72, 0, 12),
  rectC(16, 0, 14, 7), rectC(62, 0, 14, 7),
]);
def("X", 68, [barC(6, 72, 62, 0, 12), barC(62, 72, 6, 0, 12)]);
def("Y", 68, [
  barC(3, 72, 33, 37, 12.5), barC(65, 72, 35, 37, 12.5),
  stemC(28, 0, 38, 12, 5, 4.5),
]);
def("Z", 64, [
  rectC(8, 66.5, 48, 5.5), rectC(8, 61, 5, 11), rectC(51, 61, 5, 11),
  barC(52, 66, 12, 6, 11),
  rectC(6, 0.5, 50, 5), rectC(6, 0, 5, 11), rectC(53, 0, 5, 11),
]);

/* ---- Digits ---- */
def("0", 58, [...bowl(29, 36, 25, 38.5, 11.5, 12)]);
def("1", 58, [
  stemC(26, 0, 72, 12, 5, SL),
  pathBuilder().m(26, 60).l(8, 48).l(8, 59).l(26, 69).done(),
  rectC(12, 0, 36, 5.5),
]);
def("2", 58, [
  pathBuilder().m(9, 52).q(11, 71, 30, 71.5).q(50, 72, 50, 55).q(50, 41, 31, 27)
    .l(15, 11).l(54, 11).l(54, 0).l(5, 0).l(5, 13).l(23, 29).q(38, 42, 38, 54)
    .q(38, 62, 29.5, 62).q(19, 62, 18, 49).done(),
]);
def("3", 58, [
  pathBuilder().m(8, 59).q(16, 71, 31, 71).q(48, 71, 47.5, 57).q(47, 46, 33, 43)
    .q(46, 41, 47, 28).q(48, 6, 30, 5.5).q(15, 5, 8, 15).l(17, 20).q(21, 13.5, 29, 14)
    .q(37, 14.5, 36.5, 28).q(36, 37, 24, 37.5).l(20, 37.5).l(20, 46).l(25, 46)
    .q(35, 46, 35.5, 56).q(36, 62.5, 29, 62.5).q(19, 62.5, 16, 53).done(),
]);
def("4", 60, [
  pathBuilder().m(31, 72).l(43, 72).l(43, 26).l(57, 26).l(57, 15).l(43, 15)
    .l(43, 0).l(30, 0).l(30, 15).l(4, 15).l(4, 27).done(),
]);
def("5", 58, [
  pathBuilder().m(50, 72).l(15, 72).l(12.5, 43).q(22, 52, 33, 52).q(52, 52, 52, 30)
    .q(52, 6, 29, 5).q(13, 4, 7, 16).l(17, 21).q(21, 13.5, 29, 13.5).q(40, 13.5, 40, 29)
    .q(40, 42, 31, 42.5).q(21, 43, 20.5, 35).l(23, 62).l(50, 62).done(),
]);
def("6", 58, [
  ...bowl(29, 25, 24, 27, 11.5, 11),
  pathBuilder().m(45, 65).q(31, 75, 19, 61).q(8, 47, 6.5, 27).l(18, 27)
    .q(19.5, 44, 27, 54).q(34, 63, 45, 65).done(),
]);
def("7", 58, [
  rectC(6, 66.5, 46, 5.5), rectC(47, 59, 5, 13),
  barC(46, 66, 22, 0, 12),
]);
def("8", 58, [
  ...bowl(29, 52, 19, 21.5, 10, 10),
  ...bowl(29, 22, 23, 25, 11, 11),
]);
def("9", 58, [
  ...bowl(29, 47, 24, 27, 11.5, 11),
  pathBuilder().m(13, 7).q(27, -3, 39, 11).q(50, 25, 51.5, 45).l(39.5, 45)
    .q(38.5, 28, 31, 18).q(24, 9, 13, 7).done(),
]);

/* ---- Lowercase (stem 10.5, thin 4.5, slab 4.5, ext 5) ---- */
const LS = 10.5;
const LSL = 4.5;
const LEX = 5;

// Arch band used by n, m, h: x0 = inner left edge of the arch.
function archBand(x0: number): Contour {
  return pathBuilder()
    .m(x0, 0).l(x0, 25).q(x0, 41, x0 + 11, 41).q(x0 + 22, 41, x0 + 22, 25)
    .l(x0 + 22, 0).l(x0 + 33, 0).l(x0 + 33, 27).q(x0 + 33, 51, x0 + 11, 51)
    .q(x0 - 4, 51, x0 - 4, 36).l(x0 - 4, 0).done();
}

def("a", 54, [
  // top arch band (underside lowered so it overlaps the bowl — no slot)
  pathBuilder().m(6, 27).q(6, 51, 27, 51).q(48, 51, 48, 33).l(37, 33)
    .q(37, 38.5, 27, 38.5).q(16, 38.5, 16, 27).done(),
  // lower bowl
  ...bowl(25, 17, 21, 19.5, 10.5, 9.5),
  // right stem down to baseline
  rectC(37, 0, 11, 42),
  rectC(31, 0, 22, 4.5),
]);
def("b", 56, [
  stemC(6, 0, 76, LS, LEX, LSL),
  ...bowl(32, 25, 21, 27, 10.5, 11),
]);
def("c", 50, [
  pathBuilder().m(44, 40).q(40, 51.5, 26, 51.5).q(6, 51.5, 5, 26).q(4, 0.5, 25, -0.5)
    .q(40, -0.5, 45, 10).l(35.5, 14.5).q(32, 8, 25, 8.5).q(15, 9, 15, 26)
    .q(15, 42, 26, 42).q(35, 42, 38, 33).done(),
]);
def("d", 56, [
  ...bowl(24, 25, 21, 27, 10.5, 11),
  stemC(37.5, 0, 76, LS, LEX, LSL),
]);
def("e", 52, [
  // upper storey: arch band with an open eye
  pathBuilder().m(5, 27).l(49, 27).q(49, 51.5, 27, 51.5).q(5, 51.5, 5, 27).done(),
  cw(ellC(27, 38.5, 17, 8)),
  // lower storey: bowl open at the right with a rising terminal
  pathBuilder().m(5, 28).l(16, 28).q(15, 14, 27, 13).q(38, 12.5, 41, 17)
    .l(49.5, 12.5).q(45, 0, 27, 0).q(5, 0, 5, 28).done(),
]);
def("f", 32, [
  pathBuilder().m(11.5, 56).q(11.5, 76, 25, 76).q(33, 76, 35, 67).l(26, 63)
    .q(23.5, 67, 23, 60).l(23, 50).l(33, 50).l(33, 41).l(23, 41).l(23, 0)
    .l(11.5, 0).l(11.5, 41).l(3, 41).l(3, 50).l(11.5, 50).done(),
]);
def("g", 54, [
  ...bowl(27, 35, 22, 17.5, 11, 9),
  rectC(43, 45, 10, 7), // ear
  rectC(38, -2, 10.5, 32), // neck
  pathBuilder().m(8, 10).l(50, 10).l(50, 0).q(50, -22, 29, -22).q(8, -22, 8, -2).done(),
  cw(pathBuilder().m(19, 0.5).l(39, 0.5).l(39, -2).q(39, -11.5, 29, -11.5).q(19, -11.5, 19, -2).done()),
]);
def("h", 56, [stemC(6, 0, 76, LS, LEX, LSL), archBand(16.5)]);
def("i", 30, [
  rectC(9.5, 4.5, 11, 45.5),
  rectC(3.5, 45.5, 23, 4.5), rectC(3.5, 0, 23, 4.5),
  ellC(15, 64, 5.5, 5.5),
]);
def("j", 32, [
  pathBuilder().m(15, 50).l(27, 50).l(27, -6).q(27, -22, 11, -22).q(-2, -22, -2, -9)
    .l(9.5, -9).q(9.5, -13, 13.5, -13).q(16.5, -13, 16.5, -6).l(16.5, 50).done(),
  ellC(21, 64, 5.5, 5.5),
]);
def("k", 54, [
  stemC(6, 0, 76, LS, LEX, LSL),
  barC(25, 27, 50, 50, 9), barC(28, 24, 52, 0, 9.5), rectC(16, 21, 10, 11),
]);
def("l", 30, [stemC(9.5, 0, 76, LS, LEX, LSL)]);
def("m", 84, [stemC(6, 0, 50, LS, LEX, LSL), archBand(16.5), archBand(49.5)]);
def("n", 56, [stemC(6, 0, 50, LS, LEX, LSL), archBand(16.5)]);
def("o", 54, [...bowl(27, 25, 24, 27, 10.5, 11)]);
def("p", 56, [
  rectC(6, -22, LS, 72), rectC(0, 45.5, 22, 4.5),
  ...bowl(32, 25, 21, 27, 10.5, 11),
]);
def("q", 56, [
  ...bowl(24, 25, 21, 27, 10.5, 11),
  rectC(39.5, -22, LS, 72), rectC(39.5, -22, 15, 4.5),
]);
def("r", 38, [
  stemC(6, 0, 50, LS, LEX, LSL),
  pathBuilder().m(16, 30).q(18, 51, 37, 51).l(37, 40.5).q(25, 40.5, 20.5, 31).done(),
  rectC(16, 29, 9, 13),
]);
// Lowercase s: the capital S outline scaled to x-height (0.79 x, 0.694 y)
// — same spine geometry that already reads cleanly at display sizes.
def("s", 46, SERIF["S"].c.map((ct) => ct.map((p) => [p[0] * 0.79, p[1] * 0.694])));
def("t", 34, [
  pathBuilder().m(10, 64).l(21.5, 64).l(21.5, 13).q(21.5, 5, 29, 5).l(33.5, 5)
    .l(33.5, -2).l(24, -2).q(10, -2, 10, 12).done(),
  rectC(2, 36, 30, 5),
]);
def("u", 56, [
  pathBuilder().m(6, 50).l(17, 50).l(17, 22).q(17, 8, 28, 8).q(39, 8, 39, 22)
    .l(39, 50).l(50, 50).l(50, 0).l(39, 0).l(39, 10).q(28, -2, 17, -2).q(6, -2, 6, 22).done(),
]);
def("v", 52, [barC(2, 50, 24, 0, 10), barC(50, 50, 28, 0, 10), rectC(19, 0, 14, 6)]);
def("w", 76, [
  barC(2, 50, 17, 0, 9.5), barC(36, 50, 21, 0, 9.5),
  barC(40, 50, 55, 0, 9.5), barC(74, 50, 59, 0, 9.5),
  rectC(12, 0, 12, 6), rectC(50, 0, 12, 6),
]);
def("x", 50, [barC(4, 50, 46, 0, 9.5), barC(46, 50, 4, 0, 9.5)]);
def("y", 52, [
  barC(2, 50, 25, 13, 10), barC(50, 50, 25, 13, 10),
  barC(25, 13, 15, -22, 10),
]);
def("z", 50, [
  rectC(6, 45.5, 38, 4.5), barC(41, 45, 9, 5, 9), rectC(6, 0, 38, 4.5),
]);

/* ---- Punctuation & symbols ---- */
def(".", 26, [ellC(13, 4.5, 5, 5)]);
def(",", 26, [
  ellC(13, 4.5, 5, 5),
  pathBuilder().m(17.5, 1).l(8, -11).l(13.5, -12).l(20, -1).done(),
]);
def("'", 16, [pathBuilder().m(5, 72).l(15, 72).l(10.5, 57).l(4.5, 57).done()]);
def("’", 16, [pathBuilder().m(5, 72).l(15, 72).l(10.5, 57).l(4.5, 57).done()]);
def(":", 26, [ellC(13, 8, 5, 5), ellC(13, 38, 5, 5)]);
def(";", 26, [
  ellC(13, 38, 5, 5), ellC(13, 4.5, 5, 5),
  pathBuilder().m(17.5, 1).l(8, -11).l(13.5, -12).l(20, -1).done(),
]);
def("!", 26, [
  pathBuilder().m(9, 72).l(17, 72).l(15.5, 25).l(10.5, 25).done(),
  ellC(13, 4.5, 5, 5),
]);
def("?", 52, [
  pathBuilder().m(12, 55).q(14, 71, 28, 71).q(45, 71, 45, 56).q(45, 42, 31, 36)
    .q(25, 33, 25, 25).l(25, 16).l(14, 16).l(14, 27).q(14, 39, 23, 44.5)
    .q(34, 50, 34, 56.5).q(34, 62.5, 27.5, 62.5).q(19, 62.5, 18.5, 51).done(),
  ellC(19, 4.5, 5, 5),
]);
def("-", 36, [rectC(4, 23, 28, 5)]);
def("–", 44, [rectC(4, 23, 36, 5)]);
def("—", 60, [rectC(2, 23, 56, 5)]);
def("/", 30, [barC(26, 76, 4, -4, 6)]);
def("(", 30, [
  pathBuilder().m(26, 76).q(6, 38, 26, -24).l(16, -24).q(-3, 38, 16, 76).done(),
]);
def(")", 30, [
  pathBuilder().m(4, 76).q(24, 38, 4, -24).l(14, -24).q(33, 38, 14, 76).done(),
]);
def("%", 84, [
  ...bowl(20, 54, 14.5, 17, 6.5, 7),
  ...bowl(64, 18, 14.5, 17, 6.5, 7),
  barC(66, 76, 18, -4, 5.5),
]);
def("&", 66, [
  ...bowl(33, 52, 16, 19.5, 9, 10),
  ...bowl(30, 20, 24, 23.5, 11.5, 12),
  barC(15, 57, 51, 7, 10),
  barC(38, 25, 63, 43, 6), rectC(57, 40, 9, 5),
]);
def("€", 62, [
  pathBuilder().m(56, 53).q(48, 69, 32, 71).q(9, 73, 8, 39).q(7, 6, 29, 1.5).q(46, -1, 57, 14)
    .l(48, 20).q(42, 10, 30, 11).q(17, 13, 17, 38).q(17, 62, 32, 62).q(45, 62, 49, 47).done(),
  rectC(0, 40, 42, 6), rectC(0, 24, 38, 6),
]);
def("$", 58, [
  pathBuilder().m(51, 59).q(45, 71, 29, 71).q(9, 71, 8.5, 54).q(8, 41, 25, 36)
    .q(46, 31, 47, 19).q(48, 3, 31, 1).q(13, -0.5, 6, 12).l(16, 16).q(20, 8.5, 30, 9)
    .q(38.5, 9.5, 38, 18.5).q(37.5, 26, 21, 30).q(3, 35, 3.5, 52).q(4, 64, 16, 66)
    .q(20, 66.5, 24, 63).l(38, 51).q(44, 55, 51, 59).done(),
  rectC(24, -8, 9, 88),
]);
def("£", 58, [
  pathBuilder().m(50, 63).q(45, 72, 30, 72).q(13, 72, 13, 53).l(13, 20).q(13, 8, 24, 8)
    .l(54, 8).l(54, 0).l(11, 0).q(1, 0, 2, 17).l(3, 51).q(4, 80, 29, 80).q(49, 80, 53, 67).done(),
  rectC(0, 35, 38, 6),
]);
def("+", 52, [rectC(22, 8, 8, 48), rectC(4, 28, 44, 8)]);
def("=", 52, [rectC(6, 19, 40, 7), rectC(6, 37, 40, 7)]);
def("°", 30, [...bowl(15, 58, 10, 11, 5, 5.5)]);
def("×", 44, [barC(8, 40, 36, 12, 8), barC(36, 40, 8, 12, 8)]);
def("·", 22, [ellC(11, 24, 4.5, 4.5)]);
def("•", 26, [ellC(13, 30, 6, 6)]);
def('"', 28, [
  pathBuilder().m(3, 72).l(12, 72).l(8, 57).l(2, 57).done(),
  pathBuilder().m(17, 72).l(26, 72).l(22, 57).l(16, 57).done(),
]);
def(" ", 26, []);
def("…", 44, [ellC(8, 4.5, 4.5, 4.5), ellC(22, 4.5, 4.5, 4.5), ellC(36, 4.5, 4.5, 4.5)]);

/* ========================= Stroke sans type ============================= */
// Body type: uniform centreline strokes drawn as capsules. Weight is
// 1/6 em — deliberately heavy so small text survives the 512px downscale.

interface SGlyph { a: number; s: number[][][] }
const SANS: Record<string, SGlyph> = {};
function sdef(ch: string, adv: number, strokes: number[][][]) {
  SANS[ch] = { a: adv, s: strokes };
}
function circP(cx: number, cy: number, rx: number, ry: number): number[][] {
  const pts: number[][] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return pts;
}

sdef("A", 72, [[[0, 0], [35, 72], [70, 0]], [[13, 25], [57, 25]]]);
sdef("B", 58, [[[6, 0], [6, 72]], [[6, 72], [34, 72], [46, 66], [46, 46], [34, 37], [6, 37]], [[6, 37], [38, 37], [48, 30], [48, 10], [38, 0], [6, 0]]]);
sdef("C", 68, [[[62, 54], [50, 68], [30, 73], [12, 64], [6, 38], [12, 10], [30, -1], [52, 4], [62, 16]]]);
sdef("D", 62, [[[6, 0], [6, 72]], [[6, 72], [34, 72], [52, 58], [52, 14], [34, 0], [6, 0]]]);
sdef("E", 62, [[[56, 72], [6, 72], [6, 0], [56, 0]], [[6, 36], [44, 36]]]);
sdef("F", 58, [[[56, 72], [6, 72], [6, 0]], [[6, 36], [42, 36]]]);
sdef("G", 68, [[[62, 54], [50, 68], [30, 73], [12, 64], [6, 38], [12, 10], [30, -1], [54, 2], [62, 12], [62, 34], [38, 34]]]);
sdef("H", 70, [[[6, 0], [6, 72]], [[58, 0], [58, 72]], [[6, 36], [58, 36]]]);
sdef("I", 20, [[[10, 0], [10, 72]]]);
sdef("J", 52, [[[46, 72], [46, 14], [38, 2], [24, 0], [10, 6], [6, 16]]]);
sdef("K", 60, [[[6, 0], [6, 72]], [[52, 72], [14, 34]], [[20, 28], [54, 0]]]);
sdef("L", 58, [[[6, 72], [6, 0], [52, 0]]]);
sdef("M", 68, [[[6, 0], [6, 72], [32, 24], [58, 72], [58, 0]]]);
sdef("N", 68, [[[6, 0], [6, 72], [58, 0], [58, 72]]]);
sdef("O", 72, [circP(36, 36, 30, 37)]);
sdef("P", 60, [[[6, 0], [6, 72]], [[6, 72], [38, 72], [50, 62], [50, 46], [38, 36], [6, 36]]]);
sdef("Q", 72, [circP(36, 37, 30, 37), [[36, 22], [62, -6]]]);
sdef("R", 62, [[[6, 0], [6, 72]], [[6, 72], [38, 72], [50, 62], [50, 46], [38, 36], [6, 36]], [[36, 36], [56, 0]]]);
sdef("S", 62, [[[56, 60], [42, 71], [24, 71], [10, 62], [10, 48], [20, 39], [44, 32], [54, 22], [54, 12], [42, 2], [22, 1], [8, 10]]]);
sdef("T", 66, [[[4, 72], [60, 72]], [[32, 72], [32, 0]]]);
sdef("U", 64, [[[6, 72], [6, 16], [14, 4], [30, 0], [46, 4], [54, 16], [54, 72]]]);
sdef("V", 66, [[[4, 72], [32, 0], [60, 72]]]);
sdef("W", 68, [[[2, 72], [14, 0], [32, 48], [50, 0], [62, 72]]]);
sdef("X", 66, [[[6, 72], [58, 0]], [[6, 0], [58, 72]]]);
sdef("Y", 66, [[[4, 72], [32, 34], [60, 72]], [[32, 34], [32, 0]]]);
sdef("Z", 64, [[[8, 72], [56, 72], [8, 0], [58, 0]]]);

sdef("a", 54, [circP(24, 25, 20, 25), [[44, 50], [44, 0]]]);
sdef("b", 56, [[[8, 76], [8, 0]], circP(30, 25, 20, 25)]);
sdef("c", 52, [[[46, 40], [36, 49], [22, 51], [10, 42], [6, 26], [10, 10], [22, 0], [38, 2], [46, 10]]]);
sdef("d", 56, [circP(24, 25, 20, 25), [[46, 76], [46, 0]]]);
sdef("e", 54, [[[6, 26], [48, 26]], [[48, 26], [46, 40], [36, 50], [20, 51], [8, 40], [6, 24], [10, 10], [22, 1], [38, 2], [46, 10]]]);
sdef("f", 36, [[[38, 68], [28, 75], [16, 72], [12, 58], [12, 0]], [[0, 50], [32, 50]]]);
sdef("g", 54, [circP(24, 28, 20, 22), [[44, 50], [44, -8], [36, -20], [20, -22], [10, -16]]]);
sdef("h", 56, [[[8, 0], [8, 76]], [[8, 24], [18, 44], [32, 50], [44, 42], [46, 28], [46, 0]]]);
sdef("i", 30, [[[24, 50], [24, 0]], [[24, 66], [24, 66]]]);
sdef("j", 44, [[[38, 50], [38, -8], [30, -20], [16, -21], [8, -14]], [[38, 66], [38, 66]]]);
sdef("k", 54, [[[8, 76], [8, 0]], [[44, 50], [14, 24]], [[22, 20], [46, 0]]]);
sdef("l", 24, [[[10, 76], [10, 0]]]);
sdef("m", 76, [[[6, 0], [6, 50]], [[6, 26], [14, 44], [26, 49], [34, 42], [36, 28], [36, 0]], [[36, 26], [44, 44], [56, 49], [66, 42], [68, 28], [68, 0]]]);
sdef("n", 52, [[[6, 50], [6, 0]], [[6, 26], [14, 44], [28, 50], [40, 43], [44, 28], [44, 0]]]);
sdef("o", 54, [circP(26, 25, 21, 25)]);
sdef("p", 56, [[[8, 50], [8, -22]], circP(30, 25, 20, 25)]);
sdef("q", 56, [circP(24, 25, 20, 25), [[46, 50], [46, -22]]]);
sdef("r", 46, [[[8, 50], [8, 0]], [[8, 28], [16, 44], [28, 50], [40, 48]]]);
sdef("s", 50, [[[44, 42], [34, 50], [18, 50], [8, 41], [10, 30], [20, 24], [36, 19], [44, 10], [36, 1], [16, 0], [6, 8]]]);
sdef("t", 40, [[[24, 66], [24, 10], [30, 2], [42, 1]], [[10, 50], [44, 50]]]);
sdef("u", 54, [[[6, 50], [6, 14], [14, 2], [28, 0], [42, 8], [46, 20], [46, 50]], [[46, 50], [46, 0]]]);
sdef("v", 52, [[[4, 50], [26, 0], [48, 50]]]);
sdef("w", 54, [[[2, 50], [12, 0], [26, 36], [40, 0], [50, 50]]]);
sdef("x", 52, [[[6, 50], [46, 0]], [[6, 0], [46, 50]]]);
sdef("y", 52, [[[4, 50], [26, 14]], [[48, 50], [26, 14], [17, -22]]]);
sdef("z", 52, [[[8, 50], [44, 50], [8, 0], [46, 0]]]);

sdef("0", 54, [circP(26, 36, 20, 36)]);
sdef("1", 56, [[[16, 58], [36, 72], [36, 0]], [[16, 0], [52, 0]]]);
sdef("2", 56, [[[10, 57], [22, 71], [38, 70], [48, 58], [44, 42], [12, 6], [12, 0], [50, 0]]]);
sdef("3", 54, [[[10, 62], [24, 71], [40, 68], [46, 56], [38, 42], [24, 38]], [[24, 38], [40, 36], [47, 24], [42, 8], [26, 0], [10, 6]]]);
sdef("4", 60, [[[40, 0], [40, 72]], [[40, 72], [6, 14]], [[6, 14], [58, 14]]]);
sdef("5", 54, [[[48, 72], [14, 72], [12, 44], [24, 50], [38, 47], [46, 34], [44, 14], [32, 2], [14, 2], [6, 10]]]);
sdef("6", 54, [[[44, 62], [30, 72], [16, 58], [8, 36], [10, 16], [22, 3], [38, 2], [48, 12], [48, 26], [40, 38], [24, 40], [10, 30]]]);
sdef("7", 56, [[[8, 72], [52, 72], [24, 0]]]);
sdef("8", 54, [circP(27, 53, 16, 18), circP(27, 20, 20, 21)]);
sdef("9", 54, [[[10, 10], [24, 0], [40, 8], [48, 30], [46, 52], [34, 64], [18, 62], [8, 50], [10, 36], [22, 28], [38, 30], [46, 42]]]);

sdef(".", 26, [[[13, 4], [13, 4]]]);
sdef(",", 26, [[[13, 8], [13, 8]], [[15, 4], [10, -9]]]);
sdef("'", 16, [[[10, 72], [6, 56]]]);
sdef("’", 16, [[[10, 72], [6, 56]]]);
sdef(":", 26, [[[13, 8], [13, 8]], [[13, 38], [13, 38]]]);
sdef(";", 26, [[[13, 38], [13, 38]], [[13, 8], [13, 8]], [[15, 4], [10, -9]]]);
sdef("!", 26, [[[13, 72], [13, 22]], [[13, 4], [13, 4]]]);
sdef("?", 50, [[[12, 56], [20, 70], [36, 71], [46, 60], [44, 46], [30, 36], [26, 26], [26, 18]], [[26, 4], [26, 4]]]);
sdef("-", 36, [[[4, 25], [32, 25]]]);
sdef("–", 44, [[[4, 25], [40, 25]]]);
sdef("—", 60, [[[2, 25], [58, 25]]]);
sdef("/", 32, [[[26, 74], [6, -2]]]);
sdef("(", 28, [[[24, 74], [14, 40], [24, -22]]]);
sdef(")", 28, [[[8, 74], [18, 40], [8, -22]]]);
sdef("%", 72, [circP(16, 55, 11, 14), circP(56, 17, 11, 14), [[58, 74], [14, -2]]]);
sdef("&", 62, [[[46, 64], [34, 72], [18, 66], [16, 52], [24, 40], [42, 26], [48, 12], [40, 1], [24, 0], [12, 8], [14, 20], [26, 30], [44, 44], [56, 54]]]);
sdef("€", 58, [[[54, 58], [42, 70], [24, 72], [10, 58], [8, 38], [14, 14], [26, 2], [44, 2], [54, 12]], [[2, 44], [36, 44]], [[2, 28], [34, 28]]]);
sdef("$", 58, [[[56, 60], [42, 71], [24, 71], [10, 62], [10, 48], [20, 39], [44, 32], [54, 22], [54, 12], [42, 2], [22, 1], [8, 10]], [[29, 80], [29, -8]]]);
sdef("£", 56, [[[46, 64], [32, 72], [16, 64], [14, 48], [12, 20], [6, 8], [10, 0], [52, 0]], [[4, 36], [36, 36]]]);
sdef("+", 52, [[[26, 6], [26, 54]], [[4, 30], [48, 30]]]);
sdef("=", 52, [[[6, 20], [46, 20]], [[6, 38], [46, 38]]]);
sdef("°", 30, [circP(15, 60, 9, 10)]);
sdef("×", 44, [[[10, 38], [34, 14]], [[10, 14], [34, 38]]]);
sdef("·", 22, [[[11, 24], [11, 24]]]);
sdef("•", 26, [[[13, 28], [13, 28]]]);
sdef('"', 28, [[[6, 72], [3, 56]], [[20, 72], [17, 56]]]);
sdef("…", 44, [[[8, 4], [8, 4]], [[22, 4], [22, 4]], [[36, 4], [36, 4]]]);
sdef(" ", 26, []);

/* ============================ Text engine =============================== */

function serifGlyph(ch: string): Glyph {
  return SERIF[ch] || SERIF["?"];
}
function serifMeasure(text: string, size: number, tracking = 0): number {
  let w = 0;
  for (const ch of text) w += serifGlyph(ch).a * (size / 100);
  if (text.length > 1) w += tracking * (text.length - 1);
  return w;
}
function drawSerif(text: string, x: number, yBase: number, size: number, c: RGB, tracking = 0, a = 1) {
  const k = size / 100;
  let pen = x;
  for (const ch of text) {
    const g = serifGlyph(ch);
    if (g.c.length) {
      const contours = g.c.map((ct) => ct.map((p) => [pen + p[0] * k, yBase - p[1] * k]));
      fillShape(contours, c, a);
    }
    pen += g.a * k + tracking;
  }
  return pen - tracking;
}

function sansGlyph(ch: string): SGlyph {
  return SANS[ch] || SANS["?"];
}
function sansMeasure(text: string, size: number, tracking = 0): number {
  let w = 0;
  for (const ch of text) w += sansGlyph(ch).a * (size / 100);
  if (text.length > 1) w += tracking * (text.length - 1);
  return w;
}
function drawSans(text: string, x: number, yBase: number, size: number, c: RGB, tracking = 0, a = 1) {
  const k = size / 100;
  const wdt = size / 6; // heavy stroke weight: 1/6 em
  let pen = x;
  for (const ch of text) {
    const g = sansGlyph(ch);
    for (const stroke of g.s) {
      const pts = stroke.map((p) => [pen + p[0] * k, yBase - p[1] * k]);
      if (pts.length === 1) circle(pts[0][0], pts[0][1], wdt / 2, c, a);
      else strokePath(pts, wdt, c, a);
    }
    pen += g.a * k + tracking;
  }
  return pen - tracking;
}

type MeasureFn = (t: string, s: number, tr?: number) => number;
function wrapText(text: string, size: number, maxW: number, measure: MeasureFn, tracking = 0): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const trial = line ? line + " " + word : word;
    if (measure(trial, size, tracking) <= maxW || !line) line = trial;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

/* ============================== Scenes ================================== */
// Flat editorial scenes. Each painter receives a box and draws clipped
// inside it; subjects bleed off the edges so they read as scenes, not
// centred icons. Three layers: gradient ground, silhouette midground,
// dark foreground subject + one accent.

function star(cx: number, cy: number, r: number, c: RGB, a = 1) {
  const pts: number[][] = [];
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.42;
    pts.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]);
  }
  fillPoly(pts, c, a);
}

function sceneBeijing(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xcfe0ea], [0xf3e9d2]);
  // great hall, right side
  const hx = x + w * 0.52;
  const hy = y + h * 0.16;
  rect(hx, hy + h * 0.34, w * 0.52, h * 0.62, [0xe8ddc4]);
  fillPoly([[hx - 6, hy + h * 0.36], [hx + w * 0.55, hy + h * 0.36], [hx + w * 0.42, hy], [hx + w * 0.08, hy]], CRIMSON);
  for (let i = 0; i < 5; i++) rect(hx + 8 + i * (w * 0.1), hy + h * 0.44, 4, h * 0.48, [0xb9a87f]);
  rect(hx, hy + h * 0.92, w * 0.52, 3, INK);
  // red carpet wedge
  fillPoly([[x + w * 0.3, y + h], [hx + w * 0.2, y + h * 0.62], [hx + w * 0.34, y + h * 0.62], [x + w * 0.62, y + h]], CRIMSON, 0.85);
  // armoured train, bleeding off the left edge
  const ty = y + h * 0.58;
  rect(x - w * 0.18, ty, w * 0.52, h * 0.3, [0x2a5d43]);
  rect(x - w * 0.18, ty, w * 0.52, 5, [0x1d4530]);
  for (let i = 0; i < 4; i++) rect(x - w * 0.12 + i * (w * 0.115), ty + 9, w * 0.075, h * 0.13, [0xf5d98a]);
  rect(x - w * 0.2, ty + h * 0.32, w * 0.6, 3, INK);
  circle(x + w * 0.02, ty + h * 0.37, 4.5, INK);
  circle(x + w * 0.22, ty + h * 0.37, 4.5, INK);
  popClip();
}

function sceneUN(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xd7e4ec], [0xf1ead6]);
  const bx = x + w * 0.18;
  const bw = w * 0.64;
  const by = y + h * 0.14;
  rect(bx, by, bw, h * 0.82, [0xf4f1e6]);
  rect(bx, by, bw, 5, NAVY);
  for (let r = 0; r < 4; r++)
    for (let i = 0; i < 7; i++)
      rect(bx + 8 + i * (bw / 7.6), by + 12 + r * (h * 0.19), bw / 11, h * 0.11, [0x9fb6c4]);
  // flag poles
  const flags: RGB[] = [CRIMSON, TEAL, OCHRE, NAVY];
  for (let i = 0; i < 4; i++) {
    const fx = x + w * 0.06 + i * (w * 0.24);
    rect(fx, y + h * 0.3, 1.8, h * 0.66, INK);
    fillPoly([[fx + 1, y + h * 0.3], [fx + 15, y + h * 0.3 + 3], [fx + 1, y + h * 0.3 + 7]], flags[i]);
  }
  rect(x, y + h - 4, w, 4, TEAL);
  popClip();
}

function sceneKyiv(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0x1d2739], [0x46536b]);
  circle(x + w * 0.82, y + h * 0.2, h * 0.1, [0xe8e4d2]);
  // skyline silhouettes
  const base = y + h;
  const blocks: [number, number][] = [[0, 0.55], [0.14, 0.72], [0.3, 0.5], [0.44, 0.8], [0.6, 0.58], [0.74, 0.7], [0.88, 0.52]];
  for (const [fx, fh] of blocks) rect(x + w * fx, base - h * fh, w * 0.15, h * fh, [0x11161f]);
  // lit windows
  for (let i = 0; i < 26; i++) {
    const bx = blocks[i % blocks.length][0];
    const wx = x + w * bx + 4 + (i * 37) % Math.max(8, w * 0.11);
    const wy = base - ((i * 53) % Math.max(10, h * 0.62)) - 8;
    rect(wx, wy, 3.4, 4.6, OCHRE, 0.9);
  }
  // explosion star
  star(x + w * 0.62, y + h * 0.3, h * 0.21, OCHRE);
  star(x + w * 0.62, y + h * 0.3, h * 0.11, CRIMSON);
  popClip();
}

function sceneStarlink(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0x141c2c], [0x2c3a55]);
  for (let i = 0; i < 22; i++) {
    const sx = x + ((i * 61) % Math.max(10, w - 6)) + 2;
    const sy = y + ((i * 37) % Math.max(8, h * 0.55)) + 2;
    circle(sx, sy, 1.1, WHITE, 0.8);
  }
  // constellation of satellites
  const sats: [number, number][] = [[0.16, 0.3], [0.38, 0.2], [0.6, 0.32], [0.82, 0.22]];
  for (let i = 0; i < sats.length - 1; i++) {
    strokeSeg(x + w * sats[i][0], y + h * sats[i][1], x + w * sats[i + 1][0], y + h * sats[i + 1][1], 0.8, [0x9fc2e8], 0.55);
  }
  for (const [fx, fy] of sats) {
    const sx = x + w * fx;
    const sy = y + h * fy;
    rect(sx - 3, sy - 2.4, 6, 4.8, [0xd8dee2]);
    rect(sx - 11, sy - 1.8, 6.5, 3.6, NAVY);
    rect(sx + 4.5, sy - 1.8, 6.5, 3.6, NAVY);
  }
  fillPoly([[x, y + h], [x, y + h * 0.82], [x + w * 0.4, y + h * 0.74], [x + w, y + h * 0.86], [x + w, y + h]], [0x0d1118]);
  popClip();
}

function sceneFence(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xdde4e4], [0xe9e2cd]);
  rect(x, y + h * 0.78, w, h * 0.22, [0x9aa578]);
  // fence posts + mesh
  for (let i = 0; i <= 8; i++) rect(x + (i * w) / 8, y + h * 0.16, 2, h * 0.64, INK);
  for (let r = 0; r < 4; r++) rect(x, y + h * (0.2 + r * 0.15), w, 0.9, INK, 0.55);
  // red-white barrier arm
  pushClip(x, y, w, h);
  const bx = x + w * 0.08;
  const by = y + h * 0.66;
  fillPoly([[bx, by], [bx + w * 0.8, by - h * 0.3], [bx + w * 0.8, by - h * 0.3 + 6], [bx, by + 6]], WHITE);
  for (let i = 0; i < 4; i++) {
    const t0 = i / 4;
    const t1 = (i + 0.5) / 4;
    fillPoly([
      [bx + w * 0.8 * t0, by - h * 0.3 * t0 + (t0 === 0 ? 0 : 0)],
      [bx + w * 0.8 * t1, by - h * 0.3 * t1],
      [bx + w * 0.8 * t1, by - h * 0.3 * t1 + 6],
      [bx + w * 0.8 * t0, by - h * 0.3 * t0 + 6],
    ], CRIMSON);
  }
  rect(bx - 2, by - 4, 5, h * 0.32, INK);
  popClip();
  popClip();
}

function sceneBoat(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xbcd3de], [0x7fa8bd]);
  // waves
  for (let r = 0; r < 3; r++)
    for (let i = 0; i < 6; i++) {
      const wx = x + i * (w / 5.2) + (r % 2) * 9 - 6;
      const wy = y + h * (0.66 + r * 0.13);
      strokeSeg(wx, wy, wx + w * 0.09, wy, 1.6, WHITE, 0.5);
    }
  // boat
  const bx = x + w * 0.16;
  const by = y + h * 0.52;
  fillPoly([[bx, by], [bx + w * 0.62, by], [bx + w * 0.52, by + h * 0.2], [bx + w * 0.08, by + h * 0.2]], INK);
  rect(bx + w * 0.2, by - h * 0.2, w * 0.24, h * 0.2, [0xf0ead6]);
  rect(bx + w * 0.24, by - h * 0.15, w * 0.07, h * 0.1, NAVY);
  // life ring
  circle(x + w * 0.8, y + h * 0.34, h * 0.15, CRIMSON);
  circle(x + w * 0.8, y + h * 0.34, h * 0.085, [0x9dbfd2]);
  popClip();
}

function sceneBus(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xd9dfd2], [0xf0e8cf]);
  fillPoly([[x - 4, y + h], [x + w * 0.34, y + h * 0.18], [x + w * 0.62, y + h]], [0x77875f]);
  fillPoly([[x + w * 0.5, y + h], [x + w * 0.82, y + h * 0.3], [x + w + 4, y + h]], [0x5f7050]);
  // road
  fillPoly([[x, y + h], [x + w * 0.55, y + h * 0.6], [x + w * 0.72, y + h * 0.6], [x + w * 0.3, y + h]], [0x3c4148]);
  // bus
  const bx = x + w * 0.3;
  const by = y + h * 0.52;
  const bw = w * 0.44;
  const bh = h * 0.3;
  rect(bx, by, bw, bh, CRIMSON);
  rect(bx, by, bw, 3.5, [0x8e2a1e]);
  for (let i = 0; i < 4; i++) rect(bx + 5 + i * (bw / 4.2), by + 6, bw / 6, bh * 0.36, [0xf3e9c8]);
  circle(bx + bw * 0.22, by + bh + 1, 4.6, INK);
  circle(bx + bw * 0.78, by + bh + 1, 4.6, INK);
  popClip();
}

function sceneRain(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0x8fa3b5], [0xc3cdd2]);
  // cloud blobs
  ellipse(x + w * 0.3, y + h * 0.2, w * 0.26, h * 0.17, [0x5d6d7d]);
  ellipse(x + w * 0.62, y + h * 0.16, w * 0.3, h * 0.19, [0x4d5d6d]);
  // houses
  const base = y + h;
  rect(x + w * 0.08, base - h * 0.34, w * 0.2, h * 0.34, [0x2c3540]);
  fillPoly([[x + w * 0.05, base - h * 0.34], [x + w * 0.18, base - h * 0.48], [x + w * 0.31, base - h * 0.34]], [0x1d242e]);
  rect(x + w * 0.62, base - h * 0.28, w * 0.24, h * 0.28, [0x39434f]);
  fillPoly([[x + w * 0.6, base - h * 0.28], [x + w * 0.74, base - h * 0.42], [x + w * 0.88, base - h * 0.28]], [0x232b35]);
  rect(x + w * 0.13, base - h * 0.22, 4.5, 5.5, OCHRE);
  rect(x + w * 0.7, base - h * 0.18, 4.5, 5.5, OCHRE);
  // rain streaks
  for (let i = 0; i < 26; i++) {
    const rx = x + ((i * 47) % Math.max(10, w - 4));
    const ry = y + h * 0.34 + ((i * 29) % Math.max(8, h * 0.5));
    strokeSeg(rx, ry, rx - 2.5, ry + h * 0.16, 1.1, WHITE, 0.65);
  }
  popClip();
}

function sceneAmbulance(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0xdfe5e2], [0xefe9d4]);
  rect(x, y + h * 0.84, w, h * 0.16, [0x8b8f83]);
  const bx = x + w * 0.14;
  const by = y + h * 0.3;
  const bw = w * 0.62;
  const bh = h * 0.52;
  rect(bx, by, bw, bh, [0xf7f4ea]);
  fillPoly([[bx + bw, by + bh * 0.24], [bx + bw + w * 0.13, by + bh * 0.52], [bx + bw + w * 0.13, by + bh], [bx + bw, by + bh]], [0xf7f4ea]);
  rect(bx + bw + w * 0.015, by + bh * 0.5, w * 0.075, bh * 0.3, [0x9fc2d8]);
  // red cross
  rect(bx + bw * 0.36, by + bh * 0.16, bw * 0.11, bh * 0.62, CRIMSON);
  rect(bx + bw * 0.22, by + bh * 0.33, bw * 0.39, bh * 0.28, CRIMSON);
  circle(bx + bw * 0.24, by + bh + 2, 5, INK);
  circle(bx + bw * 0.82, by + bh + 2, 5, INK);
  popClip();
}

function sceneChurch(x: number, y: number, w: number, h: number) {
  pushClip(x, y, w, h);
  gradRect(x, y, w, h, [0x2c3140], [0x57484a]);
  const cx = x + w * 0.42;
  const base = y + h;
  // church silhouette
  rect(cx - w * 0.2, base - h * 0.52, w * 0.4, h * 0.52, [0x14161d]);
  ellipse(cx, base - h * 0.52, w * 0.17, h * 0.3, [0x14161d]);
  rect(cx - 1.2, base - h * 0.98, 2.4, h * 0.2, [0x14161d]);
  rect(cx - 5, base - h * 0.9, 10, 2.2, [0x14161d]);
  // second smaller church
  rect(x + w * 0.68, base - h * 0.34, w * 0.2, h * 0.34, [0x191c24]);
  ellipse(x + w * 0.78, base - h * 0.34, w * 0.08, h * 0.18, [0x191c24]);
  // flames
  for (const [fx, fs] of [[0.3, 1], [0.52, 0.7], [0.74, 0.85]] as [number, number][]) {
    const px = x + w * fx;
    const py = base - h * 0.06;
    fillPoly([[px - 5 * fs, py], [px, py - h * 0.3 * fs], [px + 5 * fs, py]], OCHRE, 0.95);
    fillPoly([[px - 2.6 * fs, py], [px, py - h * 0.18 * fs], [px + 2.6 * fs, py]], CRIMSON, 0.95);
  }
  rect(x, base - 2.5, w, 2.5, [0x0c0e13]);
  popClip();
}

/* ============================ World map ================================= */
// Dot-grid landmass from ellipse blobs in grid space (gx 0..96, gy 0..48,
// y down = south). Pins are placed in the same space.

const LAND: [number, number, number, number][] = [
  [15, 12, 10, 5.5], [21, 16, 7, 4], [10, 18, 4, 2.5], [19, 21, 3.5, 1.8],
  [24, 5, 4, 2.5],
  [25, 29, 4.5, 6], [26.5, 37, 3, 4.5],
  [48, 9, 5, 3.5], [52, 11, 5, 3], [46, 13, 3, 2], [50, 14.5, 1.8, 2.2], [46.5, 8, 1.4, 2],
  [51, 23, 6.5, 5.5], [53, 31, 5.5, 5.5], [57.5, 30, 2.2, 3.5],
  [59, 16, 6, 3.5],
  [66, 10, 12, 4], [62, 14, 6, 3.5], [79, 14, 7, 5], [67, 20, 3.2, 4],
  [73, 22, 2.8, 3.5], [77, 28, 5, 1.8], [85, 13, 2, 3], [84, 20, 2.2, 2],
  [83, 34, 5.5, 3.5], [91, 39, 1.8, 2],
];
function isLand(gx: number, gy: number): boolean {
  for (const [cx, cy, rx, ry] of LAND) {
    const dx = (gx - cx) / rx;
    const dy = (gy - cy) / ry;
    if (dx * dx + dy * dy <= 1) return true;
  }
  return false;
}

// Story pin positions (grid space) for tiles 1-13.
const PINS: Record<number, [number, number]> = {
  1: [79, 14.5], 2: [58.5, 16.6], 3: [54, 11], 4: [62, 19.5], 5: [17, 15],
  6: [67.5, 20], 7: [60.5, 15.8], 8: [52.5, 8.3], 9: [43.5, 21.5], 10: [72.5, 22],
  11: [9, 16], 12: [56.2, 18.6], 13: [58.2, 19.6],
};
// Small dots for stories 14-44.
const DOTS: [number, number][] = [
  [55.5, 11.5], [63, 22.5], [61, 20.5], [88, 29.5], [52, 27], [40, 9],
  [55, 26], [69, 22.5], [70, 21], [84, 35], [49, 9], [68, 19], [17.5, 15.5],
  [30, 8], [67, 18], [46.5, 8.5], [83, 33], [24, 33], [66, 21.5], [53, 10.5],
  [76, 15], [18, 14], [64, 17], [52, 9.5], [57, 24], [45, 22], [80, 16],
  [26, 31], [54, 30], [88, 38], [20, 22],
];

function drawMap(x: number, y: number, w: number) {
  const cell = w / 96;
  const h = cell * 48;
  rect(x, y, w, h, [0xe9e6da]);
  for (let gy = 0; gy < 48; gy++) {
    for (let gx = 0; gx < 96; gx++) {
      if (isLand(gx + 0.5, gy + 0.5)) {
        circle(x + (gx + 0.5) * cell, y + (gy + 0.5) * cell, cell * 0.3, NAVY, 0.5);
      }
    }
  }
  for (const [gx, gy] of DOTS) {
    circle(x + gx * cell, y + gy * cell, 2.1, CRIMSON, 0.55);
  }
  for (let n = 1; n <= 13; n++) {
    const [gx, gy] = PINS[n];
    const px = x + gx * cell;
    const py = y + gy * cell;
    circle(px, py, 8.6, CRIMSON);
    circle(px, py, 7.1, WHITE);
    const label = String(n);
    const tw = sansMeasure(label, 10.5);
    drawSans(label, px - tw / 2, py + 3.6, 10.5, INK);
  }
  return h;
}

/* ========================= Stories & tiles ============================== */

const RC: Record<string, RGB> = {
  "E. ASIA": CRIMSON, "MIDDLE EAST": OCHRE, "EUROPE": NAVY, "S. ASIA": TEAL,
  "S.E. ASIA": [0x3e, 0x7c, 0x59], "AFRICA": [0x9c, 0x51, 0x2e],
  "N. AMERICA": SLATE, "OCEANIA": [0x3e, 0x7c, 0x59], "S. AMERICA": [0x7a, 0x5a, 0x8c],
  "WORLD": INK,
};
const CHIP_COLOR: Record<string, RGB> = { CONFIRMED: TEAL, REPORTED: OCHRE, OFFICIAL: NAVY };

function chip(xRight: number, yTop: number, label: string) {
  const w = sansMeasure(label, 10.5, 0.5) + 13;
  rect(xRight - w, yTop, w, 14.5, CHIP_COLOR[label]);
  drawSans(label, xRight - w + 6.5, yTop + 11, 10.5, WHITE, 0.5);
}

interface Story {
  n: number; region: string; kicker: string; head: string; detail: string;
  source: string; chipLabel: string; scene?: (x: number, y: number, w: number, h: number) => void;
  data?: string; tag?: string;
}

const HEROES: Story[] = [
  {
    n: 1, region: "E. ASIA", kicker: "1 · EAST ASIA · CHINA — DIPLOMACY",
    head: "Kim ends his Beijing visit, heads home",
    detail: "First state visit since 1982; Xi pledges closer ties.",
    source: "KCNA via Reuters", chipLabel: "REPORTED", scene: sceneBeijing,
  },
  {
    n: 2, region: "MIDDLE EAST", kicker: "2 · MIDDLE EAST · LEBANON — WAR",
    head: "UN: Israel war crimes in Lebanon",
    detail: "UN report finds reasonable grounds; Hezbollah attacks also war crimes.",
    source: "UN", chipLabel: "OFFICIAL", scene: sceneUN,
  },
  {
    n: 3, region: "EUROPE", kicker: "3 · EUROPE · UKRAINE — WAR",
    head: "Kyiv hit again: 8 dead, embassies damaged",
    detail: "Drones hit the German embassy and opera area.",
    source: "Reuters", chipLabel: "CONFIRMED", scene: sceneKyiv,
  },
];

const GRID: Story[] = [
  { n: 4, region: "MIDDLE EAST", kicker: "4 · HORMUZ — ENERGY", head: "LNG tanker hit; oil near $96", detail: "Tanker hit Wednesday; two more struck mines.", source: "UKMTO", chipLabel: "REPORTED", data: "hormuz", tag: "WED HITS" },
  { n: 5, region: "N. AMERICA", kicker: "5 · U.S. — LAW", head: "Epstein files bill goes to Trump's desk", detail: "Senate unanimous; House voted 419-4.", source: "AP", chipLabel: "CONFIRMED", data: "epstein" },
  { n: 6, region: "S. ASIA", kicker: "6 · INDIA — POLITICS", head: "India delimitation bills pass 363-166", detail: "Toward 850 seats; women's quota advances.", source: "The Hindu", chipLabel: "CONFIRMED", data: "india" },
  { n: 7, region: "MIDDLE EAST", kicker: "7 · IRAN — WAR", head: "Iran used Starlink in attacks on US forces", detail: "Tehran used SpaceX satellites in strikes.", source: "Washington Post", chipLabel: "REPORTED", scene: sceneStarlink },
  { n: 8, region: "EUROPE", kicker: "8 · ESTONIA — BORDER", head: "Estonia shuts its Russia border indefinitely", detail: "All crossings shut over sabotage plots.", source: "AP", chipLabel: "CONFIRMED", scene: sceneFence },
  { n: 9, region: "AFRICA", kicker: "9 · MAURITANIA — SEA", head: "Mauritania boat toll put at 224", detail: "171 of 395 aboard survived, officials say.", source: "BBC", chipLabel: "REPORTED", scene: sceneBoat },
  { n: 10, region: "S.E. ASIA", kicker: "10 · MYANMAR — CRASH", head: "Myanmar bus crash kills at least 24", detail: "Students and staff among the dead.", source: "AP", chipLabel: "CONFIRMED", scene: sceneBus },
  { n: 11, region: "N. AMERICA", kicker: "11 · U.S. — WEATHER", head: "Storm threatens Southern California", detail: "Heavy rain and dangerous flooding feared.", source: "NWS", chipLabel: "CONFIRMED", scene: sceneRain },
  { n: 12, region: "MIDDLE EAST", kicker: "12 · GAZA — WAR", head: "Two MSF staff killed in Gaza clinic strike", detail: "Israeli strike hits clinic; MSF condemns.", source: "MSF", chipLabel: "CONFIRMED", scene: sceneAmbulance },
  { n: 13, region: "MIDDLE EAST", kicker: "13 · WEST BANK — VIOLENCE", head: "Settlers set fire to two West Bank churches", detail: "Extremist attack; condemnation follows.", source: "AP", chipLabel: "REPORTED", scene: sceneChurch },
];

// Data-viz bands for the three data tiles (drawn in the scene band).
function dataBand(kind: string, x: number, y: number, w: number, h: number) {
  if (kind === "hormuz") {
    pushClip(x, y, w, h);
    gradRect(x, y, w, h, [0xa9c8d4], [0x6f9db4]);
    // tanker silhouette
    fillPoly([[x + 2, y + h - 6], [x + w * 0.42, y + h - 6], [x + w * 0.38, y + h - 1.5], [x + 6, y + h - 1.5]], INK);
    rect(x + w * 0.1, y + h - 11, w * 0.2, 5, INK);
    rect(x + w * 0.33, y + h - 14, 3.4, 8, CRIMSON);
    // Brent sparkline (lower half) with the price above it
    const sx = x + w * 0.52;
    const pts: number[][] = [[0, 14], [13, 11], [26, 12.5], [39, 8], [52, 9], [66, 5]]
      .map(([dx, dy]) => [sx + dx * (w * 0.44) / 66, y + 5 + dy * ((h - 6) / 17)]);
    strokePath(pts, 1.7, CRIMSON);
    drawSerif("$96", x + w - serifMeasure("$96", 17) - 2, y + 12.5, 17, CRIMSON);
    drawSans("BRENT", sx, y + 8, 10.5, INK);
    popClip();
  } else if (kind === "epstein") {
    pushClip(x, y, w, h);
    gradRect(x, y, w, h, [0xe3e7ea], [0xf2ecda]);
    // capitol dome silhouette, small at the left
    const dx = x + w * 0.11;
    const base = y + h - 1;
    ellipse(dx, base - 5.5, w * 0.085, 7, NAVY, 0.55);
    rect(dx - w * 0.115, base - 6, w * 0.23, 2, NAVY, 0.55);
    rect(dx - 0.8, base - 15.5, 1.6, 4, NAVY, 0.55);
    for (let i = 0; i < 4; i++) rect(dx - w * 0.1 + i * (w * 0.065), base - 4.4, 1.8, 3.6, NAVY, 0.45);
    const numX = x + w * 0.3;
    const numEnd = drawSerif("419-4", numX, y + h - 4.5, 24, NAVY);
    drawSans("HOUSE", numEnd + 6, y + h - 4.5, 10.5, INK);
    popClip();
  } else if (kind === "india") {
    pushClip(x, y, w, h);
    rect(x, y, w, h, [0xece7d8]);
    const lw = sansMeasure("AGAINST 166", 10.5) + 5;
    drawSans("FOR 363", x + 1, y + 9.5, 10.5, TEAL);
    rect(x + lw, y + 2.5, (w - lw - 2), 6.5, TEAL);
    drawSans("AGAINST 166", x + 1, y + 20, 10.5, CRIMSON);
    rect(x + lw, y + 13, (w - lw - 2) * (166 / 363), 6.5, CRIMSON);
    popClip();
  }
}

function heroTile(s: Story, x: number, y: number, w: number, hgt: number) {
  const innerW = w - 8;
  const headLines = wrapText(s.head, 25, innerW, serifMeasure);
  const detLines = wrapText(s.detail, 12.5, innerW, sansMeasure);
  const sceneH = Math.max(44, hgt - (15 + headLines.length * 32.5 + detLines.length * 16.3 + 14 + 6));
  if (s.scene) s.scene(x, y, w, sceneH);
  rect(x, y + sceneH - 1.2, w, 1.2, INK, 0.25);
  drawSans(s.kicker, x + 1, y + sceneH + 13, 11, RC[s.region]);
  let hy = y + sceneH + 15;
  for (const line of headLines) {
    hy += 32.5;
    drawSerif(line, x + 1, hy - 11, 25, INK);
  }
  let dy = hy;
  for (const line of detLines) {
    dy += 16.3;
    drawSans(line, x + 1, dy - 4.5, 12.5, INK);
  }
  drawSans("SOURCE: " + s.source, x + 1, y + hgt - 3.5, 10.5, INK);
  chip(x + w - 1, y + hgt - 17.5, s.chipLabel);
}

function gridTile(s: Story, x: number, y: number, w: number, hgt: number) {
  drawSans(s.kicker, x + 1, y + 13, 10.5, RC[s.region]);
  if (s.tag) {
    const tw = sansMeasure(s.tag, 10.5);
    drawSans(s.tag, x + w - tw - 1, y + 13, 10.5, CRIMSON);
  }
  if (s.data) dataBand(s.data, x, y + 17, w, 22);
  else if (s.scene) s.scene(x, y + 17, w, 22);
  const headLines = wrapText(s.head, 15.5, w - 4, serifMeasure);
  let hy = y + 39;
  for (const line of headLines.slice(0, 2)) {
    hy += 20.5;
    drawSerif(line, x + 1, hy - 6.5, 15.5, INK);
  }
  const detLines = wrapText(s.detail, 12.5, w - 4, sansMeasure);
  let dy = y + 80;
  for (const line of detLines.slice(0, 2)) {
    dy += 16.3;
    drawSans(line, x + 1, dy - 4.5, 12.5, INK);
  }
  drawSans(s.source, x + 1, y + hgt - 3.5, 10.5, INK);
  chip(x + w - 1, y + hgt - 16.5, s.chipLabel);
}

// AND ALSO rows: [number, region, lead-in, fact + source suffix]
const ALSO: [number, string, string, string][] = [
  [14, "EUROPE", "Kharkiv strike", "Bus station hit kills 6 — AP"],
  [15, "MIDDLE EAST", "Shadow fleet", "EU boards ship in Arabia — BBC"],
  [16, "MIDDLE EAST", "Hormuz mines", "MT Glasgow hit, 2 safe — ANI"],
  [17, "OCEANIA", "Bougainville", "PNG rejects independence — AP"],
  [18, "AFRICA", "DR Congo cobalt", "Exports halted — Reuters"],
  [19, "WORLD", "ISS harvest", "NASA grows strawberries — NASA"],
  [20, "WORLD", "Dire-wolf pups", "Baer, Ghost join pack — Colossal"],
  [21, "AFRICA", "Jose Chameleone", "Singer dead at 47 — BBC"],
  [22, "OCEANIA", "India-NZ Test", "Series ends in a draw — ESPN"],
  [23, "AFRICA", "South Africa", "Beat Bangladesh by 6 wkts — ESPN"],
  [24, "EUROPE", "England T20I", "Beat Australia 3-2 — BBC"],
  [25, "S. ASIA", "Indian women boxers", "4 reach WC finals — TOI"],
  [26, "S. ASIA", "Rupee slide", "Near two-week low — Reuters"],
  [27, "S. ASIA", "RBI decision", "Policy in focus — Reuters"],
  [28, "WORLD", "Gold watch", "Eyes on Fed meeting — Reuters"],
  [29, "EUROPE", "UK Parliament", "Bans smart glasses — BBC"],
  [30, "OCEANIA", "Australia GDP", "Slows to 1.9%, misses — The West"],
  [31, "N. AMERICA", "Nidal Hasan", "Judge halts execution — AP"],
  [32, "S. AMERICA", "Falklands oil", "Argentina bid rejected — Reuters"],
  [33, "E. ASIA", "Kim on China ties", "First strategic task — KCNA"],
  [34, "N. AMERICA", "Rubio warning", "Russia's war may spread — AP"],
  [35, "EUROPE", "NATO aid", "Ukraine totals €67bn — NATO"],
  [36, "MIDDLE EAST", "Arrow-4 tests", "Missile defence passes — Israel"],
  [37, "EUROPE", "Gazprom halt", "Gas to Europe stopped — Reuters"],
  [38, "N. AMERICA", "FAA finding", "Seeks $10.1bn for air chaos — FAA"],
  [39, "EUROPE", "Tusk accusation", "Pegasus wiretap claim — AP"],
  [40, "AFRICA", "De Beers", "African nations seek stake — Reuters"],
  [41, "EUROPE", "Russia goal", "Aims back by decade's end — TASS"],
  [42, "S. ASIA", "Punjab polls", "AAP MLAs quit, join BJP — TOI"],
  [43, "AFRICA", "Cape Town bodies", "122 found, police probe — BBC"],
  [44, "N. AMERICA", "Haiti hospital", "Triumph over gangs — AP"],
];

/* ============================ Composition =============================== */

const MX = 26;
const CW = 972;
const RULE_C: RGB = [0xc9, 0xbe, 0xa4];

function hRule(y: number, hgt: number, c: RGB = INK) {
  rect(MX, y, CW, hgt, c);
}

function compose() {
  fillBackground(PAPER);

  // Masthead
  hRule(10, 2.6);
  hRule(15.5, 0.9);
  drawSerif("THE WORLD IN ONE DAY", MX + 1, 37, 15, CRIMSON, 3);
  const mhRight = "44 STORIES · 10 REGIONS · 20 SOURCES";
  drawSans(mhRight, MX + CW - sansMeasure(mhRight, 11.5), 36, 11.5, INK);
  const title = "Thursday 3 December 2026";
  let tSize = 86;
  while (tSize > 83 && serifMeasure(title, tSize, -1.5) > CW) tSize -= 1;
  drawSerif(title, MX, 108, tSize, INK, -1.5);
  drawSerif("Kim heads home from Beijing, the UN charges war crimes in Lebanon, and Kyiv counts its dead again.", MX + 1, 130, 16, INK);
  hRule(137, 1.2);

  // Stats strip: serif value + sans label per cell, one baseline.
  const stats: [string, string][] = [
    ["44", "STORIES"], ["10", "REGIONS"], ["20", "SOURCES"],
    ["363-166", "INDIA VOTE"], ["419-4", "HOUSE VOTE"], ["$96", "BRENT"], ["224", "BOAT TOLL"],
  ];
  const cellW = CW / stats.length;
  stats.forEach(([val, lab], i) => {
    const cx = MX + i * cellW;
    const vw = serifMeasure(val, 18);
    const lw = sansMeasure(lab, 10.5);
    const total = vw + 5 + lw;
    let px = cx + (cellW - total) / 2;
    px = drawSerif(val, px, 157, 18, i >= 3 ? CRIMSON : INK);
    drawSans(lab, px + 5, 157, 10.5, INK);
    if (i > 0) rect(cx - 0.4, 145, 0.8, 15, RULE_C);
  });
  hRule(163, 0.9, RULE_C);

  // Timeline: one line, six segments.
  const tl: [string, string][] = [
    ["OVERNIGHT", "Kim ends visit"], ["MORNING", "UN war crimes"], ["MIDDAY", "Kyiv hit, 8 dead"],
    ["AFTERNOON", "Bill to Trump"], ["EVENING", "Estonia shut"], ["TONIGHT", "Gukesh Game 8"],
  ];
  const segW = CW / tl.length;
  tl.forEach(([lab, item], i) => {
    const sx = MX + i * segW + 1;
    const ex = drawSans(lab, sx, 180, 10.5, CRIMSON, 0.5);
    drawSerif(item, ex + 5, 180.5, 12.5, INK);
    if (i > 0) rect(MX + i * segW - 0.4, 169, 0.8, 13, RULE_C);
  });
  hRule(186, 1.6);

  // Heroes
  const heroY = 190;
  const heroH = 192;
  const heroX = [MX, MX + 382, MX + 682];
  const heroW = [372, 290, 290];
  HEROES.forEach((s, i) => {
    if (i > 0) rect(heroX[i] - 5.5, heroY + 2, 0.9, heroH - 4, RULE_C);
    heroTile(s, heroX[i], heroY, heroW[i], heroH);
  });
  hRule(384, 1.2);

  // Grid: 5 cols x 2 rows
  const gridY = 386;
  const tileH = 126;
  const tileW = 189.6;
  const tileGap = 6;
  GRID.forEach((s, i) => {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const tx = MX + col * (tileW + tileGap);
    const ty = gridY + row * (tileH + 4);
    if (col > 0) rect(tx - 3.4, ty + 2, 0.8, tileH - 4, RULE_C);
    if (row > 0) rect(tx, ty - 2.4, tileW, 0.8, RULE_C);
    gridTile(s, tx, ty, tileW, tileH);
  });
  hRule(644, 1.2);

  // AND ALSO (left) + map (right)
  drawSerif("AND ALSO", MX + 1, 660, 15, CRIMSON, 1.5);
  const ah = " — THE REST OF THE DAY";
  drawSans(ah, MX + 1 + serifMeasure("AND ALSO", 15, 1.5), 659, 11, INK);
  ALSO.forEach(([n, region, lead, fact], idx) => {
    const col = idx < 16 ? 0 : 1;
    const row = idx % 16;
    const cx = MX + col * 304;
    const base = 679 + row * 17;
    circle(cx + 3, base - 3.5, 3, RC[region]);
    const numStr = n + ".";
    const nx = drawSerif(numStr, cx + 10, base, 12, CRIMSON);
    const lx = drawSerif(lead, nx + 3.5, base, 12.5, INK);
    drawSans(" — " + fact, lx + 1, base, 12, INK);
  });

  const mapX = 646;
  drawSerif("WHERE IT HAPPENED", mapX, 660, 13.5, NAVY, 1);
  const mapH = drawMap(mapX, 668, 326);
  drawSans("Pins 1-13 · dots: stories 14-44", mapX, 668 + mapH + 13, 10.5, INK);
  drawSans("STORIES BY REGION", mapX, 668 + mapH + 32, 10.5, CRIMSON, 0.5);
  const regionCounts: [string, string][] = [
    ["E. ASIA 2", "EUROPE 9"], ["MIDDLE EAST 8", "AFRICA 6"], ["N. AMERICA 7", "S. ASIA 6"],
    ["S.E. ASIA 1", "OCEANIA 2"], ["S. AMERICA 1", "WORLD 2"],
  ];
  regionCounts.forEach(([l, r], i) => {
    const by = 668 + mapH + 47 + i * 14.5;
    drawSans(l, mapX, by, 11, INK);
    drawSans(r, mapX + 168, by, 11, INK);
  });

  // DATE CHECK band
  hRule(942, 1.2);
  drawSerif("DATE CHECK", MX + 1, 963, 15.5, CRIMSON, 1);
  drawSans("NOT 3 DECEMBER", MX + 1, 979, 10.5, INK);
  const dcItems: string[] = [
    "Alaska 7.5 quake — 29-30 Nov", "Mexico 6.8 quake — 30 Nov",
    "China space-weapon test — 1 Dec", "Kim arrives by train — 1 Dec",
    "Buffett died Tue — 1 Dec", "Caine died Tue — 1 Dec",
    "Gukesh Game 7 — 2 Dec", "Gaia DR4 — 2 Dec",
  ];
  dcItems.forEach((item, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    drawSans(item, 200 + col * 392, 957 + row * 15, 11.5, INK);
  });

  // Footer
  hRule(1009, 0.9, RULE_C);
  const foot = "Every story happened, or was first reported, Thu 3 Dec 2026 · Sources named on each story · HOW SURE — OFFICIAL: authority's word · CONFIRMED: 2+ outlets · REPORTED: one outlet";
  const fw = sansMeasure(foot, 10.5);
  drawSans(foot, MX + (CW - fw) / 2, 1021, 10.5, INK);
}

compose();
const png = encodePNG(W, H, downsample());
fs.mkdirSync("/output", { recursive: true });
fs.writeFileSync("/output/entry.png", png);
console.log("wrote /output/entry.png", png.length, "bytes");
