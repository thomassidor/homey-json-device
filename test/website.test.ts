/**
 * website/ is the page at jsondevice.thomassidor.com, deployed as it is. Its CSP (set in the
 * host's site config) allows only the page's own files, so everything it loads must be local,
 * with no inline script or style. Its one script is tallykeeper's tracker, from the site's origin.
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const DIR = join(__dirname, '..', 'website');
const html = readFileSync(join(DIR, 'index.html'), 'utf8');

describe('website', () => {
  it('loads only its own files', () => {
    const refs = [...html.matchAll(/<(?:link|img|script)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    const local = refs.filter((r) => !/^https?:/.test(r));
    // <link rel="canonical"> is the only absolute URL a tag may carry.
    expect(refs.filter((r) => /^https?:/.test(r))).toEqual(['https://jsondevice.thomassidor.com/']);
    for (const r of local) {
      if (r.startsWith('/_tk/')) continue;
      expect(existsSync(join(DIR, r)), r).toBe(true);
    }
  });

  it('has no inline script or style, only the JSON-LD block', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    for (const attrs of scripts) expect(/type="application\/ld\+json"/.test(attrs) || /\bsrc="/.test(attrs), attrs).toBe(true);
    expect(html).not.toMatch(/<style\b|\sstyle="|\son[a-z]+="/);
  });

  it("counts visits with tallykeeper's tracker", () => {
    expect(html).toContain('<script defer src="/_tk/script.js" data-outbound data-downloads></script>');
  });

  it('the JSON-LD block is valid JSON', () => {
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(ld).toBeTruthy();
    expect(() => JSON.parse(ld![1])).not.toThrow();
  });
});
