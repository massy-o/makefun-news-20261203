// THE WORLD IN ONE DAY — a one-image summary of Thursday 3 December 2026.
// Entry for make.fun news-image-20261203 (v2). Zero dependencies: the PNG
// encoder, the raster canvas and the bitmap typeface are all hand-rolled
// below. Deterministic: no clock, no randomness — two runs are identical.

const fs = require("node:fs");
const zlib = require("node:zlib");

// ---------------------------------------------------------------- PNG codec
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(pixels) {
  const raw = Buffer.alloc(H * (1 + W * 3));
  const prev = new Uint8Array(W * 3);
  let pos = 0;
  for (let y = 0; y < H; y++) {
    const row = pixels.subarray(y * W * 3, (y + 1) * W * 3);
    // Per-row filter choice (None / Sub / Up) by signed-byte magnitude sum.
    let bestF = 0, bestData = null, bestScore = Infinity;
    for (let f = 0; f <= 2; f++) {
      const out = new Uint8Array(W * 3);
      let score = 0;
      for (let i = 0; i < W * 3; i++) {
        let v;
        if (f === 0) v = row[i];
        else if (f === 1) v = (row[i] - (i >= 3 ? row[i - 3] : 0)) & 0xff;
        else v = (row[i] - (y > 0 ? prev[i] : 0)) & 0xff;
        out[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) { bestScore = score; bestF = f; bestData = out; }
    }
    raw[pos++] = bestF;
    raw.set(bestData, pos);
    pos += W * 3;
    prev.set(row);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- canvas
// The page is rendered on a 2x buffer and box-downsampled, so circles,
// polygons and diagonal lines get smooth anti-aliased edges while flat
// fills and the bitmap type stay crisp.
const W = 1024, H = 1024;
const S = 4;
const OFF = 1; // quarter-pixel offset: edges straddle output pixels (real AA)
const BW = W * S, BH = H * S;
const img = new Uint8Array(BW * BH * 3);

function rawPx(x, y, col) {
  if (x < 0 || y < 0 || x >= BW || y >= BH) return;
  const i = (y * BW + x) * 3;
  img[i] = col[0]; img[i + 1] = col[1]; img[i + 2] = col[2];
}

function setPx(x, y, col) {
  const bx = (x | 0) * S + OFF, by = (y | 0) * S + OFF;
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) rawPx(bx + i, by + j, col);
}

function fillRect(x, y, w, h, col) {
  const x0 = Math.round(x * S) + OFF, y0 = Math.round(y * S) + OFF;
  const x1 = Math.round((x + w) * S) + OFF, y1 = Math.round((y + h) * S) + OFF;
  for (let j = y0; j < y1; j++)
    for (let i = x0; i < x1; i++) rawPx(i, j, col);
}

function disc(cx, cy, r, col, half) {
  const ccx = (cx + 0.5) * S + OFF, ccy = (cy + 0.5) * S + OFF, rr = (r + 0.5) * S;
  const x0 = Math.floor(ccx - rr), x1 = Math.ceil(ccx + rr);
  const y0 = Math.floor(ccy - rr), y1 = Math.ceil(ccy + rr);
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const dx = i + 0.5 - ccx, dy = j + 0.5 - ccy;
      if (dx * dx + dy * dy <= rr * rr && (!half || dy <= 0)) rawPx(i, j, col);
    }
}

function fillCircle(cx, cy, r, col) { disc(cx, cy, r, col, false); }
function fillHalfDisc(cx, cy, r, col) { disc(cx, cy, r, col, true); }

function ring(cx, cy, rOuter, rInner, col) {
  const ccx = (cx + 0.5) * S + OFF, ccy = (cy + 0.5) * S + OFF;
  const ro = (rOuter + 0.5) * S, ri = (rInner + 0.5) * S;
  const x0 = Math.floor(ccx - ro), x1 = Math.ceil(ccx + ro);
  const y0 = Math.floor(ccy - ro), y1 = Math.ceil(ccy + ro);
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const dx = i + 0.5 - ccx, dy = j + 0.5 - ccy;
      const d = dx * dx + dy * dy;
      if (d <= ro * ro && d >= ri * ri) rawPx(i, j, col);
    }
}

function drawLine(x0, y0, x1, y1, col, th) {
  th = (th || 1) * S;
  const ax = (x0 + 0.5) * S + OFF, ay = (y0 + 0.5) * S + OFF;
  const bx = (x1 + 0.5) * S + OFF, by = (y1 + 0.5) * S + OFF;
  const dx = bx - ax, dy = by - ay;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  const r = Math.floor(th / 2);
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(ax + (dx * s) / steps);
    const y = Math.round(ay + (dy * s) / steps);
    for (let j = -r; j < th - r; j++)
      for (let i = -r; i < th - r; i++) rawPx(x + i, y + j, col);
  }
}

function fillPoly(points, col) {
  const pts = points.map((p) => [(p[0] + 0.5) * S + OFF, (p[1] + 0.5) * S + OFF]);
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y))
        xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let x = Math.round(xs[i]); x <= Math.round(xs[i + 1]); x++)
        rawPx(x, y, col);
  }
}

function downsample() {
  const out = new Uint8Array(W * H * 3);
  const n = S * S;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < S; j++)
        for (let i = 0; i < S; i++) {
          const idx = (((y * S + j) * BW) + (x * S + i)) * 3;
          r += img[idx]; g += img[idx + 1]; b += img[idx + 2];
        }
      const o = (y * W + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  return out;
}

