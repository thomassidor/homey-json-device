// Pictures for the Homey Community post (artwork/forum/):
//   how-it-works.png — paste a URL, tick values, get a device; real values from a server status JSON
//   banner.png       — the store scene, cut to a wide banner
//
//   node scripts/forum.mjs
import { mkdirSync } from 'fs';
import sharp from 'sharp';

const OUT = 'artwork/forum';
mkdirSync(OUT, { recursive: true });

const BLUE = '#3B5BDB';
const INK = '#1B2240';
const MUTED = '#6B7390';
const LINE = '#E3E7F2';
const NAVY = '#161D3A';
const W = 1380;
const H = 640;
const CARD = { y: 36, w: 404, h: 568 };
const X = [36, 488, 940];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (x, y, s, { size = 20, weight = 400, fill = INK, anchor = 'start', family = 'Roboto' } = {}) => (
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`
);

function card(i, title) {
  const x = X[i];
  return `
  <rect x="${x}" y="${CARD.y}" width="${CARD.w}" height="${CARD.h}" rx="22" fill="#fff" filter="url(#shadow)"/>
  <circle cx="${x + 46}" cy="${CARD.y + 50}" r="20" fill="${BLUE}"/>
  ${text(x + 46, CARD.y + 58, i + 1, { size: 22, weight: 700, fill: '#fff', anchor: 'middle' })}
  ${text(x + 80, CARD.y + 59, title, { size: 26, weight: 500 })}`;
}

function arrow(i) {
  const cx = X[i] + CARD.w + (X[i + 1] - X[i] - CARD.w) / 2;
  const cy = CARD.y + CARD.h / 2;
  return `<circle cx="${cx}" cy="${cy}" r="20" fill="${BLUE}"/>
  <path d="M${cx - 5} ${cy - 8} L${cx + 4} ${cy} L${cx - 5} ${cy + 8}" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// 1 — the URL and what it answers
function step1() {
  const x = X[0] + 26;
  const w = CARD.w - 52;
  const json = [
    ['{', ''],
    ['  "cpu": { "usage_percent": ', '3.7', ' },'],
    ['  "memory": { "used_mb": ', '686', ' },'],
    ['  "system": {', '', ''],
    ['    "booted": ', '1796929603', ''],
    ['  },', '', ''],
    ['  "apps": { "tallykeeper": {', '', ''],
    ['    "state": ', '"healthy"', ''],
    ['  } }', '', ''],
    ['}', '', ''],
  ];
  const lines = json.map(([a, v = '', b = ''], n) => {
    const y = CARD.y + 230 + n * 31;
    return `<text x="${x + 20}" y="${y}" font-family="DejaVu Sans Mono" font-size="15.5" fill="#A9B4DC" xml:space="preserve">${esc(a)}<tspan fill="${v.startsWith('"') ? '#5EDC9B' : '#FFB648'}">${esc(v)}</tspan>${esc(b)}</text>`;
  }).join('\n');
  return `
  <rect x="${x}" y="${CARD.y + 104}" width="${w}" height="54" rx="12" fill="#F4F6FB" stroke="${LINE}" stroke-width="2"/>
  ${text(x + 18, CARD.y + 137, 'http://server.local/status.json', { size: 17, family: 'DejaVu Sans Mono', fill: INK })}
  <rect x="${x}" y="${CARD.y + 182}" width="${w}" height="352" rx="14" fill="${NAVY}"/>
  ${lines}`;
}

// 2 — pairing: tick what you want
function step2() {
  const x = X[1] + 26;
  const w = CARD.w - 52;
  const rows = [
    ['CPU usage', '3.7 %', true],
    ['Memory used', '686 MB', true],
    ['System booted', '2026-12-10 20:06', true],
    ['Tallykeeper state', 'healthy', true],
    ['Uptime', '601400 s', false],
    ['System kernel', '7.0.0-48', false],
  ];
  return rows.map(([name, value, on], n) => {
    const y = CARD.y + 104 + n * 72;
    const box = on
      ? `<rect x="${x + 16}" y="${y + 20}" width="26" height="26" rx="7" fill="${BLUE}"/>
         <path d="M${x + 22} ${y + 33} l5 5 l10 -11" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<rect x="${x + 17}" y="${y + 21}" width="24" height="24" rx="7" fill="#fff" stroke="#C3C9DC" stroke-width="2"/>`;
    return `<rect x="${x}" y="${y}" width="${w}" height="64" rx="12" fill="${on ? '#EEF2FF' : '#F7F8FB'}"/>
    ${box}
    ${text(x + 56, y + 40, name, { size: 19, weight: 500, fill: on ? INK : MUTED })}
    ${text(x + w - 16, y + 40, value, { size: 17, fill: MUTED, anchor: 'end' })}`;
  }).join('\n');
}

// 3 — the device: values, Insights, Flows
function step3() {
  const x = X[2] + 26;
  const w = CARD.w - 52;
  const tiles = [
    ['3.7 %', 'CPU usage'],
    ['686 MB', 'Memory used'],
    ['healthy', 'Tallykeeper state'],
    ['3', 'Updates waiting'],
  ];
  const tw = (w - 32 - 12) / 2;
  const t = tiles.map(([v, l], n) => {
    const tx = x + 16 + (n % 2) * (tw + 12);
    const ty = CARD.y + 158 + Math.floor(n / 2) * 92;
    return `<rect x="${tx}" y="${ty}" width="${tw}" height="80" rx="12" fill="#232C52"/>
    ${text(tx + 16, ty + 38, v, { size: 24, weight: 700, fill: '#fff' })}
    ${text(tx + 16, ty + 64, l, { size: 15, fill: '#A9B4DC' })}`;
  }).join('\n');
  const pts = [3.1, 2.4, 4.0, 3.3, 5.6, 4.1, 3.7, 6.2, 4.4, 3.7];
  const cx = x + 20;
  const cw = w - 40;
  const cy = CARD.y + 470;
  const path = pts.map((p, n) => `${n ? 'L' : 'M'}${(cx + (n * cw) / (pts.length - 1)).toFixed(1)} ${(cy - p * 9).toFixed(1)}`).join(' ');
  return `
  <rect x="${x}" y="${CARD.y + 104}" width="${w}" height="290" rx="16" fill="${NAVY}"/>
  ${text(x + 18, CARD.y + 140, 'sitekeeper-web', { size: 19, weight: 500, fill: '#fff' })}
  ${t}
  ${text(x, CARD.y + 418, 'Insights', { size: 17, weight: 500, fill: MUTED })}
  <path d="${path} L${cx + cw} ${cy + 4} L${cx} ${cy + 4} Z" fill="#FFB648" opacity="0.18"/>
  <path d="${path}" fill="none" stroke="#F59F00" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
  <rect x="${x}" y="${CARD.y + 488}" width="${w}" height="50" rx="12" fill="#EEF2FF"/>
  ${text(x + 16, CARD.y + 519, 'Flow:', { size: 17, weight: 700, fill: BLUE })}
  ${text(x + 66, CARD.y + 519, 'when CPU usage is above 80 %', { size: 17, fill: INK })}`;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#1B2240" flood-opacity="0.10"/>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="#E9EDF8"/>
  ${card(0, 'Paste a URL')}${step1()}
  ${card(1, 'Tick the values')}${step2()}
  ${card(2, 'Get a device')}${step3()}
  ${arrow(0)}${arrow(1)}
</svg>`;

await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(`${OUT}/how-it-works.png`);
// The store scene (1000×700) as a 2:1 banner, trimming sky and desk.
await sharp('assets/images/xlarge.png').extract({ left: 0, top: 100, width: 1000, height: 500 })
  .png({ compressionLevel: 9 }).toFile(`${OUT}/banner.png`);
console.log(`${OUT}/how-it-works.png, ${OUT}/banner.png`);
