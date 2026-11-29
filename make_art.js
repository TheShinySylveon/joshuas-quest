// make_art.js — generates pixel-art sprites + backgrounds, pure Node (no deps)
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

/* ---------------- PNG encoder ---------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function pngEncode(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------------- sprite renderer ---------------- */
function renderGrid(rows, pal, W, scale, name) {
  const H = rows.length;
  const buf = Buffer.alloc(W * H * 4); // transparent
  for (let y = 0; y < H; y++) {
    const row = rows[y];
    if (row.length > W) throw new Error(name + ' row ' + y + ' too long: ' + row.length);
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const col = pal[ch];
      if (!col) throw new Error(name + ' row ' + y + ' unknown char "' + ch + '"');
      const i = (y * W + x) * 4;
      buf[i] = col[0]; buf[i + 1] = col[1]; buf[i + 2] = col[2]; buf[i + 3] = 255;
    }
  }
  if (scale <= 1) return { buf, w: W, h: H };
  const w2 = W * scale, h2 = H * scale;
  const b2 = Buffer.alloc(w2 * h2 * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const j = ((y * scale + dy) * w2 + (x * scale + dx)) * 4;
      b2[j] = buf[i]; b2[j + 1] = buf[i + 1]; b2[j + 2] = buf[i + 2]; b2[j + 3] = buf[i + 3];
    }
  }
  return { buf: b2, w: w2, h: h2 };
}

/* ---------------- Scale2x (smooth pixel diagonals) + nearest upscale ---------------- */
function getPx(buf, w, h, x, y) {
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const i = (y * w + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}
function eqPx(a, b) { return !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]; }
function scale2x(buf, w, h) {
  const w2 = w * 2, h2 = h * 2;
  const out = Buffer.alloc(w2 * h2 * 4);
  const nb = (x, y, c) => getPx(buf, w, h, x, y) || c;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const C = getPx(buf, w, h, x, y);
    const U = nb(x, y - 1, C), D = nb(x, y + 1, C), L = nb(x - 1, y, C), R = nb(x + 1, y, C);
    const p0 = (eqPx(U, L) && !eqPx(U, R) && !eqPx(L, D)) ? U : C;
    const p1 = (eqPx(U, R) && !eqPx(U, L) && !eqPx(R, D)) ? R : C;
    const p2 = (eqPx(D, L) && !eqPx(D, R) && !eqPx(L, U)) ? L : C;
    const p3 = (eqPx(D, R) && !eqPx(D, U) && !eqPx(R, L)) ? R : C;
    const put = (dx, dy, p) => { const j = ((y * 2 + dy) * w2 + (x * 2 + dx)) * 4; out[j] = p[0]; out[j + 1] = p[1]; out[j + 2] = p[2]; out[j + 3] = p[3]; };
    put(0, 0, p0); put(1, 0, p1); put(0, 1, p2); put(1, 1, p3);
  }
  return { buf: out, w: w2, h: h2 };
}
function nearest(src, w, h, s) {
  const w2 = w * s, h2 = h * s;
  const out = Buffer.alloc(w2 * h2 * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      const j = ((y * s + dy) * w2 + (x * s + dx)) * 4;
      out[j] = src[i]; out[j + 1] = src[i + 1]; out[j + 2] = src[i + 2]; out[j + 3] = src[i + 3];
    }
  }
  return { buf: out, w: w2, h: h2 };
}

/* ---------------- palettes ---------------- */
const O = [23, 21, 31]; // outline
const P = {
  josh: { o: O, C: [192, 57, 43], c: [142, 42, 31], H: [42, 31, 20], s: [234, 185, 141], e: [23, 21, 31], m: [138, 90, 68], T: [36, 64, 110], t: [58, 95, 146], w: [255, 255, 255], K: [201, 176, 108], D: [43, 40, 51] },
  shark: { o: O, g: [157, 177, 196], G: [100, 120, 138], w: [244, 246, 248], r: [192, 57, 43], t: [255, 255, 255], e: [23, 21, 31], f: [100, 120, 138] },
  suit: { o: O, H: [58, 47, 38], s: [232, 190, 145], e: [23, 21, 31], S: [42, 51, 80], w: [255, 255, 255], r: [192, 57, 43], D: [43, 40, 51] },
  truck: { o: O, R: [192, 57, 43], w: [238, 240, 242], L: [158, 196, 232], D: [43, 40, 51], g: [107, 122, 138] },
  oldman: { o: O, H: [232, 230, 223], s: [224, 178, 138], e: [23, 21, 31], g: [143, 141, 132], c: [122, 92, 62], k: [79, 58, 38], D: [43, 40, 51], w: [240, 240, 240] },
  boss: { o: O, h: [90, 18, 32], H: [23, 21, 31], s: [230, 186, 142], e: [23, 21, 31], m: [120, 60, 50], R: [160, 31, 47], r: [110, 22, 34], w: [255, 255, 255], t: [23, 21, 31], G: [63, 125, 58], D: [23, 21, 31] },
  pack: { o: O, g: [201, 204, 212], G: [154, 160, 171], c: [192, 57, 43], b: [58, 110, 165], w: [255, 255, 255] },
  shield: { o: O, B: [58, 110, 165], w: [240, 244, 250], d: [30, 60, 100] },
};