// Deterministic halftone dot texture (hashed grid, no randomness).
function toneDots(x, y, w, h, col, step, salt) {
  for (let gy = 0; gy * step < h; gy++)
    for (let gx = 0; gx * step < w; gx++) {
      const hh = ((gx * 73856093) ^ (gy * 19349663) ^ (salt * 83492791)) >>> 0;
      if (hh % 5 < 2) fillRect(x + gx * step + 1, y + gy * step + 1, 2, 2, col);
    }
}

function fillStar(cx, cy, rOuter, rInner, points, col) {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const ang = (i * Math.PI) / points - Math.PI / 2;
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
  }
  fillPoly(pts, col);
}

function borderRect(x, y, w, h, col, th) {
  th = th || 1;
  fillRect(x, y, w, th, col);
  fillRect(x, y + h - th, w, th, col);
  fillRect(x, y, th, h, col);
  fillRect(x + w - th, y, th, h, col);
}

// ---------------------------------------------------------------- palette
const PAPER = [246, 241, 229];
const PANEL = [239, 234, 219];
const INK = [26, 32, 44];
const BODY = [58, 58, 56];
const RED = [176, 44, 38];
const NAVY = [31, 58, 95];
const GREEN = [30, 122, 60];
const AMBER = [176, 116, 16];
const GRAY = [110, 102, 88];
const HAIR = [198, 188, 164];
const WHITE = [255, 255, 255];
const CREAM = [252, 249, 242];

// ---------------------------------------------------------------- typeface
// Hand-drawn 5x7 bitmap font. Uppercase only; the renderer uppercases input.
const FONT = {
  "A": ["01110","10001","10001","11111","10001","10001","10001"],
  "B": ["11110","10001","10001","11110","10001","10001","11110"],
  "C": ["01111","10000","10000","10000","10000","10000","01111"],
  "D": ["11110","10001","10001","10001","10001","10001","11110"],
  "E": ["11111","10000","10000","11110","10000","10000","11111"],
  "F": ["11111","10000","10000","11110","10000","10000","10000"],
  "G": ["01111","10000","10000","10111","10001","10001","01110"],
  "H": ["10001","10001","10001","11111","10001","10001","10001"],
  "I": ["11111","00100","00100","00100","00100","00100","11111"],
  "J": ["00111","00001","00001","00001","00001","10001","01110"],
  "K": ["10001","10010","10100","11000","10100","10010","10001"],
  "L": ["10000","10000","10000","10000","10000","10000","11111"],
  "M": ["10001","11011","10101","10101","10001","10001","10001"],
  "N": ["10001","11001","10101","10011","10001","10001","10001"],
  "O": ["01110","10001","10001","10001","10001","10001","01110"],
  "P": ["11110","10001","10001","11110","10000","10000","10000"],
  "Q": ["01110","10001","10001","10001","10101","10010","01101"],
  "R": ["11110","10001","10001","11110","10100","10010","10001"],
  "S": ["01111","10000","10000","01110","00001","00001","11110"],
  "T": ["11111","00100","00100","00100","00100","00100","00100"],
  "U": ["10001","10001","10001","10001","10001","10001","01110"],
  "V": ["10001","10001","10001","10001","10001","01010","00100"],
  "W": ["10001","10001","10001","10101","10101","11011","10001"],
  "X": ["10001","01010","00100","00100","01010","10001","10001"],
  "Y": ["10001","10001","01010","00100","00100","00100","00100"],
  "Z": ["11111","00001","00010","00100","01000","10000","11111"],
  "0": ["01110","10001","10011","10101","11001","10001","01110"],
  "1": ["00100","01100","00100","00100","00100","00100","01111"],
  "2": ["01110","10001","00001","00010","00100","01000","11111"],
  "3": ["01110","10001","00001","00110","00001","10001","01110"],
  "4": ["00010","00110","01010","10010","11111","00010","00010"],
  "5": ["11111","10000","11110","00001","00001","10001","01110"],
  "6": ["01110","10000","10000","11110","10001","10001","01110"],
  "7": ["11111","00001","00010","00100","00100","00100","00100"],
  "8": ["01110","10001","10001","01110","10001","10001","01110"],
  "9": ["01110","10001","10001","01111","00001","00001","01110"],
  ".": ["00000","00000","00000","00000","00000","01100","01100"],
  ",": ["00000","00000","00000","00000","01100","01100","01000"],
  "'": ["00100","00100","01000","00000","00000","00000","00000"],
  ":": ["00000","01100","01100","00000","01100","01100","00000"],
  ";": ["00000","01100","01100","00000","01100","01100","01000"],
  "!": ["00100","00100","00100","00100","00100","00000","00100"],
  "?": ["01110","10001","00001","00010","00100","00000","00100"],
  "%": ["11001","11010","00001","00010","00100","01000","10011"],
  "$": ["00100","01111","10100","01110","00101","11110","00100"],
  "€": ["01111","10000","11111","10000","11111","10000","01110"],
  "£": ["00110","01001","01000","11111","01000","01000","11111"],
  "+": ["00000","00100","00100","11111","00100","00100","00000"],
  "-": ["00000","00000","00000","11111","00000","00000","00000"],
  "/": ["00001","00001","00010","00100","01000","10000","10000"],
  "(": ["00011","00100","01000","01000","01000","00100","00011"],
  ")": ["11000","00100","00010","00010","00010","00100","11000"],
  "&": ["01100","10010","10100","01000","10101","10010","01101"],
  "=": ["00000","00000","11111","00000","11111","00000","00000"],
  "·": ["00000","00000","00000","01100","01100","00000","00000"],
  "—": ["00000","00000","00000","11111","00000","00000","00000"],
  " ": ["00000","00000","00000","00000","00000","00000","00000"],
};

