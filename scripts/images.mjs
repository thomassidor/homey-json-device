// Makes the store images from a photo (artwork/photos/, which notes its source and licence), so they
// can be changed in code rather than retouched by hand:
//
//   assets/images/{small,large,xlarge}.png        the app: JSON on a laptop, its values floating above it
//   drivers/json/assets/images/{...}.png          the device: the same laptop cut out on white
//   website/og.jpg, artwork/forum/banner.jpg      the app image laid out wide, 1200×630
//
// Homey's guideline 1.4 wants a lively photo that shows the app's purpose, not an illustration, and
// 1.4.3 a driver image on white that isn't the app image. So the driver's screen shows the driver
// icon's gauge and braces with a line chart. No logos or Homey hardware anywhere, and the only text
// is the JSON and its values: example numbers, the same on the screen and on the cards.
//
// The text needs the fonts Roboto and DejaVu Sans Mono on the machine that renders.
// Writes artwork/renders/*.png at the full master size too, to look at.
import { mkdirSync } from 'fs';
import sharp from 'sharp';

export const BRAND = '#3B5BDB';

// ------------------------------------------------------------------ the photo, 960×640

const PHOTO = 'artwork/photos/laptop-plant.jpg';
/** The laptop's screen in the photo: TL, TR, BR, BL. */
const SCREEN = [[77, 264], [441.5, 265.5], [471, 483], [102, 522]];
/** The laptop maker's logo on the bezel, painted over. */
const LOGO = [[290, 507], [324, 505], [325, 522], [291, 525]];
/** The laptop's outline, clockwise from the lid's top left corner. */
const LAPTOP = [
  [73.5, 254], [76, 247.5], [80.5, 246], [260, 247.2], [440, 249], [444.5, 251.5], [446.5, 257.5], [450.7, 285],
  [480, 485], [480, 512.8], [500, 513.2], [515, 515], [550, 525], [650, 541.6], [688, 552.6], [689.5, 556],
  [660, 567.5], [625, 573.2], [565, 584], [450, 607], [375, 622], [305, 634], [290, 629.5], [260, 620.5],
  [192, 599.5], [144, 585.5], [109, 568.5], [105.3, 566.5], [98.4, 495], [85.4, 395],
];

const pts = (list) => list.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

/** The photo with the logo gone, cropped and scaled. */
async function photo({ x, y, w, h }, W, H) {
  const clean = await sharp(PHOTO).composite([{
    input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.6"/></filter></defs><polygon points="${pts(LOGO)}" fill="#142120" filter="url(#b)"/></svg>`),
  }]).png().toBuffer();
  return sharp(clean).extract({ left: x, top: y, width: w, height: h }).resize(W, H, { kernel: 'lanczos3', fit: 'fill' }).png().toBuffer();
}

// ------------------------------------------------------------------ geometry helpers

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

// ------------------------------------------------------------------ the driver's screen, flat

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
    <rect width="${SW}" height="${SH}" fill="url(#g-screen)"/>
    ${tile(40, 36, 300, 270)}${tile(370, 36, 490, 270)}${tile(40, 332, 820, 145)}
    ${json}${bars}${spark}
    <rect width="${SW}" height="${SH}" fill="url(#g-glare)"/>`;
}

const DEFS = `
  <linearGradient id="g-screen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17204A"/><stop offset="1" stop-color="#0B1028"/></linearGradient>
  <linearGradient id="g-glare" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="g-dial" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3BC9DB"/><stop offset="1" stop-color="#748FFC"/></linearGradient>
  <linearGradient id="g-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB547" stop-opacity=".35"/><stop offset="1" stop-color="#FFB547" stop-opacity="0"/></linearGradient>
`;

// ------------------------------------------------------------------ the JSON and its values (app image)

/** Icons are 24×24 line art. The same numbers show on the laptop and on the cards. */
const VALUES = [
  { key: 'temperature', value: '21.4', unit: '°C', x: 52, y: 66, w: 288, color: '#F0643C', code: '#FF9A76', icon: '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z"/><path d="M12 9v8"/>', line: 'M190 268C190 240 190 220 190 194' },
  { key: 'battery', value: '82', unit: '%', x: 392, y: 48, w: 228, color: '#1FA971', code: '#4FE0A4', icon: '<rect x="2" y="7" width="17" height="10" rx="2.5"/><path d="M22 11v2M6 10.5v3M9.5 10.5v3M13 10.5v3"/>', line: 'M330 268C340 225 420 225 455 172' },
  { key: 'solar_kw', value: '3.2', unit: 'kW', x: 668, y: 70, w: 266, color: '#F2A100', code: '#FFC94D', icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"/>', line: 'M448 270C470 200 570 178 664 152' },
];

function jsonScreen() {
  const row = (n, inner) => `<text x="50" y="${134 + n * 94}" xml:space="preserve">${inner}</text>`;
  const rows = VALUES.map(({ key, value, code }, n) => row(n + 1,
    `  <tspan fill="#C9D3FF">"${key}"</tspan>: <tspan fill="${code}">${value}</tspan>${n < VALUES.length - 1 ? ',' : ''}`));
  return `<rect width="960" height="600" fill="url(#g-screen)"/>
  <g font-family="DejaVu Sans Mono" font-weight="700" font-size="62" fill="#8FA0D8">${row(0, '{')}${rows.join('')}${row(VALUES.length + 1, '}')}</g>`;
}

const CARD_SHADOW = '<filter id="f-card" x="-30%" y="-60%" width="160%" height="240%"><feGaussianBlur stdDeviation="16"/></filter>';

function valueCard({ value, unit, x, y, w, color, icon }, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <rect y="16" x="10" width="${w - 20}" height="100" rx="26" fill="#141C3C" opacity=".38" filter="url(#f-card)"/>
    <rect width="${w}" height="106" rx="26" fill="#fff" fill-opacity=".97"/>
    <rect x="20" y="18" width="70" height="70" rx="20" fill="${color}"/>
    <g transform="translate(33 31) scale(1.8333)" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${icon}</g>
    <text x="108" y="74" font-family="Roboto" font-size="58" font-weight="700" letter-spacing="-1.2" fill="#161D3A">${value}<tspan dx="8" font-size="33" font-weight="500" fill="#5A6488">${unit}</tspan></text>
  </g>`;
}

