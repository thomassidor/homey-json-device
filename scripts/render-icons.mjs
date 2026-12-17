// Draws each icon the way Homey does: white through the SVG's alpha as a mask, on a
// brandColor circle, at the App Store flow-card size (24 px of ink in a 40 px circle)
// and larger. Writes artwork/renders/icons.png to look at before shipping a redraw.
import { mkdirSync, readFileSync } from 'fs';
import sharp from 'sharp';

const app = JSON.parse(readFileSync(new URL('../.homeycompose/app.json', import.meta.url), 'utf8'));
const icons = ['assets/icon.svg', 'drivers/json/assets/icon.svg'];
const SIZES = [24, 34, 48, 144];
const PAD = 8 / 24;

async function tile(file, ink) {
  const box = Math.round(ink * (1 + 2 * PAD));
  const mask = await sharp(readFileSync(file)).resize(ink, ink).ensureAlpha().extractChannel('alpha').toBuffer();
  const white = await sharp({ create: { width: ink, height: ink, channels: 3, background: '#ffffff' } })
    .joinChannel(mask).png().toBuffer();
  const circle = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}"><circle cx="${box / 2}" cy="${box / 2}" r="${box / 2}" fill="${app.brandColor}"/></svg>`);
  const off = Math.round((box - ink) / 2);
  return { buf: await sharp(circle).composite([{ input: white, left: off, top: off }]).png().toBuffer(), box };
}

const rows = [];
let width = 0;
for (const file of icons) {
  let x = 10;
  const row = [];
  for (const s of SIZES) {
    const { buf, box } = await tile(file, s);
    row.push({ input: buf, left: x, top: 0, box });
    x += box + 20;
  }
  width = Math.max(width, x);
  rows.push(row);
}
const height = rows.reduce((h, r) => h + Math.max(...r.map((t) => t.box)) + 20, 10);
const composite = [];
let y = 10;
for (const row of rows) {
  const h = Math.max(...row.map((t) => t.box));
  for (const t of row) composite.push({ input: t.input, left: t.left, top: y + Math.round((h - t.box) / 2) });
  y += h + 20;
}
mkdirSync('artwork/renders', { recursive: true });
await sharp({ create: { width, height, channels: 3, background: '#f4f5f7' } }).composite(composite).png().toFile('artwork/renders/icons.png');
console.log('artwork/renders/icons.png');