function textW(str, scale) {
  return String(str).length * 6 * scale;
}

// Draws text; `thick` adds a horizontal echo pass to fake a bold/display cut.
// Returns the x just past the last glyph.
function drawText(x, y, str, scale, col, thick) {
  const s = String(str).toUpperCase();
  let cx = x;
  for (const ch of s) {
    const g = FONT[ch] || FONT[" "];
    for (let r = 0; r < 7; r++) {
      const rowStr = g[r];
      for (let c = 0; c < 5; c++) {
        if (rowStr[c] === "1") {
          fillRect(cx + c * scale, y + r * scale, scale, scale, col);
          if (thick)
            fillRect(cx + c * scale + thick, y + r * scale, scale, scale, col);
        }
      }
    }
    cx += 6 * scale;
  }
  return cx;
}

function drawTextC(cx, y, str, scale, col, thick) {
  const w = textW(str, scale) + (thick || 0);
  return drawText(Math.round(cx - w / 2), y, str, scale, col, thick);
}

function wrap(str, maxChars) {
  const words = String(str).split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    if (cur === "") cur = w;
    else if ((cur + " " + w).length <= maxChars) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- scenes
// Each scene is a flat illustration in a 241x40 band at (x, y).
function drawScene(id, x, y) {
  if (id === "train") {
    fillRect(x, y, 241, 40, [219, 233, 214]);
    fillPoly([[x+168,y+16],[x+196,y+4],[x+224,y+16]], RED);
    fillRect(x+172, y+16, 48, 18, [240, 230, 205]);
    fillRect(x+190, y+24, 10, 10, [120, 80, 50]);
    fillRect(x+8, y+20, 96, 11, [46, 110, 64]);
    fillRect(x+88, y+13, 16, 8, [46, 110, 64]);
    for (let i = 0; i < 5; i++) fillRect(x+14+i*16, y+23, 9, 5, [230, 240, 235]);
    fillRect(x+96, y+13, 6, 7, [40, 40, 40]);
    fillCircle(x+99, y+9, 3, [200, 200, 200]);
    fillCircle(x+107, y+6, 4, [212, 212, 212]);
    fillCircle(x+20, y+33, 3, INK); fillCircle(x+40, y+33, 3, INK);
    fillCircle(x+84, y+33, 3, INK); fillCircle(x+98, y+33, 3, INK);
    drawLine(x+4, y+37, x+150, y+37, INK, 1);
  } else if (id === "un") {
    fillRect(x, y, 241, 40, [232, 228, 216]);
    for (let i = 0; i < 3; i++) {
      const fx = x + 40 + i * 16;
      drawLine(fx, y+8, fx, y+30, GRAY, 1);
    }
    fillRect(x+40, y+8, 11, 6, [70, 120, 200]);
    fillRect(x+56, y+8, 11, 6, [245, 245, 245]);
    fillRect(x+72, y+8, 11, 6, [200, 60, 50]);
    fillRect(x+115, y+10, 52, 24, [250, 250, 248]);
    borderRect(x+115, y+10, 52, 24, INK, 1);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++)
        fillRect(x+121+c*12, y+14+r*7, 6, 4, NAVY);
    fillRect(x+185, y+18, 34, 16, [250, 250, 248]);
    borderRect(x+185, y+18, 34, 16, INK, 1);
    fillRect(x+191, y+23, 6, 4, NAVY);
    fillRect(x+203, y+23, 6, 4, NAVY);
    drawLine(x+20, y+36, x+220, y+36, GRAY, 1);
  } else if (id === "kyiv") {
    fillRect(x, y, 241, 40, [28, 38, 64]);
    fillCircle(x+28, y+10, 5, [240, 235, 200]);
    const bs = [[6,26,18],[36,20,24],[66,30,14],[150,24,20],[196,28,16],[222,18,22]];
    for (const b of bs) fillRect(x+b[0], y+40-b[2], b[1], b[2], [16, 22, 40]);
    for (const b of bs)
      for (let i = 0; i < 4; i++)
        fillRect(x+b[0]+3+i*6, y+40-b[2]+5+((i*5)%11), 2, 2, [250, 210, 90]);
    fillStar(x+120, y+14, 11, 4, 8, [250, 180, 60]);
    fillStar(x+120, y+14, 6, 2, 8, [255, 230, 150]);
    fillStar(x+88, y+26, 5, 2, 8, [250, 180, 60]);
  } else if (id === "tanker") {
    fillRect(x, y, 241, 40, [245, 224, 178]);
    fillRect(x, y+24, 241, 16, [110, 150, 170]);
    toneDots(x+2, y+25, 237, 13, [150, 180, 195], 5, 3);
    fillCircle(x+205, y+9, 6, [245, 170, 60]);
    const cont = [[176,44,38],[31,58,95],[30,122,60],[200,140,40]];
    for (let i = 0; i < 4; i++) fillRect(x+40+i*18, y+16, 14, 6, cont[i]);
    fillRect(x+120, y+14, 20, 8, [240, 240, 240]);
    fillRect(x+126, y+9, 8, 5, [240, 240, 240]);
    fillPoly([[x+30,y+22],[x+150,y+22],[x+142,y+30],[x+40,y+30]], [60, 60, 66]);
    fillRect(x+36, y+27, 108, 3, RED);
    for (let i = 0; i < 6; i++)
      drawLine(x+16+i*38, y+34, x+28+i*38, y+34, WHITE, 1);
  } else if (id === "capitol") {
    fillRect(x, y, 241, 40, [228, 233, 240]);
    fillRect(x+52, y+28, 28, 7, [203, 212, 226]);
    fillRect(x+160, y+28, 28, 7, [203, 212, 226]);
    fillHalfDisc(x+120, y+18, 13, NAVY);
    fillRect(x+119, y+0, 2, 6, NAVY);
    fillRect(x+104, y+18, 32, 4, [203, 212, 226]);
    fillRect(x+84, y+24, 72, 3, [203, 212, 226]);
    for (let i = 0; i < 6; i++) fillRect(x+88+i*11, y+27, 5, 8, [203, 212, 226]);
    fillRect(x+80, y+35, 80, 3, [203, 212, 226]);
  } else if (id === "parliament") {
    fillRect(x, y, 241, 40, [238, 231, 214]);
    fillRect(x+14, y+3, 76, 33, [226, 220, 204]);
    fillPoly([[x+18,y+14],[x+52,y+5],[x+86,y+14]], [150, 60, 40]);
    fillRect(x+22, y+14, 60, 3, [250, 248, 240]);
    for (let i = 0; i < 5; i++) fillRect(x+26+i*12, y+17, 6, 12, [250, 248, 240]);
    fillRect(x+18, y+29, 68, 3, [250, 248, 240]);
    drawLine(x+130, y+34, x+225, y+34, INK, 1);
    const bars = [[132,10],[152,16],[172,22],[192,30]];
    bars.forEach((b, i) => fillRect(x+b[0], y+34-b[1], 14, b[1], i === 3 ? RED : NAVY));
  } else if (id === "starlink") {
    fillRect(x, y, 241, 40, [18, 24, 44]);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 90; i++)
      setPx(x+4+Math.floor(rnd()*(241-8)), y+3+Math.floor(rnd()*34), [230, 235, 255]);
    fillRect(x+64, y+14, 28, 13, [60, 90, 170]);
    fillRect(x+126, y+14, 28, 13, [60, 90, 170]);
    for (let i = 1; i < 3; i++) {
      drawLine(x+64+i*10, y+14, x+64+i*10, y+27, [40, 60, 120], 1);
      drawLine(x+126+i*10, y+14, x+126+i*10, y+27, [40, 60, 120], 1);
    }
    fillRect(x+96, y+16, 26, 9, [200, 205, 215]);
    fillRect(x+168, y+6, 10, 7, [60, 90, 170]);
    fillRect(x+194, y+6, 10, 7, [60, 90, 170]);
    fillRect(x+180, y+7, 12, 5, [200, 205, 215]);
    for (let i = 0; i < 5; i++) setPx(x+150+i*6, y+13-i, [180, 200, 255]);
  } else if (id === "fence") {
    fillRect(x, y, 241, 40, [233, 230, 218]);
    for (let i = 0; i < 9; i++)
      drawLine(x+14+i*16, y+8, x+14+i*16, y+32, GRAY, 2);
    drawLine(x+10, y+13, x+150, y+13, GRAY, 1);
    drawLine(x+10, y+21, x+150, y+21, GRAY, 1);
    drawLine(x+10, y+29, x+150, y+29, GRAY, 1);
    fillRect(x+168, y+20, 6, 14, INK);
    drawLine(x+172, y+20, x+232, y+8, INK, 4);
    for (let i = 0; i < 6; i++) {
      const bx = x+172+i*10, by = y+20-i*2;
      drawLine(bx, by, bx+10, by-2, i % 2 ? WHITE : RED, 3);
    }
  } else if (id === "boat") {
    fillRect(x, y, 241, 40, [168, 200, 212]);
    fillRect(x, y, 241, 12, [200, 220, 230]);
    fillRect(x+96, y+12, 30, 8, [240, 238, 230]);
    fillRect(x+102, y+14, 6, 4, NAVY);
    fillRect(x+114, y+14, 6, 4, NAVY);
    toneDots(x+2, y+23, 237, 14, [190, 215, 225], 5, 5);
    fillPoly([[x+70,y+20],[x+150,y+20],[x+140,y+30],[x+80,y+30]], [120, 80, 50]);
    ring(x+185, y+18, 8, 4, RED);
    fillRect(x+183, y+10, 4, 3, WHITE);
    fillRect(x+183, y+24, 4, 3, WHITE);
    fillRect(x+177, y+16, 3, 4, WHITE);
    fillRect(x+190, y+16, 3, 4, WHITE);
    for (let i = 0; i < 7; i++)
      drawLine(x+10+i*34, y+34, x+24+i*34, y+34, WHITE, 1);
  } else if (id === "bus") {
    fillRect(x, y, 241, 40, [226, 232, 220]);
    fillPoly([[x+120,y+30],[x+160,y+8],[x+200,y+30]], [140, 150, 140]);
    fillPoly([[x+170,y+30],[x+205,y+14],[x+235,y+30]], [120, 135, 125]);
    fillRect(x, y+32, 241, 8, [90, 90, 95]);
    fillRect(x+18, y+14, 86, 16, [190, 50, 44]);
    for (let i = 0; i < 5; i++) fillRect(x+24+i*16, y+17, 11, 6, [210, 230, 240]);
    fillCircle(x+36, y+31, 4, INK);
    fillCircle(x+86, y+31, 4, INK);
  } else if (id === "rain") {
    fillRect(x, y, 241, 40, [221, 226, 230]);
    fillRect(x+30, y+24, 30, 12, [240, 236, 226]);
    fillPoly([[x+26,y+24],[x+45,y+15],[x+64,y+24]], [150, 70, 55]);
    fillRect(x+150, y+26, 26, 10, [240, 236, 226]);
    fillPoly([[x+147,y+26],[x+163,y+18],[x+179,y+26]], [150, 70, 55]);
    for (const c of [[60,8],[90,6],[150,9],[185,7]]) {
      fillCircle(x+c[0], y+c[1], 8, [150, 158, 168]);
      fillCircle(x+c[0]+10, y+c[1]+2, 6, [150, 158, 168]);
    }
    for (let i = 0; i < 16; i++) {
      const rx = x+16+i*14, ry = y+16+((i*7)%10);
      drawLine(rx, ry, rx-3, ry+6, [90, 130, 180], 1);
    }
  } else if (id === "ambulance") {
    fillRect(x, y, 241, 40, [238, 240, 234]);
    fillRect(x+160, y+6, 54, 28, [250, 250, 248]);
    borderRect(x+160, y+6, 54, 28, GRAY, 1);
    fillRect(x+185, y+12, 4, 8, RED);
    fillRect(x+183, y+14, 8, 4, RED);
    fillRect(x+16, y+16, 74, 14, WHITE);
    borderRect(x+16, y+16, 74, 14, GRAY, 1);
    fillRect(x+16, y+22, 74, 3, RED);
    fillRect(x+29, y+18, 10, 10, WHITE);
    fillRect(x+32, y+19, 4, 8, RED);
    fillRect(x+30, y+21, 8, 4, RED);
    fillRect(x+66, y+18, 16, 6, [190, 215, 230]);
    fillCircle(x+30, y+31, 4, INK);
    fillCircle(x+74, y+31, 4, INK);
  } else if (id === "church") {
    fillRect(x, y, 241, 40, [30, 38, 58]);
    fillCircle(x+205, y+9, 5, [240, 235, 200]);
    fillRect(x+86, y+18, 54, 16, [205, 198, 180]);
    fillHalfDisc(x+113, y+18, 12, [205, 198, 180]);
    fillRect(x+112, y+0, 2, 7, [230, 190, 90]);
    fillRect(x+109, y+2, 8, 2, [230, 190, 90]);
    fillRect(x+108, y+26, 10, 8, [90, 70, 50]);
    fillCircle(x+96, y+24, 3, [250, 210, 110]);
    fillCircle(x+130, y+24, 3, [250, 210, 110]);
    fillPoly([[x+150,y+34],[x+155,y+26],[x+160,y+34]], [240, 140, 40]);
    fillPoly([[x+166,y+34],[x+170,y+29],[x+174,y+34]], [250, 170, 60]);
  }
}