// ------------------------------------------------------------------ scenes

/** Renders a flat screen at 3× and warps it onto quad q of a W×H canvas. */
async function onScreen(art, w, h, q, W, H) {
  const k = 3;
  const { data, info } = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}"><defs>${DEFS}</defs>${art}</svg>`))
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { input: warpRaster(data, info.width, info.height, q, W, H), raw: { width: W, height: H, channels: 4 } };
}

async function appScene() {
  const W = 2000; const H = 1400;
  const crop = { x: 22, y: 0, w: 914, h: 640 };
  const at = ([x, y]) => [((x - crop.x) * W) / crop.w, ((y - crop.y) * H) / crop.h];
  const cards = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 1000 700">
    <defs>${CARD_SHADOW}</defs>
    <path d="${VALUES.map((v) => v.line).join('')}" fill="none" stroke="${BRAND}" stroke-width="5" stroke-linecap="round" stroke-dasharray=".1 13"/>
    ${VALUES.map((v) => valueCard(v)).join('')}
  </svg>`;
  return sharp(await photo(crop, W, H)).composite([
    await onScreen(jsonScreen(), 960, 600, SCREEN.map(at), W, H),
    { input: Buffer.from(cards) },
  ]).png().toBuffer();
}

/** The app scene for link previews and the forum: the photo is too tall for it, so the cards sit elsewhere. */
async function wideScene() {
  const W = 2400; const H = 1260;
  const crop = { x: 0, y: 134, w: 960, h: 504 };
  const at = ([x, y]) => [((x - crop.x) * W) / crop.w, ((y - crop.y) * H) / crop.h];
  const spots = [[74, 151], [300, 151], [752, 226]];
  const cards = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${crop.x} ${crop.y} ${crop.w} ${crop.h}">
    <defs>${CARD_SHADOW}</defs>${VALUES.map((v, i) => valueCard({ ...v, x: spots[i][0], y: spots[i][1] }, 0.7)).join('')}
  </svg>`;
  return sharp(await photo(crop, W, H)).composite([
    await onScreen(jsonScreen(), 960, 600, SCREEN.map(at), W, H),
    { input: Buffer.from(cards) },
  ]).png().toBuffer();
}

async function deviceScene() {
  const W = 2000; const H = 2000;
  // 700 photo pixels fill the canvas: the laptop, 616×388 of them, sits in the middle
  const k = W / 700;
  const at = ([x, y]) => [(x - 32) * k, (y - 90) * k];
  const svg = (inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs><filter id="f-edge"><feGaussianBlur stdDeviation="1.8"/></filter><filter id="f-soft" x="-50%" y="-80%" width="200%" height="260%"><feGaussianBlur stdDeviation="34"/></filter><filter id="f-tight" x="-50%" y="-80%" width="200%" height="260%"><feGaussianBlur stdDeviation="9"/></filter></defs>${inner}</svg>`);
  const cut = await photo({ x: 32, y: 90, w: 700, h: 546 }, W, 546 * k);
  const foot = [[108, 572], [305, 636], [450, 610], [660, 570], [689, 557], [480, 520]].map(at);
  const white = { create: { width: W, height: H, channels: 4, background: '#ffffff' } };
  // sharp applies one composite list in one go, so the screen goes on before the outline is cut
  const filled = await sharp(white).composite([
    { input: cut, left: 0, top: 0 },
    await onScreen(screen(), SW, SH, SCREEN.map(at), W, H),
  ]).png().toBuffer();
  const laptop = await sharp(filled).composite([
    { input: svg(`<polygon points="${pts(LAPTOP.map(at))}" fill="#fff" filter="url(#f-edge)"/>`), blend: 'dest-in' },
  ]).png().toBuffer();
  return sharp(white).composite([
    { input: svg(`<g transform="translate(10 34)"><polygon points="${pts(foot)}" fill="#1B2240" opacity=".30" filter="url(#f-soft)"/></g><g transform="translate(0 8)"><polygon points="${pts(foot)}" fill="#1B2240" opacity=".38" filter="url(#f-tight)"/></g>`) },
    { input: laptop },
  ]).png().toBuffer();
}

// ------------------------------------------------------------------ export

async function exportAll() {
  mkdirSync('artwork/renders', { recursive: true });
  const [app, dev, wide] = await Promise.all([appScene(), deviceScene(), wideScene()]);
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
  for (const file of ['website/og.jpg', 'artwork/forum/banner.jpg']) {
    await sharp(wide).resize(1200, 630, { kernel: 'lanczos3' }).jpeg({ quality: 86, mozjpeg: true }).toFile(file);
  }
  console.log('images rendered');
}

await exportAll();