/* ---------------- sprites (32x32) ---------------- */
const SPRITE_DEFS = {
  josh: {
    rows: [
      "................................",
      "........oooooooooooooooo........",
      "........oCCCCCCCCCCCCCCo........",
      "........oCCCCCCooCCCCCCo........",
      "........occcccccccccccco........",
      "........osssssssssssssso........",
      "........oHssssssssssssHo........",
      "........oswessssssssewso........",
      "........osesssssssssseso........",
      "........osssssssssssssso........",
      "........osssssssosssssso........",
      "........osssssmmssssssso........",
      "........osssssssssssssso........",
      "........osssssssssssssso........",
      ".........osssssssssssso.........",
      "............osssssso............",
      "........oTTTTTTTTTTTTTTo........",
      "........oTTTTTTTTTTTTTTo........",
      "........oTTTwwTTTTwwTTTo........",
      ".......osTTTTTTTTTTTTTTso.......",
      ".......osTTTTTTTTTTTTTTso.......",
      ".......oTTttttttttttttTTo.......",
      ".......oKKKKKKKKKKKKKKKKo.......",
      ".......oKKKKKKKKKKKKKKKKo.......",
      ".........osssss..ssssso.........",
      ".........osssss..ssssso.........",
      ".........owwwww..wwwwwo.........",
      ".........oDDDDD..DDDDDo.........",
      "..........oooooooooooo..........",
      "................................",
      "................................",
      "................................",
    ],
  },
  shark: {
    rows: [
      "................................",
      "................................",
      "................................",
      "................................",
      "...................o............",
      "..................ooo...........",
      ".................ooooo..........",
      "................ooooooo.........",
      "................offffffo........",
      "...............offffffffo.......",
      "...............offffffffo.......",
      "..............ooooooooooo.......",
      "..oooooooooooooooooooooooo......",
      "..oggggggggggggggggggggggo.....",
      "..ogggoeggggggggggggggggggo.....",
      "..oggggggggggggggggggggggo.....",
      "..oggggggggggGGGGGGggggggo.....",
      "..orrrttttttggggggggggggggo.....",
      "..orrrttttttwwwwwwwwwwwwwwwo....",
      "..owwwwwwwwwwwwwwwwwwwwwwwwo....",
      "..oooooooooooooooooooooooo......",
      "...oooooooooooooGGGGGooo........",
      ".....ooooooooooGGGGGoo..........",
      ".........oooooGGoo..............",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
    ],
  },
  suit: {
    rows: [
      "................................",
      "........oooooooooooooooo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHHHHHHHHHo........",
      "........osssssssssssssso........",
      "........osssssssssssssso........",
      "........oseesssssssseeso........",
      "........oseesssssssseeso........",
      "........osssssssssssssso........",
      "........ossssssossssssso........",
      "........osssssssssssssso........",
      ".........osssssssssssso.........",
      "............osssssso............",
      "........oSSSSSSSSSSSSSSo........",
      "........oSSwwwSSSSwwwSSo........",
      "........oSSwrrwSSwrrwSSo........",
      "........oSSwrrwSSwrrwSSo........",
      "........oSSwwrrSSrrwwSSo........",
      "........oSSSwwrrrrwwSSSo........",
      "........oSSSSSrrrrSSSSSo........",
      "........oSSSSSSrrSSSSSSo........",
      "........oSSSSSSSSSSSSSSo........",
      ".......ossSSSSSSSSSSSSsso.......",
      ".........osssss..ssssso.........",
      ".........osssss..ssssso.........",
      ".........oSSSSS..SSSSSo.........",
      ".........oSSSSS..SSSSSo.........",
      ".........oDDDDD..DDDDDo.........",
      "..........oooooooooooo..........",
      "................................",
      "................................",
    ],
  },
  truck: {
    rows: [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "........oooooooooooooooooooo....",
      "........oRRRRRRRooowwwwwwwwwo...",
      "........oRLLLLRRooowwwwwwwwwo...",
      "........oRLLLLRRooowwwwwwwwwo...",
      "........oRRRRRRRooowwwwwwwwwo...",
      "........oRRRRRRRooowwwwwwwwwo...",
      "........oRRRRRRRooowwwwwwwwwo...",
      "........ooooooooooooooooooooo...",
      "........oDDDDDDo.....oDDDDDDo...",
      ".......oDDDDDDDo....oDDDDDDDo...",
      ".......oDDDDDDDo....oDDDDDDDo...",
      ".......ooooooooo....ooooooooo...",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
    ],
  },
  oldman: {
    rows: [
      "................................",
      "........oooooooooooooooo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHssssssssHHHo........",
      "........osssssssssssssso........",
      "........osggggs..sggggso........",
      "........osgsesg..gsesgso........",
      "........osggggs..sggggso........",
      "........ossssssosssssso.........",
      "........osssssssssssssso........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHHHHHHHHHo........",
      ".........oHHHHHHHHHHHHo.........",
      "..........ooHHHHHHHoo...........",
      "........occccccccccccccco.......",
      "........occccccccccccccco.......",
      "........occccccccccccccco.......",
      ".......osccccccccccccccso.......",
      ".......osccccccccccccccsok......",
      ".......okccccccccccccccsok......",
      "........occccccccccccccco.......",
      ".........occcccccccccco.........",
      ".........oDDDDD..DDDDDok........",
      ".........oDDDDD..DDDDDok........",
      ".........oDDDDD..DDDDDok........",
      "..........ooooooooooook.........",
      "................................",
      "................................",
      "................................",
      "................................",
    ],
  },
  boss: {
    rows: [
      "................................",
      "........ohho........ohho........",
      "........ohhho......ohhho........",
      "........ooooo......ooooo........",
      "........oHHHHHHHHHHHHHHo........",
      "........oHHHHHHsHHHHHHo........",
      "........oHHHHHsssHHHHHo........",
      "........osssssssssssssso........",
      "........ossees....seesso........",
      "........ossssssosssssso.........",
      "........osssssssssssssso........",
      "........ossssmmsssssssso........",
      "........osssssssssssssso........",
      ".........osssssssssssso.........",
      "........oRRRRRRRRRRRRRRo........",
      "........oRwwRRRRRRRwwRRo........",
      "........oRwttRRRRRttwRRo........",
      "........oRwttRRRRRttwRRo........",
      "........oRwwRRttRRwwRRRo........",
      "........oRRRRRttRRRRRRRo........",
      "........oRRRRRttRRRRRRRo........",
      "........oRRRRRRRRRRRRRRo........",
      ".......osRRRRRRRRRRRRRRso.......",
      ".......osGRRRRRRRRRRRRRso.......",
      ".........oRRRRR..RRRRRo.........",
      ".........oRRRRR..RRRRRo.........",
      ".........oDDDDD..DDDDDo.........",
      "..........oooooooooooo..........",
      "................................",
      "................................",
      "................................",
      "................................",
    ],
  },
};