// ---------------------------------------------------------------- world map
// Dot-grid landmass: rows of [startCol, endCol] spans, 56 cols x 26 rows.
const MAP_ROWS = [
  [[4,12],[19,23],[31,52]],
  [[1,16],[20,22],[29,53]],
  [[1,18],[21,21],[25,25],[28,54]],
  [[2,19],[26,27],[28,54]],
  [[8,19],[26,26],[28,50],[52,53]],
  [[8,18],[26,31],[32,49]],
  [[8,18],[25,31],[33,48],[50,50]],
  [[8,17],[25,32],[34,47],[49,50]],
  [[8,17],[25,33],[34,46],[49,49]],
  [[8,16],[24,34],[35,46]],
  [[9,14],[24,35],[36,42],[44,47]],
  [[10,13],[24,35],[38,41],[43,46]],
  [[11,12],[25,35],[39,40],[43,45],[47,47]],
  [[15,18],[26,34],[43,48]],
  [[15,19],[27,33],[43,49]],
  [[15,20],[27,33],[44,51]],
  [[15,20],[27,33],[48,51]],
  [[15,21],[28,33],[46,50]],
  [[16,21],[28,33],[45,51]],
  [[16,21],[28,32],[34,34],[45,51]],
  [[16,20],[28,32],[46,50]],
  [[17,19],[29,31],[46,49],[54,54]],
  [[17,19],[53,54]],
  [[17,18]],
  [[17,18]],
  [[17,17]],
];

