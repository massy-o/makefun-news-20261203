// THE WORLD IN ONE DAY — news-image-20261203 entry (v4)
// Zero-dependency Node program: draws a 1024x1024 newspaper front page
// summing up Thursday 3 December 2026, and writes it to /output/entry.png.
// Everything is drawn from data baked into this file: no clock, no
// randomness, no I/O besides the output file — two runs are byte-identical.
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

// ---------------------------------------------------------------- palette
type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const PAPER = hex("#F6F1E7");
const INK = hex("#16191D");
const CRIMSON = hex("#B5382A");
const NAVY = hex("#234B73");
const TEAL = hex("#2A6E66");
const OCHRE = hex("#C48829");
const PURPLE = hex("#5B5478");
const WHITE: RGB = [255, 255, 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const shade = (c: RGB, f: number): RGB => [
  Math.min(255, Math.round(c[0] * f)),
  Math.min(255, Math.round(c[1] * f)),
  Math.min(255, Math.round(c[2] * f)),
];

// ---------------------------------------------------------------- canvas
// The page is rasterised on a 4x supersampled buffer and box-downsampled,
// so quarter-step font scales land on whole device pixels and stay crisp.
// The downsampler is a plain average — no channel quantisation anywhere.
const SS = 4;
const W = 1024;
const H = 1024;
const BW = W * SS;
const BH = H * SS;
const buf = new Uint8ClampedArray(BW * BH * 3);
function fillAll(c: RGB) {
  for (let i = 0; i < BW * BH; i++) {
    buf[i * 3] = c[0];
    buf[i * 3 + 1] = c[1];
    buf[i * 3 + 2] = c[2];
  }
}
fillAll(PAPER);

// clip rectangle in device pixels
let clipX0 = 0;
let clipY0 = 0;
let clipX1 = BW;
let clipY1 = BH;
const clipStack: number[][] = [];
function pushClip(x: number, y: number, w: number, h: number) {
  clipStack.push([clipX0, clipY0, clipX1, clipY1]);
  clipX0 = Math.max(clipX0, Math.round(x * SS));
  clipY0 = Math.max(clipY0, Math.round(y * SS));
  clipX1 = Math.min(clipX1, Math.round((x + w) * SS));
  clipY1 = Math.min(clipY1, Math.round((y + h) * SS));
}
function popClip() {
  const s = clipStack.pop();
  if (s) [clipX0, clipY0, clipX1, clipY1] = s;
}

function setPx(dx: number, dy: number, c: RGB, a: number) {
  if (dx < clipX0 || dx >= clipX1 || dy < clipY0 || dy >= clipY1) return;
  if (dx < 0 || dy < 0 || dx >= BW || dy >= BH) return;
  const i = (dy * BW + dx) * 3;
  if (a >= 1) {
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
  } else if (a > 0) {
    buf[i] = Math.round(buf[i] + (c[0] - buf[i]) * a);
    buf[i + 1] = Math.round(buf[i + 1] + (c[1] - buf[i + 1]) * a);
    buf[i + 2] = Math.round(buf[i + 2] + (c[2] - buf[i + 2]) * a);
  }
}

// filled rect, page coordinates
function rect(x: number, y: number, w: number, h: number, c: RGB, a = 1) {
  const x0 = Math.round(x * SS);
  const y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS);
  const y1 = Math.round((y + h) * SS);
  for (let dy = y0; dy < y1; dy++)
    for (let dx = x0; dx < x1; dx++) setPx(dx, dy, c, a);
}
// vertical 2-stop linear gradient
function gradV(x: number, y: number, w: number, h: number, top: RGB, bot: RGB) {
  const y0 = Math.round(y * SS);
  const y1 = Math.round((y + h) * SS);
  const x0 = Math.round(x * SS);
  const x1 = Math.round((x + w) * SS);
  for (let dy = y0; dy < y1; dy++) {
    const t = y1 > y0 + 1 ? (dy - y0) / (y1 - y0 - 1) : 0;
    const c = mix(top, bot, t);
    for (let dx = x0; dx < x1; dx++) setPx(dx, dy, c, 1);
  }
}
// horizontal 2-stop linear gradient
function gradH(x: number, y: number, w: number, h: number, left: RGB, right: RGB) {
  const y0 = Math.round(y * SS);
  const y1 = Math.round((y + h) * SS);
  const x0 = Math.round(x * SS);
  const x1 = Math.round((x + w) * SS);
  for (let dy = y0; dy < y1; dy++)
    for (let dx = x0; dx < x1; dx++) {
      const t = x1 > x0 + 1 ? (dx - x0) / (x1 - x0 - 1) : 0;
      setPx(dx, dy, mix(left, right, t), 1);
    }
}
function circle(cx: number, cy: number, r: number, c: RGB, a = 1) {
  const dcx = cx * SS;
  const dcy = cy * SS;
  const dr = r * SS;
  const x0 = Math.floor(dcx - dr);
  const x1 = Math.ceil(dcx + dr);
  const y0 = Math.floor(dcy - dr);
  const y1 = Math.ceil(dcy + dr);
  for (let dy = y0; dy <= y1; dy++)
    for (let dx = x0; dx <= x1; dx++) {
      const ddx = dx - dcx;
      const ddy = dy - dcy;
      if (ddx * ddx + ddy * ddy <= dr * dr) setPx(dx, dy, c, a);
    }
}
function ring(cx: number, cy: number, r: number, wdt: number, c: RGB, a = 1) {
  const dcx = cx * SS;
  const dcy = cy * SS;
  const dr = r * SS;
  const dw = wdt * SS;
  const x0 = Math.floor(dcx - dr - dw);
  const x1 = Math.ceil(dcx + dr + dw);
  const y0 = Math.floor(dcy - dr - dw);
  const y1 = Math.ceil(dcy + dr + dw);
  for (let dy = y0; dy <= y1; dy++)
    for (let dx = x0; dx <= x1; dx++) {
      const d = Math.sqrt((dx - dcx) ** 2 + (dy - dcy) ** 2);
      if (Math.abs(d - dr) <= dw / 2) setPx(dx, dy, c, a);
    }
}
// thick line segment
function line(x1: number, y1: number, x2: number, y2: number, wdt: number, c: RGB, a = 1) {
  const ax = x1 * SS;
  const ay = y1 * SS;
  const bx = x2 * SS;
  const by = y2 * SS;
  const hw = (wdt * SS) / 2;
  const minx = Math.floor(Math.min(ax, bx) - hw - 1);
  const maxx = Math.ceil(Math.max(ax, bx) + hw + 1);
  const miny = Math.floor(Math.min(ay, by) - hw - 1);
  const maxy = Math.ceil(Math.max(ay, by) + hw + 1);
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy || 1;
  for (let dy = miny; dy <= maxy; dy++)
    for (let dx = minx; dx <= maxx; dx++) {
      let t = ((dx - ax) * vx + (dy - ay) * vy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + vx * t;
      const py = ay + vy * t;
      if ((dx - px) ** 2 + (dy - py) ** 2 <= hw * hw) setPx(dx, dy, c, a);
    }
}
// filled polygon, points in page coordinates
function poly(pts: number[][], c: RGB, a = 1) {
  let miny = Infinity;
  let maxy = -Infinity;
  for (const p of pts) {
    miny = Math.min(miny, p[1]);
    maxy = Math.max(maxy, p[1]);
  }
  const y0 = Math.round(miny * SS);
  const y1 = Math.round(maxy * SS);
  const dpts = pts.map((p) => [p[0] * SS, p[1] * SS]);
  for (let dy = y0; dy <= y1; dy++) {
    const xs: number[] = [];
    for (let i = 0; i < dpts.length; i++) {
      const [xa, ya] = dpts[i];
      const [xb, yb] = dpts[(i + 1) % dpts.length];
      if (ya === yb) continue;
      const lo = Math.min(ya, yb);
      const hi = Math.max(ya, yb);
      if (dy >= lo && dy < hi) xs.push(xa + ((dy - ya) / (yb - ya)) * (xb - xa));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let dx = Math.round(xs[i]); dx <= Math.round(xs[i + 1]); dx++)
        setPx(dx, dy, c, a);
  }
}
// 4-point star / spark
function star(cx: number, cy: number, r: number, c: RGB, a = 1) {
  const k = 0.22;
  poly(
    [
      [cx, cy - r],
      [cx + r * k, cy - r * k],
      [cx + r, cy],
      [cx + r * k, cy + r * k],
      [cx, cy + r],
      [cx - r * k, cy + r * k],
      [cx - r, cy],
      [cx - r * k, cy - r * k],
    ],
    c,
    a
  );
}

// ---------------------------------------------------------------- PNG out
const crcTable: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function downsampled(): Buffer {
  // plain 2x2 box average — full precision, no quantisation step
  const out = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let oy = 0; oy < SS; oy++)
        for (let ox = 0; ox < SS; ox++) {
          const i = ((y * SS + oy) * BW + (x * SS + ox)) * 3;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      const n = SS * SS;
      const o = (y * W + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  return out;
}
function encodePNG(rgb: Buffer, w: number, h: number): Buffer {
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  // per-row adaptive filter: try None/Sub/Up/Average/Paeth, keep the
  // lowest sum of absolute signed filtered bytes
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    let bestType = 0;
    let best: Buffer | null = null;
    let bestScore = Infinity;
    for (let ft = 0; ft <= 4; ft++) {
      const f = Buffer.alloc(stride);
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? row[i - 3] : 0;
        const b = prev[i];
        const cc = i >= 3 ? prev[i - 3] : 0;
        let v = row[i];
        if (ft === 1) v -= a;
        else if (ft === 2) v -= b;
        else if (ft === 3) v -= (a + b) >> 1;
        else if (ft === 4) {
          const p = a + b - cc;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - cc);
          v -= pa <= pb && pa <= pc ? a : pb <= pc ? b : cc;
        }
        v &= 0xff;
        f[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
        bestType = ft;
      }
    }
    raw[y * (stride + 1)] = bestType;
    best!.copy(raw, y * (stride + 1) + 1);
    row.copy(prev, 0);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function saveEntry() {
  const png = encodePNG(downsampled(), W, H);
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
  return png.length;
}

// ---------------------------------------------------------------- fonts
// Two code-defined proportional bitmap fonts, MIXED CASE. Glyph rows are
// strings of '#' (ink) and '.' (empty), joined by '/'. Short rows and
// missing rows are padded with empty space by the parser.
interface Font {
  gridRows: number;
  spaceW: number;
  glyphs: Map<string, { w: number; bits: boolean[][] }>;
}
function makeFont(data: Record<string, string>, gridRows: number, spaceW: number): Font {
  const glyphs = new Map<string, { w: number; bits: boolean[][] }>();
  for (const ch of Object.keys(data)) {
    const rows = data[ch].split("/");
    let w = 0;
    for (const r of rows) w = Math.max(w, r.length);
    const bits: boolean[][] = [];
    for (let y = 0; y < gridRows; y++) {
      const row: boolean[] = [];
      const s = rows[y] || "";
      for (let x = 0; x < w; x++) row.push(s[x] === "#");
      bits.push(row);
    }
    glyphs.set(ch, { w, bits });
  }
  return { gridRows, spaceW, glyphs };
}

// SERIF — 15-row grid: caps rows 1-11, x-height rows 5-11, descenders 12-14.
// Bold stems (2 units) so it reads as a sturdy book serif, not hairlines.
const SERIF = makeFont(
  {
    A: "/..#####../..##.##../..##.##../.##...##./.##...##./.#######./.##...##./.##...##./.##...##./.##...##./###...###///",
    B: "/#######../##....##./##....##./##...##../#######../##....##./##....##./##....##./##....##./##....##./#######..///",
    C: "/..######./.##....##/##......#/##......./##......./##......./##......./##......./##......#/.##....##/..######.///",
    D: "/######.../##...###./##....##./##....##./##....##./##....##./##....##./##....##./##....##./##...###./######...///",
    E: "/########/##....../##....../##....../#######./##....../##....../##....../##....../##....../########///",
    F: "/########/##....../##....../##....../#######./##....../##....../##....../##....../##....../##......///",
    G: "/..######./.##....##/##......#/##......./##......./##..#####/##....##./##....##./##....##./.##...##./..######.///",
    H: "/##.....##/##.....##/##.....##/##.....##/#########/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##///",
    I: "/#####/.##../.##../.##../.##../.##../.##../.##../.##../.##../#####///",
    J: "/#######/.....##/.....##/.....##/.....##/.....##/.....##/.....##/##...##/##...##/.#####.///",
    K: "/##....##./##...##../##..##.../##.##..../####...../##.##..../##..##.../##...##../##...##../##....##./##....##.///",
    L: "/##....../##....../##....../##....../##....../##....../##....../##....../##....../##....../########///",
    M: "/##.......##/###.....###/####...####/##.##.##.##/##..###..##/##...#...##/##.......##/##.......##/##.......##/##.......##/##.......##///",
    N: "/##....##./###...##./####..##./##.##.##./##..####./##...###./##....##./##....##./##....##./##....##./##....##.///",
    O: "/..#####../.##...##./##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/.##...##./..#####..///",
    P: "/#######../##....##./##....##./##....##./#######../##......./##......./##......./##......./##......./##.......///",
    Q: "/..#####../.##...##./##.....##/##.....##/##.....##/##.....##/##.....##/##..##.##/##...####/.##...##./..######.///",
    R: "/#######../##....##./##....##./##....##./#######../##..##.../##...##../##...##../##....##./##....##./##....##.///",
    S: "/..######/.##....#/##....../##....../.######./......##/......##/......##/#....##./##...##./.######.///",
    T: "/#########/....##.../....##.../....##.../....##.../....##.../....##.../....##.../....##.../....##.../....##...///",
    U: "/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/##.....##/.##...##./..#####..///",
    V: "/##.....##/##.....##/.##...##./.##...##./..##.##../..##.##../...###.../...###.../...##..../...##..../...##....///",
    W: "/##.......##/##.......##/##.......##/##.......##/##...#...##/##..###..##/##..###..##/.##.###.##./.##.###.##./.###...###./..##...##..///",
    X: "/##.....##/.##...##./..##.##../...###.../...###.../..##.##../..##.##../.##...##./.##...##./##.....##/##.....##///",
    Y: "/##.....##/##.....##/.##...##./.##...##./..##.##../...###.../...##..../...##..../...##..../...##..../...##....///",
    Z: "/########/......##/.....##./....##../...##.../..##..../..##..../.##...../.##...../##....../########///",
    a: "/////..####./.##..##/.....##/.######/##...##/##...##/.######///",
    b: "/##...../##...../##...../##...../##.###./##...##/##...##/##...##/##...##/##...##/##.###.///",
    c: "/////.#####./##...##/##...../##...../##...../##...##/.#####.///",
    d: "/.....##/.....##/.....##/.....##/.###.##/##...##/##...##/##...##/##...##/##...##/.###.##///",
    e: "/////.#####./##...##/#######/##...../##...../##...##/.#####.///",
    f: "/..###../.##..../.##..../.##..../.#####./.##..../.##..../.##..../.##..../.##..../.##....///",
    g: "/////.###.##/##...##/##...##/##...##/##...##/.###.##/.....##/.....##/##..##./.####..",
    h: "/##...../##...../##...../##...../##.###./##...##/##...##/##...##/##...##/##...##/##...##///",
    i: "//.##/.##////##./##./##./##./##./##./##./##.///",
    j: "//.##./.##.////..##/..##/..##/..##/..##/..##/..##/.##./##..",
    k: "/##...../##...../##...../##...../##..##./##..##./##.##../####.../##.##../##..##./##..##.///",
    l: "/##./##./##./##./##./##./##./##./##./##./###///",
    m: "/////##.#######./##.##.##.##/##.##.##.##/##.##.##.##/##.##.##.##/##.##.##.##/##.##.##.##///",
    n: "/////##.###./##...##/##...##/##...##/##...##/##...##/##...##///",
    o: "/////.#####./##...##/##...##/##...##/##...##/##...##/.#####.///",
    p: "/////##.###./##...##/##...##/##...##/##...##/##.###./##...../##...../##...../##.....",
    q: "/////.###.##/##...##/##...##/##...##/##...##/.###.##/.....##/.....##/.....##/.....##",
    r: "/////##.###/##.##./##..../##..../##..../##..../##....///",
    s: "/////.#####/##..../##..../.#####/....##/....##/#####.///",
    t: "//.##../.##../.##../#####/.##../.##../.##../.##../.##../.##../..###///",
    u: "/////##...##/##...##/##...##/##...##/##...##/##...##/.######///",
    v: "/////##...##/##...##/##...##/.##.##./.##.##./..###../...##..///",
    w: "/////##.....##/##.....##/##.....##/##.###.##/##.###.##/.###.###./..#...#..///",
    x: "/////##...##/.##.##./..###../..###../.##.##./.##.##./##...##///",
    y: "/////##...##/##...##/##...##/.##.##./..###../...##../...##../...##../..##.../.##....",
    z: "/////######/....##/...##./..##../..##../.##.../######///",
    "0": "/.######./##....##/##....##/##....##/##....##/##....##/##....##/##....##/##....##/##....##/.######.///",
    "1": "/..##../.###../####../..##../..##../..##../..##../..##../..##../..##../######///",
    "2": "/.######./##....##/......##/.....##./....##../...##.../..##..../..##..../.##...../##....../########///",
    "3": "/.######./##....##/......##/...####./......##/......##/......##/......##/##....##/##....##/.######.///",
    "4": "/....##../....##../...###../...###../..#.##../..#.##../.##.##../########/....##../....##../....##..///",
    "5": "/########/##....../##....../##....../#######./......##/......##/......##/......##/##....##/.######.///",
    "6": "/...####./..##..../.##...../##....../##....../#######./##....##/##....##/##....##/##....##/.######.///",
    "7": "/########/......##/......##/.....##./....##../....##../...##.../...##.../...##.../..##..../..##....///",
    "8": "/.######./##....##/##....##/##....##/.######./##....##/##....##/##....##/##....##/##....##/.######.///",
    "9": "/.######./##....##/##....##/##....##/##....##/.#######/......##/.....##./....##../...##.../..##....///",
    ".": "//////////##./##.///",
    ",": "//////////##./##./.#./##.//",
    "'": "/##./##./.#.///////////",
    '"': "/##.##./##.##./.#..#.///////////",
    ":": "/////##./##.////##./##.///",
    ";": "/////##./##.////##./##./.#./##.//",
    "!": "/##./##./##./##./##./##./##./##.///##./##.///",
    "?": "/.######./##....##/......##/.....##./....##../....##../....##..////...##.../...##...///",
    "%": "/.##......./##.##....../##.##...##./.##.....#../.......#.../......#..##/.....#.#.#/....#..#.#/...#...###/.......###///",
    $: "/...##.../..#####./.####..#/##.##.../##.##.../.######./...##.##/...##.##/...##.##/#..#####/##.###../.######./...##...//",
    "€": "/..######/.##...../##....../#######./##....../#######./##....../##....../##....../.##...../..######///",
    "£": "/...####./..##..##/..##..../..##..../.#######/..##..../..##..../..##..../..##..../.##...../########///",
    "+": "////..##.../..##.../#######/#######/..##.../..##...//////",
    "-": "///////######/######//////",
    "—": "///////###########/###########//////",
    "/": "/.....#/....##/....##/...##./...##./...##./..##../..##../..##../.##.../##....///",
    "(": "/...##/..##./.##../.#.../.#.../.#.../.#.../.#.../.#.../.##../..##.///",
    ")": "/##.../.##../..##./...#./...#./...#./...#./...#./...#./..##./.##..///",
    "&": "/..####.../.##..##../..###..../.##....../.##.##.../.#####.../##....##./##....##./##....##./##..#.##./.###..###///",
    "·": "///////##./##.//////",
    "°": "/.###./##.##/##.##/##.##/.###.//////////",
    "×": "/////##..##/.####./..##../.####./##..##//////",
    "=": "/////#######/#######///#######/#######///",
  },
  15,
  4
);

// SANS — 11-row grid: caps rows 0-7, x-height rows 2-7, descenders 8-10.
// Clean uniform strokes; bold is done by the engine as a double strike.
const SANS = makeFont(
  {
    A: ".####./##..##/##..##/######/##..##/##..##/##..##/##..##//",
    B: "#####./##..##/##..##/#####./##..##/##..##/##..##/#####.//",
    C: ".####./##..##/##..../##..../##..../##..../##..##/.####.//",
    D: "####../##.##./##..##/##..##/##..##/##..##/##.##./####..//",
    E: "#####/##.../##.../####./##.../##.../##.../#####//",
    F: "#####/##.../##.../####./##.../##.../##.../##...//",
    G: ".####./##..##/##..../##.###/##..##/##..##/##..##/.####.//",
    H: "##..##/##..##/##..##/######/##..##/##..##/##..##/##..##//",
    I: "###/.#./.#./.#./.#./.#./.#./###//",
    J: "#####/...##/...##/...##/...##/...##/##.##/.###.//",
    K: "##..##/##.##./####../###.../####../##.##./##.##./##..##//",
    L: "##.../##.../##.../##.../##.../##.../##.../#####//",
    M: "##...##/###.###/##.#.##/##.#.##/##...##/##...##/##...##/##...##//",
    N: "##..##/###.##/##.###/##..##/##..##/##..##/##..##/##..##//",
    O: ".####./##..##/##..##/##..##/##..##/##..##/##..##/.####.//",
    P: "#####./##..##/##..##/#####./##..../##..../##..../##....//",
    Q: ".####./##..##/##..##/##..##/##..##/##.#.#/##..##/.###.#//",
    R: "#####./##..##/##..##/#####./##.##./##.##./##..##/##..##//",
    S: ".####/##.../##.../.###./...##/...##/...##/####.//",
    T: "######/..##../..##../..##../..##../..##../..##../..##..//",
    U: "##..##/##..##/##..##/##..##/##..##/##..##/##..##/.####.//",
    V: "##..##/##..##/##..##/##..##/.##.##/.##.##/..##../..##..//",
    W: "##...##/##...##/##...##/##.#.##/##.#.##/##.#.##/###.###/.#...#.//",
    X: "##..##/.####./..##../..##../..##../.####./##..##/##..##//",
    Y: "##..##/##..##/.####./..##../..##../..##../..##../..##..//",
    Z: "#####/...##/..##./..##./.##../.##../##.../#####//",
    a: "//.###./....#/####./##..#/##..#/##..#/.####//",
    b: "#..../#..../#.##./##..#/##..#/##..#/##..#/#.##.//",
    c: "//.###./##..#/##.../##.../##.../##..#/.###.//",
    d: "....#/....#/.##.#/##..#/##..#/##..#/##..#/.##.#//",
    e: "//.###./##..#/#####/##.../##.../##..#/.###.//",
    f: ".###/.#../####/.#../.#../.#../.#../.#..//",
    g: "//.##.#/##..#/##..#/##..#/##..#/.####/....#/##..#/.###.",
    h: "#..../#..../#.##./##..#/##..#/##..#/##..#/##..#//",
    i: "##//##/##/##/##/##/##//",
    j: ".##///..#/..#/..#/..#/..#/..#/.#./##.",
    k: "#..../#..../#..##/#.##./###../#.##./#..##/#..##//",
    l: "#./#./#./#./#./#./#./#.//",
    m: "//##.##.##/##.##.##/##.##.##/##.##.##/##.##.##/##.##.##//",
    n: "//#.##./##..#/##..#/##..#/##..#/##..#//",
    o: "//.###./##..#/##..#/##..#/##..#/.###.//",
    p: "//#.##./##..#/##..#/##..#/##..#/#.##./#..../#..../#....",
    q: "//.##.#/##..#/##..#/##..#/##..#/.##.#/....#/....#/....#",
    r: "//#.##/##../#..../#..../#..../#...//",
    s: "//.###/##../.##./...#/##../.###.//",
    t: ".#../.#../####/.#../.#../.#../.#../.##.//",
    u: "//##..#/##..#/##..#/##..#/##..#/.##.#//",
    v: "//##..#/##..#/##..#/##..#/.###./..#..//",
    w: "//##...##/##...##/##.#.##/##.#.##/##.#.##/.#...#.//",
    x: "//##.##/.###./..#../..#../.###./##.##//",
    y: "//##..#/##..#/##..#/##..#/.####/....#/....#/..#../.##..",
    z: "//####/...#/..#./.#../##../####//",
    "0": ".###./##.##/##.##/##.##/##.##/##.##/##.##/.###.//",
    "1": ".##./###./..#./..#./..#./..#./..#./.###//",
    "2": ".###./##..#/....#/..##./..#../.#.../##.../#####//",
    "3": ".###./##..#/....#/..##./....#/....#/##..#/.###.//",
    "4": "...#./..##./..##./.#.#./#..#./#####/...#./...#.//",
    "5": "#####/##.../##.../####./....#/....#/##..#/.###.//",
    "6": "..##./.#.../##.../####./##..#/##..#/##..#/.###.//",
    "7": "#####/....#/....#/..##./..#../..#../..#../..#..//",
    "8": ".###./##..#/##..#/.###./##..#/##..#/##..#/.###.//",
    "9": ".###./##..#/##..#/##..#/.####/....#/..##./.##..//",
    ".": "//////##/##/",
    ",": "//////##/##/.#/##",
    "'": "##/##/#.//////",
    '"': "##.##/##.##/#...#//////",
    ":": "//##/##////##/##/",
    ";": "//##/##////##/##/.#/##",
    "!": "##/##/##/##/##//##/##/",
    "?": ".###./##..#/....#/..##./..#../..#..//.##./",
    "%": "###....../#.#....#./###...#../.....#.../....#..../....#.###/...#..#.#/..#...###//",
    $: "..##../.#####/##.##./##.##./.#####/..##.#/..##.#/.#####/..##..//",
    "€": ".####/##.../#####/##.../#####/##.../##.../.####//",
    "£": "..###/.##../.##../#####/.##../.##../##.../#####//",
    "+": "//..#../..#../#####/..#../..#..////",
    "-": "////####/////",
    "—": "////#########/////",
    "/": "...#/..##/..##/..#./..#./.#../.#../#...//",
    "(": "..##/.##./.#../#.../#.../#.../.##./..##//",
    ")": "##../.##./..#./...#/..##/..##/.##./##..//",
    "&": ".###../##.##./##.##./.###../.##.#./##..##/##..##/.###.#//",
    "·": "////##/##////",
    "°": ".##./#..#/#..#/.##./////",
    "×": "///#..#/.##./.##./#..#////",
    "=": "///#####/#####//#####/#####///",
  },
  11,
  3
);

// ------------------------------------------------------------- text engine
const SUBS: Record<string, string> = {
  "’": "'",
  "‘": "'",
  "“": '"',
  "”": '"',
  "–": "-",
  "−": "-",
};
function norm(text: string): string {
  let out = "";
  for (const ch of text) out += SUBS[ch] ?? ch;
  return out;
}
interface DrawOpts {
  bold?: boolean;
  tracking?: number; // extra page px between glyphs
  align?: "left" | "center" | "right";
  width?: number; // box width for center/right alignment
}
function glyphOf(font: Font, ch: string) {
  return font.glyphs.get(ch) ?? font.glyphs.get("?");
}
function charAdvance(font: Font, ch: string, scale: number, tracking: number): number {
  if (ch === " ") return font.spaceW * scale + tracking;
  const g = glyphOf(font, ch);
  return (g ? g.w + 1 : 4) * scale + tracking;
}
function textWidth(font: Font, text: string, scale: number, tracking = 0): number {
  const t = norm(text);
  let w = 0;
  for (const ch of t) w += charAdvance(font, ch, scale, tracking);
  return w > 0 ? w - tracking : 0;
}
function drawGlyph(font: Font, ch: string, x: number, y: number, scale: number, c: RGB, boldOff: number) {
  const g = glyphOf(font, ch);
  if (!g) return;
  for (let gy = 0; gy < font.gridRows; gy++)
    for (let gx = 0; gx < g.w; gx++)
      if (g.bits[gy][gx]) {
        rect(x + gx * scale, y + gy * scale, scale, scale, c);
        if (boldOff > 0) rect(x + gx * scale + boldOff, y + gy * scale, scale, scale, c);
      }
}
// draws one line; returns its width in page px. (x,y) = top-left of grid.
function drawText(font: Font, x: number, y: number, text: string, scale: number, c: RGB, opts: DrawOpts = {}): number {
  const t = norm(text);
  const tracking = opts.tracking ?? 0;
  const w = textWidth(font, t, scale, tracking);
  let cx = x;
  if (opts.align === "center" && opts.width !== undefined) cx = x + (opts.width - w) / 2;
  if (opts.align === "right" && opts.width !== undefined) cx = x + opts.width - w;
  const boldOff = opts.bold ? Math.max(0.25, scale * 0.25) : 0;
  for (const ch of t) {
    if (ch !== " ") drawGlyph(font, ch, cx, y, scale, c, boldOff);
    cx += charAdvance(font, ch, scale, tracking);
  }
  return w;
}
function wrapText(font: Font, text: string, scale: number, maxW: number, tracking = 0): string[] {
  const words = norm(text).split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (textWidth(font, trial, scale, tracking) <= maxW || !cur) cur = trial;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}
// draws wrapped text, returns total height used
function drawWrapped(
  font: Font,
  x: number,
  y: number,
  text: string,
  scale: number,
  c: RGB,
  maxW: number,
  pitch: number,
  opts: DrawOpts = {}
): number {
  const lines = wrapText(font, text, scale, maxW, opts.tracking ?? 0);
  lines.forEach((ln, i) => drawText(font, x, y + i * pitch, ln, scale, c, opts));
  return lines.length * pitch;
}
// shrink-to-fit single line: largest half-step scale <= start that fits
function fitScale(font: Font, text: string, start: number, maxW: number, tracking = 0): number {
  let s = start;
  while (s > 0.5 && textWidth(font, text, s, tracking) > maxW) s -= 0.5;
  return s;
}

// ------------------------------------------------------------- story data
const REGION_COLORS: Record<string, RGB> = {
  "E. ASIA": CRIMSON,
  "MIDDLE EAST": hex("#9A6B1E"),
  EUROPE: NAVY,
  AFRICA: hex("#4E6B2A"),
  "N. AMERICA": PURPLE,
  "S. ASIA": hex("#96503A"),
  "S.E. ASIA": TEAL,
  OCEANIA: hex("#2E6E8E"),
  "S. AMERICA": hex("#7A4E8F"),
  WORLD: hex("#4A4A44"),
};
interface Story {
  n: number;
  region: string;
  place: string;
  topic: string;
  head: string;
  detail: string;
  source: string;
  chip: "CONFIRMED" | "REPORTED" | "OFFICIAL";
  tag?: string;
  scene: string;
}
const TILES: Story[] = [
  { n: 1, region: "E. ASIA", place: "CHINA", topic: "DIPLOMACY", head: "Kim ends his Beijing visit, heads home", detail: "First state visit since 1982 ends in talks and a banquet; Xi pledges closer ties.", source: "KCNA via Reuters", chip: "REPORTED", scene: "beijing" },
  { n: 2, region: "MIDDLE EAST", place: "LEBANON", topic: "WAR", head: "UN: Israel war crimes in Lebanon", detail: "UN rights report finds reasonable grounds; Hezbollah attacks on civilians also war crimes.", source: "UN", chip: "OFFICIAL", scene: "un" },
  { n: 3, region: "EUROPE", place: "UKRAINE", topic: "WAR", head: "Kyiv hit again: 8 dead, embassies damaged", detail: "Drones hit the German embassy and opera area; a UK residence was hit the day before.", source: "Reuters", chip: "CONFIRMED", scene: "kyiv" },
  { n: 4, region: "MIDDLE EAST", place: "HORMUZ", topic: "ENERGY", head: "LNG tanker hit; oil near $96", detail: "UKMTO: tanker hit Wed; 2 more struck mines.", source: "UKMTO", chip: "REPORTED", tag: "WED HITS", scene: "hormuz" },
  { n: 5, region: "N. AMERICA", place: "U.S.", topic: "LAW", head: "Epstein files bill goes to Trump's desk", detail: "Senate passes it unanimously.", source: "AP", chip: "CONFIRMED", scene: "epstein" },
  { n: 6, region: "S. ASIA", place: "INDIA", topic: "POLITICS", head: "India passes delimitation bills, 363-166", detail: "Women's quota advances.", source: "The Hindu", chip: "CONFIRMED", scene: "india" },
  { n: 7, region: "MIDDLE EAST", place: "IRAN", topic: "WAR", head: "Iran used Starlink in attacks on US forces", detail: "Tehran used SpaceX satellites in strikes.", source: "Washington Post", chip: "REPORTED", scene: "iran" },
  { n: 8, region: "EUROPE", place: "ESTONIA", topic: "BORDER", head: "Estonia shuts its Russia border indefinitely", detail: "Sabotage plots blamed on Moscow.", source: "AP", chip: "CONFIRMED", scene: "estonia" },
  { n: 9, region: "AFRICA", place: "MAURITANIA", topic: "SEA", head: "Mauritania boat toll put at 224", detail: "Senegal official: 171 of 395 aboard survived.", source: "BBC", chip: "REPORTED", scene: "mauritania" },
  { n: 10, region: "S.E. ASIA", place: "MYANMAR", topic: "CRASH", head: "Myanmar bus crash kills at least 24", detail: "Students and staff among the dead.", source: "AP", chip: "CONFIRMED", scene: "myanmar" },
  { n: 11, region: "N. AMERICA", place: "U.S.", topic: "WEATHER", head: "Storm threatens Southern California", detail: "Heavy rain and dangerous flooding feared.", source: "NWS", chip: "CONFIRMED", scene: "california" },
  { n: 12, region: "MIDDLE EAST", place: "GAZA", topic: "WAR", head: "Two MSF staff killed in Gaza clinic strike", detail: "Israeli strike hits clinic; MSF condemns.", source: "MSF", chip: "CONFIRMED", scene: "gaza" },
  { n: 13, region: "MIDDLE EAST", place: "WEST BANK", topic: "VIOLENCE", head: "Settlers set fire to two West Bank churches", detail: "Extremist attack; condemnation follows.", source: "AP", chip: "REPORTED", scene: "westbank" },
];
// AND ALSO: [region, "Lead: fact — Source"] — kept to one tight line each
const ALSO: [string, string][] = [
  ["EUROPE", "Kharkiv: bus station hit, 6 dead — AP"],
  ["MIDDLE EAST", "Shadow fleet: EU boards ship — BBC"],
  ["MIDDLE EAST", "Hormuz: MT Glasgow hit, 2 safe — ANI"],
  ["OCEANIA", "Bougainville: PNG rejects it — AP"],
  ["AFRICA", "DR Congo: cobalt exports halt — Reuters"],
  ["WORLD", "ISS: NASA grows strawberries — NASA"],
  ["WORLD", "Dire-wolf pups join pack of 5 — Colossal"],
  ["AFRICA", "Uganda: singer dies at 47 — BBC"],
  ["S. ASIA", "India-NZ Test ends drawn — ESPN"],
  ["AFRICA", "SA beat Bangladesh by 6 wkts — ESPN"],
  ["EUROPE", "England seal T20I 3-2 — BBC"],
  ["S. ASIA", "4 women boxers reach finals — TOI"],
  ["S. ASIA", "Rupee near two-week low — Reuters"],
  ["S. ASIA", "RBI policy decision in focus — Reuters"],
  ["WORLD", "Gold in focus before Fed — Reuters"],
  ["EUROPE", "MPs ban smart glasses — BBC"],
  ["OCEANIA", "Australia GDP slows to 1.9% — The West"],
  ["N. AMERICA", "Judge halts Hasan execution — AP"],
  ["S. AMERICA", "Falklands oil bid rejected — Reuters"],
  ["E. ASIA", "Kim: China ties 'first task' — KCNA"],
  ["N. AMERICA", "Rubio: war may spread — AP"],
  ["EUROPE", "NATO aid totals €67bn — NATO"],
  ["MIDDLE EAST", "Arrow-4 tests pass — Israel"],
  ["EUROPE", "Gazprom halts gas to EU — Reuters"],
  ["N. AMERICA", "FAA seeks $10.1bn fix — FAA"],
  ["EUROPE", "Tusk: rivals used Pegasus — AP"],
  ["AFRICA", "Nations seek De Beers stake — Reuters"],
  ["EUROPE", "Russia: back by decade's end — TASS"],
  ["S. ASIA", "Punjab: AAP MLAs join BJP — TOI"],
  ["AFRICA", "Cape Town: 122 bodies found — BBC"],
  ["N. AMERICA", "Haiti opens hospital — AP"],
];
const DATECHECK: string[] = [
  "Alaska 7.5 quake, tsunami warning — 29-30 Nov",
  "Mexico 6.8 quake in Chiapas — 30 Nov",
  "China space-weapon test — first reported 1 Dec",
  "Kim arrives in Beijing by armoured train — 1 Dec",
  "Buffett died Tue — 1 Dec",
  "Caine died Tue — 1 Dec",
  "Gukesh-Sindarov Game 7 played — 2 Dec",
  "Gaia Data Release 4 unveiled — 2 Dec",
];

// ------------------------------------------------------------- tile parts
const CHIP_COLORS: Record<string, RGB> = {
  CONFIRMED: TEAL,
  REPORTED: hex("#9A6B1E"),
  OFFICIAL: NAVY,
};
function chipW(label: string): number {
  return textWidth(SANS, label, 1, 0) + 10;
}
function drawChip(x: number, y: number, label: string, bg: RGB): number {
  const w = chipW(label);
  rect(x, y, w, 13, bg);
  drawText(SANS, x + 5, y + 1.5, label, 1, WHITE, { bold: true });
  return w;
}
// bottom row of a tile: SOURCE left, day-tag + verification chip right
function sourceRow(x: number, y: number, w: number, s: Story) {
  drawText(SANS, x, y + 1, "SOURCE: " + s.source.toUpperCase(), 1, INK, { bold: true });
  let rx = x + w;
  rx -= chipW(s.chip);
  drawChip(rx, y, s.chip, CHIP_COLORS[s.chip]);
  if (s.tag) {
    rx -= chipW(s.tag) + 4;
    drawChip(rx, y, s.tag, CRIMSON);
  }
}
function kicker(x: number, y: number, s: Story, scale = 1.25) {
  const rc = REGION_COLORS[s.region];
  drawText(SANS, x, y, `${s.n} · ${s.region} · ${s.place} — ${s.topic}`, scale, rc, {
    bold: true,
  });
}

// ------------------------------------------------------------- scenes
// deterministic pseudo-random for star fields / windows
const rnd = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};
function sceneBeijing(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#C9DCEC"), hex("#F2E7CE"));
  // great hall, right side, bleeding off the right edge
  const hx = x + w * 0.52;
  poly([[hx, y + h * 0.52], [hx + 26, y + h * 0.2], [x + w + 30, y + h * 0.2], [x + w + 30, y + h * 0.52]], CRIMSON);
  rect(hx + 8, y + h * 0.52, w, h * 0.3, hex("#E0CDA0"));
  for (let i = 0; i < 6; i++) rect(hx + 16 + i * 26, y + h * 0.56, 7, h * 0.24, hex("#C9B98F"));
  rect(hx, y + h * 0.82, w, 4, shade(CRIMSON, 0.8));
  // red carpet
  poly([[hx + 30, y + h], [hx + 66, y + h * 0.8], [hx + 96, y + h * 0.8], [hx + 88, y + h]], CRIMSON);
  // armoured train bleeding off the left edge
  const ty = y + h - 30;
  poly([[x - 20, ty + 6], [x + w * 0.34, ty + 6], [x + w * 0.42, ty + 16], [x + w * 0.42, ty + 30], [x - 20, ty + 30]], hex("#2E5E3A"));
  rect(x - 20, ty + 12, w * 0.44, 4, OCHRE);
  for (let i = 0; i < 5; i++) rect(x + 8 + i * 30, ty + 17, 16, 7, hex("#D8E6D2"));
  circle(x + 26, ty + 31, 5, INK);
  circle(x + 74, ty + 31, 5, INK);
  circle(x + 122, ty + 31, 5, INK);
  rect(x, y + h - 3, w, 3, shade(INK, 1.4));
}
function sceneUN(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#CFE2EE"), hex("#EFF0E0"));
  const bx = x + w * 0.3;
  const bw = w * 0.52;
  rect(bx, y + h * 0.3, bw, h * 0.62, hex("#F4F1E6"));
  rect(bx - 4, y + h * 0.26, bw + 8, 5, NAVY);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 7; c++)
      rect(bx + 10 + c * (bw - 16) / 7, y + h * 0.38 + r * h * 0.17, 9, 7, NAVY, 0.75);
  rect(bx, y + h * 0.92, bw, 3, shade(NAVY, 0.8));
  // flags
  const flags: RGB[] = [CRIMSON, NAVY, TEAL];
  flags.forEach((fc, i) => {
    const fx = x + 14 + i * 22;
    line(fx, y + h, fx, y + h * 0.24, 1.6, INK);
    poly([[fx, y + h * 0.24], [fx + 15, y + h * 0.3], [fx, y + h * 0.38]], fc);
  });
  rect(x, y + h - 3, w, 3, shade(TEAL, 0.9));
}
function sceneKyiv(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#131C2E"), hex("#2C3852"));
  circle(x + w - 30, y + 16, 8, hex("#E8E4CE"));
  circle(x + w - 34, y + 13, 7, hex("#1B2740"));
  // skyline
  const base = y + h;
  let bx = x - 6;
  let i = 0;
  while (bx < x + w) {
    const bw = 22 + rnd(i * 3 + 1) * 26;
    const bh = h * (0.34 + rnd(i * 5 + 2) * 0.34);
    rect(bx, base - bh, bw, bh, hex("#0C1322"));
    for (let wy = 0; wy < 4; wy++)
      for (let wx = 0; wx < 3; wx++)
        if (rnd(i * 31 + wy * 7 + wx * 13) > 0.55)
          rect(bx + 4 + wx * 8, base - bh + 5 + wy * 10, 3.4, 4.6, OCHRE, 0.95);
    bx += bw + 3;
    i++;
  }
  // explosion + glow
  const ex = x + w * 0.6;
  const ey = y + h * 0.34;
  circle(ex, ey, 20, OCHRE, 0.22);
  circle(ex, ey, 12, CRIMSON, 0.35);
  star(ex, ey, 11, OCHRE);
  star(ex, ey, 5.5, hex("#FFE9B0"));
  circle(x + w * 0.3, y + h * 0.2, 9, hex("#5A6478"), 0.3);
  circle(x + w * 0.36, y + h * 0.15, 12, hex("#5A6478"), 0.22);
}
function sceneIran(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#0F1930"), hex("#26354F"));
  for (let i = 0; i < 42; i++) {
    const sx = x + rnd(i * 7 + 1) * w;
    const sy = y + rnd(i * 13 + 5) * h * 0.8;
    rect(sx, sy, 1.6, 1.6, WHITE, 0.5 + rnd(i) * 0.5);
  }
  const sats: [number, number][] = [
    [x + w * 0.24, y + h * 0.3],
    [x + w * 0.52, y + h * 0.52],
    [x + w * 0.78, y + h * 0.26],
  ];
  // dashed links
  for (let s = 0; s + 1 < sats.length; s++) {
    const [ax, ay] = sats[s];
    const [bx2, by2] = sats[s + 1];
    for (let t = 0.08; t < 0.95; t += 0.11)
      circle(ax + (bx2 - ax) * t, ay + (by2 - ay) * t, 1.1, hex("#9FC2E8"), 0.8);
  }
  for (const [sx, sy] of sats) {
    rect(sx - 13, sy - 3.4, 9, 6.8, hex("#7FA8C9"));
    rect(sx + 4, sy - 3.4, 9, 6.8, hex("#7FA8C9"));
    rect(sx - 3.4, sy - 4.6, 6.8, 9.2, hex("#E8E4D8"));
    rect(sx - 1, sy - 2, 2, 4, NAVY);
  }
  // ground silhouette
  poly([[x, y + h], [x, y + h * 0.86], [x + w * 0.3, y + h * 0.8], [x + w * 0.62, y + h * 0.88], [x + w, y + h * 0.82], [x + w, y + h]], hex("#0A1220"));
}
function sceneEstonia(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#D8E4EC"), hex("#EFE9D6"));
  rect(x, y + h * 0.74, w, h * 0.26, hex("#8B93A0"));
  rect(x, y + h * 0.74, w, 2.4, hex("#6E7683"));
  // fence
  for (let fx = x + 8; fx < x + w; fx += 17) rect(fx, y + h * 0.2, 2.4, h * 0.56, INK);
  line(x, y + h * 0.3, x + w, y + h * 0.3, 1.4, INK, 0.8);
  line(x, y + h * 0.52, x + w, y + h * 0.52, 1.4, INK, 0.8);
  for (let fx = x; fx < x + w; fx += 12) {
    line(fx, y + h * 0.22, fx + 12, y + h * 0.74, 0.7, INK, 0.3);
    line(fx, y + h * 0.74, fx + 12, y + h * 0.22, 0.7, INK, 0.3);
  }
  // barrier arm, red-white
  const bx = x + w * 0.34;
  rect(bx, y + h * 0.34, 7, h * 0.42, INK);
  pushClip(x, y, w, h);
  poly([[bx + 4, y + h * 0.36], [x + w + 10, y + h * 0.1], [x + w + 10, y + h * 0.22], [bx + 4, y + h * 0.48]], WHITE);
  for (let i = 0; i < 5; i++) {
    const sx = bx + 16 + i * ((w * 0.66) / 5);
    poly([[sx, y + h * 0.335 - i * 1.35], [sx + 15, y + h * 0.325 - i * 1.35], [sx + 15, y + h * 0.445 - i * 1.35], [sx, y + h * 0.455 - i * 1.35]], CRIMSON);
  }
  popClip();
}
function sceneMauritania(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#BFD9E8"), hex("#E9E4CC"));
  rect(x, y + h * 0.52, w, h * 0.48, hex("#3E6E8E"));
  gradV(x, y + h * 0.52, w, h * 0.48, hex("#5E93B4"), hex("#33566E"));
  circle(x + 26, y + 15, 9, OCHRE);
  // boat
  const bx = x + w * 0.3;
  const by = y + h * 0.52;
  poly([[bx, by], [bx + w * 0.44, by], [bx + w * 0.38, by + 13], [bx + 8, by + 13]], hex("#22303C"));
  rect(bx + w * 0.14, by - 11, w * 0.17, 11, hex("#F0EBDA"));
  rect(bx + w * 0.17, by - 8, 7, 5, NAVY);
  line(bx + w * 0.36, by, bx + w * 0.36, by - 20, 1.6, INK);
  // life ring
  ring(x + w * 0.82, by + 8, 8.5, 3.6, WHITE);
  ring(x + w * 0.82, by + 8, 8.5, 3.6, CRIMSON, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.4;
    rect(x + w * 0.82 + Math.cos(a) * 8.5 - 2.6, by + 8 + Math.sin(a) * 8.5 - 2.6, 5.2, 5.2, CRIMSON);
  }
  // waves
  for (let i = 0; i < 7; i++)
    line(x + 10 + rnd(i * 9 + 2) * (w - 30), y + h * 0.66 + rnd(i * 4 + 1) * h * 0.26, x + 24 + rnd(i * 9 + 2) * (w - 30), y + h * 0.66 + rnd(i * 4 + 1) * h * 0.26, 1.3, WHITE, 0.4);
}
function sceneMyanmar(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#D5E2EA"), hex("#EFE8D2"));
  poly([[x - 10, y + h], [x + w * 0.3, y + h * 0.22], [x + w * 0.58, y + h], [x + w + 10, y + h], [x + w + 10, y + h * 0.5], [x + w * 0.78, y + h * 0.3], [x + w * 0.55, y + h * 0.55], [x + w * 0.3, y + h * 0.22]], hex("#8B93A8"));
  poly([[x - 10, y + h], [x + w * 0.22, y + h * 0.48], [x + w * 0.5, y + h], [x - 10, y + h]], hex("#5E7A4A"));
  poly([[x + w * 0.5, y + h], [x + w * 0.78, y + h * 0.5], [x + w + 10, y + h * 0.72], [x + w + 10, y + h], [x + w * 0.5, y + h]], hex("#6E8A58"));
  // winding road
  poly([[x + w * 0.34, y + h], [x + w * 0.52, y + h * 0.62], [x + w * 0.6, y + h * 0.62], [x + w * 0.5, y + h]], hex("#CFC6AC"));
  // red bus
  const bx = x + w * 0.4;
  const by = y + h - 24;
  rect(bx, by, 52, 17, CRIMSON);
  rect(bx, by, 52, 4, shade(CRIMSON, 0.75));
  for (let i = 0; i < 4; i++) rect(bx + 5 + i * 12, by + 6, 8, 5, hex("#DCEBF2"));
  circle(bx + 11, by + 18, 4.6, INK);
  circle(bx + 41, by + 18, 4.6, INK);
}
function sceneCalifornia(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#98A3AC"), hex("#C9CDCB"));
  // houses
  const house = (hx: number, hw: number, hc: RGB) => {
    const base = y + h * 0.94;
    rect(hx, base - 17, hw, 17, hc);
    poly([[hx - 3, base - 17], [hx + hw / 2, base - 28], [hx + hw + 3, base - 17]], shade(hc, 0.6));
    rect(hx + hw * 0.4, base - 11, 6, 11, shade(hc, 0.55));
    rect(hx + hw * 0.12, base - 13, 6, 6, OCHRE, 0.95);
  };
  house(x + w * 0.1, 44, hex("#E4DFD0"));
  house(x + w * 0.44, 54, hex("#D8D2C0"));
  house(x + w * 0.82 - 20, 40, hex("#E9E4D4"));
  // storm clouds
  for (const [cx, cy, r] of [[0.2, 0.2, 17], [0.42, 0.14, 21], [0.66, 0.18, 18], [0.86, 0.13, 15]] as [number, number, number][]) {
    circle(x + w * cx, y + h * cy, r, hex("#4C565F"), 0.92);
    circle(x + w * cx - r * 0.5, y + h * cy + 3, r * 0.7, hex("#5B666F"), 0.92);
  }
  // rain
  for (let i = 0; i < 46; i++) {
    const rx = x + rnd(i * 11 + 3) * w;
    const ry = y + h * 0.3 + rnd(i * 17 + 8) * h * 0.5;
    line(rx, ry, rx - 2.6, ry + 7, 1, hex("#EAF2F8"), 0.65);
  }
  rect(x, y + h - 4, w, 4, hex("#7E97A8"));
}
function sceneGaza(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#CFC7B2"), hex("#EAE0C6"));
  // clinic building
  const bx = x + w * 0.52;
  rect(bx, y + h * 0.16, w * 0.42, h * 0.72, hex("#F2EEE0"));
  rect(bx - 3, y + h * 0.12, w * 0.42 + 6, 5, shade(NAVY, 1.1));
  for (let r = 0; r < 2; r++)
    for (let c = 0; c < 3; c++) rect(bx + 8 + c * 20, y + h * 0.26 + r * h * 0.24, 10, 9, NAVY, 0.7);
  // red cross sign
  rect(bx + w * 0.16, y + h * 0.2, 13, 13, WHITE);
  rect(bx + w * 0.16 + 5, y + h * 0.2 + 2, 3, 9, CRIMSON);
  rect(bx + w * 0.16 + 2, y + h * 0.2 + 5, 9, 3, CRIMSON);
  // ambulance
  const ax = x + 6;
  const ay = y + h - 25;
  rect(ax, ay, 62, 18, WHITE);
  rect(ax + 44, ay + 5, 14, 13, WHITE);
  rect(ax, ay + 8, 62, 3.4, CRIMSON);
  rect(ax + 47, ay + 7, 8, 6, hex("#BFD9E8"));
  for (let i = 0; i < 3; i++) rect(ax + 6 + i * 13, ay + 3, 8, 5, hex("#BFD9E8"));
  rect(ax + 24, ay + 12, 8, 8, WHITE);
  rect(ax + 26.5, ay + 13, 3, 6, CRIMSON);
  rect(ax + 25, ay + 14.5, 6, 3, CRIMSON);
  circle(ax + 13, ay + 19, 4.6, INK);
  circle(ax + 49, ay + 19, 4.6, INK);
  rect(x, y + h - 3, w, 3, shade(INK, 1.3));
}
function sceneWestBank(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#182238"), hex("#2E3A55"));
  circle(x + 24, y + 14, 6.5, hex("#E8E4CE"));
  const cx = x + w * 0.52;
  const base = y + h;
  // church: nave + tower + dome
  rect(cx - 34, base - 30, 68, 30, hex("#0D1524"));
  rect(cx - 44, base - 38, 16, 38, hex("#0D1524"));
  rect(cx - 48, base - 42, 24, 5, hex("#0D1524"));
  circle(cx + 8, base - 34, 15, hex("#0D1524"));
  rect(cx + 6.8, base - 58, 2.4, 10, OCHRE);
  rect(cx + 3.4, base - 55, 9, 2.2, OCHRE);
  rect(cx - 40, base - 32, 8, 11, OCHRE, 0.9);
  rect(cx - 6, base - 22, 9, 13, OCHRE, 0.85);
  rect(cx + 18, base - 20, 7, 10, OCHRE, 0.7);
  // fire glow at the base
  circle(cx - 26, base - 4, 13, CRIMSON, 0.3);
  circle(cx - 26, base - 4, 8, OCHRE, 0.4);
  star(cx - 26, base - 7, 6, OCHRE);
  star(cx - 20, base - 4, 3.6, hex("#FFE9B0"));
  circle(cx - 14, base - 12, 7, hex("#5A6478"), 0.3);
}
const SCENES: Record<string, (x: number, y: number, w: number, h: number) => void> = {
  beijing: sceneBeijing,
  un: sceneUN,
  kyiv: sceneKyiv,
  iran: sceneIran,
  estonia: sceneEstonia,
  mauritania: sceneMauritania,
  myanmar: sceneMyanmar,
  california: sceneCalifornia,
  gaza: sceneGaza,
  westbank: sceneWestBank,
};

