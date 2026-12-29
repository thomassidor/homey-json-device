import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A minimal stand-in for the Homey SDK: enough Driver to pair, repair and run Flow cards.
vi.mock('homey', () => ({ default: { Driver: class {}, Device: class {}, App: class {} } }));

// eslint-disable-next-line import/first
import { FetchError } from '../lib/fetch-json';

// driver.ts exports the class CommonJS-style, as Homey wants it.
const driverModule: any = await import('../drivers/json/driver');
const JsonDriver = driverModule.default ?? driverModule;

type Listener = (...args: any[]) => Promise<any>;

function makeDriver() {
  const cards: Record<string, { run?: Listener; auto?: Listener }> = {};
  const card = (id: string) => {
    cards[id] ??= {};
    return {
      registerRunListener: (fn: Listener) => { cards[id].run = fn; },
      registerArgumentAutocompleteListener: (_arg: string, fn: Listener) => { cards[id].auto = fn; },
    };
  };
  const driver = new JsonDriver();
  driver.homey = {
    __: (k: string, t?: Record<string, string>) => (t ? `${k} ${JSON.stringify(t)}` : k),
    flow: { getDeviceTriggerCard: card, getConditionCard: card, getActionCard: card },
  };
  return { driver, cards };
}

function makeSession() {
  const handlers: Record<string, Listener> = {};
  return { handlers, session: { setHandler: (name: string, fn: Listener) => { handlers[name] = fn; } } };
}

function fakeDevice(fields: string, values: Record<string, unknown> = {}) {
  const settings: Record<string, unknown> = { url: 'http://old.local/x', headers: '', interval: 30, fields };
  return {
    settings,
    getSettings: () => settings,
    getSetting: (k: string) => settings[k],
    setSettings: vi.fn(async (s: Record<string, unknown>) => { Object.assign(settings, s); }),
    reconfigure: vi.fn(async () => {}),
    fields: [
      { path: 'cpu.usage_percent', title: 'CPU usage', units: '%' },
      { path: 'system.os', title: 'System OS', units: '' },
    ],
    valueOf: (p: string) => values[p] ?? null,
    describeValue: (p: string) => String(values[p] ?? '–'),
    lastFetchFailed: false,
    refresh: vi.fn(async () => {}),
    errorText: (e: Error) => `text:${e.message}`,
  };
}

let body: unknown;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
});
afterEach(() => vi.unstubAllGlobals());

const doc = {
  cpu: { usage_percent: 3.5 },
  containers: [{ name: 'web', up: true }, { name: 'db', up: false }],
};

describe('pairing', () => {
  it('probes the URL and lists its values, list items by name', async () => {
    body = doc;
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    await driver.onPair(session);
    expect(await handlers.init()).toMatchObject({ mode: 'pair', interval: 60 });
    const res = await handlers.probe({ url: 'http://stats.local/api', headers: '' });
    expect(res.name).toBe('stats.local');
    expect(res.fields.map((f: any) => f.path)).toEqual([
      'cpu.usage_percent', 'containers[name=web].name', 'containers[name=web].up', 'containers[name=db].name', 'containers[name=db].up',
    ]);
    expect(res.fields[2]).toMatchObject({ title: 'Web up', type: 'boolean', value: 'true' });
  });

  it('creates the device with its capabilities, types and sub-ids', async () => {
    body = doc;
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    await driver.onPair(session);
    await handlers.probe({ url: 'http://stats.local/api', headers: '' });
    const dev = await handlers.finish({
      url: 'http://stats.local/api', headers: 'X-Key: 1', name: ' ', interval: 2,
      fields: [{ path: 'cpu.usage_percent' }, { path: 'containers[name=db].up' }, { path: '' }],
    });
    expect(dev.name).toBe('stats.local');
    expect(dev.settings).toEqual({
      url: 'http://stats.local/api', headers: 'X-Key: 1', interval: 5, fields: 'cpu.usage_percent\ncontainers[name=db].up',
    });
    expect(dev.capabilities).toEqual(['json_number.cpu_usage_percent', 'json_boolean.containers_name_db_up']);
    expect(dev.capabilitiesOptions['json_number.cpu_usage_percent']).toEqual({ title: 'CPU usage', units: '%' });
    expect(dev.store).toEqual({
      types: { 'cpu.usage_percent': 'number', 'containers[name=db].up': 'boolean' },
      subs: { 'cpu.usage_percent': 'cpu_usage_percent', 'containers[name=db].up': 'containers_name_db_up' },
    });
  });

  it('needs at least one value, and translates bad input and fetch errors', async () => {
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    await driver.onPair(session);
    await expect(handlers.finish({ url: 'http://x.local', headers: '', interval: 60, fields: [] })).rejects.toThrow('pair.pick_one');
    await expect(handlers.probe({ url: 'x.local', headers: '' })).rejects.toThrow('errors.bad_url');
    await expect(handlers.probe({ url: 'http://x.local', headers: 'Bad Name: 1' })).rejects.toThrow('errors.header_name {"name":"Bad Name"}');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404, statusText: 'Not Found' })));
    await expect(handlers.probe({ url: 'http://x.local', headers: '' })).rejects.toThrow('errors.http {"detail":"404 Not Found"}');
    body = {};
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    await expect(handlers.probe({ url: 'http://x.local', headers: '' })).rejects.toThrow('pair.no_fields');
  });
});

