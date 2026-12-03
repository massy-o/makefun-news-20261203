// THE WORLD IN ONE DAY — a one-page newspaper summing up Thursday 3 December 2026.
// Zero-dependency Node program: hand-built vector type (serif + stroke sans),
// flat editorial scenes, dot-grid world map. Writes a deterministic 1024x1024 PNG.
import * as fs from "node:fs";
import * as zlib from "node:zlib";

// ---------------------------------------------------------------------------
// Raster canvas: supersampled (SS x) framebuffer, painter's algorithm.
// All drawing coordinates are in output pixels (1024 space); the canvas
// scales internally. Fill rule everywhere: Non-Zero Winding.
// ---------------------------------------------------------------------------
const W = 1024, H = 1024, SS = 3;
const SW = W * SS, SH = H * SS;

type RGB = [number, number, number];
function Hx(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const PAPER: RGB = Hx("#F6F1E7");
const INK: RGB = Hx("#16191D");
const CRIMSON: RGB = Hx("#B5382A");
const NAVY: RGB = Hx("#234B73");
const TEAL: RGB = Hx("#2A6E66");
const OCHRE: RGB = Hx("#C48829");
const SLATE: RGB = Hx("#5B5478");
const CREAM2: RGB = Hx("#EFE6D2");
const WHITE: RGB = Hx("#FFFFFF");

const buf = new Uint8Array(SW * SH * 3);
function clearCanvas(c: RGB): void {
  for (let i = 0; i < SW * SH; i++) {
    buf[i * 3] = c[0]; buf[i * 3 + 1] = c[1]; buf[i * 3 + 2] = c[2];
  }
}

interface Clip { x0: number; y0: number; x1: number; y1: number }
const FULL: Clip = { x0: 0, y0: 0, x1: W, y1: H };

function blendPx(idx: number, c: RGB, a: number): void {
  if (a >= 1) { buf[idx] = c[0]; buf[idx + 1] = c[1]; buf[idx + 2] = c[2]; return; }
  if (a <= 0) return;
  const ia = 1 - a;
  buf[idx] = Math.round(buf[idx] * ia + c[0] * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * ia + c[1] * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * ia + c[2] * a);
}

// Fill a set of closed contours (each contour = flat [x0,y0,x1,y1,...] in
// output px, y-up) using the Non-Zero Winding rule. Contours with positive
// signed area (CCW in y-up space) add +1 winding; reversed contours cut.
function fillShape(contours: number[][], colorAt: (yPx: number) => RGB, alpha: number, clip: Clip): void {
  let minY = Infinity, maxY = -Infinity;
  const edges: number[][] = []; // [x0, ry0, x1, ry1] in raster coords (y down)
  for (const c of contours) {
    const n = c.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = c[i * 2] * SS, y0 = SH - c[i * 2 + 1] * SS;
      const x1 = c[j * 2] * SS, y1 = SH - c[j * 2 + 1] * SS;
      if (y0 === y1) continue;
      edges.push([x0, y0, x1, y1]);
      if (y0 < minY) minY = y0; if (y0 > maxY) maxY = y0;
      if (y1 < minY) minY = y1; if (y1 > maxY) maxY = y1;
    }
  }
  if (edges.length === 0) return;
  const rowTop = Math.max(Math.floor(minY), Math.floor((H - clip.y1) * SS));
  const rowBot = Math.min(Math.ceil(maxY), Math.ceil((H - clip.y0) * SS));
  const clipL = Math.floor(clip.x0 * SS), clipR = Math.ceil(clip.x1 * SS);
  const xs: number[] = []; const ds: number[] = [];
  for (let ry = rowTop; ry < rowBot; ry++) {
    const yc = ry + 0.5;
    xs.length = 0; ds.length = 0;
    for (let e = 0; e < edges.length; e++) {
      const [x0, y0, x1, y1] = edges[e];
      if ((y0 <= yc && y1 > yc) || (y1 <= yc && y0 > yc)) {
        const t = (yc - y0) / (y1 - y0);
        xs.push(x0 + t * (x1 - x0));
        ds.push(y1 > y0 ? 1 : -1);
      }
    }
    if (xs.length < 2) continue;
    for (let i = 1; i < xs.length; i++) {
      const xv = xs[i], dv = ds[i]; let j = i - 1;
      while (j >= 0 && xs[j] > xv) { xs[j + 1] = xs[j]; ds[j + 1] = ds[j]; j--; }
      xs[j + 1] = xv; ds[j + 1] = dv;
    }
    const col = colorAt(H - (ry + 0.5) / SS);
    let wind = 0;
    for (let i = 0; i < xs.length; i++) {
      wind += ds[i];
      if (wind !== 0 && i + 1 < xs.length) {
        let px0 = Math.ceil(xs[i] - 0.5), px1 = Math.ceil(xs[i + 1] - 0.5) - 1;
        if (px1 < clipL || px0 > clipR - 1) continue;
        if (px0 < clipL) px0 = clipL;
        if (px1 > clipR - 1) px1 = clipR - 1;
        const rowBase = ry * SW * 3;
        for (let px = px0; px <= px1; px++) blendPx(rowBase + px * 3, col, alpha);
      }
    }
  }
}

function fill1(contours: number[][], c: RGB, alpha: number, clip: Clip): void {
  fillShape(contours, () => c, alpha, clip);
}
function fillGrad(contours: number[][], cTop: RGB, cBot: RGB, yTop: number, yBot: number, alpha: number, clip: Clip): void {
  fillShape(contours, (yPx: number) => {
    let t = (yTop - yPx) / Math.max(1, yTop - yBot);
    if (t < 0) t = 0; if (t > 1) t = 1;
    return [
      Math.round(cBot[0] + (cTop[0] - cBot[0]) * t),
      Math.round(cBot[1] + (cTop[1] - cBot[1]) * t),
      Math.round(cBot[2] + (cTop[2] - cBot[2]) * t),
    ];
  }, alpha, clip);
}

// Contour builders ------------------------------------------------------------
type Pts = number[]; // flat [x,y,...]
function rectPts(x0: number, y0: number, x1: number, y1: number): Pts {
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}
function signedArea(p: Pts): number {
  let a = 0; const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  }
  return a / 2;
}
function orient(p: Pts, ccw: boolean): Pts {
  const a = signedArea(p);
  if ((a > 0) === ccw) return p;
  const r: Pts = [];
  for (let i = p.length - 2; i >= 0; i -= 2) { r.push(p[i], p[i + 1]); }
  return r;
}
function xform(p: Pts, dx: number, dy: number, s: number): Pts {
  const r: Pts = new Array(p.length);
  for (let i = 0; i < p.length; i += 2) { r[i] = dx + p[i] * s; r[i + 1] = dy + p[i + 1] * s; }
  return r;
}
class PathB {
  pts: Pts = [];
  private cx = 0; private cy = 0;
  moveTo(x: number, y: number): this { this.cx = x; this.cy = y; this.pts.push(x, y); return this; }
  lineTo(x: number, y: number): this { this.cx = x; this.cy = y; this.pts.push(x, y); return this; }
  quadTo(qx: number, qy: number, x: number, y: number): this {
    const x0 = this.cx, y0 = this.cy, N = 12;
    for (let i = 1; i <= N; i++) {
      const t = i / N, u = 1 - t;
      this.pts.push(u * u * x0 + 2 * u * t * qx + t * t * x, u * u * y0 + 2 * u * t * qy + t * t * y);
    }
    this.cx = x; this.cy = y; return this;
  }
  close(): Pts { return this.pts; }
}
function ellipsePts(cx: number, cy: number, rx: number, ry: number): Pts {
  const b = new PathB(); const k = 0.5523;
  b.moveTo(cx + rx, cy);
  b.quadTo(cx + rx, cy + ry * k, cx + rx * k, cy + ry);
  b.quadTo(cx - rx * k, cy + ry, cx - rx, cy);
  b.quadTo(cx - rx, cy - ry * k, cx - rx * k, cy - ry);
  b.quadTo(cx + rx * k, cy - ry, cx + rx, cy);
  return b.close();
}
function circlePoly(cx: number, cy: number, r: number, seg: number): Pts {
  const p: Pts = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    p.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return p;
}
// Thick arc band between angles a0..a1 (degrees, y-up, sweeping CCW).
function arcBandPts(cx: number, cy: number, rx: number, ry: number, t: number, a0: number, a1: number): Pts {
  let sweep = a1 - a0; while (sweep <= 0) sweep += 360;
  const steps = Math.max(6, Math.round(sweep / 10));
  const p: Pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (a0 + (sweep * i) / steps) * Math.PI / 180;
    p.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  const irx = Math.max(0.5, rx - t), iry = Math.max(0.5, ry - t);
  for (let i = steps; i >= 0; i--) {
    const a = (a0 + (sweep * i) / steps) * Math.PI / 180;
    p.push(cx + irx * Math.cos(a), cy + iry * Math.sin(a));
  }
  return orient(p, true);
}
// Arc polyline points (for sans strokes), CCW from a0 to a1 degrees.
function arcLine(cx: number, cy: number, r: number, a0: number, a1: number, ry?: number): Pts {
  let sweep = a1 - a0; while (sweep <= 0) sweep += 360;
  const steps = Math.max(5, Math.round(sweep / 12));
  const p: Pts = []; const yy = ry === undefined ? r : ry;
  for (let i = 0; i <= steps; i++) {
    const a = (a0 + (sweep * i) / steps) * Math.PI / 180;
    p.push(cx + r * Math.cos(a), cy + yy * Math.sin(a));
  }
  return p;
}
// Thick-stroke (capsule) rendering for the sans font and line art.
function capsulePolys(pts: Pts, w: number): number[][] {
  const out: number[][] = [];
  const n = pts.length / 2;
  const hw = w / 2;
  for (let i = 0; i + 1 < n; i++) {
    const x0 = pts[i * 2], y0 = pts[i * 2 + 1], x1 = pts[(i + 1) * 2], y1 = pts[(i + 1) * 2 + 1];
    let dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy); if (len < 0.001) continue;
    dx /= len; dy /= len;
    const nx = -dy * hw, ny = dx * hw;
    out.push(orient([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny], true));
    out.push(circlePoly(x0, y0, hw, 10));
    if (i === n - 2) out.push(circlePoly(x1, y1, hw, 10));
  }
  if (n === 1) out.push(circlePoly(pts[0], pts[1], hw, 10));
  return out;
}
function strokePts(pts: Pts, w: number, c: RGB, alpha: number, clip: Clip): void {
  fill1(capsulePolys(pts, w), c, alpha, clip);
}

// PNG encoder -----------------------------------------------------------------
function crc32(data: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8), 0); crcData.set(data, 4);
  dv.setUint32(8 + data.length, crc32(crcData));
  return out;
}
function encodePNG(rgb: Uint8Array, w: number, h: number): Buffer {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 2;
  function rawWithFilter(filter: number): Uint8Array {
    const raw = new Uint8Array(h * (1 + w * 3));
    for (let y = 0; y < h; y++) {
      const ro = y * (1 + w * 3), so = y * w * 3;
      raw[ro] = filter;
      for (let x = 0; x < w * 3; x++) {
        const v = rgb[so + x];
        if (filter === 0) raw[ro + 1 + x] = v;
        else if (filter === 1) { const l = x >= 3 ? rgb[so + x - 3] : 0; raw[ro + 1 + x] = (v - l) & 255; }
        else { const u = y > 0 ? rgb[so + x - w * 3] : 0; raw[ro + 1 + x] = (v - u) & 255; }
      }
    }
    return raw;
  }
  let best: Buffer | null = null;
  for (const f of [0, 1, 2]) {
    const idat = zlib.deflateSync(Buffer.from(rawWithFilter(f)), { level: 9 });
    if (best === null || idat.length < best.length) best = idat as Buffer;
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, Buffer.from(chunk("IHDR", ihdr)), Buffer.from(chunk("IDAT", new Uint8Array(best as Buffer))), Buffer.from(chunk("IEND", new Uint8Array(0)))]);
}
function downsample(): Uint8Array {
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        const rowBase = (y * SS + dy) * SW * 3 + x * SS * 3;
        for (let dx = 0; dx < SS; dx++) {
          const i = rowBase + dx * 3;
          r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
        }
      }
      const o = (y * W + x) * 3, n = SS * SS;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Serif font. 100 UPM, baseline y=0, cap height 72, x-height 50, ascender 76,