// ------------------------------------------------------------- world map
// dot-grid landmass: continents are unions of lon/lat ellipse blobs,
// sampled on a 78 x 35 grid — shapes stay honest to the pin coordinates.
const LAND_BLOBS: [number, number, number, number][] = [
  // [centre lon, centre lat, radius lon, radius lat]
  [-100, 48, 38, 13], [-85, 37, 20, 8], [-152, 64, 13, 6], [-102, 23, 10, 6],
  [-84, 15, 7, 3], [-42, 72, 10, 5],
  [-60, -15, 11, 17], [-70, -30, 6, 12],
  [15, 52, 16, 8], [15, 63, 11, 6], [-4, 40, 6, 4], [-2, 54, 3, 3.5],
  [18, 5, 16, 13], [-8, 12, 10, 8], [24, -18, 10, 9], [47, 5, 5, 5], [47, -19, 2.5, 5],
  [60, 50, 28, 11], [95, 48, 25, 10], [130, 55, 22, 9], [105, 32, 13, 8],
  [78, 21, 6, 8], [45, 24, 8, 6], [102, 16, 5, 7], [127.5, 37, 2, 3], [138, 37, 3, 5],
  [113, -1, 8, 2.5], [120, -2, 7, 2.5], [131, -4, 6, 3],
  [134, -25, 11, 6.5], [172, -42, 2, 4],
];
function isLand(lon: number, lat: number): boolean {
  for (const [cx, cy, rx, ry] of LAND_BLOBS) {
    const dx = (lon - cx) / rx;
    const dy = (lat - cy) / ry;
    if (dx * dx + dy * dy <= 1) return true;
  }
  return false;
}
// numbered pins: [story, lon, lat, badge dx, badge dy] (badge offset in px)
const PINS: [number, number, number, number, number][] = [
  [1, 116.4, 39.9, 0, -2],
  [2, 35.9, 33.9, -11, -11],
  [3, 30.5, 50.4, 0, -4],
  [4, 56.3, 27.2, 9, 9],
  [5, -77.0, 38.9, 0, -2],
  [6, 77.2, 28.6, 6, 4],
  [7, 51.4, 35.7, 1, -11],
  [8, 24.7, 59.4, 0, -4],
  [9, -16.0, 20.0, -4, 4],
  [10, 96.2, 21.9, 4, 2],
  [11, -117.2, 34.0, 0, -2],
  [12, 34.3, 31.3, -12, 10],
  [13, 35.2, 31.9, 12, 3],
];
// tiny dots for stories 14-44: [lon, lat]
const ALSO_DOTS: [number, number][] = [
  [36.2, 49.9], [62, 24], [58, 26], [155, -6], [23, -3], [-30, 32], [150, -20],
  [32.5, 1.4], [79, 21], [28, -26], [-0.1, 51.5], [72.8, 19], [72.8, 19.1],
  [8.5, 47.4], [-0.2, 51.5], [149, -35], [-99, 31], [-58, -51.7], [116, 40.2],
  [-77.2, 38.9], [4.3, 50.8], [34.8, 32], [37.6, 55.8], [-77.1, 39], [21, 52.2],
  [24.7, -22.3], [37.8, 55.7], [75.8, 30.7], [18.4, -33.9], [-72.3, 18.5], [44, 33],
];