// [number, col, row, labelDx, labelDy]
const PINS = [
  [1, 46, 7, 6, -3], [2, 33, 8, -13, -10], [3, 33, 5, 6, -3],
  [4, 37, 10, 6, 0], [5, 16, 7, -13, -3], [6, 40, 9, 6, -2],
  [7, 36, 8, 0, -12], [8, 32, 4, -13, -3], [9, 25, 11, -13, -3],
  [10, 43, 11, 6, 3], [11, 10, 8, -14, 2], [12, 32, 9, -14, 5],
  [13, 34, 9, 5, -11],
];

function drawMap(x, y) {
  const land = [110, 118, 100];
  for (let r = 0; r < MAP_ROWS.length; r++)
    for (const s of MAP_ROWS[r])
      for (let c = s[0]; c <= s[1]; c++)
        fillRect(x + c * 4 + 1, y + r * 4 + 1, 2, 2, land);
  for (const p of PINS) {
    const px = x + p[1] * 4 + 2, py = y + p[2] * 4 + 2;
    fillCircle(px, py, 3, WHITE);
    fillCircle(px, py, 2, RED);
    drawText(px + p[3], py + p[4], String(p[0]), 1, RED, 1);
  }
}

// ---------------------------------------------------------------- data
const TILES = [
  { n: 1, scene: "train", kicker: "E. ASIA · CHINA — DIPLOMACY",
    head: "Kim ends his Beijing visit, heads home",
    detail: "First state visit since 1982 ends in talks and a banquet; Xi pledges closer ties.",
    source: "KCNA via Reuters", chip: "REPORTED" },
  { n: 2, scene: "un", kicker: "MIDDLE EAST · LEBANON — WAR",
    head: "UN: Israel war crimes in Lebanon",
    detail: "UN rights report finds reasonable grounds; Hezbollah attacks on civilians also war crimes.",
    source: "UN", chip: "OFFICIAL" },
  { n: 3, scene: "kyiv", kicker: "EUROPE · UKRAINE — WAR",
    head: "Kyiv hit again: 8 dead, embassies damaged",
    detail: "Drones hit the German embassy and opera area; a UK residence was hit the day before.",
    source: "Reuters", chip: "CONFIRMED" },
  { n: 4, scene: "tanker", kicker: "MIDDLE EAST · HORMUZ — ENERGY", tag: "WED HITS",
    head: "LNG tanker hit in Hormuz; oil near $96",
    detail: "UKMTO said a tanker was hit Wednesday; Guards said two more struck mines.",
    source: "UKMTO", chip: "REPORTED" },
  { n: 5, scene: "capitol", kicker: "N. AMERICA · U.S. — LAW",
    head: "Epstein files bill goes to Trump's desk",
    detail: "Senate passes it unanimously; the House voted 419-4.",
    source: "AP", chip: "CONFIRMED" },
  { n: 6, scene: "parliament", kicker: "S. ASIA · INDIA — POLITICS",
    head: "India passes delimitation bills, 363-166",
    detail: "Parliament grows toward 850 seats; women's reservation advances; Modi thanks MPs.",
    source: "The Hindu", chip: "CONFIRMED" },
  { n: 7, scene: "starlink", kicker: "MIDDLE EAST · IRAN — WAR",
    head: "Iran used Starlink in attacks on US forces",
    detail: "Tehran used SpaceX satellites in strikes, the Washington Post reports.",
    source: "Washington Post", chip: "REPORTED" },
  { n: 8, scene: "fence", kicker: "EUROPE · ESTONIA — BORDER",
    head: "Estonia shuts its Russia border indefinitely",
    detail: "All crossings shut over sabotage plots blamed on Moscow.",
    source: "AP", chip: "CONFIRMED" },
  { n: 9, scene: "boat", kicker: "AFRICA · MAURITANIA — SEA",
    head: "Mauritania boat toll put at 224",
    detail: "A Senegal official tells the BBC 171 of 395 aboard survived.",
    source: "BBC", chip: "REPORTED" },
  { n: 10, scene: "bus", kicker: "S.E. ASIA · MYANMAR — CRASH",
    head: "Myanmar bus crash kills at least 24",
    detail: "Students and staff among the dead.",
    source: "AP", chip: "CONFIRMED" },
  { n: 11, scene: "rain", kicker: "N. AMERICA · U.S. — WEATHER",
    head: "Storm threatens Southern California",
    detail: "Heavy rain and dangerous flooding feared.",
    source: "NWS", chip: "CONFIRMED" },
  { n: 12, scene: "ambulance", kicker: "MIDDLE EAST · GAZA — WAR",
    head: "Two MSF staff killed in Gaza clinic strike",
    detail: "Israeli strike hits the clinic; MSF condemns the deaths.",
    source: "MSF", chip: "CONFIRMED" },
  { n: 13, scene: "church", kicker: "MIDDLE EAST · W. BANK — VIOLENCE",
    head: "Settlers set fire to two West Bank churches",
    detail: "Extremist attack on the churches; condemnation follows.",
    source: "AP", chip: "REPORTED" },
];