// descender floor -13. Glyphs are built from overlapping parts, all oriented
// CCW (positive area) so Non-Zero Winding unions them; counters and cuts are
// oriented CW. Contrast ~2.4:1 (cap stem 12, lowercase stem 10.5, thin 5).
// ---------------------------------------------------------------------------
interface Glyph { adv: number; c: Pts[] }
function part(p: Pts): Pts { return orient(p, true); }
function cut(p: Pts): Pts { return orient(p, false); }
function RR(x0: number, y0: number, x1: number, y1: number): Pts { return part(rectPts(x0, y0, x1, y1)); }
function EL(cx: number, cy: number, rx: number, ry: number): Pts { return part(ellipsePts(cx, cy, rx, ry)); }
function RING(cx: number, cy: number, rx: number, ry: number, t: number): Pts[] {
  return [EL(cx, cy, rx, ry), cut(ellipsePts(cx, cy, Math.max(1, rx - t), Math.max(1, ry - t)))];
}
function POLY(...coords: number[]): Pts { return part(coords); }
// Stem with foot + head serif slabs and bracket triangles. x0 = left edge.
function STEM(x0: number, y0: number, y1: number, w: number, ov: number): Pts[] {
  const out: Pts[] = [RR(x0, y0, x0 + w, y1)];
  out.push(RR(x0 - ov, y0, x0 + w + ov, y0 + 5));
  out.push(RR(x0 - ov, y1 - 5, x0 + w + ov, y1));
  out.push(POLY(x0 - ov, y0 + 5, x0, y0 + 5, x0, y0 + 11));
  out.push(POLY(x0 + w, y0 + 5, x0 + w + ov, y0 + 5, x0 + w, y0 + 11));
  out.push(POLY(x0 - ov, y1 - 5, x0, y1 - 5, x0, y1 - 11));
  out.push(POLY(x0 + w, y1 - 5, x0 + w + ov, y1 - 5, x0 + w, y1 - 11));
  return out;
}
function glyph(adv: number, ...contours: Pts[][]): Glyph {
  const c: Pts[] = [];
  for (const grp of contours) for (const p of grp) c.push(p);
  return { adv, c };
}

const SERIF: Record<string, Glyph> = {};
// --- Capitals ---------------------------------------------------------------
SERIF["A"] = glyph(70,
  [POLY(0, 0, 16, 0, 35, 56, 54, 0, 70, 0, 43, 72, 27, 72), cut([28, 25, 42, 25, 35, 45])],
  [RR(-2, 0, 20, 5.5), RR(50, 0, 72, 5.5)]);
SERIF["B"] = glyph(66, STEM(4, 0, 72, 12, 4),
  RING(33, 53, 20, 19, 6.5), RING(35, 19, 22, 19, 6.5));
SERIF["C"] = glyph(68, [part(arcBandPts(34, 36, 32, 36, 7, 48, 312))]);
SERIF["D"] = glyph(70, STEM(4, 0, 72, 12, 4),
  [part(new PathB().moveTo(16, 0).lineTo(16, 72).lineTo(33, 72).quadTo(67, 72, 67, 36).quadTo(67, 0, 33, 0).close()),
   cut(new PathB().moveTo(28, 12).lineTo(28, 60).lineTo(34, 60).quadTo(55, 60, 55, 36).quadTo(55, 12, 34, 12).close())]);
SERIF["E"] = glyph(58, STEM(4, 0, 72, 12, 4),
  [RR(4, 66, 58, 72), RR(4, 33, 48, 39), RR(4, 0, 58, 6), POLY(52, 66, 58, 66, 52, 59), POLY(52, 6, 58, 6, 52, 13)]);
SERIF["F"] = glyph(56, STEM(4, 0, 72, 12, 4),
  [RR(4, 66, 56, 72), RR(4, 33, 46, 39), POLY(50, 66, 56, 66, 50, 59)]);
SERIF["G"] = glyph(70, [part(arcBandPts(35, 36, 33, 36, 7, 45, 325))],
  [RR(38, 29, 64, 35), RR(53, 6, 64, 35)]);
SERIF["H"] = glyph(72, STEM(4, 0, 72, 12, 4), STEM(56, 0, 72, 12, 4), [RR(4, 33, 68, 39)]);
SERIF["I"] = glyph(28, STEM(8, 0, 72, 12, 6));
SERIF["J"] = glyph(50, [part(arcBandPts(24, 15, 20, 15, 6.5, 185, 352))],
  [RR(33, 12, 45, 72), RR(27, 66, 51, 72)]);
SERIF["K"] = glyph(68, STEM(4, 0, 72, 12, 4),
  [POLY(24, 28, 54, 72, 68, 72, 34, 22, 24, 38), POLY(32, 32, 68, 0, 53, 0, 24, 25)]);
SERIF["L"] = glyph(56, STEM(4, 0, 72, 12, 4), [RR(4, 0, 56, 6), POLY(50, 6, 56, 6, 50, 13)]);
SERIF["M"] = glyph(86, STEM(4, 0, 72, 12, 4), STEM(70, 0, 72, 12, 4),
  [POLY(15, 72, 27, 72, 43, 34, 37, 25), POLY(59, 72, 71, 72, 49, 25, 43, 34)]);
SERIF["N"] = glyph(72, STEM(4, 0, 72, 12, 4), STEM(56, 0, 72, 12, 4),
  [POLY(15, 72, 29, 72, 57, 10, 57, 0, 43, 0, 15, 58)]);
SERIF["O"] = glyph(74, RING(37, 36, 35, 36, 7));
SERIF["P"] = glyph(62, STEM(4, 0, 72, 12, 4), RING(36, 53, 22, 19, 6.5));
SERIF["Q"] = glyph(74, RING(37, 36, 35, 36, 7), [POLY(38, 16, 50, 20, 74, -4, 66, -6, 42, 8)]);
SERIF["R"] = glyph(66, STEM(4, 0, 72, 12, 4), RING(36, 53, 22, 19, 6.5),
  [POLY(36, 34, 50, 34, 68, 0, 53, 0, 27, 27)]);
// 'S' is built as a ribbon swept along a Catmull-Rom centerline — the only
// construction that made the spine flow as one stroke.
function catmull(pts: Pts, per: number): Pts {
  const n = pts.length / 2;
  const out: Pts = [];
  const get = (i: number): [number, number] => {
    const j = Math.max(0, Math.min(n - 1, i));
    return [pts[j * 2], pts[j * 2 + 1]];
  };
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push(
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3));
    }
  }
  out.push(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1]);
  return out;
}
function ribbon(pts: Pts, w: number): Pts {
  const n = pts.length / 2;
  const left: Pts = [], right: Pts = [];
  for (let i = 0; i < n; i++) {
    const xa = pts[Math.max(0, i - 1) * 2], ya = pts[Math.max(0, i - 1) * 2 + 1];
    const xb = pts[Math.min(n - 1, i + 1) * 2], yb = pts[Math.min(n - 1, i + 1) * 2 + 1];
    let dx = xb - xa, dy = yb - ya;
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const edge = Math.min(i, n - 1 - i);
    const taper = edge >= 4 ? 1 : 0.72 + 0.07 * edge;
    const hw = (w / 2) * taper;
    left.push(pts[i * 2] - dy * hw, pts[i * 2 + 1] + dx * hw);
    right.push(pts[i * 2] + dy * hw, pts[i * 2 + 1] - dx * hw);
  }
  const out: Pts = [...left];
  for (let i = n - 1; i >= 0; i--) out.push(right[i * 2], right[i * 2 + 1]);
  return orient(out, true);
}
SERIF["S"] = glyph(58,
  [ribbon(catmull([45, 56, 40, 65, 28, 69, 16, 66, 11, 57, 14, 47, 24, 41, 35, 35, 43, 27, 42, 16, 33, 7, 21, 5, 11, 9], 10), 13)]);
SERIF["T"] = glyph(64, [RR(2, 66, 62, 72), POLY(2, 66, 9, 66, 2, 59), POLY(55, 66, 62, 66, 62, 59)], STEM(26, 0, 66, 12, 4));
SERIF["U"] = glyph(72, [RR(4, 20, 16, 72), RR(56, 20, 68, 72), part(arcBandPts(36, 20, 26, 20, 6.5, 180, 360))],
  [RR(0, 66, 20, 72), RR(52, 66, 72, 72)]);
SERIF["V"] = glyph(70, [POLY(0, 72, 16, 72, 35, 14, 54, 72, 70, 72, 43, 0, 27, 0)], [RR(-2, 66, 18, 72), RR(52, 66, 72, 72)]);
SERIF["W"] = glyph(90,
  [POLY(0, 72, 13, 72, 26, 10, 39, 72, 52, 72, 32, 0, 20, 0), POLY(36, 72, 49, 72, 62, 10, 75, 72, 88, 72, 68, 0, 56, 0)]);
SERIF["X"] = glyph(64, [POLY(4, 72, 18, 72, 60, 0, 46, 0), POLY(4, 0, 18, 0, 60, 72, 46, 72)],
  [RR(-2, 66, 20, 72), RR(44, 66, 66, 72), RR(-2, 0, 20, 6), RR(44, 0, 66, 6)]);
SERIF["Y"] = glyph(66, [POLY(0, 72, 14, 72, 33, 40, 47, 72, 61, 72, 40, 32, 40, 0, 27, 0, 27, 32)],
  [RR(-2, 66, 16, 72), RR(50, 66, 68, 72)]);
SERIF["Z"] = glyph(62, [RR(4, 66, 58, 72), RR(4, 0, 58, 6), POLY(44, 66, 58, 66, 18, 6, 4, 6), POLY(52, 66, 58, 66, 52, 59), POLY(4, 6, 10, 6, 4, 13)]);
// --- Digits (lining, height 68) ---------------------------------------------
SERIF["0"] = glyph(52, RING(26, 34, 24, 34, 6.5));
SERIF["1"] = glyph(40, [RR(16, 0, 28, 68), RR(6, 0, 38, 6), POLY(16, 68, 3, 50, 16, 45), RR(6, 62, 38, 68)]);
SERIF["2"] = glyph(50,
  [part(arcBandPts(25, 49, 20, 19, 6.5, 338, 172)), POLY(35, 42, 46, 38, 14, 6, 4, 11), RR(4, 0, 46, 7)]);
SERIF["3"] = glyph(50,
  [part(arcBandPts(25, 51, 17, 14, 6.5, 305, 155)), part(arcBandPts(26, 19, 19, 19, 6.5, 205, 25)), POLY(14, 37, 30, 34, 30, 40, 14, 42), POLY(28, 41, 41, 36, 28, 29)]);
SERIF["4"] = glyph(52, [POLY(34, 0, 46, 0, 46, 17, 53, 17, 53, 25, 46, 25, 46, 68, 37, 68, 3, 24, 3, 17, 34, 17)]);
SERIF["5"] = glyph(50, [RR(6, 61, 47, 68), RR(6, 33, 18, 68), RR(6, 30, 22, 41),
  part(arcBandPts(27, 20, 21, 20, 6.5, 155, 40))]);
SERIF["6"] = glyph(50, RING(26, 21, 23, 21, 6.5), [POLY(13, 42, 35, 68, 46, 68, 23, 38)]);
SERIF["7"] = glyph(50, [RR(4, 61, 48, 68), POLY(48, 61, 36, 61, 19, 0, 7, 0), POLY(42, 68, 48, 68, 42, 61)]);
SERIF["8"] = glyph(52, RING(26, 51, 17, 16, 6), RING(26, 20, 20, 20, 6.5));
SERIF["9"] = glyph(50, RING(26, 47, 23, 21, 6.5), [POLY(35, 40, 48, 42, 39, 0, 27, 0)]);

