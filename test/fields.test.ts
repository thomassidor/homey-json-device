import { readFileSync } from 'fs';
import { join } from 'path';
import { describe as group, expect, it } from 'vitest';
import {
  assignSubs, coerce, describe, describeAll, deviceFields, epochSeconds, fieldType, flatten, formatDate, formatFields, idKey, InputError, learnTypes,
  legacySubs, lookup, newSub, parseFields, parseHeaders, resolvePath, scaled, fieldValue, slug, splitPath, checkUrl,
} from '../lib/fields';
import { errorText, FetchError, fetchJson, MAX_BYTES } from '../lib/fetch-json';

const server = {
  cpu: { usage_percent: 3.4, iowait_percent: 0.1, steal_percent: 0 },
  memory: { total_mb: 8192, used_mb: 2048, free_percent: 75, swap_total_mb: 0, swap_used_mb: 0 },
  disk: { total_gb: 100, used_percent: 25, inodes_used_percent: 5 },
  disk_io: { read_bytes_per_s: 0, write_bytes_per_s: 20480 },
  network: { interface: 'eth0', rx_bytes_per_s: 1200, tx_bytes_per_s: 900, rx_total_bytes: 500000000, tx_total_bytes: 600000000 },
  processes: 100,
  tcp_connections: 3,
  system: { os: 'Example Linux 1.0', kernel: '1.2.3-generic', booted: 1793516400 },
  updates: { waiting: 2, security: 0 },
  apps: { tallykeeper: { state: 'healthy', cpu_percent: 0.5, memory_mb: 120 } },
};

const visitors = {
  visitors: 0,
  sites: { 'www.example.com': 0, 'example.org': 0 },
  window: 300,
  at: '2026-11-03T07:00:00.000Z',
};

