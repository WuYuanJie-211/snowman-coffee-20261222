// One Image: A Snowman Waiting in Line for Hot Coffee
// Pure-code flat-vector rendering: RGBA framebuffer at 2x supersampling,
// hand-rolled PNG encoder (CRC32 + node:zlib). Node stdlib only.
import { deflateSync } from "node:zlib";
import { writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT_W = 1024;
const OUT_H = 1024;
const SS = 2; // supersample factor
const W = OUT_W * SS;
const H = OUT_H * SS;
const buf = new Uint8ClampedArray(W * H * 4);

// ---------- color helpers ----------
function C(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a === undefined ? 255 : a];
}
function mix(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
    255,
  ];
}

// ---------- framebuffer primitives (coords in 1024 space) ----------
function px(x, y, col) {
  const xi = Math.round(x * SS), yi = Math.round(y * SS);
  if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
  const i = (yi * W + xi) * 4;
  const a = col[3] / 255;
  buf[i] = Math.round(col[0] * a + buf[i] * (1 - a));
  buf[i + 1] = Math.round(col[1] * a + buf[i + 1] * (1 - a));
  buf[i + 2] = Math.round(col[2] * a + buf[i + 2] * (1 - a));
  buf[i + 3] = 255;
}
function fillRect(x, y, w, h, col) {
  const x0 = Math.max(0, Math.floor(x * SS)), x1 = Math.min(W, Math.ceil((x + w) * SS));
  const y0 = Math.max(0, Math.floor(y * SS)), y1 = Math.min(H, Math.ceil((y + h) * SS));
  const a = col[3] / 255, ia = 1 - a;
  for (let yy = y0; yy < y1; yy++) {
    let i = (yy * W + x0) * 4;
    for (let xx = x0; xx < x1; xx++, i += 4) {
      buf[i] = Math.round(col[0] * a + buf[i] * ia);
      buf[i + 1] = Math.round(col[1] * a + buf[i + 1] * ia);
      buf[i + 2] = Math.round(col[2] * a + buf[i + 2] * ia);
      buf[i + 3] = 255;
    }
  }
}
function vGradient(x, y, w, h, top, bottom) {
  const y0 = Math.max(0, Math.floor(y * SS)), y1 = Math.min(H, Math.ceil((y + h) * SS));
  for (let yy = y0; yy < y1; yy++) {
    const t = (yy - y0) / Math.max(1, y1 - y0);
    fillRect(x, yy / SS, w, 1 / SS + 0.01, mix(top, bottom, t));
  }
}
function fillEllipse(cx, cy, rx, ry, col) {
  const x0 = Math.floor((cx - rx) * SS), x1 = Math.ceil((cx + rx) * SS);
  const y0 = Math.floor((cy - ry) * SS), y1 = Math.ceil((cy + ry) * SS);
  const a = col[3] / 255, ia = 1 - a;
  for (let yy = y0; yy <= y1; yy++) {
    const dy = (yy / SS - cy) / ry;
    if (dy < -1 || dy > 1) continue;
    const span = rx * Math.sqrt(1 - dy * dy);
    const sx = Math.max(0, Math.floor((cx - span) * SS));
    const ex = Math.min(W - 1, Math.ceil((cx + span) * SS));
    let i = (yy * W + sx) * 4;
    for (let xx = sx; xx <= ex; xx++, i += 4) {
      buf[i] = Math.round(col[0] * a + buf[i] * ia);
      buf[i + 1] = Math.round(col[1] * a + buf[i + 1] * ia);
      buf[i + 2] = Math.round(col[2] * a + buf[i + 2] * ia);
      buf[i + 3] = 255;
    }
  }
}
function circle(cx, cy, r, col) { fillEllipse(cx, cy, r, r, col); }
function outlinedEllipse(cx, cy, rx, ry, fill, line, lw) {
  fillEllipse(cx, cy, rx + lw, ry + lw, line);
  fillEllipse(cx, cy, rx, ry, fill);
}
function outlinedCircle(cx, cy, r, fill, line, lw) {
  outlinedEllipse(cx, cy, r, r, fill, line, lw);
}
function fillPoly(pts, col) {
  let minY = 1e9, maxY = -1e9;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  const y0 = Math.max(0, Math.floor(minY * SS)), y1 = Math.min(H - 1, Math.ceil(maxY * SS));
  const a = col[3] / 255, ia = 1 - a;
  for (let yy = y0; yy <= y1; yy++) {
    const y = yy / SS;
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, yy1] = pts[i], [x2, yy2] = pts[(i + 1) % pts.length];
      if ((yy1 <= y && yy2 > y) || (yy2 <= y && yy1 > y)) {
        xs.push(x1 + ((y - yy1) / (yy2 - yy1)) * (x2 - x1));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const sx = Math.max(0, Math.floor(xs[k] * SS));
      const ex = Math.min(W - 1, Math.ceil(xs[k + 1] * SS));
      let i = (yy * W + sx) * 4;
      for (let xx = sx; xx <= ex; xx++, i += 4) {
        buf[i] = Math.round(col[0] * a + buf[i] * ia);
        buf[i + 1] = Math.round(col[1] * a + buf[i + 1] * ia);
        buf[i + 2] = Math.round(col[2] * a + buf[i + 2] * ia);
        buf[i + 3] = 255;
      }
    }
  }
}
function outlinedPoly(pts, fill, line, lw) {
  // draw thick outline by stroking edges, then fill
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    line2(a[0], a[1], b[0], b[1], line, lw * 2);
  }
  fillPoly(pts, fill);
}
function line2(x1, y1, x2, y2, col, wdt) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.ceil(dist * SS * 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    fillEllipse(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, wdt / 2, wdt / 2, col);
  }
}
function arcDots(cx, cy, r, a0, a1, n, dotR, col) {
  for (let i = 0; i < n; i++) {
    const t = a0 + ((a1 - a0) * i) / (n - 1);
    circle(cx + Math.cos(t) * r, cy + Math.sin(t) * r, dotR, col);
  }
}
function roundedRect(x, y, w, h, r, col) {
  fillRect(x + r, y, w - 2 * r, h, col);
  fillRect(x, y + r, w, h - 2 * r, col);
  circle(x + r, y + r, r, col); circle(x + w - r, y + r, r, col);
  circle(x + r, y + h - r, r, col); circle(x + w - r, y + h - r, r, col);
}
function outlinedRoundedRect(x, y, w, h, r, fill, line, lw) {
  roundedRect(x - lw, y - lw, w + 2 * lw, h + 2 * lw, r + lw, line);
  roundedRect(x, y, w, h, r, fill);
}