// --- Serif lowercase ----------------------------------------------------------
// 's' is derived from the capital S outline scaled to x-height (per audit).
function scaledGlyph(src: Glyph, s: number, dx: number, dy: number, adv: number): Glyph {
  return { adv, c: src.c.map((p) => xform(p, dx, dy, s)) };
}
SERIF["a"] = glyph(50, RING(26, 37, 20, 13, 5.5), RING(26, 15, 22, 15, 5.5),
  [RR(41, 0, 52, 50), RR(37, 0, 56, 5)]);
SERIF["b"] = glyph(54, STEM(4, 0, 76, 10.5, 3.5), RING(32, 25, 21, 25, 5.5));
SERIF["c"] = glyph(46, [part(arcBandPts(24, 25, 22, 25, 5.5, 48, 312))]);
SERIF["d"] = glyph(54, RING(30, 25, 21, 25, 5.5), STEM(41, 0, 76, 10.5, 3.5));
SERIF["e"] = glyph(48, [EL(25, 25, 23, 25), cut(ellipsePts(25, 29, 16, 16)), RR(3, 24, 47, 30),
  cut([31, 15, 53, 9, 53, -3, 29, 3])]);
SERIF["f"] = glyph(32, [RR(13, 0, 23.5, 76), RR(9, 0, 27.5, 5), RR(4, 42, 38, 47),
  part(arcBandPts(23, 63, 13, 13, 5, 55, 175)), RR(28, 64, 39, 69)]);
SERIF["g"] = glyph(54, RING(27, 39, 21, 13, 5.5),
  [POLY(39, 45, 53, 45, 51, 53, 39, 51), RR(41, 6, 52, 50), EL(28, 2, 24, 15), cut(ellipsePts(28, 3, 15.5, 8))]);
SERIF["h"] = glyph(54, STEM(4, 0, 76, 10.5, 3.5),
  [part(arcBandPts(31, 28, 18, 22, 5.5, 0, 180)), RR(40, 0, 51, 34), RR(36, 0, 55, 5)]);
SERIF["i"] = glyph(26, STEM(8, 0, 50, 10.5, 3.5), [EL(13.25, 63, 4.8, 5.2)]);
SERIF["j"] = glyph(28, [RR(15, 0, 25.5, 50), RR(11, 45, 29.5, 50),
  part(arcBandPts(12, -4, 13, 9, 5, 200, 340)), EL(20.25, 63, 4.8, 5.2)]);
SERIF["k"] = glyph(50, STEM(4, 0, 76, 10.5, 3.5),
  [POLY(29, 25, 45, 50, 35, 50, 21, 32, 15, 38, 15, 25), POLY(23, 31, 47, 0, 35, 0, 19, 25)]);
SERIF["l"] = glyph(26, STEM(8, 0, 76, 10.5, 3.5));
SERIF["m"] = glyph(82, STEM(4, 0, 50, 10.5, 3),
  [part(arcBandPts(23, 31, 13, 19, 5, 0, 180)), RR(30, 12, 40.5, 50),
   part(arcBandPts(50, 31, 13, 19, 5, 0, 180)), RR(57, 0, 67.5, 50), RR(53, 0, 71.5, 5)]);
SERIF["n"] = glyph(54, STEM(4, 0, 50, 10.5, 3.5),
  [part(arcBandPts(30, 29, 16, 21, 5.5, 0, 180)), RR(39, 0, 49.5, 32), RR(35, 0, 53.5, 5)]);
SERIF["o"] = glyph(52, RING(26, 25, 24, 25, 5.5));
SERIF["p"] = glyph(54, [RR(4, -13, 14.5, 50), RR(0, 45, 18.5, 50)], RING(31, 32, 21, 18, 5.5));
SERIF["q"] = glyph(54, RING(29, 32, 21, 18, 5.5), [RR(40, -13, 50.5, 50), RR(36, 45, 54.5, 50)]);
SERIF["r"] = glyph(36, STEM(4, 0, 50, 10.5, 3.5), [part(arcBandPts(27, 37, 14, 13, 5, 0, 150)), RR(10, 28, 18, 40)]);
SERIF["s"] = scaledGlyph(SERIF["S"], 50 / 72, 1, 1, 42);
SERIF["t"] = glyph(32, [RR(11, 0, 21.5, 66), RR(2, 38, 34, 43), part(arcBandPts(19, 4, 9, 7, 4.5, 200, 340)), RR(6, 0, 24, 5)]);
SERIF["u"] = glyph(54, [RR(4, 12, 14.5, 50), RR(0, 45, 18.5, 50), part(arcBandPts(28, 13, 17, 13, 5.5, 180, 360)),
  RR(40, 0, 50.5, 50), RR(36, 0, 54.5, 5)]);
SERIF["v"] = glyph(48, [POLY(0, 50, 11, 50, 22, 8, 33, 50, 44, 50, 27, 0, 17, 0), RR(-1, 45, 12, 50), RR(32, 45, 45, 50)]);
SERIF["w"] = glyph(78,
  [POLY(0, 50, 11, 50, 22, 8, 33, 50, 44, 50, 27, 0, 17, 0),
   POLY(30, 50, 41, 50, 52, 8, 63, 50, 74, 50, 57, 0, 47, 0),
   RR(-1, 45, 12, 50), RR(30, 45, 43, 50), RR(62, 45, 75, 50)]);
SERIF["x"] = glyph(46, [POLY(4, 50, 15, 50, 42, 0, 31, 0), POLY(4, 0, 15, 0, 42, 50, 31, 50)]);
SERIF["y"] = glyph(50, [POLY(2, 50, 13, 50, 25, 24, 37, 50, 48, 50, 27, 14, 27, -4),
  POLY(27, 4, 27, -8, 23, -13, 13, -13, 13, -7, 19, -7, 19, 0)]);
SERIF["z"] = glyph(46, [RR(4, 44, 42, 50), POLY(29, 44, 41, 44, 15, 6, 4, 6), RR(4, 0, 42, 6)]);
// --- Serif punctuation ---------------------------------------------------------
SERIF[" "] = glyph(26);
SERIF["."] = glyph(16, [EL(8, 3, 5, 5.5)]);
SERIF[","] = glyph(16, [EL(8, 5, 5, 5.5), POLY(11, 3, 4, -9, 10, -9, 14, 1)]);
SERIF[":"] = glyph(16, [EL(8, 8, 5, 5.5), EL(8, 38, 5, 5.5)]);
SERIF[";"] = glyph(16, [EL(8, 38, 5, 5.5), EL(8, 5, 5, 5.5), POLY(11, 3, 4, -9, 10, -9, 14, 1)]);
SERIF["!"] = glyph(16, [RR(5, 18, 11, 52), EL(8, 3, 5, 5.5)]);
SERIF["?"] = glyph(44, [part(arcBandPts(22, 46, 16, 14, 5.5, 340, 185)), RR(19, 14, 25, 32), EL(22, 3, 5, 5.5)]);
SERIF["'"] = glyph(14, [POLY(4, 50, 12, 50, 9, 68, 4, 68)]);
SERIF["\""] = glyph(24, [POLY(3, 50, 10, 50, 7, 68, 3, 68), POLY(14, 50, 21, 50, 18, 68, 14, 68)]);
SERIF["-"] = glyph(26, [RR(2, 23, 24, 28)]);
SERIF["—"] = glyph(38, [RR(0, 23, 38, 28)]);
SERIF["·"] = glyph(12, [EL(6, 25, 3.6, 3.6)]);
SERIF["%"] = glyph(54, RING(14, 45, 11, 11, 4), RING(40, 13, 11, 11, 4), [POLY(37, 58, 43, 58, 17, 0, 11, 0)]);
SERIF["€"] = glyph(56, [part(arcBandPts(29, 34, 26, 34, 7, 48, 312)), RR(0, 39, 34, 44.5), RR(0, 23, 34, 28.5)]);
SERIF["$"] = glyph(52, [RR(23, -6, 28.5, 74)]);
SERIF["$"].c.push(...scaledGlyph(SERIF["S"], 0.92, 3, 3, 52).c);
SERIF["&"] = glyph(54, RING(24, 49, 13, 12, 4.5), RING(26, 15, 17, 15, 5), [POLY(30, 26, 52, 2, 44, 0, 24, 20)]);
SERIF["+"] = glyph(46, [RR(20, 8, 26, 44), RR(8, 23, 38, 29)]);
SERIF["/"] = glyph(40, [POLY(29, 72, 37, 72, 13, 0, 5, 0)]);
SERIF["("] = glyph(24, [part(arcBandPts(15, 36, 13, 36, 5, 95, 265))]);
SERIF[")"] = glyph(24, [part(arcBandPts(9, 36, 13, 36, 5, -85, 85))]);
SERIF["°"] = glyph(20, RING(10, 57, 8, 8, 3.5));
SERIF["×"] = glyph(30, [POLY(4, 32, 9, 37, 26, 20, 21, 15), POLY(4, 16, 21, 33, 26, 28, 9, 11)]);
SERIF["="] = glyph(30, [RR(2, 18, 28, 23), RR(2, 32, 28, 37)]);
SERIF["£"] = glyph(50, [part(new PathB().moveTo(32, 68).quadTo(12, 68, 12, 42).quadTo(12, 16, 4, 0).lineTo(44, 0).lineTo(44, 7).lineTo(18, 7).quadTo(22, 20, 22, 42).quadTo(22, 60, 32, 60).close()), RR(2, 26, 36, 32)]);

// ---------------------------------------------------------------------------
// Sans font: uniform centerline strokes (weight ~1/6 em) rendered as capsules.
// 100 UPM, cap height 70, x-height 50, descender -15. Dots of i/j and
// punctuation are separate filled circles (radius 7.6 for i/j).
// ---------------------------------------------------------------------------
interface SGlyph { adv: number; s: Pts[]; d: number[][] }
function SG(adv: number, s: Pts[], d: number[][] = []): SGlyph { return { adv, s, d }; }
function CC(cx: number, cy: number, r: number, ry?: number): Pts { return arcLine(cx, cy, r, 0, 360, ry); }
function J(...arrs: Pts[]): Pts { const o: Pts = []; for (const a of arrs) o.push(...a); return o; }

const SANS: Record<string, SGlyph> = {};
// --- Sans lowercase -----------------------------------------------------------
SANS["a"] = SG(54, [CC(27, 25, 24), [51, 0, 51, 50]]);
SANS["b"] = SG(54, [[8, 0, 8, 70], CC(30, 25, 22)]);
SANS["c"] = SG(46, [arcLine(26, 25, 22, 55, 305)]);
SANS["d"] = SG(54, [CC(29, 25, 22), [51, 0, 51, 70]]);
SANS["e"] = SG(48, [arcLine(26, 26, 23, 0, 315), [3, 28, 49, 28]]);
SANS["f"] = SG(32, [[38, 68, 27, 70, 23, 58, 23, 0], [9, 36, 41, 36]]);
SANS["g"] = SG(52, [CC(27, 28, 21), [48, 50, 48, -5, 40, -13, 26, -14, 14, -9]]);
SANS["h"] = SG(54, [[8, 0, 8, 70], arcLine(28, 31, 19, 0, 180), [47, 0, 47, 33]]);
SANS["i"] = SG(26, [[13, 0, 13, 50]], [[13, 64, 7.6]]);
SANS["j"] = SG(28, [[26, 50, 26, -4, 20, -12, 8, -13]], [[26, 64, 7.6]]);
SANS["k"] = SG(50, [[8, 0, 8, 70], [44, 50, 15, 26], [22, 32, 46, 0]]);
SANS["l"] = SG(26, [[13, 0, 13, 70]]);
SANS["m"] = SG(80, [[6, 0, 6, 50], [39, 0, 39, 36], [73, 0, 73, 36],
  arcLine(23, 34, 16, 0, 180), arcLine(56, 34, 16, 0, 180)]);
