// The website's large picture, from the app's store image so the site and the store show the same
// scene. The picture for link previews, website/og.jpg, comes from scripts/images.mjs.
//
//   npm run website:images
import sharp from 'sharp';

await sharp('assets/images/xlarge.png').webp({ quality: 88 }).toFile('website/hero.webp');
console.log('website/hero.webp');