/* ---------------- item icons (20x20) ---------------- */
const ITEM_DEFS = {
  pack: {
    rows: [
      "......oooooooo......",
      ".....ogggggggo......",
      ".....ogGGGGGGGo.....",
      ".....ogGcccccGo.....",
      ".....ogGcbbbcGo.....",
      ".....ogGcbbbcGo.....",
      ".....ogGcbbbcGo.....",
      ".....ogGcccccGo.....",
      ".....ogGGGGGGGo.....",
      ".....oggggggggo.....",
      ".....ogGGGGGGGo.....",
      ".....ogGwwwwwGo.....",
      ".....ogGwwwwwGo.....",
      ".....ogGGGGGGGo.....",
      ".....oggggggggo.....",
      "......oooooooo......",
    ],
  },
  shield: {
    rows: [
      ".......oooooo.......",
      "......oBBBBBBo......",
      ".....oBwwwwwBo......",
      ".....oBwwwwwBo......",
      ".....oBwwwwwBo......",
      ".....oBBBBBBBo......",
      "......oBBBBBo.......",
      "......oBBBBBo.......",
      ".....oBwwwwwBo......",
      ".....oBwwwwwBo......",
      "....oBBwwwwwBBo.....",
      "....oBwwwwwwwBo.....",
      "...oBBwwwwwwwBBo....",
      "...oBwwwwwwwwwBo....",
      "...oBwwwwwwwwwBo....",
      "...oBBwwwwwwwBBo....",
      "....oBBwwwwwBBo.....",
      ".....oBBwwwBBo......",
      "......oBBBBBo.......",
      ".......ooooo........",
    ],
  },
};