// ---------- tiny 5x7 bitmap font ----------
const FONT = {
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
  N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "## ##", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  I: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "#####"],
  G: [" ####", "#    ", "#    ", "#  ##", "#   #", "#   #", " ####"],
  "3": ["#### ", "    #", "    #", " ### ", "    #", "    #", "#### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "7": ["#####", "    #", "   # ", "  #  ", "  #  ", "  #  ", "  #  "],
};
function drawText(text, x, y, scale, col) {
  let cx = x;
  for (const ch of text) {
    const g = FONT[ch] || FONT[" "];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (g[r][c] === "#") fillRect(cx + c * scale, y + r * scale, scale, scale, col);
      }
    }
    cx += 6 * scale;
  }
  return cx - x;
}
function textWidth(text, scale) { return text.length * 6 * scale - scale; }

// ---------- palette ----------
const INK = C("#26303b");
const WALL_TOP = C("#f8cd7d");
const WALL_BOT = C("#eda653");
const FLOOR = C("#9a6238");
const FLOOR_D = C("#7c4c28");
const TEAL = C("#1f8f8f");
const TEAL_D = C("#146b6e");
const TEAL_L = C("#3db3ac");
const CREAM = C("#fff6e3");
const SNOW = C("#ffffff");
const SNOW_SHADE = C("#cfe4f7");
const CARROT = C("#f07f13");
const SCARF = C("#d93a3a");
const SCARF_D = C("#b02525");
const TWIG = C("#6b4226");
const PUDDLE = C("#7cc3ea");
const PINK = C("#f6a7a7", 170);
const SKIN = C("#f2c79b");
const SKIN2 = C("#c68863");