describe('repair', () => {
  it('starts from the device settings and saves the new ones on the device', async () => {
    body = doc;
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    const device = fakeDevice('cpu.usage_percent | CPU');
    await driver.onRepair(session, device);
    expect(await handlers.init()).toEqual({
      mode: 'repair', url: 'http://old.local/x', headers: '', interval: 30, specs: [{ path: 'cpu.usage_percent', title: 'CPU' }],
    });
    await handlers.probe({ url: 'http://new.local/x', headers: '' });
    expect(await handlers.finish({ url: 'http://new.local/x', headers: '', interval: 30, fields: [{ path: 'cpu.usage_percent', title: 'CPU' }] }))
      .toEqual({});
    expect(device.settings).toMatchObject({ url: 'http://new.local/x', fields: 'cpu.usage_percent | CPU' });
    expect(device.reconfigure).toHaveBeenCalled();
  });

  it('keeps scale and offset, and lists the value as the device shows it', async () => {
    body = { packData: [{ maxTemp: 2890 }], raw: 2581 };
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    const line = 'packData.0.maxTemp | Pack temp | °C | 0.1 | -273.1';
    const device = fakeDevice(line);
    await driver.onRepair(session, device);
    const { specs } = await handlers.init();
    expect(specs).toEqual([{ path: 'packData.0.maxTemp', title: 'Pack temp', units: '°C', scale: 0.1, offset: -273.1 }]);
    const { fields } = await handlers.probe({ url: 'http://x.local', headers: '' });
    expect(fields.map((f: any) => [f.path, f.value])).toEqual([['packData.0.maxTemp', '15.9'], ['raw', '2581']]);
    await handlers.finish({ url: 'http://x.local', headers: '', interval: 30, fields: [...specs, { path: 'raw' }] });
    expect(device.settings.fields).toBe(`${line}\nraw`);
  });

  it('lists a value the device already shows by list position by that position', async () => {
    body = doc;
    const { driver } = makeDriver();
    const { session, handlers } = makeSession();
    await driver.onRepair(session, fakeDevice('containers.1.up'));
    const paths = (await handlers.probe({ url: 'http://x.local', headers: '' })).fields.map((f: any) => f.path);
    expect(paths).toContain('containers.1.up');
    expect(paths).not.toContain('containers[name=db].up');
    expect(paths).toContain('containers[name=web].up');
  });
});

describe('Flow cards', () => {
  it('triggers "a value changed" for the chosen value or any value', async () => {
    const { driver, cards } = makeDriver();
    await driver.onInit();
    const run = cards.field_changed.run!;
    expect(await run({ field: { id: 'a' } }, { path: 'a' })).toBe(true);
    expect(await run({ field: { id: 'a' } }, { path: 'b' })).toBe(false);
    expect(await run({ field: { id: '*' } }, { path: 'b' })).toBe(true);
  });

  it('offers the device values to pick, with "any value" only on the trigger', async () => {
    const { driver, cards } = makeDriver();
    await driver.onInit();
    const device = fakeDevice('', { 'cpu.usage_percent': 3.5 });
    const any = await cards.field_changed.auto!('', { device });
    expect(any.map((o: any) => o.id)).toEqual(['*', 'cpu.usage_percent', 'system.os']);
    expect(any[1]).toEqual({ id: 'cpu.usage_percent', name: 'CPU usage', description: 'cpu.usage_percent · 3.5' });
    expect((await cards.field_above.auto!('os', { device })).map((o: any) => o.id)).toEqual(['system.os']);
    expect((await cards.field_equals.auto!('CPU', { device })).map((o: any) => o.id)).toEqual(['cpu.usage_percent']);
  });

  it('compares values in the conditions', async () => {
    const { driver, cards } = makeDriver();
    await driver.onInit();
    const device = fakeDevice('', { n: 10, s: '12', t: ' Healthy ', z: null });
    const above = (id: string, number: number) => cards.field_above.run!({ device, field: { id }, number });
    expect(await above('n', 9.5)).toBe(true);
    expect(await above('n', 10)).toBe(false);
    expect(await above('s', 11)).toBe(true);
    expect(await above('t', -1)).toBe(false);
    const equals = (id: string, value: string) => cards.field_equals.run!({ device, field: { id }, value });
    expect(await equals('t', 'healthy')).toBe(true);
    expect(await equals('n', '10')).toBe(true);
    expect(await equals('z', '')).toBe(false);
    expect(await cards.fetch_ok.run!({ device })).toBe(true);
  });

  it('fetches now from the action card, with the error in the user\'s language', async () => {
    const { driver, cards } = makeDriver();
    await driver.onInit();
    const device = fakeDevice('');
    await cards.refresh.run!({ device });
    expect(device.refresh).toHaveBeenCalledTimes(1);
    device.refresh.mockRejectedValueOnce(new FetchError('timeout', '15 s'));
    await expect(cards.refresh.run!({ device })).rejects.toThrow('text:timeout: 15 s');
  });
});