/* ---------------- star (polygon rasterization) ---------------- */
function starBuf(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2, cy = size / 2, R = size * 0.46, r = R * 0.45;
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = (i % 2 === 0) ? R : r;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  const inside = (x, y) => {
    let inP = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inP = !inP;
    }
    return inP;
  };
  const gold = [233, 196, 106], dark = [176, 138, 60], o = [23, 21, 31];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (inside(x + 0.5, y + 0.5)) {
      // dark lower half for depth
      const c = y > cy ? dark : gold;
      const i = (y * size + x) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255;
    }
  }
  return { buf, w: size, h: size };
}

/* ================= BACKGROUNDS (320x240 logical, rendered at BGS_SCALE) ================= */
const BGS_SCALE = 2;
const BW = 320 * BGS_SCALE, BH = 240 * BGS_SCALE;
function newBuf() { return Buffer.alloc(BW * BH * 4); }
function setPx(b, x, y, c) {
  if (x < 0 || y < 0 || x >= BW || y >= BH) return;
  const i = (y * BW + x) * 4;
  b[i] = c[0]; b[i + 1] = c[1]; b[i + 2] = c[2]; b[i + 3] = 255;
}
function rect(b, x, y, w, h, c) {
  const X = x * BGS_SCALE, Y = y * BGS_SCALE, W = w * BGS_SCALE, H = h * BGS_SCALE;
  for (let yy = Y; yy < Y + H; yy++) for (let xx = X; xx < X + W; xx++) setPx(b, xx, yy, c);
}
function lerpC(a, b2, t) {
  return [Math.round(a[0] + (b2[0] - a[0]) * t), Math.round(a[1] + (b2[1] - a[1]) * t), Math.round(a[2] + (b2[2] - a[2]) * t)];
}
function hgrad(b, y0, y1, c1, c2, dither) {
  y0 *= BGS_SCALE; y1 *= BGS_SCALE;
  for (let y = y0; y < y1; y++) {
    const t = (y - y0) / Math.max(1, y1 - y0 - 1);
    const c = lerpC(c1, c2, t);
    for (let x = 0; x < BW; x++) {
      let col = c;
      if (dither) {
        const n = ((x + y) & 1) ? 4 : -4;
        col = [Math.max(0, Math.min(255, c[0] + n)), Math.max(0, Math.min(255, c[1] + n)), Math.max(0, Math.min(255, c[2] + n))];
      }
      setPx(b, x, y, col);
    }
  }
}
function vgradRect(b, x0, y0, w, h, c1, c2, dither) {
  x0 *= BGS_SCALE; y0 *= BGS_SCALE; w *= BGS_SCALE; h *= BGS_SCALE;
  for (let y = y0; y < y0 + h; y++) {
    const t = (y - y0) / Math.max(1, h - 1);
    const c = lerpC(c1, c2, t);
    for (let x = x0; x < x0 + w; x++) {
      let col = c;
      if (dither) {
        const n = ((x + y) & 1) ? 3 : -3;
        col = [Math.max(0, Math.min(255, c[0] + n)), Math.max(0, Math.min(255, c[1] + n)), Math.max(0, Math.min(255, c[2] + n))];
      }
      setPx(b, x, y, col);
    }
  }
}
function circle(b, cx, cy, r, c) {
  cx *= BGS_SCALE; cy *= BGS_SCALE; r *= BGS_SCALE;
  for (let dy = -r; dy <= r; dy++) {
    const dx = Math.round(Math.sqrt(r * r - dy * dy));
    for (let x = cx - dx; x <= cx + dx; x++) setPx(b, x, cy + dy, c);
  }
}
function line(b, x0, y0, x1, y1, c, wd) {
  wd = (wd || 1) * BGS_SCALE;
  x0 *= BGS_SCALE; y0 *= BGS_SCALE; x1 *= BGS_SCALE; y1 *= BGS_SCALE;
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let s = 0; s <= steps; s++) {
    const x = Math.round(x0 + (x1 - x0) * s / steps);
    const y = Math.round(y0 + (y1 - y0) * s / steps);
    for (let dy = 0; dy < wd; dy++) for (let dx = 0; dx < wd; dx++) setPx(b, x + dx, y + dy, c);
  }
}
/* tiny 3x5 font */
const FONT = {
  'T': ["111", "010", "010", "010", "010"],
  'C': ["111", "100", "100", "100", "111"],
  'G': ["111", "100", "101", "101", "111"],
  'E': ["111", "100", "110", "100", "111"],
  'M': ["101", "111", "111", "101", "101"],
  'P': ["111", "101", "111", "100", "100"],
  'I': ["010", "010", "010", "010", "010"],
  'R': ["110", "101", "110", "101", "101"],
  'O': ["111", "101", "101", "101", "111"],
  'L': ["100", "100", "100", "100", "111"],
  'D': ["110", "101", "101", "101", "110"],
  'A': ["111", "101", "111", "101", "101"],
  'B': ["110", "101", "110", "101", "110"],
  'U': ["101", "101", "101", "101", "111"],
  'Y': ["101", "101", "010", "010", "010"],
  '&': ["010", "101", "010", "101", "101"],
  '!': ["010", "010", "010", "000", "010"],
  ' ': ["000", "000", "000", "000", "000"],
};
function drawText(b, x, y, str, c, scale) {
  scale = scale || 1;
  let cx = x;
  for (const ch of str.toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 3; gx++) {
      if (g[gy][gx] === '1') rect(b, cx + gx * scale, y + gy * scale, scale, scale, c);
    }
    cx += 4 * scale;
  }
}

