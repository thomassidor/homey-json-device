// The website's pictures, cut from the app's store image so the site and the store show the
// same scene: website/hero.webp (the scene) and website/og.png (1200×630, for link previews).
//
//   npm run website:images
import sharp from 'sharp';

const SRC = 'assets/images/xlarge.png'; // 1000×700

await sharp(SRC).webp({ quality: 88 }).toFile('website/hero.webp');
// 1200 wide is 840 tall; keep the display and the card, trimming sky and desk evenly.
await sharp(SRC).resize(1200, 840).extract({ left: 0, top: 120, width: 1200, height: 630 }).png({ compressionLevel: 9 }).toFile('website/og.png');
console.log('website/hero.webp, website/og.png');
