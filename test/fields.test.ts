import { readFileSync } from 'fs';
import { join } from 'path';
import { describe as group, expect, it } from 'vitest';
import {
  coerce, describe, describeAll, deviceFields, flatten, formatFields, learnTypes, parseFields, parseHeaders,
  slug, checkUrl,
} from '../lib/fields';
import { FetchError, fetchJson, MAX_BYTES } from '../lib/fetch-json';

const server = {
  cpu: { usage_percent: 3.4, iowait_percent: 0.1, steal_percent: 0 },
  memory: { total_mb: 3814, used_mb: 686, free_percent: 82, swap_total_mb: 0, swap_used_mb: 0 },
  disk: { total_gb: 37, used_percent: 10, inodes_used_percent: 4 },
  disk_io: { read_bytes_per_s: 0, write_bytes_per_s: 20480 },
  network: { interface: 'eth0', rx_bytes_per_s: 1200, tx_bytes_per_s: 900, rx_total_bytes: 535177448, tx_total_bytes: 583072837 },
  processes: 145,
  tcp_connections: 3,
  system: { os: 'Ubuntu 26.04.1 LTS', kernel: '7.0.0-48-generic', booted: 1796929603 },
  updates: { waiting: 3, security: 3 },
  apps: { tallykeeper: { state: 'healthy', cpu_percent: 0.5, memory_mb: 120 } },
};

const visitors = {
  visitors: 0,
  sites: { 'art.thomassidor.com': 0, 'barleybay.net': 0 },
  window: 300,
  at: '2026-12-17T16:46:46.402Z',
};

group('flatten', () => {
  it('lists every scalar leaf by dotted path', () => {
    const m = flatten(server);
    expect(m.get('cpu.usage_percent')).toBe(3.4);
    expect(m.get('apps.tallykeeper.state')).toBe('healthy');
    expect(m.get('processes')).toBe(145);
    expect(m.size).toBe(28);
  });

  it('handles arrays, nulls, keys with dots and scalar documents', () => {
    const m = flatten({ items: [{ name: 'a' }, { name: null }], empty: {}, list: [] });
    expect([...m]).toEqual([['items.0.name', 'a'], ['items.1.name', null]]);
    expect(flatten(visitors).get('sites.barleybay.net')).toBe(0);
    expect([...flatten(42)]).toEqual([['value', 42]]);
  });
});

group('describe', () => {
  it('reads unit and title from the key name', () => {
    expect(describe('cpu.usage_percent')).toEqual({ title: 'CPU usage', units: '%' });
    expect(describe('memory.total_mb')).toEqual({ title: 'Memory total', units: 'MB' });
    expect(describe('disk_io.read_bytes_per_s')).toEqual({ title: 'Disk IO read', units: 'B/s' });
    expect(describe('network.rx_total_bytes')).toEqual({ title: 'Network RX total', units: 'B' });
    expect(describe('tcp_connections')).toEqual({ title: 'TCP connections', units: '' });
    expect(describe('cpuTempCelsius')).toEqual({ title: 'CPU temp', units: '°C' });
  });

  it('drops the collection name for keyed children', () => {
    expect(describe('apps.tallykeeper.state').title).toBe('Tallykeeper state');
    expect(describe('apps.tallykeeper.memory_mb')).toEqual({ title: 'Tallykeeper memory', units: 'MB' });
    expect(describe('items.0.name').title).toBe('Items 1 name');
  });

  it('keeps keys that are hostnames whole when it knows them', () => {
    const found = describeAll(visitors);
    expect(found.find((f) => f.path === 'sites.art.thomassidor.com')?.title).toBe('Sites art.thomassidor.com');
    expect(describe(['sites', 'barleybay.net'])).toEqual({ title: 'Sites barleybay.net', units: '' });
    expect(describe(['servers', 'nas.local', 'load_percent'])).toEqual({ title: 'nas.local load', units: '%' });
  });

  it('does not take a lone unit word as the whole name', () => {
    expect(describe('percent')).toEqual({ title: 'Percent', units: '' });
  });
});

group('the Fields setting', () => {
  it('parses paths with optional name and unit, skipping blanks, comments and repeats', () => {
    const specs = parseFields('cpu.usage_percent\n\n# note\nmemory.used_mb | RAM used | MiB\nsystem.os | OS\ncpu.usage_percent\nx | | ');
    expect(specs).toEqual([
      { path: 'cpu.usage_percent' },
      { path: 'memory.used_mb', title: 'RAM used', units: 'MiB' },
      { path: 'system.os', title: 'OS' },
      { path: 'x', units: '' },
    ]);
    expect(parseFields(formatFields(specs))).toEqual(specs);
  });
});