/* --- background builders --- */
function bgParking() {
  const b = newBuf();
  hgrad(b, 0, 130, [150, 205, 235], [222, 242, 250], true);
  circle(b, 262, 40, 15, [250, 235, 170]);
  // distant strip mall
  rect(b, 0, 95, 320, 36, [176, 188, 196]);
  rect(b, 10, 105, 46, 26, [146, 158, 168]);
  rect(b, 70, 100, 60, 31, [156, 168, 178]);
  rect(b, 150, 108, 44, 23, [146, 158, 168]);
  rect(b, 208, 102, 102, 29, [156, 168, 178]);
  for (const wx of [20, 30, 84, 100, 116, 164, 178, 222, 242, 262, 282, 298]) rect(b, wx, 112, 6, 7, [90, 100, 112]);
  // asphalt
  hgrad(b, 130, 240, [70, 74, 82], [88, 92, 100], true);
  rect(b, 0, 130, 320, 3, [226, 196, 106]); // curb
  // parking lines
  for (const sx of [36, 116, 196, 276]) rect(b, sx, 175, 42, 3, [236, 238, 240]);
  // oil stains
  circle(b, 90, 215, 8, [52, 56, 64]);
  circle(b, 250, 205, 6, [52, 56, 64]);
  return b;
}

function bgOffice() {
  const b = newBuf();
  hgrad(b, 0, 150, [214, 202, 178], [196, 184, 160], true);
  rect(b, 0, 140, 320, 10, [158, 142, 116]); // wainscot
  // window with sky
  rect(b, 196, 26, 74, 78, [110, 98, 85]);
  vgradRect(b, 200, 30, 66, 70, [170, 215, 240], [230, 246, 252], true);
  rect(b, 231, 30, 4, 70, [110, 98, 85]);
  rect(b, 200, 62, 70, 4, [110, 98, 85]);
  // clock
  circle(b, 62, 48, 16, [250, 248, 240]);
  circle(b, 62, 48, 13, [240, 236, 226]);
  rect(b, 61, 36, 2, 9, [60, 55, 50]); rect(b, 62, 46, 7, 2, [60, 55, 50]);
  // T&T poster
  rect(b, 84, 44, 58, 42, [122, 92, 62]);
  rect(b, 88, 48, 50, 34, [245, 240, 228]);
  drawText(b, 100, 60, "T&T", [160, 31, 47], 2);
  // plant
  rect(b, 300, 108, 16, 20, [122, 92, 62]);
  circle(b, 308, 96, 10, [84, 140, 84]);
  // floor
  hgrad(b, 150, 240, [142, 128, 104], [122, 110, 90], true);
  for (let y = 165; y < 240; y += 14) rect(b, 0, y, 320, 2, [104, 94, 78]);
  // filing cabinet
  rect(b, 8, 118, 40, 72, [132, 140, 150]);
  rect(b, 12, 128, 32, 4, [100, 108, 118]); rect(b, 12, 142, 32, 4, [100, 108, 118]); rect(b, 12, 156, 32, 4, [100, 108, 118]);
  // desk
  rect(b, 120, 196, 130, 12, [122, 92, 62]);
  rect(b, 126, 206, 8, 34, [100, 74, 50]); rect(b, 236, 206, 8, 34, [100, 74, 50]);
  rect(b, 140, 190, 24, 8, [245, 244, 238]); rect(b, 170, 192, 18, 6, [245, 244, 238]);
  return b;
}