// ------------------------------------------------------------- data tiles
// Hormuz band: tanker silhouette + labelled Brent sparkline + big $96
function vizHormuz(x: number, y: number, w: number, h: number) {
  gradV(x, y, w, h, hex("#DCE9F0"), hex("#B9CFDE"));
  rect(x, y + h - 9, w, 9, hex("#33566E"));
  // tanker
  poly([[x + 2, y + h - 16], [x + 52, y + h - 16], [x + 47, y + h - 8], [x + 7, y + h - 8]], hex("#22303C"));
  rect(x + 10, y + h - 21, 26, 5, hex("#5A7186"));
  rect(x + 40, y + h - 24, 6, 8, hex("#22303C"));
  // sparkline
  const sx = x + 62;
  const pts: [number, number][] = [[0, 24], [12, 20], [24, 22], [36, 14], [48, 9], [58, 5]];
  drawText(SANS, sx, y + 1, "BRENT", 1, INK, { bold: true });
  for (let i = 0; i + 1 < pts.length; i++)
    line(sx + pts[i][0], y + 8 + pts[i][1] * 0.62, sx + pts[i + 1][0], y + 8 + pts[i + 1][1] * 0.62, 1.7, CRIMSON);
  circle(sx + 58, y + 8 + 5 * 0.62, 2.4, CRIMSON);
  drawText(SERIF, x + w - 52, y + 4, "$96", 2, CRIMSON);
}
// Epstein left column: capitol dome + 419-4 HOUSE + SENATE: UNANIMOUS
function vizEpstein(x: number, y: number, w: number, h: number) {
  const cx = x + 30;
  // dome
  poly([[cx - 20, y + 26], [cx - 14, y + 12], [cx - 4, y + 5], [cx, y + 1], [cx + 4, y + 5], [cx + 14, y + 12], [cx + 20, y + 26]], NAVY);
  rect(cx - 24, y + 26, 48, 3, NAVY);
  rect(cx - 21, y + 29, 42, 12, NAVY);
  for (let i = 0; i < 4; i++) rect(cx - 16 + i * 10, y + 31, 3.4, 8, PAPER);
  rect(cx - 26, y + 41, 52, 2.6, NAVY);
  drawText(SERIF, x + 2, y + 46, "419-4", 1.5, NAVY);
  drawText(SANS, x + 4, y + 70, "HOUSE", 1, INK, { bold: true });
  drawText(SANS, x + 4, y + 81, "SENATE:", 1, TEAL, { bold: true });
  drawText(SANS, x + 4, y + 92, "UNANIMOUS", 1, TEAL, { bold: true });
}
// India band: 850 SEATS block + to-scale FOR / AGAINST bars
function vizIndia(x: number, y: number, w: number, h: number) {
  drawText(SERIF, x + 2, y + 0, "850", 1.75, NAVY);
  drawText(SANS, x + 4, y + 27, "SEATS", 1, INK, { bold: true });
  const bx = x + 58;
  const barX = bx + 80;
  const maxBar = x + w - 2 - barX;
  drawText(SANS, bx, y + 2, "FOR 363", 1, INK, { bold: true });
  rect(barX, y + 2, maxBar * (363 / 363), 8, TEAL);
  drawText(SANS, bx, y + 15, "AGAINST 166", 1, INK, { bold: true });
  rect(barX, y + 15, maxBar * (166 / 363), 8, CRIMSON);
  drawText(SANS, bx, y + 28, "DELIMITATION VOTE", 1, hex("#4A4A44"), { bold: true });
}