SANS["n"] = SG(54, [[8, 0, 8, 50], arcLine(28, 31, 19, 0, 180), [47, 0, 47, 33]]);
SANS["o"] = SG(52, [arcLine(26, 25, 24, 0, 360, 25)]);
SANS["p"] = SG(54, [[8, -15, 8, 50], CC(30, 27, 21)]);
SANS["q"] = SG(54, [CC(29, 27, 21), [50, -15, 50, 50]]);
SANS["r"] = SG(36, [[8, 0, 8, 50], arcLine(26, 32, 17, 0, 160)]);
SANS["s"] = SG(44, [[36, 44, 28, 49, 16, 48, 9, 40, 12, 31, 20, 27, 30, 23, 37, 17, 34, 8, 24, 4, 12, 6, 7, 11]]);
SANS["t"] = SG(32, [[16, 66, 16, 12, 19, 3, 29, 1], [6, 38, 38, 38]]);
SANS["u"] = SG(54, [J([8, 50, 8, 14], arcLine(29, 14, 21, 180, 360, 13), [50, 14, 50, 50])]);
SANS["v"] = SG(50, [[3, 50, 25, 0, 47, 50]]);
SANS["w"] = SG(76, [[2, 50, 14, 0, 26, 34, 38, 0, 50, 50]]);
SANS["x"] = SG(46, [[6, 50, 40, 0], [6, 0, 40, 50]]);
SANS["y"] = SG(50, [[5, 50, 25, 16], [45, 50, 25, 16, 25, -14]]);
SANS["z"] = SG(46, [[8, 50, 38, 50, 8, 0, 38, 0]]);
// --- Sans capitals --------------------------------------------------------------
SANS["A"] = SG(48, [[2, 0, 24, 70, 46, 0], [12, 25, 36, 25]]);
SANS["B"] = SG(50, [[10, 0, 10, 70], [10, 70, 25, 70], arcLine(25, 52, 17, -90, 90), [10, 35, 25, 35], arcLine(25, 17, 18, -90, 90), [10, 0, 25, 0]]);
SANS["C"] = SG(48, [arcLine(26, 35, 22, 55, 305, 33)]);
SANS["D"] = SG(52, [[10, 0, 10, 70], [10, 70, 24, 70], arcLine(24, 35, 24, -90, 90, 35), [10, 0, 24, 0]]);
SANS["E"] = SG(44, [[40, 70, 10, 70, 10, 0, 40, 0], [10, 35, 34, 35]]);
SANS["F"] = SG(42, [[40, 70, 10, 70, 10, 0], [10, 35, 32, 35]]);
SANS["G"] = SG(50, [arcLine(27, 35, 23, 45, 318, 33), [27, 35, 46, 35, 46, 14]]);
SANS["H"] = SG(52, [[10, 0, 10, 70], [42, 0, 42, 70], [10, 35, 42, 35]]);
SANS["I"] = SG(24, [[12, 0, 12, 70], [4, 70, 20, 70], [4, 0, 20, 0]]);
SANS["J"] = SG(44, [[36, 70, 36, 14, 30, 4, 18, 2, 8, 8]]);
SANS["K"] = SG(50, [[10, 0, 10, 70], [44, 70, 13, 32], [20, 38, 46, 0]]);
SANS["L"] = SG(42, [[10, 70, 10, 0, 40, 0]]);
SANS["M"] = SG(64, [[6, 0, 6, 70, 26, 20, 46, 70, 46, 0]]);
SANS["N"] = SG(52, [[10, 0, 10, 70, 42, 0, 42, 70]]);
SANS["O"] = SG(52, [arcLine(26, 35, 23, 0, 360, 34)]);
SANS["P"] = SG(48, [[10, 0, 10, 70], [10, 70, 26, 70], arcLine(26, 52, 17, -90, 90), [10, 35, 26, 35]]);
SANS["Q"] = SG(52, [arcLine(26, 35, 23, 0, 360, 34), [34, 12, 48, -4]]);
SANS["R"] = SG(50, [[10, 0, 10, 70], [10, 70, 26, 70], arcLine(26, 52, 17, -90, 90), [10, 35, 26, 35], [24, 36, 46, 0]]);
SANS["S"] = SG(46, [[40, 62, 30, 69, 16, 67, 9, 58, 13, 47, 24, 41, 34, 34, 39, 24, 33, 10, 20, 5, 8, 10]]);
SANS["T"] = SG(48, [[4, 70, 44, 70], [24, 70, 24, 0]]);
SANS["U"] = SG(52, [J([10, 70, 10, 16], arcLine(26, 16, 16, 180, 360, 14), [42, 16, 42, 70])]);
SANS["V"] = SG(50, [[3, 70, 25, 0, 47, 70]]);
SANS["W"] = SG(56, [[3, 70, 14, 0, 25, 42, 36, 0, 47, 70]]);
SANS["X"] = SG(48, [[6, 70, 42, 0], [6, 0, 42, 70]]);
SANS["Y"] = SG(50, [[3, 70, 25, 36], [47, 70, 25, 36, 25, 0]]);
SANS["Z"] = SG(46, [[8, 70, 38, 70, 8, 0, 38, 0]]);
// --- Sans digits ------------------------------------------------------------------
SANS["0"] = SG(50, [arcLine(25, 34, 20, 0, 360, 33)]);
SANS["1"] = SG(36, [[12, 56, 26, 68, 26, 0], [12, 0, 40, 0]]);
SANS["2"] = SG(46, [arcLine(23, 50, 17, 0, 180), [40, 48, 8, 0, 40, 0]]);
SANS["3"] = SG(46, [[10, 60, 20, 67, 32, 64, 34, 54, 26, 46, 16, 44], [26, 46, 36, 38, 34, 16, 24, 5, 10, 8]]);
SANS["4"] = SG(48, [[32, 0, 32, 68, 8, 22], [8, 22, 44, 22]]);
SANS["5"] = SG(46, [[40, 68, 13, 68, 11, 44], [11, 44, 24, 47, 35, 39, 37, 21, 28, 7, 13, 5, 6, 11]]);
SANS["6"] = SG(46, [CC(24, 20, 18), [38, 68, 12, 28]]);
SANS["7"] = SG(44, [[8, 68, 40, 68, 20, 0]]);
SANS["8"] = SG(46, [CC(23, 51, 14), CC(23, 19, 17)]);
SANS["9"] = SG(46, [CC(23, 45, 18), [40, 52, 38, 10, 32, 0]]);
// --- Sans punctuation ---------------------------------------------------------------
SANS[" "] = SG(26, []);
SANS["."] = SG(16, [], [[8, 2, 7]]);
SANS[","] = SG(16, [[11, 4, 6, -8]], [[8, 2, 7]]);
SANS[":"] = SG(16, [], [[8, 10, 7], [8, 42, 7]]);
SANS[";"] = SG(16, [[12, 10, 7, -6]], [[8, 42, 7], [9, 8, 7]]);
SANS["!"] = SG(16, [[8, 20, 8, 52]], [[8, 2, 7]]);
SANS["?"] = SG(42, [arcLine(21, 48, 15, 340, 150), [21, 33, 21, 18]], [[21, 2, 7]]);
SANS["'"] = SG(14, [[8, 52, 6, 66]]);
SANS["\""] = SG(26, [[7, 52, 5, 66], [19, 52, 17, 66]]);
SANS["-"] = SG(26, [[3, 25, 23, 25]]);
SANS["—"] = SG(38, [[2, 25, 36, 25]]);
SANS["·"] = SG(12, [], [[6, 25, 4.5]]);
SANS["%"] = SG(54, [CC(14, 42, 9), CC(40, 12, 9), [38, 58, 16, -2]]);
SANS["€"] = SG(52, [arcLine(28, 27, 20, 55, 305, 26), [8, 34, 36, 34], [8, 20, 36, 20]]);
SANS["$"] = SG(48, [[36, 58, 26, 64, 14, 58, 16, 46, 26, 38, 34, 30, 30, 14, 18, 10, 8, 16], [24, -4, 24, 68]]);
SANS["&"] = SG(50, [CC(24, 44, 11), [36, 52, 10, 6], [10, 6, 42, 6]]);
SANS["+"] = SG(40, [[20, 8, 20, 44], [6, 26, 34, 26]]);
SANS["/"] = SG(36, [[26, 66, 10, -6]]);
SANS["("] = SG(22, [arcLine(16, 27, 13, 110, 250, 30)]);
SANS[")"] = SG(22, [arcLine(6, 27, 13, -70, 70, 30)]);
SANS["°"] = SG(18, [arcLine(9, 52, 6, 0, 360)]);
SANS["×"] = SG(28, [[6, 36, 22, 14], [6, 14, 22, 36]]);
SANS["="] = SG(28, [[3, 18, 25, 18], [3, 34, 25, 34]]);
SANS["£"] = SG(46, [[34, 64, 22, 66, 14, 54, 14, 30, 8, 0], [8, 0, 38, 0], [4, 28, 30, 28]]);

// ---------------------------------------------------------------------------
// Text rendering utilities.
// ---------------------------------------------------------------------------
const missingWarned = new Set<string>();
function serifGlyph(ch: string): Glyph {
  const g = SERIF[ch];
  if (g) return g;
  if (!missingWarned.has("S" + ch)) { missingWarned.add("S" + ch); console.error("missing serif glyph:", JSON.stringify(ch)); }
  return SERIF[" "];
}
function sansGlyph(ch: string): SGlyph {
  const g = SANS[ch];
  if (g) return g;
  if (!missingWarned.has("s" + ch)) { missingWarned.add("s" + ch); console.error("missing sans glyph:", JSON.stringify(ch)); }
  return SANS[" "];
}
function serifWidth(text: string, sizePx: number, tracking = 0): number {
  let w = 0; const s = sizePx / 100;
  for (const ch of text) w += serifGlyph(ch).adv * s;
  return w + tracking * Math.max(0, text.length - 1);
}
function sansWidth(text: string, sizePx: number, tracking = 0): number {
  let w = 0; const s = sizePx / 100;
  for (const ch of text) w += sansGlyph(ch).adv * s;
  return w + tracking * Math.max(0, text.length - 1);
}
function drawSerif(text: string, x: number, yBase: number, sizePx: number, color: RGB, tracking = 0, alpha = 1, clip: Clip = FULL): number {
  const s = sizePx / 100; let cx = x;
  for (const ch of text) {
    const g = serifGlyph(ch);
    if (g.c.length) {
      const contours = g.c.map((p) => xform(p, cx, yBase, s));
      fill1(contours, color, alpha, clip);
    }
    cx += g.adv * s + tracking;
  }
  return cx - tracking;
}
function drawSans(text: string, x: number, yBase: number, sizePx: number, color: RGB, weight = 1, tracking = 0, alpha = 1, clip: Clip = FULL): number {
  const s = sizePx / 100; let cx = x;
  const wPx = 16.5 * weight * s;
  for (const ch of text) {
    const g = sansGlyph(ch);
    for (const st of g.s) {
      if (st.length >= 4) fill1(capsulePolys(xform(st, cx, yBase, s), wPx), color, alpha, clip);
    }
    for (const d of g.d) {
      fill1([circlePoly(cx + d[0] * s, yBase + d[1] * s, d[2] * s, 14)], color, alpha, clip);
    }
    cx += g.adv * s + tracking;
  }
  return cx - tracking;
}
type MeasureFn = (t: string, size: number) => number;
function wrapText(text: string, maxW: number, size: number, measure: MeasureFn): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const wd of words) {
    const trial = cur === "" ? wd : cur + " " + wd;
    if (measure(trial, size) <= maxW || cur === "") cur = trial;
    else { lines.push(cur); cur = wd; }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}