function bgHighway() {
  const b = newBuf();
  hgrad(b, 0, 120, [168, 216, 240], [232, 248, 252], true);
  circle(b, 258, 34, 14, [250, 235, 170]);
  // mountains
  rect(b, 0, 88, 70, 34, [143, 163, 173]);
  rect(b, 30, 74, 60, 48, [143, 163, 173]);
  rect(b, 190, 80, 90, 42, [125, 146, 158]);
  rect(b, 240, 70, 80, 52, [125, 146, 158]);
  // billboard
  rect(b, 44, 34, 64, 34, [120, 110, 96]);
  rect(b, 48, 38, 56, 26, [240, 238, 230]);
  rect(b, 54, 42, 20, 18, [192, 57, 43]);
  rect(b, 58, 45, 12, 12, [240, 238, 230]);
  drawText(b, 78, 50, "BUY!", [23, 21, 31], 1);
  rect(b, 68, 68, 16, 16, [120, 110, 96]);
  // road
  hgrad(b, 118, 240, [63, 67, 73], [74, 78, 84], true);
  rect(b, 0, 118, 320, 3, [232, 236, 240]); // horizon edge
  rect(b, 0, 222, 320, 2, [232, 236, 240]); // bottom edge
  for (const dx of [20, 100, 180, 260]) rect(b, dx, 168, 36, 4, [232, 196, 74]);
  // guard rail right
  rect(b, 296, 128, 4, 112, [190, 196, 202]);
  rect(b, 288, 130, 20, 3, [200, 206, 212]);
  rect(b, 288, 170, 20, 3, [200, 206, 212]);
  rect(b, 288, 210, 20, 3, [200, 206, 212]);
  return b;
}

function bgFlea() {
  const b = newBuf();
  hgrad(b, 0, 64, [184, 216, 232], [224, 240, 248], true);
  // awning stripes
  for (let x = 0; x < 320; x += 20) rect(b, x, 64, 20, 46, (x / 20) % 2 ? [192, 57, 43] : [238, 238, 238]);
  rect(b, 0, 108, 320, 4, [23, 21, 31]);
  // booth wall + shelves
  hgrad(b, 112, 240, [170, 138, 104], [150, 120, 90], true);
  rect(b, 0, 112, 8, 128, [122, 92, 62]);
  rect(b, 312, 112, 8, 128, [122, 92, 62]);
  rect(b, 16, 132, 288, 5, [122, 92, 62]);
  rect(b, 16, 172, 288, 5, [122, 92, 62]);
  // bunting flags
  for (let i = 0; i < 8; i++) {
    const fx = 20 + i * 38;
    const col = [i % 2 ? [58, 110, 165] : [233, 196, 106]];
    line(b, fx, 116, fx + 12, 122, col[0], 2); line(b, fx, 116, fx - 12, 122, col[0], 2);
  }
  // tables with card boxes
  rect(b, 30, 196, 120, 10, [122, 92, 62]);
  rect(b, 170, 196, 120, 10, [122, 92, 62]);
  rect(b, 38, 208, 10, 26, [100, 74, 50]); rect(b, 138, 208, 10, 26, [100, 74, 50]);
  rect(b, 178, 208, 10, 26, [100, 74, 50]); rect(b, 278, 208, 10, 26, [100, 74, 50]);
  const boxCols = [[192, 57, 43], [58, 110, 165], [63, 125, 58], [233, 196, 106], [160, 31, 47]];
  for (let i = 0; i < 5; i++) {
    rect(b, 48 + i * 18, 178, 14, 18, boxCols[i]);
    rect(b, 52 + i * 18, 182, 6, 6, [240, 240, 235]);
  }
  for (let i = 0; i < 5; i++) {
    rect(b, 188 + i * 18, 178, 14, 18, boxCols[(i + 2) % 5]);
    rect(b, 192 + i * 18, 182, 6, 6, [240, 240, 235]);
  }
  // ground
  hgrad(b, 216, 240, [120, 104, 82], [104, 90, 72], true);
  return b;
}