// ------------------------------------------------------------- tiles
function heroTile(x: number, y: number, w: number, h: number, s: Story, headScale: number) {
  const rc = REGION_COLORS[s.region];
  rect(x, y, w, 3, rc);
  pushClip(x, y + 3, w, 73);
  SCENES[s.scene](x, y + 3, w, 73);
  popClip();
  rect(x, y + 3, w, 1, INK);
  rect(x, y + 75, w, 1, INK);
  kicker(x + 1, y + 81, s);
  const headPitch = headScale * 13;
  const headLines = wrapText(SERIF, s.head, headScale, w - 4);
  headLines.forEach((ln, i) => drawText(SERIF, x + 1, y + 96 + i * headPitch, ln, headScale, INK));
  const dy = y + 96 + headLines.length * headPitch + 3;
  drawWrapped(SANS, x + 1, dy, s.detail, 1.25, INK, w - 4, 12);
  sourceRow(x + 1, y + h - 15, w - 2, s);
}
function compactTile(x: number, y: number, w: number, h: number, s: Story) {
  const rc = REGION_COLORS[s.region];
  rect(x, y, w, 3, rc);
  let textTop = y + 30;
  if (s.scene === "hormuz") {
    pushClip(x + 4, y + 6, w - 8, 38);
    vizHormuz(x + 4, y + 6, w - 8, 38);
    popClip();
    textTop = y + 48;
  } else if (s.scene === "india") {
    vizIndia(x + 4, y + 6, w - 8, 36);
    textTop = y + 46;
  } else if (s.scene === "epstein") {
    vizEpstein(x, y + 4, 64, h - 20);
    // text runs in the right column
    const tx = x + 68;
    const tw = w - 72;
    const headLines = wrapText(SERIF, s.head, 1.25, tw);
    headLines.forEach((ln, i) => drawText(SERIF, tx, y + 6 + i * 15, ln, 1.25, INK));
    const dy = y + 6 + headLines.length * 15 + 3;
    drawWrapped(SANS, tx, dy, s.detail, 1, INK, tw, 10.5);
    sourceRow(x + 1, y + h - 15, w - 2, s);
    return;
  } else {
    pushClip(x + 4, y + 6, w - 8, 21);
    SCENES[s.scene](x + 4, y + 6, w - 8, 21);
    popClip();
  }
  const headLines = wrapText(SERIF, s.head, 1.25, w - 8);
  headLines.forEach((ln, i) => drawText(SERIF, x + 4, textTop + i * 15.5, ln, 1.25, INK));
  const dy = textTop + headLines.length * 15.5 + 2;
  const dScale = s.scene === "india" ? 1 : 1.25;
  const dPitch = s.scene === "india" ? 10 : 11;
  const maxDetailLines = Math.max(1, Math.floor((y + h - 16 - dy) / dPitch));
  const dLines = wrapText(SANS, s.detail, dScale, w - 8).slice(0, maxDetailLines);
  dLines.forEach((ln, i) => drawText(SANS, x + 4, dy + i * dPitch, ln, dScale, INK));
  sourceRow(x + 1, y + h - 15, w - 2, s);
}

