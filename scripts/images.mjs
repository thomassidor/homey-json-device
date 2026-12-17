// Renders the store images from code, so they can be redrawn rather than re-cropped:
//
//   assets/images/{small,large,xlarge}.png        the app: a JSON card feeding a table display, on a desk
//   drivers/json/assets/images/{...}.png          the device: the same display, on white
//
// The display is the driver icon's object (seen from the right, the gauge between JSON's braces, here on its screen) rendered
// with depth: Homey's guideline 1.4 rejects a flat shape or icon on a plain background, and 1.4.3
// asks a driver image for a recognizable picture of the device on white. No text, numerals,
// logos or Homey hardware anywhere: the screen shows values as shapes.
//
// Writes artwork/renders/*.png at the full master size too, to look at.
import { mkdirSync } from 'fs';
import sharp from 'sharp';

export const BRAND = '#3B5BDB';

// ------------------------------------------------------------------ geometry helpers

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const pts = (list) => list.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

/** A point on the quad [TL, TR, BR, BL] at (u, v) in 0..1. */
function onQuad(q, u, v) {
  return lerp(lerp(q[0], q[1], u), lerp(q[3], q[2], u), v);
}

/** A smaller quad inside q, inset by fractions of its own size. */
function inset(q, l, t, r, b) {
  return [onQuad(q, l, t), onQuad(q, 1 - r, t), onQuad(q, 1 - r, 1 - b), onQuad(q, l, 1 - b)];
}

/** (u, v) of point p inside the quad [TL, TR, BR, BL], or null: the inverse of onQuad. */
function invQuad(q, px, py) {
  const [A, B, C, D] = q;
  const e = [B[0] - A[0], B[1] - A[1]];
  const f = [D[0] - A[0], D[1] - A[1]];
  const g = [A[0] - B[0] + C[0] - D[0], A[1] - B[1] + C[1] - D[1]];
  const h = [px - A[0], py - A[1]];
  const cross = (m, n) => m[0] * n[1] - m[1] * n[0];
  const k2 = cross(g, f);
  const k1 = cross(e, f) + cross(h, g);
  const k0 = cross(h, e);
  let v;
  if (Math.abs(k2) < 1e-9) v = -k0 / k1;
  else {
    const w = k1 * k1 - 4 * k0 * k2;
    if (w < 0) return null;
    v = (-k1 - Math.sqrt(w)) / (2 * k2);
    if (v < 0 || v > 1) v = (-k1 + Math.sqrt(w)) / (2 * k2);
  }
  const dx = e[0] + g[0] * v;
  const dy = e[1] + g[1] * v;
  const u = Math.abs(dx) > Math.abs(dy) ? (h[0] - f[0] * v) / dx : (h[1] - f[1] * v) / dy;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
}

/**
 * Maps a flat RGBA raster (src, sw×sh) onto quad q of a W×H canvas, in true perspective:
 * every output pixel is traced back into the source, 3×3 samples a pixel for clean edges.
 * SVG has no perspective transform, which is why this is done by hand.
 */
function warpRaster(src, sw, sh, q, W, H) {
  const out = Buffer.alloc(W * H * 4);
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  const S = 3;
  const sample = (u, v, acc) => {
    const x = Math.min(sw - 1.001, u * (sw - 1));
    const y = Math.min(sh - 1.001, v * (sh - 1));
    const x0 = Math.floor(x); const y0 = Math.floor(y);
    const fx = x - x0; const fy = y - y0;
    for (let c = 0; c < 4; c++) {
      const i = (y0 * sw + x0) * 4 + c;
      const top = src[i] * (1 - fx) + src[i + 4] * fx;
      const bot = src[i + sw * 4] * (1 - fx) + src[i + sw * 4 + 4] * fx;
      acc[c] += top * (1 - fy) + bot * fy;
    }
  };
  for (let py = Math.floor(Math.min(...ys)); py <= Math.ceil(Math.max(...ys)); py++) {
    for (let px = Math.floor(Math.min(...xs)); px <= Math.ceil(Math.max(...xs)); px++) {
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const acc = [0, 0, 0, 0];
      let hits = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const uv = invQuad(q, px + (sx + 0.5) / S, py + (sy + 0.5) / S);
          if (!uv) continue;
          hits++;
          sample(uv[0], uv[1], acc);
        }
      }
      if (!hits) continue;
      const o = (py * W + px) * 4;
      out[o] = acc[0] / hits;
      out[o + 1] = acc[1] / hits;
      out[o + 2] = acc[2] / hits;
      out[o + 3] = (acc[3] / hits) * (hits / (S * S));
    }
  }
  return out;
}