// [number, headline, source] — stories 14-44, one line each.
const ALSO = [
  [14, "Kharkiv bus station strike kills 6, wounds 12", "AP"],
  [15, "EU boards 'shadow fleet' ship in Arabian Sea", "BBC"],
  [16, "MT Glasgow hit in Hormuz; 2 Indians safe", "ANI"],
  [17, "PNG rejects Bougainville independence", "AP"],
  [18, "DR Congo halts cobalt exports", "Reuters"],
  [19, "NASA grows strawberries in ISS chambers", "NASA"],
  [20, "Dire-wolf pups join pack of five", "Colossal"],
  [21, "Uganda mourns singer Jose Chameleone, 47", "BBC"],
  [22, "India-New Zealand Test series ends in draw", "ESPN"],
  [23, "South Africa beat Bangladesh by 6 wickets", "ESPN"],
  [24, "England seal T20I series 3-2 over Australia", "BBC"],
  [25, "Four Indian women boxers reach world finals", "TOI"],
  [26, "Rupee falls to near 2-week low vs dollar", "Reuters"],
  [27, "RBI policy in focus amid inflation", "Reuters"],
  [28, "Gold in focus ahead of US Fed meeting", "Reuters"],
  [29, "UK Parliament bans smart glasses on grounds", "BBC"],
  [30, "Australia GDP slows to 1.9%, misses", "The West"],
  [31, "Judge halts Hasan firing-squad execution", "AP"],
  [32, "Argentina Falklands oil bid rejected", "Reuters"],
  [33, "Kim: China ties are 'first strategic task'", "KCNA"],
  [34, "Rubio warns Russia war may spread", "AP"],
  [35, "NATO aid to Ukraine totals €67bn", "NATO"],
  [36, "Israel: Arrow-4 missile defence tests pass", "Israel"],
  [37, "Gazprom halts gas shipments to Europe", "Reuters"],
  [38, "FAA: fault found in US air chaos, $10.1bn", "FAA"],
  [39, "Tusk accuses predecessors of Pegasus wiretap", "AP"],
  [40, "African nations seek a stake in De Beers", "Reuters"],
  [41, "Russia aims back by decade's end", "TASS"],
  [42, "AAP MLAs quit, join BJP before Punjab polls", "TOI"],
  [43, "122 bodies found in Cape Town, police probe", "BBC"],
  [44, "Haiti opens hospital in triumph over gangs", "AP"],
];