// ------------------------------------------------------------- map
function drawMap(x: number, y: number, w: number, h: number) {
  const cols = 78;
  const rows = 35;
  const cw = w / cols;
  const ch = h / rows;
  const dotC = mix(INK, PAPER, 0.34);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const lon = -170 + ((c + 0.5) * 360) / cols;
      const lat = 80 - ((r + 0.5) * 160) / rows;
      if (isLand(lon, lat)) circle(x + (c + 0.5) * cw, y + (r + 0.5) * ch, 2, dotC);
    }
  const px = (lon: number) => x + ((lon + 170) / 360) * w;
  const py = (lat: number) => y + ((80 - lat) / 160) * h;
  for (const [lon, lat] of ALSO_DOTS) circle(px(lon), py(lat), 1.9, mix(INK, PAPER, 0.42));
  for (const [n, lon, lat, dx, dy] of PINS) {
    const rc = REGION_COLORS[TILES[n - 1].region];
    circle(px(lon), py(lat), 3.4, WHITE);
    circle(px(lon), py(lat), 2.1, rc);
    const bx = px(lon) + dx;
    const by = py(lat) + dy;
    circle(bx, by, 8, WHITE);
    ring(bx, by, 8, 1.8, rc);
    const label = String(n);
    const tw = textWidth(SANS, label, 1, 0);
    drawText(SANS, bx - tw / 2, by - 5.5, label, 1, INK, { bold: true });
  }
}