// ------------------------------------------------------------------ the screen, flat

const SW = 900;
const SH = 513;

function screen() {
  const tile = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="26" fill="#1A2244"/>`;
  // The JSON the values come from: braces around key/value rows, as in the driver icon
  const brace = (x, flip) => {
    const k = flip ? -1 : 1;
    const X = (v) => x + k * v;
    return `<path d="M${X(30)} 70C${X(6)} 70 ${X(6)} 84 ${X(6)} 100L${X(6)} 150C${X(6)} 162 ${X(0)} 171 ${X(-16)} 171C${X(0)} 171 ${X(6)} 180 ${X(6)} 192L${X(6)} 242C${X(6)} 258 ${X(6)} 272 ${X(30)} 272" fill="none" stroke="#748FFC" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>`;
  };
  const rows = [['#5E6C9E', 60, '#748FFC', 50], ['#5E6C9E', 76, '#3DDC97', 70], ['#5E6C9E', 52, '#FFB547', 40], ['#5E6C9E', 68, '#748FFC', 58]];
  const json = brace(84, false) + brace(296, true) + rows.map(([kc, kw, vc, vw], i) => {
    const y = 104 + i * 40;
    return `<rect x="122" y="${y}" width="${kw}" height="16" rx="8" fill="${kc}"/><rect x="${132 + kw}" y="${y}" width="${vw}" height="16" rx="8" fill="${vc}"/>`;
  }).join('');
  // The gauge from the driver icon: a dial over the top, its value arc and needle at ~75 %
  const gx = 615; const gy = 232; const gr = 150;
  const at = (deg, rr = gr) => [gx + rr * Math.cos((deg * Math.PI) / 180), gy - rr * Math.sin((deg * Math.PI) / 180)];
  const arc = (from, to, rr = gr) => {
    const [x0, y0] = at(from, rr); const [x1, y1] = at(to, rr);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${rr} ${rr} 0 ${from - to > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const needle = at(48, gr * 0.72);
  const ticks = [200, 145, 90, 35, -20].map((d) => {
    const [a, b] = at(d, gr - 40); const [c, e] = at(d, gr - 58);
    return `M${a.toFixed(1)} ${b.toFixed(1)}L${c.toFixed(1)} ${e.toFixed(1)}`;
  }).join('');
  const bars = `
    <path d="${arc(200, -20)}" fill="none" stroke="#2B3563" stroke-width="28" stroke-linecap="round"/>
    <path d="${arc(200, 48)}" fill="none" stroke="url(#g-dial)" stroke-width="28" stroke-linecap="round"/>
    <path d="${ticks}" stroke="#4A5690" stroke-width="8" stroke-linecap="round"/>
    <path d="M${gx} ${gy}L${needle[0].toFixed(1)} ${needle[1].toFixed(1)}" stroke="#ffffff" stroke-width="14" stroke-linecap="round"/>
    <circle cx="${gx}" cy="${gy}" r="20" fill="#ffffff"/>`;
  // Sparkline with area
  const line = [[70, 448], [160, 420], [250, 434], [340, 394], [430, 406], [520, 370], [610, 382], [700, 344], [830, 358]];
  const d = line.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('');
  const spark = `
    <path d="${d}L830 470L70 470Z" fill="url(#g-area)"/>
    <path d="${d}" fill="none" stroke="#FFB547" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="830" cy="358" r="15" fill="#FFB547"/><circle cx="830" cy="358" r="30" fill="#FFB547" opacity=".22"/>`;
  return `
  <g id="screen">
    <rect width="${SW}" height="${SH}" fill="url(#g-screen)"/>
    ${tile(40, 36, 300, 270)}${tile(370, 36, 490, 270)}${tile(40, 332, 820, 145)}
    ${json}${bars}${spark}
    <rect width="${SW}" height="${SH}" fill="url(#g-glare)"/>
  </g>`;
}

const DEFS = `
  <linearGradient id="g-screen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#121A38"/><stop offset="1" stop-color="#0B1028"/></linearGradient>
  <linearGradient id="g-glare" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="g-dial" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3BC9DB"/><stop offset="1" stop-color="#748FFC"/></linearGradient>
  <linearGradient id="g-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB547" stop-opacity=".35"/><stop offset="1" stop-color="#FFB547" stop-opacity="0"/></linearGradient>
  <linearGradient id="g-front" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E6E9EF"/></linearGradient>
  <linearGradient id="g-side" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C9CED8"/><stop offset="1" stop-color="#AEB5C2"/></linearGradient>
  <linearGradient id="g-neck" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#D5D9E1"/><stop offset=".55" stop-color="#F4F5F8"/><stop offset="1" stop-color="#C3C9D4"/></linearGradient>
  <linearGradient id="g-foot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F7F8FA"/><stop offset="1" stop-color="#D3D8E0"/></linearGradient>
  <filter id="f-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>
  <filter id="f-tight" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>
  <filter id="f-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="40"/></filter>
`;

/**
 * The table display, seen from the front right, its front face spanning `x`..`x + w`.
 * Two-point perspective: the near (right) edge is taller than the far (left) one.
 */
function display(x, y, w, quads) {
  const hR = w * 0.66;            // near edge height: the screen then matches SW:SH
  const hL = hR * 0.84;           // far edge height
  const rise = (hR - hL) / 2;
  const front = [[x, y + rise], [x + w, y], [x + w, y + hR], [x, y + hR - rise]];
  const depth = w * 0.06;
  const side = [front[1], [front[1][0] + depth, front[1][1] + depth * 0.32], [front[2][0] + depth, front[2][1] - depth * 0.32], front[2]];
  const scr = inset(front, 0.045, 0.07, 0.04, 0.07);
  quads.push(scr);
  // Stand: a neck from under the middle to a flat oval foot
  const base = onQuad(front, 0.56, 1);
  const neckW = w * 0.09;
  const footY = base[1] + w * 0.2;
  const footRx = w * 0.27;
  const footRy = w * 0.05;
  const neck = [[base[0] - neckW / 2, base[1] - 10], [base[0] + neckW / 2, base[1] - 4], [base[0] + neckW * 0.62, footY - 4], [base[0] - neckW * 0.42, footY - 2]];
  return `
    <ellipse cx="${base[0] + w * 0.04}" cy="${footY + footRy * 0.9}" rx="${footRx * 1.35}" ry="${footRy * 1.9}" fill="#1B2240" opacity=".20" filter="url(#f-soft)"/>
    <ellipse cx="${base[0] + w * 0.02}" cy="${footY + footRy * 0.5}" rx="${footRx * 1.02}" ry="${footRy * 1.1}" fill="#1B2240" opacity=".28" filter="url(#f-tight)"/>
    <ellipse cx="${base[0] + w * 0.02}" cy="${footY + 6}" rx="${footRx}" ry="${footRy}" fill="#B9C0CC"/>
    <ellipse cx="${base[0] + w * 0.02}" cy="${footY}" rx="${footRx}" ry="${footRy}" fill="url(#g-foot)"/>
    <ellipse cx="${base[0] + neckW * 0.1}" cy="${footY - 2}" rx="${neckW * 0.62}" ry="${footRy * 0.32}" fill="#C3C9D4"/>
    <polygon points="${pts(neck)}" fill="url(#g-neck)"/>
    <polygon points="${pts(side)}" fill="url(#g-side)" stroke="#AEB5C2" stroke-width="10" stroke-linejoin="round"/>
    <polygon points="${pts(front)}" fill="url(#g-front)" stroke="url(#g-front)" stroke-width="14" stroke-linejoin="round"/>
    <polygon points="${pts(scr)}" fill="#0B1028"/>
  `;
}

// ------------------------------------------------------------------ the JSON card (app image)

/** A sheet of JSON as shapes: braces drawn as paths, keys and values as coloured pills. */
function jsonCard(x, y, w, h) {
  const k = w / 520;
  const pill = (px, py, pw, color) => `<rect x="${x + px * k}" y="${y + py * k}" width="${pw * k}" height="${22 * k}" rx="${11 * k}" fill="${color}"/>`;
  const KEY = '#7B8BC4'; const NUM = BRAND; const STR = '#2FB380'; const BOOL = '#F59F00';
  const brace = (bx, flip) => {
    const s = flip ? -1 : 1;
    const X = (v) => (x + (bx + s * v) * k).toFixed(1);
    const Y = (v) => (y + v * k).toFixed(1);
    return `<path d="M${X(34)} ${Y(50)}C${X(10)} ${Y(50)} ${X(4)} ${Y(62)} ${X(4)} ${Y(84)}L${X(4)} ${Y(150)}C${X(4)} ${Y(168)} ${X(-4)} ${Y(178)} ${X(-22)} ${Y(180)}C${X(-4)} ${Y(182)} ${X(4)} ${Y(192)} ${X(4)} ${Y(210)}L${X(4)} ${Y(276)}C${X(4)} ${Y(298)} ${X(10)} ${Y(310)} ${X(34)} ${Y(310)}" fill="none" stroke="${BRAND}" stroke-width="${12 * k}" stroke-linecap="round" stroke-linejoin="round"/>`;
  };
  const rows = [
    [80, 110, 120, NUM, 70], [80, 110, 150, STR, 150], [80, 140, 120, NUM, 90],
    [80, 90, 110, BOOL, 64], [80, 120, 140, STR, 120], [80, 100, 125, NUM, 80],
  ];
  const lines = rows.map(([ix, kw, vx, color, vw], i) => pill(ix, 68 + i * 40, kw, KEY) + pill(ix + kw + 24, 68 + i * 40, vw, color)).join('');
  return `
    <rect x="${x + 14 * k}" y="${y + 30 * k}" width="${w}" height="${h}" rx="${30 * k}" fill="#1B2240" opacity=".22" filter="url(#f-soft)"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${30 * k}" fill="#ffffff"/>
    ${brace(30, false)}${brace(490, true)}${lines}`;
}

// ------------------------------------------------------------------ scenes

function deviceScene() {
  const W = 2000; const H = 2000;
  const quads = [];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>${DEFS}${screen()}</defs>
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  ${display(330, 440, 1300, quads)}
</svg>`;
  return { svg, quads, W, H };
}