interface FitResult { size: number; lines: string[] }
function fitText(text: string, maxW: number, startSize: number, minSize: number, maxLines: number, measure: MeasureFn): FitResult {
  let size = startSize;
  let lines = wrapText(text, maxW, size, measure);
  while ((lines.length > maxLines || lines.some((l) => measure(l, size) > maxW)) && size > minSize) {
    size -= 0.5;
    lines = wrapText(text, maxW, size, measure);
  }
  return { size, lines };
}
const measureSerif: MeasureFn = (t, s) => serifWidth(t, s);
const measureSans: MeasureFn = (t, s) => sansWidth(t, s);

// ---------------------------------------------------------------------------
// Dev-only font strip (STRIP env): renders charset + gate words for visual QA.
// ---------------------------------------------------------------------------
function renderStrip(): void {
  clearCanvas(PAPER);
  const rows: Array<[string, number, boolean]> = [
    ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", 44, true],
    ["abcdefghijklmnopqrstuvwxyz", 44, true],
    ["0123456789 .,''':;!?%$€£+-/()&·—\"°×=", 30, true],
    ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", 26, true],
    ["abcdefghijklmnopqrstuvwxyz", 26, true],
    ["0123456789", 26, true],
    ["abcdefghijklmnopqrstuvwxyz", 14, true],
    ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", 40, false],
    ["abcdefghijklmnopqrstuvwxyz", 40, false],
    ["0123456789 .,''':;!?%$€£+-/()&·—\"°×=", 28, false],
    ["abcdefghijklmnopqrstuvwxyz", 13, false],
    ["0123456789", 13, false],
  ];
  let yTop = 1000;
  for (const [text, size, serif] of rows) {
    const base = yTop - size * 0.28;
    if (serif) drawSerif(text, 24, base, size, INK);
    else drawSans(text, 24, base, size, INK);
    yTop -= size * 1.45 + 8;
  }
  // Gate words at final page sizes.
  drawSerif("Thursday", 24, yTop - 20, 84, INK); yTop -= 120;
  drawSerif("war crimes in Lebanon", 24, yTop - 8, 26, INK);
  drawSerif("charges again damaged", 420, yTop - 8, 17, INK); yTop -= 44;
  drawSerif("West Bank two MSF", 24, yTop - 6, 15.5, INK);
  drawSans("crimes delimitation", 330, yTop - 4, 12.5, INK); yTop -= 34;
  drawSans("satellites officials join Wednesday", 24, yTop - 4, 12.5, INK);
  drawSans("363-166", 560, yTop - 4, 15, INK);
  drawSans("INDIA VOTE", 660, yTop - 4, 11, INK, 1.25);
  fs.mkdirSync("/tmp", { recursive: true });
  fs.writeFileSync("/tmp/strip.png", encodePNG(downsample(), W, H));
  console.log("strip written");
}

function renderStrip2(): void {
  clearCanvas(PAPER);
  drawSerif("Ss", 40, 880, 150, INK);
  drawSerif("23", 330, 880, 150, INK);
  drawSerif("5$", 590, 880, 150, INK);
  drawSerif("GC", 40, 640, 150, INK);
  drawSerif("Ww", 330, 640, 150, INK);
  drawSerif("gG", 590, 640, 150, INK);
  drawSerif("war War", 40, 430, 110, INK);
  drawSerif("Thursday", 40, 250, 110, INK);
  drawSans("aeom", 560, 430, 90, INK);
  drawSans("Ww Gg Ss", 40, 90, 90, INK);
  fs.writeFileSync("/tmp/strip2.png", encodePNG(downsample(), W, H));
  console.log("strip2 written");
}
function renderStrip3(): void {
  clearCanvas(PAPER);
  drawSans("station arrives train independence", 30, 950, 12, INK, 1);
  drawSans("station arrives train independence", 30, 900, 12, INK, 1.35);
  drawSans("station arrives train independence", 30, 830, 24, INK, 1);
  drawSans("n r o m in on", 30, 740, 24, INK, 1);
  drawSans("n r o m in on", 30, 660, 48, INK, 1);
  fs.writeFileSync("/tmp/strip3.png", encodePNG(downsample(), W, H));
  console.log("strip3 written");
}
if (process.env.STRIP) { renderStrip(); }
if (process.env.STRIP2) { renderStrip2(); }
if (process.env.STRIP3) { renderStrip3(); }

// ---------------------------------------------------------------------------
// Page furniture + scenes. All coordinates are y-up output pixels.
// ---------------------------------------------------------------------------
function R2(x: number, y: number, w: number, h: number, c: RGB, alpha = 1, clip: Clip = FULL): void {
  fill1([rectPts(x, y, x + w, y + h)], c, alpha, clip);
}
function CIRC(cx: number, cy: number, r: number, c: RGB, alpha = 1, clip: Clip = FULL): void {
  fill1([circlePoly(cx, cy, r, 18)], c, alpha, clip);
}
function POLYF(pts: Pts, c: RGB, alpha = 1, clip: Clip = FULL): void {
  fill1([orient(pts, true)], c, alpha, clip);
}
function LINE(pts: Pts, w: number, c: RGB, alpha = 1, clip: Clip = FULL): void {
  strokePts(pts, w, c, alpha, clip);
}
function rule(x0: number, x1: number, y: number, h: number, c: RGB = INK): void {
  R2(x0, y, x1 - x0, h, c);
}
function chip(xRight: number, yBase: number, text: string, c: RGB): void {
  const w = sansWidth(text, 10.5, 0.4) + 11;
  R2(xRight - w, yBase - 2.5, w, 14.5, c);
  drawSans(text, xRight - w + 5.5, yBase, 10.5, WHITE, 1.3, 0.4);
}
function chipColor(chipName: string): RGB {
  return chipName === "OFFICIAL" ? NAVY : chipName === "CONFIRMED" ? TEAL : OCHRE;
}