group('flatten', () => {
  it('lists every scalar leaf by dotted path', () => {
    const m = flatten(server);
    expect(m.get('cpu.usage_percent')).toBe(3.4);
    expect(m.get('apps.tallykeeper.state')).toBe('healthy');
    expect(m.get('processes')).toBe(100);
    expect(m.size).toBe(28);
  });

  it('handles arrays, nulls, keys with dots and scalar documents', () => {
    const m = flatten({ items: [{ name: 'a' }, { name: null }], empty: {}, list: [] });
    expect([...m]).toEqual([['items.0.name', 'a'], ['items.1.name', null]]);
    expect(flatten(visitors).get('sites.example.org')).toBe(0);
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
    expect(describe('uptime')).toEqual({ title: 'Uptime', units: 's' });
    expect(describe('system.uptime_ms')).toEqual({ title: 'System uptime', units: 'ms' });
  });

  it('drops the collection name for keyed children', () => {
    expect(describe('apps.tallykeeper.state').title).toBe('Tallykeeper state');
    expect(describe('apps.tallykeeper.memory_mb')).toEqual({ title: 'Tallykeeper memory', units: 'MB' });
    expect(describe('items.0.name').title).toBe('Items 1 name');
  });

  it('keeps keys that are hostnames whole when it knows them', () => {
    const found = describeAll(visitors);
    expect(found.find((f) => f.path === 'sites.www.example.com')?.title).toBe('Sites www.example.com');
    expect(describe(['sites', 'example.org'])).toEqual({ title: 'Sites example.org', units: '' });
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

  it('parses an optional scale and offset after the unit', () => {
    const specs = parseFields([
      'packData.0.maxTemp | Pack temp | °C | 0.1 | -273.1',
      'properties.BatVolt | Battery | V | 0.01',
      'a | A | W | | 5',
      'b | | | 0,5 | -1,5',
      'c | C | V | abc | ',
      'd | D | V',
    ].join('\n'));
    expect(specs).toEqual([
      { path: 'packData.0.maxTemp', title: 'Pack temp', units: '°C', scale: 0.1, offset: -273.1 },
      { path: 'properties.BatVolt', title: 'Battery', units: 'V', scale: 0.01 },
      { path: 'a', title: 'A', units: 'W', offset: 5 },
      { path: 'b', units: '', scale: 0.5, offset: -1.5 },
      { path: 'c', title: 'C', units: 'V' },
      { path: 'd', title: 'D', units: 'V' },
    ]);
    expect(formatFields(specs)).toBe([
      'packData.0.maxTemp | Pack temp | °C | 0.1 | -273.1',
      'properties.BatVolt | Battery | V | 0.01',
      'a | A | W | 1 | 5',
      'b |  |  | 0.5 | -1.5',
      'c | C | V',
      'd | D | V',
    ].join('\n'));
    expect(parseFields(formatFields(specs))).toEqual(specs.map((s) => (s.path === 'a' ? { ...s, scale: 1 } : s)));
  });
});

group('scale and offset', () => {
  it('gives raw × scale + offset without floating-point artefacts', () => {
    expect(scaled(2890, 0.1, -273.1)).toBe(15.9);
    expect(scaled(2581, 0.01)).toBe(25.81);
    expect(scaled(2731, 0.1, -273.1)).toBe(0);
    expect(scaled(3, 0.1)).toBe(0.3);
    expect(scaled(0.1, 3)).toBe(0.3);
    expect(scaled(1.1, 1.1)).toBe(1.21);
    expect(scaled(68, 5 / 9, -32 * 5 / 9)).toBe(20);
    expect(scaled(5, 1e-7)).toBe(0.0000005);
    expect(scaled(12, 1000)).toBe(12000);
    expect(scaled(7, 0, 2)).toBe(2);
  });

  it('leaves a value alone when neither is set', () => {
    expect(scaled(0.1 + 0.2)).toBe(0.1 + 0.2);
    expect(scaled(42, 1, 0)).toBe(42);
  });

  it('applies to numbers only', () => {
    const values = new Map<string, any>([['t', 2890], ['v', '2581'], ['name', '12'], ['on', true]]);
    const types = { t: 'number', v: 'number', name: 'text', on: 'boolean' } as const;
    const fields = deviceFields(parseFields('t | T | °C | 0.1 | -273.1\nv | V | V | 0.01\nname | N | | 2 | 1\non | On | | 2 | 1\nplain'), types, values);
    expect(fields.map((f) => [f.scale, f.offset])).toEqual([[0.1, -273.1], [0.01, 0], [1, 0], [1, 0]]);
    expect(fields.map((f) => fieldValue(values.get(f.path), f))).toEqual([15.9, 25.81, '12', true]);
    expect(fieldValue(null, fields[0])).toBeNull();
    expect(fieldValue('n/a', fields[0])).toBeNull();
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
    expect(f.map((x) => x.capability)).toEqual(['json_number.a_b', `json_boolean.${newSub('a_b', new Set(['a_b']))}`]);
    expect(f[1].capability).toMatch(/^json_boolean\.a_b_[0-9a-z]{7}$/);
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

  it('tells Unix timestamps under time-like names apart from plain numbers', () => {
    expect(fieldType(1793516400, 'booted')).toBe('date');
    expect(fieldType(1793602800, 'last_success')).toBe('date');
    expect(fieldType(1797530310, 'unix')).toBe('date');
    expect(fieldType(1797530310123, 'createdAt')).toBe('date');
    expect(fieldType(86400, 'uptime')).toBe('number'); // a duration, not a moment
    expect(fieldType(42, 'last_count')).toBe('number'); // not in a timestamp's range
    expect(fieldType(538652381, 'rx_total_bytes')).toBe('number');
    expect(fieldType(1797530310, 'rx_total_bytes')).toBe('number'); // a big number under a name that isn't a time
    expect(fieldType('2026-12-17T17:58:30Z', 'time')).toBe('text');
    expect(epochSeconds('1797530310')).toBe(1797530310);
    expect(epochSeconds(1797530310123)).toBe(1797530310.123);
    expect(epochSeconds(123)).toBeNull();
  });

  it('shows dates in Homey\'s timezone', () => {
    expect(formatDate(1797530310)).toBe('2026-12-17 17:58');
    expect(formatDate(1797530310, 'Europe/Copenhagen')).toBe('2026-12-17 18:58');
    expect(formatDate(1797530310, 'Not/AZone')).toBe('2026-12-17 17:58');
    expect(coerce(1797530310, 'date', 'Europe/Copenhagen')).toBe('2026-12-17 18:58');
    expect(coerce('soon', 'date')).toBe('soon');
    expect(coerce(null, 'date')).toBeNull();
  });

  it('makes capability-safe slugs', () => {
    expect(slug('sites.www.example.com')).toBe('sites_www_example_com');
    expect(slug('Température/Ø')).toBe('temperature');
    expect(slug('...')).toBe('field');
  });

  it('parses headers and rejects malformed ones with a translatable code', () => {
    expect(parseHeaders('Authorization: Bearer a:b\n\nX-Key:1')).toEqual({ Authorization: 'Bearer a:b', 'X-Key': '1' });
    expect(() => parseHeaders('nonsense')).toThrow(InputError);
    expect(() => parseHeaders('nonsense')).toThrow(expect.objectContaining({ code: 'header_form', params: { line: 'nonsense' } }));
    expect(() => parseHeaders('Bad Name: x')).toThrow(expect.objectContaining({ code: 'header_name', params: { name: 'Bad Name' } }));
  });

  it('accepts only http(s) URLs', () => {
    expect(checkUrl(' https://x.dk/a ').hostname).toBe('x.dk');
    expect(() => checkUrl('ftp://x')).toThrow(expect.objectContaining({ code: 'bad_scheme' }));
    expect(() => checkUrl('x.dk')).toThrow(expect.objectContaining({ code: 'bad_url' }));
  });

  it('has every input error in both locales', () => {
    for (const lang of ['en', 'da']) {
      const loc = JSON.parse(readFileSync(join(__dirname, '..', 'locales', `${lang}.json`), 'utf8'));
      for (const code of ['bad_url', 'bad_scheme', 'header_form', 'header_name']) expect(loc.errors[code], `${lang} ${code}`).toBeTypeOf('string');
      expect(loc.errors.header_form).toContain('__line__');
      expect(loc.errors.header_name).toContain('__name__');
    }
  });

  it('offers the user example without anything unexpected', () => {
    const found = describeAll(server);
    expect(found.every((f) => f.type !== null)).toBe(true);
    expect(found.find((f) => f.path === 'disk.inodes_used_percent')).toMatchObject({ title: 'Disk inodes used', units: '%' });
  });
});

group('capability sub-ids', () => {
  const long1 = 'services.documentstore.containers.0.memory_usage_percent';
  const long2 = 'services.documentstore.containers.0.memory_usage_bytes';

  it('gives long paths that share a start different sub-ids that depend only on the path', () => {
    const a = newSub(long1, new Set());
    const b = newSub(long2, new Set());
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(48);
    expect(newSub(long2, new Set([a]))).toBe(b);
    expect(newSub('cpu.usage_percent', new Set())).toBe('cpu_usage_percent');
  });

  it('keeps a path on its capability when another one is taken out', () => {
    const types = { [long1]: 'number', [long2]: 'number' } as const;
    const subs = assignSubs(parseFields(`${long1}\n${long2}`), types, {})!;
    const before = deviceFields(parseFields(`${long1}\n${long2}`), types, new Map(), subs);
    const { [long1]: _, ...rest } = subs;
    const after = deviceFields(parseFields(long2), types, new Map(), rest);
    expect(after[0].capability).toBe(before[1].capability);
    expect(assignSubs(parseFields(long2), types, rest)).toBeNull();
  });

  it('works out the sub-ids older devices got, so they keep their capabilities', () => {
    const types = { [long1]: 'number', [long2]: 'number', 'a.b': 'number' } as const;
    expect(legacySubs(parseFields(`${long1}\nunknown\n${long2}\na.b`), types)).toEqual({
      [long1]: 'services_documentstore_containers_0_memory_usage',
      [long2]: 'services_documentstore_containers_0_memory_usage_2',
      'a.b': 'a_b',
    });
  });

  it('does not give a path without a type a sub-id yet', () => {
    expect(assignSubs(parseFields('a\nb'), { a: 'number' }, {})).toEqual({ a: 'a' });
  });
});

group('list items by key', () => {
  const doc = {
    containers: [
      { name: 'web', cpu_percent: 2, up: true },
      { name: 'db.local', cpu_percent: 5, up: false },
    ],
    readings: [{ t: 1, v: 20 }, { t: 2, v: 21 }],
  };

  it('offers items of a list with unique names by name, others by position', () => {
    const found = describeAll(doc);
    expect(found.map((f) => f.path)).toEqual([
      'containers[name=web].name', 'containers[name=web].cpu_percent', 'containers[name=web].up',
      'containers[name=db.local].name', 'containers[name=db.local].cpu_percent', 'containers[name=db.local].up',
      'readings.0.t', 'readings.0.v', 'readings.1.t', 'readings.1.v',
    ]);
    expect(found[1]).toMatchObject({ index: 'containers.0.cpu_percent', title: 'Web CPU', units: '%' });
    expect(found[4]).toMatchObject({ title: 'db.local CPU' });
  });

  it('picks the key that names items uniquely and fits a selector', () => {
    expect(idKey([{ id: 1, name: 'a' }, { id: 2, name: 'a' }])).toBe('id');
    expect(idKey([{ name: 'a|b' }])).toBeNull();
    expect(idKey([{ name: 'a' }, 3])).toBeNull();
    expect(idKey([{ name: ' a' }])).toBeNull();
    expect(idKey([])).toBeNull();
  });

  it('follows an item when the list changes order, and gives nothing when it is gone', () => {
    const v1 = flatten(doc);
    const v2 = flatten({ containers: [doc.containers[1], doc.containers[0]] });
    expect(lookup(v1, 'containers[name=web].cpu_percent')).toBe(2);
    expect(lookup(v2, 'containers[name=web].cpu_percent')).toBe(2);
    expect(resolvePath(v2, 'containers[name=db.local].up')).toBe('containers.0.up');
    expect(lookup(flatten({ containers: [] }), 'containers[name=web].cpu_percent')).toBeUndefined();
    expect(lookup(v1, 'readings.1.v')).toBe(21);
  });

  it('handles nested lists, a list at the top and numeric ids', () => {
    const nested = { hosts: [{ id: 7, disks: [{ name: 'sda', used_percent: 40 }] }] };
    const path = describeAll(nested).find((f) => f.index === 'hosts.0.disks.0.used_percent')!.path;
    expect(path).toBe('hosts[id=7].disks[name=sda].used_percent');
    expect(lookup(flatten(nested), path)).toBe(40);
    expect(describeAll([{ name: 'a', v: 1 }])[1].path).toBe('[name=a].v');
    expect(lookup(flatten([{ name: 'a', v: 1 }]), '[name=a].v')).toBe(1);
  });

  it('splits selector paths into keys for titles, and survives the Fields setting', () => {
    expect(splitPath('containers[name=db.local].cpu_percent')).toEqual(['containers', 'db.local', 'cpu_percent']);
    expect(describe('containers[name=web].cpu_percent')).toEqual({ title: 'Web CPU', units: '%' });
    const specs = parseFields(formatFields([{ path: 'containers[name=web].up', title: 'Web up' }]));
    expect(specs).toEqual([{ path: 'containers[name=web].up', title: 'Web up' }]);
    expect(deviceFields(specs, {}, flatten(doc))[0]).toMatchObject({ type: 'boolean', capability: 'json_boolean.containers_name_web_up' });
    expect(learnTypes(specs, {}, flatten(doc))).toEqual({ 'containers[name=web].up': 'boolean' });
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

  it('sends a login in the URL as Basic auth, and not in the URL', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const spy = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: new Headers(init.headers).get('authorization') });
      return new Response('{}');
    }) as unknown as typeof fetch;
    await fetchJson('http://us%40r:p%C3%A6ss@nas.local:8080/api?x=1', {}, spy);
    expect(calls[0].url).toBe('http://nas.local:8080/api?x=1');
    expect(Buffer.from(calls[0].auth!.replace(/^Basic /, ''), 'base64').toString('utf8')).toBe('us@r:pæss');
    await fetchJson('http://u:p@nas.local/', { authorization: 'Bearer mine' }, spy);
    expect(calls[1]).toEqual({ url: 'http://nas.local/', auth: 'Bearer mine' });
  });

  it('reports timeouts and a declared size over the limit', async () => {
    const slow = (async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }) as unknown as typeof fetch;
    await expect(fetchJson('http://x', {}, slow)).rejects.toMatchObject({ code: 'timeout', detail: '15 s' });
    const big = respond('{}', { headers: { 'content-length': String(MAX_BYTES + 1) } });
    await expect(fetchJson('http://x', {}, big)).rejects.toMatchObject({ code: 'too_large' });
    await expect(fetchJson('http://x', {}, respond(''))).rejects.toMatchObject({ code: 'not_json', detail: 'empty response' });
  });

  it('turns fetch and settings errors into translated text', () => {
    const __ = (k: string, t?: Record<string, string>) => `${k}:${JSON.stringify(t)}`;
    expect(errorText(__, new FetchError('http', '503'))).toBe('errors.http:{"detail":"503"}');
    expect(errorText(__, new InputError('header_name', 'x', { name: 'A B' }))).toBe('errors.header_name:{"name":"A B"}');
    expect(errorText(__, new Error('plain'))).toBe('plain');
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