// ---------- background ----------
vGradient(0, 0, 1024, 770, WALL_TOP, WALL_BOT);
fillRect(0, 770, 1024, 254, FLOOR);
fillRect(0, 762, 1024, 10, FLOOR_D);
for (let i = 0; i < 6; i++) fillRect(0, 806 + i * 40, 1024, 4, C("#8a552e", 160));

// window, top-left: cold winter blue outside
(function window_() {
  const x = 56, y = 64, w = 300, h = 280;
  fillRect(x, y, w, h, C("#8fc3ec"));
  // snowy hills, kept fully inside the frame
  fillEllipse(x + 98, y + h - 46, 86, 42, C("#eaf5ff"));
  fillEllipse(x + 222, y + h - 40, 74, 34, C("#dceffc"));
  const pine = (px_, py, s) => {
    fillPoly([[px_, py], [px_ - 16 * s, py + 34 * s], [px_ + 16 * s, py + 34 * s]], C("#2e6b57"));
    fillPoly([[px_, py + 16 * s], [px_ - 20 * s, py + 56 * s], [px_ + 20 * s, py + 56 * s]], C("#2e6b57"));
    fillRect(px_ - 3 * s, py + 54 * s, 6 * s, 12 * s, TWIG);
  };
  pine(x + 66, y + 150, 1.0); pine(x + 238, y + 168, 0.8);
  // snow dots (deterministic pattern)
  const dots = [[40, 40], [110, 70], [180, 34], [250, 84], [70, 110], [150, 120], [220, 50], [280, 130], [100, 160], [190, 170]];
  for (const [dx, dy] of dots) circle(x + dx, y + dy, 5, C("#ffffff", 220));
  // frame: border bars + cross, drawn last so nothing spills out
  fillRect(x - 4, y - 4, w + 8, 10, INK);
  fillRect(x - 4, y + h - 6, w + 8, 10, INK);
  fillRect(x - 4, y - 4, 10, h + 8, INK);
  fillRect(x + w - 6, y - 4, 10, h + 8, INK);
  fillRect(x + w / 2 - 5, y, 10, h, INK);
  fillRect(x, y + h / 2 - 5, w, 10, INK);
})();

// hanging lamps
function lamp(cx) {
  fillRect(cx - 3, 0, 6, 92, INK);
  fillEllipse(cx, 140, 120, 70, C("#ffd98a", 60));
  fillPoly([[cx - 52, 138], [cx + 52, 138], [cx + 26, 92], [cx - 26, 92]], C("#c7503f"));
  fillPoly([[cx - 52, 138], [cx + 52, 138], [cx + 26, 92], [cx - 26, 92]], C("#000000", 0));
  line2(cx - 52, 138, cx - 26, 92, INK, 6); line2(cx + 52, 138, cx + 26, 92, INK, 6);
  line2(cx - 52, 138, cx + 52, 138, INK, 6);
  circle(cx, 146, 15, C("#ffe9a8"));
}
lamp(520); lamp(880);