const DATECHECK = [
  "Alaska 7.5 quake, tsunami — 29-30 Nov",
  "Mexico 6.8 quake in Chiapas — 30 Nov",
  "China space-weapon test — rep. 1 Dec",
  "Kim's train reaches Beijing — 1 Dec",
  "Buffett died Tue — 1 Dec",
  "Caine died Tue — 1 Dec",
  "Gukesh-Sindarov Game 7 — 2 Dec",
  "Gaia Data Release 4 unveiled — 2 Dec",
];

const TIMELINE = [
  ["OVERNIGHT", "Kim ends Beijing visit"],
  ["MORNING", "UN: war crimes in Lebanon"],
  ["MIDDAY", "Kyiv hit, 8 dead"],
  ["AFTERNOON", "Epstein bill to Trump"],
  ["EVENING", "Estonia border shut"],
  ["TONIGHT", "Gukesh Game 8 today"],
];

const NUMBERS = [
  "8 dead in Kyiv strikes",
  "224 Mauritania boat toll",
  "363-166 India delimitation vote",
  "419-4 House vote, Epstein bill",
  "$96 oil on Hormuz fears",
  "850 seats in India's parliament",
  "€67bn NATO aid to Ukraine",
  "24 dead in Myanmar bus crash",
];

const REGION_LINE =
  "E. ASIA 2 · MIDDLE EAST 7 · EUROPE 10 · AFRICA 6 · N. AMERICA 6 · " +
  "S. ASIA 6 · S.E. ASIA 1 · OCEANIA 2 · S. AMERICA 1 · WORLD 3";

// ---------------------------------------------------------------- layout
const TILE_W = 243, TILE_H = 146;
const GRID_X = [16, 265, 514, 763];
const GRID_Y = [204, 355, 506, 657];

function chipColor(chip) {
  if (chip === "CONFIRMED") return GREEN;
  if (chip === "REPORTED") return AMBER;
  return NAVY;
}

function drawTile(t, x, y) {
  borderRect(x, y, TILE_W, TILE_H, INK, 1);
  drawScene(t.scene, x + 1, y + 1);
  // number badge on the scene
  fillRect(x + 5, y + 5, 15, 15, RED);
  const ns = String(t.n);
  drawText(x + 5 + Math.round((15 - (ns.length * 6 - 1)) / 2), y + 9, ns, 1, WHITE, 1);
  if (t.tag) {
    const tw = textW(t.tag, 1) + 6;
    fillRect(x + 241 - tw, y + 4, tw, 11, CREAM);
    borderRect(x + 241 - tw, y + 4, tw, 11, NAVY, 1);
    drawText(x + 241 - tw + 3, y + 6, t.tag, 1, NAVY, 0);
  }
  drawText(x + 6, y + 45, t.n + " · " + t.kicker, 1, RED, 1);
  let cy = y + 56;
  for (const ln of wrap(t.head, 19)) {
    drawText(x + 6, cy, ln, 2, INK, 1);
    cy += 16;
  }
  cy += 2;
  for (const ln of wrap(t.detail, 38)) {
    drawText(x + 6, cy, ln, 1, BODY, 0);
    cy += 9;
  }
  drawText(x + 6, y + 134, "SOURCE: " + t.source, 1, GRAY, 0);
  const cw = textW(t.chip, 1) + 8;
  fillRect(x + TILE_W - 6 - cw, y + 131, cw, 12, chipColor(t.chip));
  drawText(x + TILE_W - 6 - cw + 4, y + 133, t.chip, 1, WHITE, 1);
}