// Scenes: drawn inside rect (x, y=bottom, w, h), clipped. Flat editorial.
type SceneFn = (x: number, y: number, w: number, h: number) => void;
const sceneTrain: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#E8DFC8"), Hx("#D9C9A3"), y + h, y, 1, cl);
  const gy = y + h * 0.30;
  // grand hall: roof + facade + columns
  POLYF([x + w * 0.30, gy + h * 0.34, x + w * 0.52, gy + h * 0.66, x + w * 0.74, gy + h * 0.34], CRIMSON, 1, cl);
  R2(x + w * 0.33, gy, w * 0.38, h * 0.34, Hx("#F3EDDC"), 1, cl);
  for (let i = 0; i < 5; i++) R2(x + w * (0.355 + i * 0.072), gy + 2, w * 0.032, h * 0.30, NAVY, 1, cl);
  R2(x + w * 0.28, gy - 2, w * 0.48, 3, INK, 1, cl);
  // train in front
  const ty = y + h * 0.06, th = h * 0.20;
  R2(x + w * 0.04, ty, w * 0.52, th, NAVY, 1, cl);
  R2(x + w * 0.04, ty + th * 0.52, w * 0.52, th * 0.16, OCHRE, 1, cl);
  for (let i = 0; i < 6; i++) R2(x + w * (0.065 + i * 0.078), ty + th * 0.18, w * 0.05, th * 0.26, WHITE, 1, cl);
  CIRC(x + w * 0.10, ty - 1.5, 2.6, INK, 1, cl); CIRC(x + w * 0.50, ty - 1.5, 2.6, INK, 1, cl);
  R2(x, y, w, 2, INK, 0.55, cl);
};
const sceneUN: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#C9D6DC"), Hx("#A9BCC6"), y + h, y, 1, cl);
  if (h < 40) {
    // letterbox: one long low headquarters block, single window strip, flag
    const bx = x + w * 0.10, bw = w * 0.58, by = y + h * 0.14, bh = h * 0.62;
    R2(bx, by, bw, bh, Hx("#EFF2EF"), 1, cl);
    for (let c = 0; c < 7; c++) R2(bx + 4 + c * (bw - 8) / 7, by + bh * 0.30, (bw - 8) / 7 - 3, bh * 0.38, NAVY, 0.85, cl);
    LINE([x + w * 0.82, y + h * 0.10, x + w * 0.82, y + h * 0.94], 1.6, INK, 1, cl);
    POLYF([x + w * 0.82, y + h * 0.94, x + w * 0.82, y + h * 0.74, x + w * 0.95, y + h * 0.84], TEAL, 1, cl);
    R2(x, y + h * 0.05, w, h * 0.05, TEAL, 0.8, cl);
    return;
  }
  const bx = x + w * 0.36, bw = w * 0.30;
  R2(bx, y + h * 0.10, bw, h * 0.82, Hx("#EFF2EF"), 1, cl);
  for (let r = 0; r < 6; r++) for (let c = 0; c < 4; c++)
    R2(bx + 4 + c * (bw - 8) / 4, y + h * (0.16 + r * 0.115), (bw - 8) / 4 - 3, h * 0.07, NAVY, 0.85, cl);
  LINE([x + w * 0.80, y + h * 0.10, x + w * 0.80, y + h * 0.94], 1.6, INK, 1, cl);
  POLYF([x + w * 0.80, y + h * 0.94, x + w * 0.80, y + h * 0.76, x + w * 0.93, y + h * 0.85], TEAL, 1, cl);
  R2(x, y + h * 0.06, w, h * 0.045, TEAL, 0.8, cl);
};
const sceneKyiv: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#27354A"), Hx("#131B28"), y + h, y, 1, cl);
  CIRC(x + w * 0.84, y + h * 0.78, h * 0.13, Hx("#EDE4C8"), 1, cl);
  const base = y + h * 0.05;
  const towers: Array<[number, number, number]> = [[0.02, 0.30, 0.52], [0.20, 0.22, 0.72], [0.36, 0.34, 0.44], [0.52, 0.24, 0.62], [0.66, 0.30, 0.50], [0.82, 0.16, 0.80]];
  for (const [fx, fw, fh] of towers) {
    R2(x + w * fx, base, w * fw, h * fh, Hx("#0D1420"), 1, cl);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) {
      if ((r * 7 + c * 3 + Math.round(fx * 100)) % 3 !== 0)
        R2(x + w * fx + 3 + c * w * fw / 3.2, base + 4 + r * h * fh / 5.4, 2.4, 2.8, OCHRE, 0.95, cl);
    }
  }
  POLYF([x + w * 0.585, y + h * 0.97, x + w * 0.605, y + h * 0.86, x + w * 0.625, y + h * 0.97, x + w * 0.605, y + h * 0.925], OCHRE, 1, cl);
};
const sceneSat: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], NAVY, Hx("#16283F"), y + h, y, 1, cl);
  for (let i = 0; i < 14; i++) CIRC(x + ((i * 53) % 97) / 100 * w, y + ((i * 29) % 88) / 100 * h, 0.9, WHITE, 0.8, cl);
  const cx = x + w * 0.5, cy = y + h * 0.58;
  R2(cx - w * 0.07, cy - h * 0.13, w * 0.14, h * 0.26, Hx("#D8DDE2"), 1, cl);
  R2(cx - w * 0.30, cy - h * 0.10, w * 0.20, h * 0.20, Hx("#7FA3C8"), 1, cl);
  R2(cx + w * 0.10, cy - h * 0.10, w * 0.20, h * 0.20, Hx("#7FA3C8"), 1, cl);
  for (let i = 1; i < 3; i++) { LINE([cx - w * 0.30 + i * w * 0.067, cy - h * 0.10, cx - w * 0.30 + i * w * 0.067, cy + h * 0.10], 0.8, NAVY, 1, cl); LINE([cx + w * 0.10 + i * w * 0.067, cy - h * 0.10, cx + w * 0.10 + i * w * 0.067, cy + h * 0.10], 0.8, NAVY, 1, cl); }
  for (let i = 0; i < 3; i++) {
    const pts: Pts = [];
    for (let a = 0; a <= 8; a++) { const t = -0.6 + a * 0.15; pts.push(cx + Math.sin(t) * (10 + i * 7), cy - h * 0.13 - Math.cos(t) * (4 + i * 3.4) + (4 + i * 3.4)); }
    LINE(pts, 1.1, OCHRE, 0.9, cl);
  }
  fill1([arcBandPts(x + w * 0.5, y - h * 1.15, w * 0.62, h * 1.28, h * 0.16, 55, 125)], TEAL, 0.9, cl);
};
const sceneFence: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#E4E7E4"), Hx("#C9CFC9"), y + h, y, 1, cl);
  R2(x, y, w, h * 0.16, TEAL, 0.55, cl);
  for (let i = 0; i < 7; i++) R2(x + w * (0.05 + i * 0.145), y + h * 0.10, 2.6, h * 0.78, INK, 1, cl);
  LINE([x, y + h * 0.80, x + w, y + h * 0.80], 1.6, INK, 1, cl);
  LINE([x, y + h * 0.52, x + w, y + h * 0.52], 1.6, INK, 1, cl);
  for (let i = 0; i < 6; i++) {
    LINE([x + w * i * 0.18, y + h * 0.80, x + w * (i * 0.18 + 0.16), y + h * 0.52], 0.7, INK, 0.7, cl);
    LINE([x + w * i * 0.18, y + h * 0.52, x + w * (i * 0.18 + 0.16), y + h * 0.80], 0.7, INK, 0.7, cl);
  }
  R2(x + w * 0.60, y + h * 0.56, w * 0.20, h * 0.20, CRIMSON, 1, cl);
};
const sceneBoat: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#DCE9EC"), Hx("#B9D2D8"), y + h, y, 1, cl);
  CIRC(x + w * 0.86, y + h * 0.80, h * 0.11, OCHRE, 1, cl);
  R2(x, y, w, h * 0.34, TEAL, 0.85, cl);
  for (let i = 0; i < 4; i++) LINE([x + w * (0.06 + i * 0.24), y + h * 0.10, x + w * (0.16 + i * 0.24), y + h * 0.10], 1.2, WHITE, 0.8, cl);
  POLYF([x + w * 0.16, y + h * 0.34, x + w * 0.84, y + h * 0.34, x + w * 0.76, y + h * 0.50, x + w * 0.24, y + h * 0.50], INK, 1, cl);
  R2(x + w * 0.42, y + h * 0.50, w * 0.20, h * 0.14, WHITE, 1, cl);
  for (let i = 0; i < 5; i++) CIRC(x + w * (0.26 + i * 0.11), y + h * 0.545, 1.7, CRIMSON, 1, cl);
};
const sceneBus: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#E7E2D2"), Hx("#CFC7AC"), y + h, y, 1, cl);
  R2(x, y, w, h * 0.18, Hx("#8B8B8B"), 1, cl);
  LINE([x, y + h * 0.09, x + w, y + h * 0.09], 1.2, WHITE, 0.8, cl);
  const by = y + h * 0.20, bh = h * 0.52;
  R2(x + w * 0.10, by, w * 0.78, bh, OCHRE, 1, cl);
  R2(x + w * 0.10, by + bh * 0.52, w * 0.78, bh * 0.30, WHITE, 1, cl);
  for (let i = 0; i < 5; i++) R2(x + w * (0.15 + i * 0.145), by + bh * 0.56, w * 0.10, bh * 0.22, NAVY, 1, cl);
  CIRC(x + w * 0.26, by - 1, h * 0.075, INK, 1, cl); CIRC(x + w * 0.74, by - 1, h * 0.075, INK, 1, cl);
};
const sceneRain: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#C7CFD6"), Hx("#9FB0BC"), y + h, y, 1, cl);
  fill1([circlePoly(x + w * 0.34, y + h * 0.76, h * 0.17, 16), circlePoly(x + w * 0.55, y + h * 0.82, h * 0.20, 16), circlePoly(x + w * 0.74, y + h * 0.75, h * 0.15, 16), rectPts(x + w * 0.22, y + h * 0.62, x + w * 0.84, y + h * 0.76)], SLATE, 1, cl);
  for (let i = 0; i < 12; i++) {
    const rx = x + w * (0.08 + (i * 37 % 88) / 100), ry = y + h * (0.08 + (i * 23 % 40) / 100);
    LINE([rx, ry + h * 0.13, rx - w * 0.02, ry], 1.1, NAVY, 0.75, cl);
  }
  POLYF([x + w * 0.52, y + h * 0.60, x + w * 0.44, y + h * 0.34, x + w * 0.51, y + h * 0.34, x + w * 0.46, y + h * 0.14, x + w * 0.58, y + h * 0.38, x + w * 0.515, y + h * 0.38], OCHRE, 1, cl);
};
const sceneAmbulance: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#E9E7DF"), Hx("#CFCFC4"), y + h, y, 1, cl);
  R2(x, y, w, h * 0.14, Hx("#8B8B8B"), 1, cl);
  const by = y + h * 0.18, bh = h * 0.50;
  R2(x + w * 0.06, by, w * 0.62, bh, WHITE, 1, cl);
  POLYF([x + w * 0.68, by, x + w * 0.68, by + bh * 0.98, x + w * 0.80, by + bh * 0.98, x + w * 0.90, by + bh * 0.45, x + w * 0.90, by], WHITE, 1, cl);
  R2(x + w * 0.72, by + bh * 0.55, w * 0.13, bh * 0.30, NAVY, 1, cl);
  R2(x + w * 0.06, by + bh * 0.16, w * 0.84, bh * 0.14, CRIMSON, 1, cl);
  R2(x + w * 0.30, by + bh * 0.48, w * 0.045, bh * 0.36, CRIMSON, 1, cl);
  R2(x + w * 0.30 - w * 0.055, by + bh * 0.60, w * 0.155, bh * 0.13, CRIMSON, 1, cl);
  CIRC(x + w * 0.22, by - 1, h * 0.07, INK, 1, cl); CIRC(x + w * 0.78, by - 1, h * 0.07, INK, 1, cl);
};
const sceneChurch: SceneFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  fillGrad([rectPts(x, y, x + w, y + h)], Hx("#E5DFCE"), Hx("#CFC3A2"), y + h, y, 1, cl);
  const bx = x + w * 0.30, bw = w * 0.42, by = y + h * 0.08;
  R2(bx, by, bw, h * 0.44, Hx("#F4F1E6"), 1, cl);
  POLYF([bx - 3, by + h * 0.44, bx + bw + 3, by + h * 0.44, bx + bw * 0.5, by + h * 0.62], SLATE, 1, cl);
  R2(bx + bw * 0.08, by, w * 0.075, h * 0.66, Hx("#F4F1E6"), 1, cl);
  POLYF([bx + bw * 0.08 - 2, by + h * 0.66, bx + bw * 0.08 + w * 0.075 + 2, by + h * 0.66, bx + bw * 0.08 + w * 0.037, by + h * 0.78], SLATE, 1, cl);
  const cxp = bx + bw * 0.08 + w * 0.037;
  R2(cxp - 0.8, by + h * 0.78, 1.6, h * 0.13, INK, 1, cl);
  R2(cxp - 3.4, by + h * 0.845, 6.8, 1.6, INK, 1, cl);
  R2(bx + bw * 0.42, by + h * 0.10, bw * 0.16, h * 0.24, NAVY, 1, cl);
  // flames at the roofline
  for (const [fx, fs] of [[0.30, 1.0], [0.52, 0.7], [0.68, 0.85]] as Array<[number, number]>) {
    const fxb = x + w * fx, fyb = by + h * 0.46;
    POLYF([fxb, fyb, fxb + 3.4 * fs, fyb + 8.5 * fs, fxb + 1.2 * fs, fyb + 3.4 * fs, fxb + 5.2 * fs, fyb + 10.5 * fs, fxb + 7 * fs, fyb], CRIMSON, 0.92, cl);
    POLYF([fxb + 2.2 * fs, fyb, fxb + 3.6 * fs, fyb + 5.4 * fs, fxb + 5 * fs, fyb], OCHRE, 0.95, cl);
  }
};
const SCENES: Record<number, SceneFn> = {
  1: sceneTrain, 2: sceneUN, 3: sceneKyiv, 7: sceneSat, 8: sceneFence, 9: sceneBoat,
  10: sceneBus, 11: sceneRain, 12: sceneAmbulance, 13: sceneChurch,
};

// --- Data-tile bands -----------------------------------------------------------
type BandFn = (x: number, y: number, w: number, h: number) => void;
function bandKicker(x: number, yTop: number, w: number, left: string, right: string, accent: RGB): void {
  drawSans(left, x + 7, yTop - 11.5, 10.5, accent, 1.3, 0.3);
  if (right) drawSans(right, x + w - 7 - sansWidth(right, 10.5, 0.3), yTop - 11.5, 10.5, CRIMSON, 1.3, 0.3);
}
const bandHormuz: BandFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  R2(x, y, w, h, CREAM2, 1, cl);
  bandKicker(x, y + h, w, "4 · HORMUZ — ENERGY", "WED HITS", TEAL);
  const vy = y + 2, vh = h - 15;
  R2(x + 4, vy, w - 8, 2.2, TEAL, 0.8, cl);
  // tanker
  POLYF([x + w * 0.06, vy + 3, x + w * 0.40, vy + 3, x + w * 0.36, vy + vh * 0.42, x + w * 0.10, vy + vh * 0.42], INK, 1, cl);
  R2(x + w * 0.26, vy + vh * 0.42, w * 0.07, vh * 0.34, WHITE, 1, cl);
  R2(x + w * 0.12, vy + vh * 0.42, w * 0.05, vh * 0.22, CRIMSON, 1, cl);
  // Brent sparkline + price (price cap stays below the kicker line)
  drawSans("BRENT", x + w * 0.50, vy + vh - 13.5, 10.5, INK, 1.2);
  drawSerif("$96", x + w * 0.83, vy + vh - 14.5, 19, CRIMSON);
  const pts: Pts = [];
  const spark = [0.30, 0.38, 0.34, 0.46, 0.55, 0.50, 0.66, 0.78, 0.72, 0.90];
  for (let i = 0; i < spark.length; i++) pts.push(x + w * (0.50 + i * 0.030), vy + 0.8 + spark[i] * 2.8);
  LINE(pts, 1.4, CRIMSON, 1, cl);
  CIRC(pts[pts.length - 2], pts[pts.length - 1], 1.8, CRIMSON, 1, cl);
};
const bandEpstein: BandFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  R2(x, y, w, h, CREAM2, 1, cl);
  bandKicker(x, y + h, w, "5 · U.S. — LAW", "", NAVY);
  const vy = y + 2, vh = h - 15;
  // small capitol dome at the left edge
  const dx = x + 16, db = vy + 1;
  const dome: Pts = [];
  for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI; dome.push(dx + Math.cos(a) * 11, db + 5 + Math.sin(a) * (vh - 6)); }
  dome.push(dx + 11, db, dx - 11, db);
  POLYF(dome, NAVY, 1, cl);
  R2(dx - 13, db - 1.5, 26, 2.4, NAVY, 1, cl);
  R2(dx - 0.8, db + vh - 0.5, 1.6, 3.4, NAVY, 1, cl);
  drawSerif("419-4", x + w * 0.30, vy + vh - 16, 22, NAVY);
  drawSans("HOUSE", x + w * 0.30 + serifWidth("419-4", 22) + 7, vy + 2.5, 10.5, INK, 1.3, 0.4);
};
const bandIndia: BandFn = (x, y, w, h) => {
  const cl: Clip = { x0: x, y0: y, x1: x + w, y1: y + h };
  R2(x, y, w, h, CREAM2, 1, cl);
  bandKicker(x, y + h, w, "6 · INDIA — POLITICS", "", CRIMSON);
  const rows: Array<[string, number, RGB, number]> = [["FOR", 363, TEAL, 0], ["AGAINST", 166, CRIMSON, 1]];
  const barX = x + 52, barMax = w - 52 - 34;
  const vh = h - 15, rowH = vh / 2;
  for (const [label, val, col, r] of rows) {
    const ry = y + 2 + vh - r * rowH - rowH + 2.2;
    drawSans(label, x + 7, ry, 10.5, INK, 1.3);
    R2(barX, ry + 0.8, barMax * (val / 363), 4.2, col, 1, cl);
    drawSerif(String(val), barX + barMax * (val / 363) + 4, ry + 0.4, 12, INK);
  }
  drawSans("850 SEATS", x + w - 7 - sansWidth("850 SEATS", 10.5, 0.3), y + 4.5, 10.5, INK, 1.3, 0.3);
};