group('deviceFields', () => {
  const values = flatten(server);

  it('maps paths to typed sub-capabilities', () => {
    const specs = parseFields('cpu.usage_percent\nsystem.os\napps.tallykeeper.state | Tallykeeper\nmissing.path');
    const f = deviceFields(specs, {}, values);
    expect(f.map((x) => x.capability)).toEqual([
      'json_number.cpu_usage_percent', 'json_text.system_os', 'json_text.apps_tallykeeper_state',
    ]);
    expect(f[0]).toMatchObject({ title: 'CPU usage', units: '%', type: 'number' });
    expect(f[2].title).toBe('Tallykeeper');
    expect(f[1].units).toBe('');
  });

  it('keeps sub-ids unique and remembers types through nulls', () => {
    const specs = parseFields('a.b\na_b');
    const f = deviceFields(specs, { 'a.b': 'number' }, flatten({ 'a.b': null, a: { b: null }, a_b: true }));
    expect(f.map((x) => x.capability)).toEqual(['json_number.a_b', 'json_boolean.a_b_2']);
  });

  it('learns types only for new paths with a value', () => {
    const specs = parseFields('cpu.usage_percent\nsystem.os\nnope');
    expect(learnTypes(specs, { 'cpu.usage_percent': 'number' }, values)).toEqual({ 'cpu.usage_percent': 'number', 'system.os': 'text' });
    expect(learnTypes(specs, { 'cpu.usage_percent': 'number', 'system.os': 'text' }, values)).toBeNull();
  });
});

group('helpers', () => {
  it('coerces values to the capability type', () => {
    expect(coerce('12.5', 'number')).toBe(12.5);
    expect(coerce('', 'number')).toBeNull();
    expect(coerce('abc', 'number')).toBeNull();
    expect(coerce(true, 'number')).toBe(1);
    expect(coerce('yes', 'boolean')).toBe(true);
    expect(coerce(0, 'boolean')).toBe(false);
    expect(coerce('maybe', 'boolean')).toBeNull();
    expect(coerce(42, 'text')).toBe('42');
    expect(coerce(undefined, 'text')).toBeNull();
  });

  it('makes capability-safe slugs', () => {
    expect(slug('sites.art.thomassidor.com')).toBe('sites_art_thomassidor_com');
    expect(slug('Température/Ø')).toBe('temperature');
    expect(slug('...')).toBe('field');
  });

  it('parses headers and rejects malformed ones', () => {
    expect(parseHeaders('Authorization: Bearer a:b\n\nX-Key:1')).toEqual({ Authorization: 'Bearer a:b', 'X-Key': '1' });
    expect(() => parseHeaders('nonsense')).toThrow();
    expect(() => parseHeaders('Bad Name: x')).toThrow();
  });

  it('accepts only http(s) URLs', () => {
    expect(checkUrl(' https://x.dk/a ').hostname).toBe('x.dk');
    expect(() => checkUrl('ftp://x')).toThrow();
    expect(() => checkUrl('x.dk')).toThrow();
  });

  it('offers the user example without anything unexpected', () => {
    const found = describeAll(server);
    expect(found.every((f) => f.type !== null)).toBe(true);
    expect(found.find((f) => f.path === 'disk.inodes_used_percent')).toMatchObject({ title: 'Disk inodes used', units: '%' });
  });
});

group('fetchJson', () => {
  const respond = (body: string, init: ResponseInit = {}) => (async () => new Response(body, init)) as unknown as typeof fetch;

  it('parses JSON, also with a BOM', async () => {
    expect(await fetchJson('http://x', {}, respond('\uFEFF{"a":1}'))).toEqual({ a: 1 });
  });

  it('reports HTTP errors, non-JSON and oversize answers', async () => {
    await expect(fetchJson('http://x', {}, respond('nope', { status: 503, statusText: 'Service Unavailable' })))
      .rejects.toMatchObject({ code: 'http', detail: '503 Service Unavailable' });
    await expect(fetchJson('http://x', {}, respond('<html>hi</html>'))).rejects.toMatchObject({ code: 'not_json' });
    await expect(fetchJson('http://x', {}, respond('x'.repeat(MAX_BYTES + 10)))).rejects.toMatchObject({ code: 'too_large' });
  });

  it('reports network errors by their code', async () => {
    const failing = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }) as unknown as typeof fetch;
    const err = await fetchJson('http://x', {}, failing).catch((e) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect(err).toMatchObject({ code: 'network', detail: 'ECONNREFUSED' });
  });

  it('sends the configured headers', async () => {
    let seen: Headers | undefined;
    const spy = (async (_u: string, init: RequestInit) => { seen = new Headers(init.headers); return new Response('[]'); }) as unknown as typeof fetch;
    await fetchJson('http://x', { Authorization: 'Bearer t' }, spy);
    expect(seen?.get('authorization')).toBe('Bearer t');
  });
});

group('views', () => {
  it('repair uses the same view as pairing', () => {
    const dir = join(__dirname, '..', 'drivers', 'json');
    expect(readFileSync(join(dir, 'repair', 'url.html'), 'utf8')).toBe(readFileSync(join(dir, 'pair', 'url.html'), 'utf8'));
  });

  it('every i18n key the view uses exists in both locales', () => {
    const html = readFileSync(join(__dirname, '..', 'drivers', 'json', 'pair', 'url.html'), 'utf8');
    const keys = new Set([...html.matchAll(/['"](pair\.[a-z0-9_]+)['"]/g)].map((m) => m[1]));
    for (const lang of ['en', 'da']) {
      const loc = JSON.parse(readFileSync(join(__dirname, '..', 'locales', `${lang}.json`), 'utf8'));
      for (const k of keys) expect(loc.pair[k.slice(5)], `${lang}: ${k}`).toBeTypeOf('string');
    }
    expect(keys.size).toBeGreaterThan(20);
  });
});