// ------------------------------------------------------------- page
const MX = 24;
const CW = 976; // content width
function rule(y: number, hgt: number, c: RGB = INK) {
  rect(MX, y, CW, hgt, c);
}
function compose() {
  // masthead
  drawText(SANS, MX, 14, "THE WORLD IN ONE DAY", 2, CRIMSON, { bold: true, tracking: 3 });
  drawText(SANS, MX, 17, "44 STORIES · 10 REGIONS · 20 SOURCES", 1.5, INK, {
    bold: true,
    align: "right",
    width: CW,
  });
  rule(40, 1.2);
  rule(43.5, 3);
  const titleScale = fitScale(SERIF, "Thursday 3 December 2026", 4.5, CW);
  drawText(SERIF, MX, 50, "Thursday 3 December 2026", titleScale, INK);
  drawWrapped(
    SERIF,
    MX,
    122,
    "Kim heads home from Beijing, the UN charges war crimes in Lebanon, and Kyiv counts its dead again.",
    1.5,
    INK,
    CW,
    19,
    { align: "center", width: CW }
  );
  rule(166, 2.4);
  // stats strip — the day's big numbers folded in
  const stats = ["44 STORIES", "10 REGIONS", "20 SOURCES", "363-166 INDIA VOTE", "419-4 HOUSE VOTE", "$96 BRENT", "224 BOAT TOLL"];
  const bw = (CW - 6 * 6) / 7;
  stats.forEach((t, i) => {
    const bx = MX + i * (bw + 6);
    rect(bx, 170, bw, 1, INK);
    rect(bx, 193, bw, 1, INK);
    rect(bx, 170, 1, 24, INK);
    rect(bx + bw - 1, 170, 1, 24, INK);
    drawText(SANS, bx, 176.5, t, 1, INK, { bold: true, align: "center", width: bw });
  });
  // timeline
  const tl: [string, string][] = [
    ["OVERNIGHT", "Kim ends Beijing visit"],
    ["MORNING", "UN: war crimes in Lebanon"],
    ["MIDDAY", "Kyiv hit, 8 dead"],
    ["AFTERNOON", "Epstein bill to Trump"],
    ["EVENING", "Estonia border shut"],
    ["TONIGHT", "Gukesh Game 8 today"],
  ];
  const tcw = CW / 6;
  tl.forEach(([lab, item], i) => {
    const tx = MX + i * tcw;
    drawText(SANS, tx, 200, lab, 1.25, CRIMSON, { bold: true });
    drawWrapped(SANS, tx, 215, item, 1.25, INK, tcw - 8, 11.5);
  });
  rule(244, 1);
  // top row: 3 hero tiles
  heroTile(MX, 250, 376, 200, TILES[0], 2);
  heroTile(MX + 384, 250, 292, 200, TILES[1], 1.75);
  heroTile(MX + 692, 250, 292, 200, TILES[2], 1.75);
  rule(456, 1.6);
  // second block: tiles 4-13, 5 columns x 2 rows
  const tw = (CW - 4 * 8) / 5;
  for (let i = 0; i < 10; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    compactTile(MX + col * (tw + 8), 462 + row * 128, tw, 120, TILES[3 + i]);
  }
  // tier 3: AND ALSO + map
  drawText(SANS, MX, 712, "AND ALSO — THE REST OF THURSDAY", 1.5, INK, { bold: true });
  drawText(SANS, 646, 712, "WHERE IT HAPPENED", 1.5, INK, { bold: true });
  rule(730, 1);
  const listTop = 738;
  const colW = 296;
  ALSO.forEach(([region, text], i) => {
    const col = i < 16 ? 0 : 1;
    const row = i % 16;
    const ax = MX + col * (colW + 14);
    const ay = listTop + row * 11;
    const rc = REGION_COLORS[region];
    circle(ax + 3, ay + 5, 2.6, rc);
    const num = `${14 + i}.`;
    const nw = drawText(SANS, ax + 10, ay, num, 1.25, INK, { bold: true, tracking: -1.25 });
    const colon = text.indexOf(":");
    const lead = colon >= 0 ? text.slice(0, colon + 1) : text;
    const rest = colon >= 0 ? text.slice(colon + 1) : "";
    const lw = drawText(SANS, ax + 10 + nw, ay, lead, 1.25, INK, { bold: true, tracking: -1.25 });
    drawText(SANS, ax + 10 + nw + lw, ay, rest, 1.25, INK, { tracking: -1.25 });
  });
  drawMap(646, 738, 354, 160);
  drawText(SANS, 646, 902, "Pins 1-13 · dots: stories 14-44", 1, INK, { align: "center", width: 354 });
  // date check band
  rule(920, 2, CRIMSON);
  drawText(SANS, MX, 924, "DATE CHECK — THESE ARE NOT 3 DECEMBER", 1.25, CRIMSON, { bold: true });
  DATECHECK.forEach((t, i) => {
    const col = i < 4 ? 0 : 1;
    const row = i % 4;
    drawText(SANS, MX + col * 492, 942 + row * 10.5, t, 1.25, INK);
  });
  // footer
  rule(990, 1);
  drawText(SANS, MX, 993, "Every story here happened, or was first reported, on Thursday 3 December 2026 — in any time zone. Sources are named on each story.", 1, INK);
  drawText(SANS, MX, 1005, "HOW SURE: OFFICIAL = authority's word · CONFIRMED = 2+ major outlets · REPORTED = one outlet", 1, INK);
  console.log("entry bytes:", saveEntry());
}
compose();