// --- Tiles ---------------------------------------------------------------------
interface Story {
  n: number; kicker: string; accent: RGB; headline: string; detail: string;
  source: string; chip: string; scene?: SceneFn; band?: BandFn;
}
function sourceRow(st: Story, x0: number, x1: number, yBot: number, pad: number): void {
  drawSans("SOURCE: " + st.source, x0 + pad, yBot + 4, 10.5, INK, 1.15);
  chip(x1 - pad, yBot + 4, st.chip, chipColor(st.chip));
}
function heroTile(st: Story, x0: number, yBot: number, x1: number, yTop: number): void {
  const pad = 9, iw = x1 - x0 - pad * 2;
  const dLines = wrapText(st.detail, iw, 12.5, measureSans);
  const dH = dLines.length * 15;
  let fit = fitText(st.headline, iw, 27, 25, 3, measureSerif);
  let hH = fit.lines.length * fit.size * 1.15;
  let sceneH = (yTop - yBot) - (13 + dH + hH + 14 + 9);
  while (sceneH < 26 && fit.size > 25) {
    fit = fitText(st.headline, iw, fit.size - 0.5, 25, 3, measureSerif);
    hH = fit.lines.length * fit.size * 1.15;
    sceneH = (yTop - yBot) - (13 + dH + hH + 14 + 9);
  }
  if (st.scene) st.scene(x0, yTop - sceneH, x1 - x0, sceneH);
  let top = yTop - sceneH;
  drawSans(st.kicker, x0 + pad, top - 11, 10.5, st.accent, 1.3, 0.3);
  top -= 15;
  let base = top - fit.size * 0.78;
  for (const ln of fit.lines) { drawSerif(ln, x0 + pad, base, fit.size, INK); base -= fit.size * 1.15; }
  top = base + fit.size * 1.15 - fit.size * 0.30;
  base = top - 10;
  for (const ln of dLines) { drawSans(ln, x0 + pad, base, 12.5, INK); base -= 15; }
  sourceRow(st, x0, x1, yBot, pad);
}
function gridTile(st: Story, x0: number, yBot: number, x1: number, yTop: number): void {
  const pad = 7, iw = x1 - x0 - pad * 2;
  const dLines = wrapText(st.detail, iw, 12.5, measureSans);
  const dH = dLines.length * 14;
  const fit = fitText(st.headline, iw, 16.5, 15, 2, measureSerif);
  const hH = fit.lines.length * fit.size * 1.1;
  const bandH = (yTop - yBot) - (12 + dH + hH + 5);
  if (st.band) st.band(x0, yTop - bandH, x1 - x0, bandH);
  else if (st.scene) {
    st.scene(x0, yTop - bandH, x1 - x0, bandH);
    R2(x0, yTop - bandH, x1 - x0, 11.5, PAPER, 0.88);
    drawSans(st.kicker, x0 + pad, yTop - bandH + 3, 10.5, st.accent, 1.3, 0.3);
  }
  let top = yTop - bandH;
  let base = top - fit.size * 0.78 - 2;
  for (const ln of fit.lines) { drawSerif(ln, x0 + pad, base, fit.size, INK); base -= fit.size * 1.1; }
  top = base + fit.size * 1.1 - fit.size * 0.30;
  base = top - 9.5;
  for (const ln of dLines) { drawSans(ln, x0 + pad, base, 12.5, INK); base -= 14; }
  sourceRow(st, x0, x1, yBot, pad);
}

// --- Story data ------------------------------------------------------------------
const HEROES: Story[] = [
  { n: 1, kicker: "1 · EAST ASIA · CHINA — DIPLOMACY", accent: CRIMSON, headline: "Kim ends his Beijing visit, heads home", detail: "First state visit since 1982; Xi pledges closer ties.", source: "KCNA via Reuters", chip: "REPORTED", scene: sceneTrain },
  { n: 2, kicker: "2 · MIDDLE EAST · LEBANON — WAR", accent: NAVY, headline: "UN: Israel war crimes in Lebanon", detail: "UN report finds reasonable grounds; Hezbollah attacks also war crimes.", source: "UN", chip: "OFFICIAL", scene: sceneUN },
  { n: 3, kicker: "3 · EUROPE · UKRAINE — WAR", accent: SLATE, headline: "Kyiv hit again: 8 dead, embassies damaged", detail: "Drones hit the German embassy and opera area.", source: "Reuters", chip: "CONFIRMED", scene: sceneKyiv },
];
const GRID: Story[] = [
  { n: 4, kicker: "", accent: TEAL, headline: "LNG tanker hit; oil near $96", detail: "Tanker hit Wednesday; two more struck mines.", source: "UKMTO", chip: "REPORTED", band: bandHormuz },
  { n: 5, kicker: "", accent: NAVY, headline: "Epstein files bill goes to Trump's desk", detail: "Senate unanimous; House voted 419-4.", source: "AP", chip: "CONFIRMED", band: bandEpstein },
  { n: 6, kicker: "", accent: CRIMSON, headline: "India delimitation bills pass 363-166", detail: "Toward 850 seats; women's quota advances.", source: "The Hindu", chip: "CONFIRMED", band: bandIndia },
  { n: 7, kicker: "7 · IRAN — WAR", accent: SLATE, headline: "Iran used Starlink in attacks on US forces", detail: "Tehran used SpaceX satellites in strikes.", source: "Washington Post", chip: "REPORTED", scene: sceneSat },
  { n: 8, kicker: "8 · ESTONIA — BORDER", accent: TEAL, headline: "Estonia shuts its Russia border indefinitely", detail: "All crossings shut over sabotage plots.", source: "AP", chip: "CONFIRMED", scene: sceneFence },
  { n: 9, kicker: "9 · MAURITANIA — SEA", accent: OCHRE, headline: "Mauritania boat toll put at 224", detail: "171 of 395 aboard survived, officials say.", source: "BBC", chip: "REPORTED", scene: sceneBoat },
  { n: 10, kicker: "10 · MYANMAR — CRASH", accent: CRIMSON, headline: "Myanmar bus crash kills at least 24", detail: "Students and staff among the dead.", source: "AP", chip: "CONFIRMED", scene: sceneBus },
  { n: 11, kicker: "11 · U.S. — WEATHER", accent: NAVY, headline: "Storm threatens Southern California", detail: "Heavy rain and dangerous flooding feared.", source: "NWS", chip: "CONFIRMED", scene: sceneRain },
  { n: 12, kicker: "12 · GAZA — WAR", accent: CRIMSON, headline: "Two MSF staff killed in Gaza clinic strike", detail: "Israel strike hits clinic; MSF condemns.", source: "MSF", chip: "CONFIRMED", scene: sceneAmbulance },
  { n: 13, kicker: "13 · WEST BANK — VIOLENCE", accent: SLATE, headline: "Settlers set fire to two West Bank churches", detail: "Extremist attack; condemnation follows.", source: "AP", chip: "REPORTED", scene: sceneChurch },
];
const ALSO: Array<[number, string, string, string, RGB]> = [
  [14, "Kharkiv strike", "Bus station hit kills 6", "AP", SLATE],
  [15, "Shadow fleet", "EU boards ship in Arabia", "BBC", NAVY],
  [16, "Hormuz mines", "MT Glasgow hit; 2 safe", "ANI", NAVY],
  [17, "Bougainville", "PNG rejects independence", "AP", TEAL],
  [18, "DR Congo cobalt", "Exports halted", "Reuters", OCHRE],
  [19, "ISS harvest", "NASA grows strawberries", "NASA", NAVY],
  [20, "Dire-wolf pups", "Baer, Ghost join pack", "Colossal", TEAL],
  [21, "Jose Chameleone", "Singer dead at 47", "BBC", OCHRE],
  [22, "India-NZ Test", "Series ends in a draw", "ESPN", CRIMSON],
  [23, "South Africa", "Beat Bangladesh by 6 wkts", "ESPN", OCHRE],
  [24, "England T20I", "Beat Australia 3-2", "BBC", SLATE],
  [25, "Indian women boxers", "4 reach WC finals", "TOI", CRIMSON],
  [26, "Rupee slide", "Near two-week low", "Reuters", CRIMSON],
  [27, "RBI decision", "Policy in focus", "Reuters", CRIMSON],
  [28, "Gold watch", "Eyes on Fed meeting", "Reuters", TEAL],
  [29, "UK Parliament", "Bans smart glasses", "BBC", SLATE],
  [30, "Australia GDP", "Slows to 1.9%", "The West", TEAL],
  [31, "Nidal Hasan", "Judge halts execution", "AP", TEAL],
  [32, "Falklands oil", "Argentina bid rejected", "Reuters", TEAL],
  [33, "Kim on China ties", "First strategic task", "KCNA", CRIMSON],
  [34, "Rubio warning", "Russia's war may spread", "AP", TEAL],
  [35, "NATO aid", "Ukraine totals €67bn", "NATO", SLATE],
  [36, "Arrow-4 tests", "Missile defence passes", "Israel", NAVY],
  [37, "Gazprom halt", "Gas to Europe stopped", "Reuters", SLATE],
  [38, "FAA finding", "Seeks $10.1bn for air chaos", "FAA", TEAL],
  [39, "Tusk accusation", "Pegasus wiretap claim", "AP", SLATE],
  [40, "De Beers", "African nations seek stake", "Reuters", OCHRE],
  [41, "Russia goal", "Aims back by decade's end", "TASS", SLATE],
  [42, "Punjab polls", "AAP MLAs quit, join BJP", "TOI", CRIMSON],
  [43, "Cape Town bodies", "122 found, police probe", "BBC", OCHRE],
  [44, "Haiti hospital", "Triumph over gangs", "AP", TEAL],
];
// Dot-grid world map: land spans [firstCol, lastCol] per row (row 0 = lat ~82N,
// 5 degrees per cell, 72 cols from -180).
const MAP_SPANS: number[][][] = [
  [[9, 15], [27, 34], [38, 39], [46, 48], [52, 55], [58, 62]],
  [[8, 17], [26, 34], [42, 66]],
  [[2, 8], [9, 20], [27, 33], [40, 68]],
  [[2, 7], [9, 21], [29, 32], [37, 40], [41, 68]],
  [[3, 8], [10, 22], [30, 31], [33, 33], [37, 39], [40, 67]],
  [[10, 23], [36, 41], [42, 66]],
  [[11, 23], [35, 42], [43, 64]],
  [[11, 23], [35, 43], [46, 48], [49, 63]],
  [[11, 23], [35, 40], [41, 44], [46, 55], [56, 62], [63, 65]],
  [[11, 22], [34, 42], [43, 47], [49, 53], [54, 62], [63, 64]],
  [[11, 20], [33, 44], [49, 53], [55, 61]],
  [[12, 17], [33, 45], [50, 53], [55, 58]],
  [[12, 16], [34, 44], [50, 52], [55, 58], [60, 61]],
  [[13, 15], [34, 45], [50, 51], [55, 57]],
  [[20, 24], [35, 45], [56, 58], [59, 63]],
  [[20, 25], [36, 44], [58, 65]],
  [[20, 26], [37, 43], [59, 66]],
  [[21, 27], [37, 43], [62, 68]],
  [[21, 27], [38, 43], [60, 65]],
  [[22, 27], [38, 43], [58, 66]],
  [[22, 27], [39, 43], [58, 66]],
  [[23, 27], [39, 42], [59, 65]],
  [[23, 26], [40, 42], [60, 64]],
  [[23, 25], [40, 41], [61, 64], [69, 70]],
  [[23, 25], [69, 70]],
  [[23, 24], [68, 69]],
  [[23, 24]],
  [[23, 24]],
  [[23, 23]],
  [],
];
const PINS: Array<[number, number, number, number, number]> = [
  [1, 39.9, 116.4, 10, -2], [2, 33.9, 35.5, -13, 9], [3, 50.4, 30.5, 10, 2],
  [4, 26.6, 56.3, 13, -9], [5, 38.9, -77.0, 0, 4], [6, 28.6, 77.2, 8, 6],
  [7, 35.7, 51.4, 13, 9], [8, 59.4, 24.7, -13, 9], [9, 20.5, -12.5, -6, 2],
  [10, 19.0, 96.1, 9, -3], [11, 34.5, -117.5, -4, 6], [12, 31.5, 34.5, -12, -10],
  [13, 31.95, 35.2, 6, -16],
];
const DOTS: Array<[number, number, number, number]> = [
  [49.9, 36.2, 0, 0], [14, 62, 0, 0], [26.6, 56.3, -5, -4], [-6.3, 155.1, 0, 0],
  [-2.5, 23, 0, 0], [28, -150, 0, 0], [32.8, -96.8, 0, 0], [1.4, 32.4, 0, 0],
  [21, 78, 0, 0], [-29, 25, 0, 0], [52.5, -1.5, 0, 0], [28.5, 77, -3, 4],
  [19.1, 72.9, -3, 0], [19.1, 72.9, 4, -3], [40.7, -74, 3, 3], [51.5, -0.1, -3, 3],
  [-35.3, 149.1, 0, 0], [31.1, -97.8, -3, -3], [-51.7, -57.8, 0, 0], [39.9, 116.4, -5, -5],
  [38.9, -77, 4, -4], [50.8, 4.4, 0, 0], [31, 34.9, -4, 3], [55.8, 37.6, 0, 0],
  [38.9, -77, -4, 5], [52.2, 21, 0, 0], [-22.3, 24.7, 0, 0], [55.8, 37.6, 4, 4],
  [31.2, 75.3, 3, 3], [-33.9, 18.4, 0, 0], [19, -72.3, 0, 0],
];
const MAPX = 664, MAPW = 332, MAPBOT = 196, MAPH = 154;
function lonToX(lon: number): number { return MAPX + (lon + 180) / 360 * MAPW; }
function latToY(lat: number): number { return MAPBOT + (lat + 58) / 140 * MAPH; }

