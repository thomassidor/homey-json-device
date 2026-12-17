// Renders the app and driver images from assets/icon.svg: white braces on the brand colour.
import { readFileSync } from 'fs';
import sharp from 'sharp';

const BRAND = '#3B5BDB';
const icon = readFileSync(new URL('../assets/icon.svg', import.meta.url), 'utf8')
  .replace('<svg ', '<svg fill="#ffffff" ');

async function render(file, w, h, scale) {
  const size = Math.round(Math.min(w, h) * scale);
  const glyph = await sharp(Buffer.from(icon)).resize(size, size).png().toBuffer();
  await sharp({ create: { width: w, height: h, channels: 4, background: BRAND } })
    .composite([{ input: glyph, left: Math.round((w - size) / 2), top: Math.round((h - size) / 2) }])
    .png()
    .toFile(file);
}

for (const [dir, sizes, scale] of [
  ['assets/images', [['small', 250, 175], ['large', 500, 350], ['xlarge', 1000, 700]], 0.8],
  ['drivers/json/assets/images', [['small', 75, 75], ['large', 500, 500], ['xlarge', 1000, 1000]], 0.7],
]) {
  for (const [name, w, h] of sizes) await render(`${dir}/${name}.png`, w, h, scale);
}
console.log('images rendered');