// ---------- counter + barista (right third) ----------
const CTR_X = 716, CTR_TOP = 572;
(function counter() {
  // back shelf
  fillRect(CTR_X + 30, 326, 250, 12, C("#7c4c28"));
  for (let i = 0; i < 4; i++) {
    outlinedRoundedRect(CTR_X + 48 + i * 58, 288, 34, 38, 5, CREAM, INK, 4);
  }
  // barista behind counter
  const bx = 880, by = 452;
  outlinedCircle(bx, by, 44, SKIN2, INK, 6); // head
  // cap
  fillEllipse(bx, by - 34, 46, 20, C("#c7503f"));
  fillRect(bx - 48, by - 38, 96, 9, C("#c7503f"));
  circle(bx - 14, by + 2, 5, INK); circle(bx + 16, by + 2, 5, INK);
  // solid smile arc
  line2(bx - 10, by + 14, bx + 1, by + 20, INK, 4);
  line2(bx + 1, by + 20, bx + 12, by + 14, INK, 4);
  // body / apron (red apron contrasts with the teal counter)
  outlinedRoundedRect(bx - 62, by + 40, 124, 96, 22, C("#f3e3c2"), INK, 6);
  outlinedRoundedRect(bx - 44, by + 58, 88, 78, 14, C("#c7503f"), INK, 5);
  // arm reaching left with the cup: cream sleeve, then forearm
  line2(bx - 52, by + 66, 796, 538, C("#f3e3c2"), 24);
  line2(796, 538, 746, 556, SKIN2, 17);
  circle(744, 558, 12, SKIN2);
  // counter body
  outlinedRoundedRect(CTR_X, CTR_TOP, 308, 220, 10, TEAL, INK, 7);
  fillRect(CTR_X - 14, CTR_TOP - 20, 336, 24, C("#8a552e"));
  fillRect(CTR_X - 14, CTR_TOP - 20, 336, 6, INK);
  for (let i = 0; i < 3; i++) fillRect(CTR_X + 34 + i * 96, CTR_TOP + 44, 62, 120, TEAL_D);
  for (let i = 0; i < 3; i++) {
    fillRect(CTR_X + 34 + i * 96, CTR_TOP + 44, 62, 5, INK);
    fillRect(CTR_X + 34 + i * 96, CTR_TOP + 159, 62, 5, INK);
  }
  // pastry dome on the right end of the counter: pastries under glass
  circle(CTR_X + 232, CTR_TOP - 26, 11, C("#f2a65a"));
  circle(CTR_X + 258, CTR_TOP - 24, 10, C("#d93a3a"));
  fillEllipse(CTR_X + 246, CTR_TOP - 22, 40, 24, C("#dff2ff", 110));
  fillRect(CTR_X + 204, CTR_TOP - 22, 84, 4, C("#8a552e"));
  line2(CTR_X + 206, CTR_TOP - 20, CTR_X + 286, CTR_TOP - 20, INK, 5);
})();

// the steaming cup, held out toward the queue
(function cup() {
  const cx = 712, cy = 560;
  // steam: two curls + heart
  line2(cx - 14, cy - 26, cx - 22, cy - 52, C("#ffffff", 235), 7);
  line2(cx - 22, cy - 52, cx - 8, cy - 74, C("#ffffff", 235), 7);
  line2(cx + 16, cy - 26, cx + 24, cy - 50, C("#ffffff", 235), 7);
  line2(cx + 24, cy - 50, cx + 10, cy - 70, C("#ffffff", 235), 7);
  // heart
  const hx = cx, hy = cy - 108;
  circle(hx - 13, hy, 14, C("#ffffff"));
  circle(hx + 13, hy, 14, C("#ffffff"));
  fillPoly([[hx - 26, hy + 4], [hx + 26, hy + 4], [hx, hy + 34]], C("#ffffff"));
  // cup body
  outlinedPoly([[cx - 30, cy - 24], [cx + 30, cy - 24], [cx + 22, cy + 30], [cx - 22, cy + 30]], CREAM, INK, 4);
  fillRect(cx - 27, cy - 8, 54, 18, C("#e08a3c"));
  fillRect(cx - 33, cy - 30, 66, 8, INK);
})();

// (no signage text: the melt puddle carries the joke silently)