function appScene() {
  const W = 2000; const H = 1400;
  const deskY = 1010;
  const quads = [];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>${DEFS}${screen()}
    <linearGradient id="g-wall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E9EEFC"/><stop offset=".6" stop-color="#D5DEFA"/><stop offset="1" stop-color="#BCCAF6"/></linearGradient>
    <linearGradient id="g-desk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F3EFE8"/><stop offset="1" stop-color="#E2DCD1"/></linearGradient>
    <radialGradient id="g-light" cx=".72" cy=".38" r=".55"><stop offset="0" stop-color="#ffffff" stop-opacity=".85"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#g-wall)"/>
  <rect width="${W}" height="${H}" fill="url(#g-light)"/>
  <circle cx="1620" cy="300" r="260" fill="${BRAND}" opacity=".10" filter="url(#f-glow)"/>
  <rect y="${deskY}" width="${W}" height="${H - deskY}" fill="url(#g-desk)"/>
  <rect y="${deskY}" width="${W}" height="8" fill="#FFFFFF" opacity=".8"/>
  <rect y="${deskY + 8}" width="${W}" height="60" fill="#C9C1B3" opacity=".25" filter="url(#f-tight)"/>
  <g transform="rotate(-5 450 660)">${jsonCard(150, 430, 600, 440)}</g>
  <path d="M790 640C850 600 890 594 930 604" fill="none" stroke="${BRAND}" stroke-width="12" stroke-linecap="round" stroke-dasharray="2 34" opacity=".75"/>
  <path d="M918 576L954 610L912 634" fill="none" stroke="${BRAND}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/>
  ${display(990, 330, 880, quads)}
</svg>`;
  return { svg, quads, W, H };
}

// ------------------------------------------------------------------ export

/** The flat screen, rendered once at 3× for the warp to sample from. */
async function screenRaster() {
  const k = 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SW * k}" height="${SH * k}" viewBox="0 0 ${SW} ${SH}"><defs>${DEFS}${screen()}</defs><use href="#screen"/></svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

async function renderScene({ svg, quads, W, H }, scr) {
  const layers = quads.map((q) => ({
    input: warpRaster(scr.data, scr.w, scr.h, q, W, H),
    raw: { width: W, height: H, channels: 4 },
  }));
  return sharp(await sharp(Buffer.from(svg)).png().composite(layers).toBuffer());
}

async function exportAll() {
  mkdirSync('artwork/renders', { recursive: true });
  const scr = await screenRaster();
  const app = await (await renderScene(appScene(), scr)).png().toBuffer();
  const dev = await (await renderScene(deviceScene(), scr)).png().toBuffer();
  await sharp(app).toFile('artwork/renders/app.png');
  await sharp(dev).toFile('artwork/renders/device.png');
  const sizes = [
    [app, 'assets/images', [['small', 250, 175], ['large', 500, 350], ['xlarge', 1000, 700]]],
    [dev, 'drivers/json/assets/images', [['small', 75, 75], ['large', 500, 500], ['xlarge', 1000, 1000]]],
  ];
  for (const [img, dir, list] of sizes) {
    for (const [name, w, h] of list) {
      await sharp(img).resize(w, h, { kernel: 'lanczos3' }).flatten({ background: '#ffffff' })
        .png({ compressionLevel: 9 }).toFile(`${dir}/${name}.png`);
    }
  }
  console.log('images rendered');
}

await exportAll();