function bgBoss() {
  const b = newBuf();
  hgrad(b, 0, 160, [110, 26, 46], [58, 14, 26], true);
  rect(b, 0, 148, 320, 12, [28, 8, 14]); // wainscot
  // big window: night city
  rect(b, 176, 24, 88, 74, [40, 30, 36]);
  vgradRect(b, 180, 28, 80, 66, [24, 34, 64], [40, 54, 90], true);
  for (const [wx, wy] of [[188, 40], [200, 52], [216, 38], [232, 48], [248, 40], [192, 62], [212, 66], [228, 58], [246, 62]]) rect(b, wx, wy, 5, 6, [240, 210, 110]);
  rect(b, 216, 28, 4, 70, [40, 30, 36]);
  rect(b, 180, 60, 84, 4, [40, 30, 36]);
  // T&T sign
  drawText(b, 24, 40, "TROLL & TOAD", [214, 60, 60], 2);
  drawText(b, 26, 42, "TROLL & TOAD", [160, 31, 47], 2);
  // floor
  hgrad(b, 160, 240, [58, 24, 32], [36, 14, 20], true);
  rect(b, 0, 160, 320, 3, [120, 30, 40]);
  rect(b, 0, 200, 320, 26, [90, 22, 32]); // carpet strip
  // desk
  rect(b, 96, 188, 150, 12, [36, 16, 22]);
  rect(b, 102, 198, 8, 42, [26, 10, 14]); rect(b, 232, 198, 8, 42, [26, 10, 14]);
  rect(b, 150, 182, 34, 8, [30, 14, 18]); // lamp base
  circle(b, 167, 168, 12, [250, 220, 130]);
  rect(b, 132, 186, 40, 3, [240, 236, 230]); // papers
  return b;
}
function bgBoss2() {
  const b = bgBoss();
  for (let i = 0; i < b.length; i += 4) {
    b[i] = Math.round(b[i] * 0.8); b[i + 1] = Math.round(b[i + 1] * 0.72); b[i + 2] = Math.round(b[i + 2] * 0.75);
  }
  return b;
}

function bgShop() {
  const b = newBuf();
  hgrad(b, 0, 160, [226, 208, 168], [206, 188, 150], true);
  // sign banner
  rect(b, 60, 12, 200, 26, [36, 64, 110]);
  rect(b, 64, 15, 192, 20, [23, 21, 31]);
  drawText(b, 82, 21, "TCG EMPIRE", [233, 196, 106], 1);
  // poster
  rect(b, 16, 56, 52, 46, [122, 92, 62]);
  rect(b, 20, 60, 44, 38, [240, 238, 230]);
  rect(b, 26, 66, 32, 26, [160, 31, 47]);
  drawText(b, 32, 76, "TCG", [250, 250, 250], 1);
  // shelves with packs
  const boxCols = [[192, 57, 43], [58, 110, 165], [63, 125, 58], [233, 196, 106], [160, 31, 47], [110, 22, 34]];
  for (let row = 0; row < 3; row++) {
    rect(b, 84, 56 + row * 34, 152, 5, [122, 92, 62]);
    for (let i = 0; i < 9; i++) {
      const bx = 88 + i * 16;
      const col = boxCols[(i + row * 3) % 6];
      rect(b, bx, 62 + row * 34, 13, 16, col);
      rect(b, bx + 3, 66 + row * 34, 7, 8, [240, 240, 235]);
    }
  }
  rect(b, 84, 158, 152, 6, [122, 92, 62]);
  // floor
  hgrad(b, 160, 240, [160, 128, 96], [140, 112, 84], true);
  for (let y = 176; y < 240; y += 13) rect(b, 0, y, 320, 2, [118, 94, 70]);
  // counter
  rect(b, 104, 178, 132, 14, [122, 92, 62]);
  rect(b, 104, 174, 132, 5, [150, 118, 82]);
  rect(b, 116, 190, 10, 44, [100, 74, 50]); rect(b, 218, 190, 10, 44, [100, 74, 50]);
  // register
  rect(b, 158, 160, 26, 16, [132, 140, 150]);
  rect(b, 162, 163, 12, 7, [120, 200, 150]);
  rect(b, 178, 166, 4, 8, [132, 140, 150]);
  // window left
  rect(b, 4, 120, 40, 36, [110, 98, 85]);
  vgradRect(b, 8, 124, 32, 28, [170, 215, 240], [230, 246, 252], true);
  rect(b, 22, 124, 4, 28, [110, 98, 85]);
  return b;
}