// ---------- queue customers (backs / side views, facing right) ----------
function customer(cx, baseY, s, coat, hat, skin) {
  // legs
  fillRect(cx - 20 * s, baseY - 58 * s, 15 * s, 58 * s, C("#3a4656"));
  fillRect(cx + 6 * s, baseY - 58 * s, 15 * s, 58 * s, C("#3a4656"));
  fillRect(cx - 24 * s, baseY - 8 * s, 24 * s, 9 * s, INK);
  fillRect(cx + 4 * s, baseY - 8 * s, 24 * s, 9 * s, INK);
  // coat body
  outlinedRoundedRect(cx - 34 * s, baseY - 168 * s, 68 * s, 118 * s, 18 * s, coat, INK, 5 * s);
  // arm reaching up toward the cup being handed over
  line2(cx + 26 * s, baseY - 140 * s, cx + 78 * s, baseY - 209 * s, coat, 15 * s);
  circle(cx + 82 * s, baseY - 212 * s, 9 * s, skin);
  // head + hat
  outlinedCircle(cx + 4 * s, baseY - 196 * s, 27 * s, skin, INK, 5 * s);
  fillEllipse(cx + 4 * s, baseY - 216 * s, 30 * s, 13 * s, hat);
  fillRect(cx - 28 * s, baseY - 220 * s, 64 * s, 7 * s, hat);
  circle(cx + 24 * s, baseY - 192 * s, 3.4 * s, INK); // side eye
  // scarf hint
  fillRect(cx - 24 * s, baseY - 172 * s, 52 * s, 10 * s, hat);
}
// one customer at the counter receiving the cup; the snowman waits right behind
customer(606, 830, 1.1, C("#d9a441"), C("#7a4a8c"), SKIN);