function drawMapTile(x, y) {
  borderRect(x, y, TILE_W, TILE_H, INK, 1);
  fillRect(x + 1, y + 1, TILE_W - 2, TILE_H - 2, PANEL);
  for (let gx = 25; gx < TILE_W - 4; gx += 16) fillRect(x + gx, y + 16, 1, 108, [226, 219, 196]);
  for (let gy = 32; gy < 124; gy += 16) fillRect(x + 9, y + gy, 224, 1, [226, 219, 196]);
  toneDots(x + 9, y + 18, 224, 104, [228, 221, 199], 5, 11);
  drawText(x + 8, y + 7, "WHERE IT HAPPENED — PINS 1-13", 1, INK, 1);
  drawMap(x + 9, y + 18);
  drawText(x + 8, y + 130, "RED PINS MARK THE 13 TILE STORIES", 1, GRAY, 0);
}

function drawDateCheckTile(x, y) {
  borderRect(x, y, TILE_W, TILE_H, INK, 1);
  drawText(x + 8, y + 7, "DATE CHECK", 2, RED, 1);
  drawText(x + 8, y + 25, "THESE ARE NOT 3 DECEMBER", 1, INK, 1);
  let cy = y + 40;
  for (const item of DATECHECK) {
    drawText(x + 8, cy, item, 1, BODY, 0);
    cy += 12;
  }
}

function drawNumbersTile(x, y) {
  borderRect(x, y, TILE_W, TILE_H, INK, 1);
  drawText(x + 8, y + 7, "THE DAY IN NUMBERS", 2, INK, 1);
  let cy = y + 30;
  for (const item of NUMBERS) {
    drawText(x + 8, cy, item, 1, INK, 0);
    cy += 13;
  }
}

function compose() {
  fillRect(-2, -2, W + 4, H + 4, PAPER);
  // Newsprint halftone screen over the bare paper (everything else paints
  // over it) — a visible print texture, not noise.
  toneDots(0, 0, W, H, [236, 230, 211], 6, 23);

  // Masthead
  drawText(16, 12, "THE WORLD IN ONE DAY", 2, RED, 1);
  const stat = "44 STORIES · 10 REGIONS";
  drawText(1024 - 16 - textW(stat, 2), 12, stat, 2, RED, 1);
  drawTextC(515, 35, "THURSDAY 3 DECEMBER 2026", 6, RED, 3);
  drawTextC(512, 32, "THURSDAY 3 DECEMBER 2026", 6, INK, 3);
  drawTextC(512, 80,
    "KIM ENDS BEIJING VISIT · UN: WAR CRIMES IN LEBANON · KYIV HIT, 8 DEAD",
    2, INK, 0);
  fillRect(16, 100, 992, 3, INK);
  fillRect(16, 105, 992, 1, INK);

  // Stats strip
  const stats = ["44 STORIES", "10 REGIONS", "20 SOURCES"];
  for (let i = 0; i < 3; i++) {
    const bx = 16 + i * 333;
    borderRect(bx, 112, 325, 36, INK, 1);
    drawTextC(bx + 162, 123, stats[i], 2, INK, 1);
  }
  drawTextC(512, 154, REGION_LINE, 1, GRAY, 0);

  // Timeline strip
  borderRect(16, 164, 992, 32, INK, 1);
  for (let i = 0; i < 6; i++) {
    const cx0 = 16 + i * 165;
    if (i > 0) fillRect(cx0, 164, 1, 32, HAIR);
    drawText(cx0 + 8, 170, TIMELINE[i][0], 1, RED, 1);
    drawText(cx0 + 8, 182, TIMELINE[i][1], 1, INK, 0);
  }

  // Story tiles + special panels (row-major; last row: tile 13, map,
  // date check, day in numbers)
  for (let i = 0; i < 13; i++) {
    const col = i % 4, row = Math.floor(i / 4);
    drawTile(TILES[i], GRID_X[col], GRID_Y[row]);
  }
  drawMapTile(GRID_X[1], GRID_Y[3]);
  drawDateCheckTile(GRID_X[2], GRID_Y[3]);
  drawNumbersTile(GRID_X[3], GRID_Y[3]);

  // AND ALSO — stories 14-44
  fillRect(16, 810, 992, 2, RED);
  drawText(16, 816, "AND ALSO — STORIES 14-44", 2, INK, 1);
  const colX = [16, 344, 672];
  ALSO.forEach((item, idx) => {
    const col = idx < 11 ? 0 : idx < 21 ? 1 : 2;
    const row = idx < 11 ? idx : idx < 21 ? idx - 11 : idx - 21;
    const ax = colX[col], ay = 836 + row * 10;
    let cx = drawText(ax, ay, item[0] + " ", 1, RED, 1);
    cx = drawText(cx, ay, item[1], 1, INK, 0);
    drawText(cx, ay, " — " + item[2], 1, GRAY, 0);
  });

  // Footer
  fillRect(16, 952, 992, 1, INK);
  drawTextC(512, 959,
    "EVERY STORY HERE HAPPENED, OR WAS FIRST REPORTED, ON THURSDAY 3 DECEMBER 2026 — IN ANY TIME ZONE. SOURCES ARE NAMED ON EACH STORY.",
    1, INK, 0);
  drawTextC(512, 971,
    "HOW SURE: OFFICIAL = AUTHORITY'S WORD · CONFIRMED = 2+ MAJOR OUTLETS · REPORTED = ONE OUTLET",
    1, GRAY, 0);
  fillRect(16, 984, 992, 2, INK);
}

// ---------------------------------------------------------------- main
compose();
const png = encodePNG(downsample());
fs.mkdirSync("/output", { recursive: true });
fs.writeFileSync("/output/entry.png", png);
console.log("wrote /output/entry.png:", png.length, "bytes");