function bgTitle() {
  const b = newBuf();
  hgrad(b, 0, 90, [250, 200, 96], [232, 118, 74], true);
  hgrad(b, 90, 170, [232, 118, 74], [142, 74, 90], true);
  hgrad(b, 170, 210, [142, 74, 90], [43, 26, 48], true);
  circle(b, 160, 62, 26, [252, 232, 150]);
  circle(b, 160, 62, 22, [255, 246, 190]);
  // stars
  const starPos = [[40, 20], [90, 36], [140, 14], [210, 22], [260, 40], [300, 16], [56, 52], [272, 60]];
  for (const [sx, sy] of starPos) rect(b, sx, sy, 2, 2, [255, 244, 200]);
  // storefront silhouette
  rect(b, 0, 196, 320, 44, [43, 26, 48]);
  rect(b, 60, 172, 80, 30, [43, 26, 48]);
  rect(b, 196, 168, 76, 34, [43, 26, 48]);
  rect(b, 0, 172, 44, 30, [43, 26, 48]);
  rect(b, 292, 174, 28, 28, [43, 26, 48]);
  // lit windows
  for (const [wx, wy] of [[70, 180], [104, 180], [206, 176], [232, 176], [258, 176]]) rect(b, wx, wy, 9, 12, [250, 220, 120]);
  // awning on main shop
  rect(b, 196, 190, 76, 8, [160, 31, 47]);
  rect(b, 226, 190, 16, 8, [238, 238, 238]);
  // ground
  rect(b, 0, 226, 320, 14, [24, 14, 28]);
  // floating cards
  rect(b, 48, 130, 16, 22, [250, 248, 240]); rect(b, 52, 134, 8, 8, [58, 110, 165]);
  rect(b, 260, 122, 16, 22, [250, 248, 240]); rect(b, 264, 126, 8, 8, [192, 57, 43]);
  return b;
}

function bgWin() {
  const b = bgTitle();
  // fireworks
  const bursts = [[70, 60], [250, 48], [160, 36], [300, 90]];
  const cols = [[255, 220, 120], [255, 120, 110], [140, 220, 255], [200, 255, 160], [255, 180, 220]];
  let ci = 0;
  for (const [bx, by] of bursts) {
    for (let a = 0; a < 12; a++) {
      const ang = a * Math.PI / 6;
      const r = 16 + (a % 3) * 5;
      line(b, bx, by, Math.round(bx + Math.cos(ang) * r), Math.round(by + Math.sin(ang) * r), cols[ci % cols.length], 2);
    }
    circle(b, bx, by, 3, [255, 255, 255]);
    ci++;
  }
  return b;
}

/* ---------------- write outputs ---------------- */
const outDir = path.join(__dirname, 'img');
function save(name, w, h, buf) {
  const file = path.join(outDir, name + '.png');
  fs.writeFileSync(file, pngEncode(w, h, buf));
  return fs.statSync(file).size;
}
fs.mkdirSync(path.join(outDir, 'sprites'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'bg'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'items'), { recursive: true });

const sizes = {};
for (const [name, def] of Object.entries(SPRITE_DEFS)) {
  const base = renderGrid(def.rows, P[name], 32, 1, name);
  const sm = scale2x(base.buf, base.w, base.h);
  const { buf, w, h } = nearest(sm.buf, sm.w, sm.h, 2);
  sizes['spr_' + name] = save('sprites/' + name, w, h, buf);
}
for (const [name, def] of Object.entries(ITEM_DEFS)) {
  const { buf, w, h } = renderGrid(def.rows, P[name], 20, 4, name);
  sizes['item_' + name] = save('items/' + name, w, h, buf);
}
{
  const { buf, w, h } = starBuf(20);
  const b2 = Buffer.alloc(w * 4 * h * 4 * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
      const j = ((y * 4 + dy) * w * 4 + (x * 4 + dx)) * 4;
      b2[j] = buf[i]; b2[j + 1] = buf[i + 1]; b2[j + 2] = buf[i + 2]; b2[j + 3] = buf[i + 3];
    }
  }
  sizes['item_star'] = save('items/star', w * 4, h * 4, b2);
}
const bgs = { parking: bgParking, office: bgOffice, highway: bgHighway, flea: bgFlea, boss: bgBoss, boss2: bgBoss2, shop: bgShop, title: bgTitle, win: bgWin };
for (const [name, fn] of Object.entries(bgs)) {
  const buf = fn();
  sizes['bg_' + name] = save('bg/' + name, BW, BH, buf);
}
console.log('Generated OK:');
for (const [k, v] of Object.entries(sizes)) console.log(' ', k, v + 'B');