// ---------- hero snowman (center-left foreground, last in line) ----------
(function snowman() {
  const lean = 16; // hopeful lean toward the counter
  // shadow + melt puddle
  fillEllipse(296, 978, 210, 30, C("#000000", 60));
  fillEllipse(296, 972, 196, 26, PUDDLE);
  fillEllipse(296, 966, 150, 18, C("#a8d8f5"));
  fillEllipse(140, 986, 40, 9, PUDDLE);
  fillEllipse(470, 988, 34, 8, PUDDLE);
  // bottom sphere with a soft blue crescent of shade
  outlinedCircle(288, 838, 148, SNOW, INK, 8);
  fillEllipse(344, 908, 62, 44, SNOW_SHADE);
  fillEllipse(298, 862, 96, 72, SNOW);
  // middle sphere
  outlinedCircle(296 + lean * 0.5, 664, 112, SNOW, INK, 8);
  fillEllipse(348 + lean * 0.5, 718, 46, 34, SNOW_SHADE);
  fillEllipse(300 + lean * 0.5, 682, 70, 50, SNOW);
  // head
  outlinedCircle(300 + lean, 500, 84, SNOW, INK, 8);
  fillEllipse(356 + lean, 544, 28, 19, SNOW_SHADE);
  fillEllipse(314 + lean, 514, 52, 40, SNOW);
  // coal buttons
  circle(300 + lean * 0.5, 632, 9, INK);
  circle(298 + lean * 0.5, 678, 9, INK);
  circle(300, 800, 10, INK);
  circle(298, 852, 10, INK);
  // face: hopeful eyes looking up-right toward the counter
  circle(322 + lean, 484, 8, INK);
  circle(368 + lean, 482, 8, INK);
  circle(325 + lean, 481, 2.6, C("#ffffff"));
  circle(371 + lean, 479, 2.6, C("#ffffff"));
  // brows raised hopefully: inner ends up
  line2(306 + lean, 464, 336 + lean, 454, INK, 5);
  line2(352 + lean, 454, 382 + lean, 464, INK, 5);
  // carrot nose pointing right
  outlinedPoly([[356 + lean, 498], [442 + lean, 510], [354 + lean, 520]], CARROT, INK, 4);
  line2(386 + lean, 503, 384 + lean, 514, C("#c25e0a"), 4);
  line2(408 + lean, 507, 406 + lean, 516, C("#c25e0a"), 4);
  // big coal-dot hopeful smile
  arcDots(330 + lean, 512, 38, 0.45, Math.PI - 0.35, 7, 5.5, INK);
  // rosy cheeks, large and warm
  fillEllipse(300 + lean, 524, 22, 14, C("#f6a7a7", 205));
  fillEllipse(386 + lean, 522, 20, 13, C("#f6a7a7", 205));
  // scarf
  const sx = 300 + lean, sy = 578;
  outlinedRoundedRect(sx - 88, sy - 16, 176, 36, 16, SCARF, INK, 6);
  fillRect(sx - 60, sy - 16, 14, 36, SCARF_D);
  fillRect(sx + 8, sy - 16, 14, 36, SCARF_D);
  // scarf tail hanging on the right
  outlinedPoly([[sx + 52, sy + 14], [sx + 96, sy + 14], [sx + 90, sy + 104], [sx + 58, sy + 104]], SCARF, INK, 5);
  fillRect(sx + 60, sy + 66, 32, 10, SCARF_D);
  line2(sx + 64, sy + 104, sx + 64, sy + 120, SCARF_D, 5);
  line2(sx + 76, sy + 104, sx + 76, sy + 122, SCARF_D, 5);
  line2(sx + 88, sy + 104, sx + 88, sy + 120, SCARF_D, 5);
  // twig arms: right arm up holding gold coins ready to pay,
  // left arm out and resting its hand on his belly
  line2(392 + lean * 0.5, 640, 486, 540, TWIG, 11);
  line2(486, 540, 504, 514, TWIG, 7);
  line2(486, 540, 512, 536, TWIG, 7);
  line2(208, 636, 158, 702, TWIG, 11);
  line2(158, 702, 238, 736, TWIG, 10);
  line2(238, 736, 262, 726, TWIG, 7);
  line2(238, 736, 256, 752, TWIG, 7);
  // gold coins in the raised twig hand (no text anywhere)
  const coin = (cx, cy, r) => {
    outlinedCircle(cx, cy, r, C("#f2c14e"), INK, 4);
    circle(cx, cy, r * 0.55, C("#ffd97a"));
  };
  coin(512, 496, 15);
  coin(538, 508, 13);
  coin(520, 522, 12);
  // melt drips: one leaving the scarf, one mid-fall toward the puddle
  fillEllipse(404 + lean, 606, 7, 11, PUDDLE);
  fillEllipse(196, 592, 6, 9, PUDDLE);
  circle(404 + lean, 640, 4, PUDDLE);
  fillEllipse(150, 700, 5, 9, PUDDLE);
  circle(150, 740, 3.5, PUDDLE);
})();

// warm vignette glow from lamps (soft, deterministic)
fillEllipse(512, 300, 520, 300, C("#ffdf9e", 26));

// ---------- downsample 2x -> 1x ----------
const out = new Uint8ClampedArray(OUT_W * OUT_H * 4);
for (let y = 0; y < OUT_H; y++) {
  for (let x = 0; x < OUT_W; x++) {
    const o = (y * OUT_W + x) * 4;
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < SS; dy++) {
      for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W + (x * SS + dx)) * 4;
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
      }
    }
    const n = SS * SS;
    out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n); out[o + 3] = 255;
  }
}

// ---------- PNG encoder ----------
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng(pixels, w, h) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    Buffer.from(pixels.buffer, y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
try { mkdirSync(outDir, { recursive: true }); } catch (e) { /* dir may exist */ }
const png = encodePng(out, OUT_W, OUT_H);
const dest = join(outDir, "entry.png");
writeFileSync(dest, png);
chmodSync(dest, 0o644);
console.log("wrote " + dest + " (" + png.length + " bytes)");