function renderPage(): void {
  clearCanvas(PAPER);
  const L = 28, R = 996;
  // Masthead
  drawSerif("THE WORLD IN ONE DAY", L, 996, 16, CRIMSON, 1.2);
  const mRight = "44 STORIES · 10 REGIONS · 20 SOURCES";
  drawSans(mRight, R - sansWidth(mRight, 11, 0.4), 994, 11, INK, 1.25, 0.4);
  R2(L, 977, R - L, 3, INK);
  R2(L, 972.5, R - L, 1, INK);
  // Title (auto-fit; cap height stays >= 60px)
  const titleText = "Thursday 3 December 2026";
  let tSize = 88;
  while (serifWidth(titleText, tSize, -2) > R - L && tSize > 80) tSize -= 0.5;
  drawSerif(titleText, L, 902, tSize, INK, -2);
  // Lede
  const lede = "Kim heads home from Beijing, the UN charges war crimes in Lebanon, and Kyiv counts its dead again.";
  let lSize = 17;
  while (serifWidth(lede, lSize) > R - L && lSize > 14) lSize -= 0.5;
  drawSerif(lede, L, 864, lSize, INK);
  R2(L, 849, R - L, 1.2, INK);
  // Stats strip — measured cell layout, >= 8px between number and label
  const cells: Array<[string, string]> = [["44", "STORIES"], ["10", "REGIONS"], ["20", "SOURCES"],
    ["363-166", "INDIA VOTE"], ["419-4", "HOUSE VOTE"], ["$96", "BRENT"], ["224", "BOAT TOLL"]];
  const cellW = cells.map(([n, s]) => serifWidth(n, 16) + 8 + sansWidth(s, 10.5, 0.5));
  const totalCells = cellW.reduce((a, b) => a + b, 0);
  const gap = ((R - L) - totalCells) / (cells.length - 1);
  let cx = L;
  cells.forEach(([n, s], i) => {
    drawSerif(n, cx, 826, 16, CRIMSON);
    drawSans(s, cx + serifWidth(n, 16) + 8, 824.5, 10.5, INK, 1.3, 0.5);
    cx += cellW[i];
    if (i < cells.length - 1) {
      R2(cx + gap / 2, 816, 0.9, 20, INK, 0.35);
      cx += gap;
    }
  });
  R2(L, 814, R - L, 1, INK);
  // Timeline — single line per slot: crimson label + ink text
  const slots: Array<[string, string]> = [["OVERNIGHT", "Kim ends visit"], ["MORNING", "UN war crimes"],
    ["MIDDAY", "Kyiv hit, 8 dead"], ["AFTERNOON", "Bill to Trump"], ["EVENING", "Estonia shut"], ["TONIGHT", "Gukesh Game 8"]];
  slots.forEach(([lab, txt], i) => {
    const sx = L + i * ((R - L) / 6);
    drawSans(lab, sx, 800, 10.5, CRIMSON, 1.3, 0.3);
    drawSans(txt, sx + sansWidth(lab, 10.5, 0.3) + 5, 800.5, 11.5, INK, 1.05);
  });
  R2(L, 782, R - L, 1.6, INK);
  // Heroes
  const heroX: Array<[number, number]> = [[28, 412], [424, 692], [704, 996]];
  HEROES.forEach((st, i) => heroTile(st, heroX[i][0], 626, heroX[i][1], 776));
  R2(418, 632, 0.8, 138, INK, 0.3); R2(698, 632, 0.8, 138, INK, 0.3);
  R2(L, 620, R - L, 1.6, INK);
  // Grid
  const colX = (i: number): number => 28 + i * 195.2;
  GRID.forEach((st, i) => {
    const col = i % 5, row = Math.floor(i / 5);
    const yBot = row === 0 ? 494 : 388;
    const yTop = row === 0 ? 614 : 488;
    gridTile(st, colX(col), yBot, colX(col) + 187.2, yTop);
  });
  for (let i = 1; i < 5; i++) R2(colX(i) - 4, 394, 0.8, 214, INK, 0.22);
  R2(L, 382, R - L, 1.6, INK);
  // Bottom section headers
  drawSerif("AND ALSO", L, 366, 15, INK);
  drawSans("— THE REST OF THE DAY", L + serifWidth("AND ALSO", 15) + 7, 364.5, 11, CRIMSON, 1.3, 0.3);
  drawSans("WHERE IT HAPPENED", MAPX, 364.5, 11, INK, 1.3, 0.5);
  R2(L, 356, R - L, 1.2, INK);
  // AND ALSO items
  ALSO.forEach(([n, lead, fact, src, col], idx) => {
    const colI = idx < 16 ? 0 : 1;
    const rowI = idx < 16 ? idx : idx - 16;
    const bx = colI === 0 ? 28 : 354;
    const base = 342 - rowI * 17;
    CIRC(bx + 3.5, base + 3.5, 3, col);
    const head = n + ". " + lead;
    drawSans(head, bx + 11, base, 12, INK, 1.35);
    drawSans(" — " + fact + " — " + src, bx + 11 + sansWidth(head, 12), base, 12, INK, 1);
  });
  // Map: land dots
  MAP_SPANS.forEach((spans, r) => {
    const latC = 82.5 - r * 5;
    for (const [c0, c1] of spans) for (let c = c0; c <= c1; c++) {
      CIRC(lonToX(-177.5 + c * 5), latToY(latC), 2.3, Hx("#B3A37E"), 0.9);
    }
  });
  for (const [lat, lon, dx, dy] of DOTS) CIRC(lonToX(lon) + dx, latToY(lat) + dy, 2.1, CRIMSON, 0.8);
  for (const [n, lat, lon, dx, dy] of PINS) {
    const px = lonToX(lon) + dx, py = latToY(lat) + dy;
    CIRC(px, py, 9.5, PAPER);
    CIRC(px, py, 8.2, CRIMSON);
    const t = String(n);
    drawSans(t, px - sansWidth(t, 10.5) / 2, py - 3.6, 10.5, WHITE, 1.45);
  }
  // Region table
  drawSans("STORIES BY REGION", MAPX, 182, 10.5, INK, 1.3, 0.5);
  const regions: Array<[string, string]> = [["E. ASIA", "2"], ["MIDDLE EAST", "8"], ["N. AMERICA", "7"],
    ["EUROPE", "9"], ["AFRICA", "6"], ["S. ASIA", "6"], ["S.E. ASIA", "1"], ["OCEANIA", "2"], ["S. AMERICA", "1"], ["WORLD", "2"]];
  regions.forEach(([name, num], i) => {
    const colI = i < 5 ? 0 : 1, rowI = i % 5;
    const bx = colI === 0 ? MAPX : MAPX + 172;
    const bw = colI === 0 ? 156 : 160;
    const base = 162 - rowI * 15;
    drawSans(name, bx, base, 11, INK, 1.1);
    drawSerif(num, bx + bw - serifWidth(num, 12), base - 0.5, 12, CRIMSON);
  });
  // DATE CHECK band
  R2(L, 26, R - L, 54, CREAM2);
  R2(L, 26, 4, 54, CRIMSON);
  drawSerif("DATE CHECK", 44, 58, 15, INK);
  drawSans("NOT 3 DECEMBER", 44, 42, 10.5, CRIMSON, 1.3, 0.4);
  const dc: Array<[string, string]> = [
    ["Alaska 7.5 quake — 29-30 Nov", "Mexico 6.8 quake — 30 Nov"],
    ["China space-weapon test — 1 Dec", "Kim arrives by train — 1 Dec"],
    ["Buffett died Tue — 1 Dec", "Caine died Tue — 1 Dec"],
    ["Gukesh Game 7 — 2 Dec", "Gaia DR4 — 2 Dec"],
  ];
  dc.forEach(([a, b], r) => {
    const base = 68 - r * 12.5;
    drawSans(a, 190, base, 11.5, INK);
    drawSans(b, 592, base, 11.5, INK);
  });
  // Footer
  const foot = "Every story happened, or was first reported, Thu 3 Dec 2026 · Sources named on each story · HOW SURE: OFFICIAL: authority's word · CONFIRMED: 2+ outlets · REPORTED: one outlet";
  drawSans(foot, L, 12, 10.5, INK, 1, sansWidth(foot, 10.5) > R - L ? -0.25 : 0);
}

function main(): void {
  renderPage();
  const rgb = downsample();
  fs.mkdirSync("/output", { recursive: true });
  const png = encodePNG(rgb, W, H);
  fs.writeFileSync("/output/entry.png", png);
  if (process.env.HALF) {
    const half = new Uint8Array(512 * 512 * 3);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const i = ((y * 2 + dy) * 1024 + x * 2 + dx) * 3;
        r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2];
      }
      const o = (y * 512 + x) * 3;
      half[o] = Math.round(r / 4); half[o + 1] = Math.round(g / 4); half[o + 2] = Math.round(b / 4);
    }
    fs.writeFileSync("/tmp/page512.png", encodePNG(half, 512, 512));
  }
  console.log("entry bytes:", png.length);
}
if (!process.env.STRIP && !process.env.STRIP2 && !process.env.STRIP3) { main(); }
