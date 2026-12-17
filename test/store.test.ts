/**
 * Athom's App Store guidelines, checked locally. `homey app validate` checks only that the
 * small and large images exist at the right size; everything else here is applied by a
 * reviewer, so breaking it costs a review round trip instead of a red test.
 * https://apps.developer.homey.app/app-store/guidelines (section numbers below).
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const app = JSON.parse(read('app.json'));

const SIZES = {
  app: { small: [250, 175], large: [500, 350], xlarge: [1000, 700] },
  driver: { small: [75, 75], large: [500, 500], xlarge: [1000, 1000] },
} as const;

function png(path: string) {
  const b = readFileSync(join(ROOT, path));
  return { png: b.subarray(1, 4).toString() === 'PNG', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('1.4 images', () => {
  const targets = [
    { kind: 'app' as const, images: app.images, dir: 'assets/images' },
    ...app.drivers.map((d: any) => ({ kind: 'driver' as const, images: d.images, dir: `drivers/${d.id}/assets/images` })),
  ];

  it('every image is a PNG at exactly the size Homey requires, xlarge included', () => {
    for (const t of targets) {
      for (const key of ['small', 'large', 'xlarge'] as const) {
        expect(t.images[key], `${t.dir} ${key}`).toBeTruthy();
        const { png: isPng, width, height } = png(t.images[key]);
        expect(isPng).toBe(true);
        expect([width, height], `${t.images[key]}`).toEqual([...SIZES[t.kind][key]]);
      }
    }
  });

  it('nothing unreferenced ships in an images folder', () => {
    const declared = new Set(targets.flatMap((t) => Object.values(t.images).map((p) => join(ROOT, p as string))));
    for (const t of targets) {
      for (const f of readdirSync(join(ROOT, t.dir))) expect(declared.has(join(ROOT, t.dir, f)), f).toBe(true);
    }
  });

  it('1.4.3 a driver image is not the app image', () => {
    for (const d of app.drivers) {
      expect(readFileSync(join(ROOT, d.images.large)).equals(readFileSync(join(ROOT, app.images.large)))).toBe(false);
    }
  });

  it('1.4.3 a driver image has a white background', async () => {
    const sharp = (await import('sharp')).default;
    for (const d of app.drivers) {
      const { data, info } = await sharp(join(ROOT, d.images.large)).raw().toBuffer({ resolveWithObject: true });
      for (const [x, y] of [[2, 2], [info.width - 3, 2], [2, info.height - 3], [info.width - 3, info.height - 3]]) {
        const i = (y * info.width + x) * info.channels;
        expect([data[i], data[i + 1], data[i + 2]].every((c) => c >= 250), `${d.id} corner ${x},${y}`).toBe(true);
      }
    }
  });
});

describe('1.5 and 1.6 icons', () => {
  const icons = ['assets/icon.svg', ...app.drivers.map((d: any) => `drivers/${d.id}/assets/icon.svg`)];

  it('are line art on a transparent, full 960 canvas', () => {
    for (const path of icons) {
      const svg = read(path).replace(/<!--[\s\S]*?-->/g, '');
      expect(svg, path).toMatch(/viewBox="0 0 960 960"/);
      expect(svg, path).toMatch(/stroke-width="[\d.]+"/);
      expect(svg, `${path}: gradient`).not.toMatch(/Gradient|<image|<filter/);
      // No background shape: nothing covering the canvas
      expect(svg, `${path}: background`).not.toMatch(/<rect[^>]*width="960"/);
      // Homey drops presentation attributes on the root <svg> (an open arc styled there
      // rendered as a filled half-disc on a real Homey): style goes on a <g> or the shape.
      const root = svg.match(/<svg[^>]*>/)![0];
      expect(root, `${path}: style on the root <svg>`).not.toMatch(/\s(fill|stroke[\w-]*)=/);
      expect(svg, `${path}: no unfilled group`).toMatch(/<g[^>]*fill="none"/);
      // A zero-length path ("M480 480L480 480") renders as nothing there: draw dots as circles.
      for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)L\1 \2(?!\d)/g)) {
        throw new Error(`${path}: zero-length path at ${x},${y}`);
      }
    }
  });

  it('each driver has its own icon, not the app icon', () => {
    for (const path of icons.slice(1)) expect(read(path)).not.toBe(read(icons[0]));
  });
});

describe('1.7 brandColor', () => {
  it('is set, dark enough for white icons, and the colour the artwork uses', () => {
    expect(app.brandColor).toMatch(/^#[0-9A-F]{6}$/i);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(app.brandColor.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const contrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
    expect(contrast).toBeGreaterThan(4.5);
    expect(read('scripts/images.mjs')).toContain(`BRAND = '${app.brandColor}'`);
  });
});

describe('1.1 to 1.3 name, description, readme', () => {
  const langs = Object.keys(app.description);

  it('1.1 the name is at most 4 words and avoids Homey and Athom', () => {
    for (const name of Object.values(app.name) as string[]) {
      expect(name.split(/\s+/).length).toBeLessThanOrEqual(4);
      expect(name).not.toMatch(/homey|athom/i);
    }
  });

  it('1.2 the description is one line without the app name or an "adds support" phrase', () => {
    for (const lang of langs) {
      const d = app.description[lang] as string;
      expect(d).not.toContain(app.name[lang]);
      expect(d).not.toMatch(/adds support|integrates|\n/i);
      expect(d.length).toBeLessThan(80);
    }
  });

  it('1.3 the readme is plain text, one or two paragraphs, no URLs, in every description language', () => {
    for (const lang of langs) {
      const file = lang === 'en' ? 'README.txt' : `README.${lang}.txt`;
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      const text = read(file).trim();
      expect(text.split(/\n\s*\n/).length, file).toBeLessThanOrEqual(2);
      expect(text, file).not.toMatch(/https?:\/\/|www\.|\.com\b/i);
      expect(text, file).not.toMatch(/^#|\*\*|^\s*[-*] |`|\[.+\]\(/m);
      expect(text, file).not.toMatch(/changelog|version \d/i);
      // Readme and description must not repeat each other
      expect(text).not.toContain(app.description[lang]);
    }
  });
});

describe('1.9 flow cards', () => {
  const cards = Object.values(app.flow ?? {}).flat() as any[];

  it('titles are short, without parentheses or When/And/Then, and formatted titles use every argument', () => {
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      for (const [lang, title] of Object.entries(card.title) as Array<[string, string]>) {
        expect(title, `${card.id} ${lang}`).not.toMatch(/[()]/);
        expect(title, `${card.id} ${lang}`).not.toMatch(/^(when|and|then|når|og|så)\b/i);
        expect(card.title.en, `${card.id} lacks ${lang}`).toBeTruthy();
      }
      const args = (card.args ?? []).filter((a: any) => a.type !== 'device');
      if (args.length) {
        for (const a of args) expect(card.titleFormatted?.en, card.id).toContain(`[[${a.name}]]`);
      }
    }
  });

  it('1.11 every card, capability and setting text has Danish when English is there', () => {
    const walk = (v: unknown, path: string) => {
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (typeof o.en === 'string' && !('da' in o) && !/^example/.test(path.split('.').pop() ?? '')) {
        throw new Error(`no Danish at ${path}`);
      }
      for (const [k, child] of Object.entries(o)) walk(child, `${path}.${k}`);
    };
    expect(() => walk({ flow: app.flow, capabilities: app.capabilities, drivers: app.drivers }, 'app')).not.toThrow();
  });
});
