import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A minimal stand-in for the Homey SDK: enough Device to run JsonDevice against.
vi.mock('homey', () => {
  class Device {
    homey: any;
    settings: Record<string, unknown> = {};
    store: Record<string, unknown> = {};
    caps: string[] = [];
    capValues: Record<string, unknown> = {};
    capOptions: Record<string, any> = {};
    warning: string | null = null;
    log = vi.fn();
    error = vi.fn();
    getSettings() { return this.settings; }
    getSetting(k: string) { return this.settings[k]; }
    async setSettings(s: Record<string, unknown>) { Object.assign(this.settings, s); }
    getStoreValue(k: string) { return this.store[k] ?? null; }
    async setStoreValue(k: string, v: unknown) { this.store[k] = v; }
    getCapabilities() { return [...this.caps]; }
    hasCapability(c: string) { return this.caps.includes(c); }
    async addCapability(c: string) { this.caps.push(c); this.capValues[c] = null; }
    async removeCapability(c: string) { this.caps = this.caps.filter((x) => x !== c); delete this.capValues[c]; }
    getCapabilityValue(c: string) { return this.capValues[c] ?? null; }
    async setCapabilityValue(c: string, v: unknown) {
      if (!this.caps.includes(c)) throw new Error(`no ${c}`);
      this.capValues[c] = v;
    }
    getCapabilityOptions(c: string) { return this.capOptions[c] ?? {}; }
    async setCapabilityOptions(c: string, o: unknown) { this.capOptions[c] = o; }
    async setWarning(w: string) { this.warning = w; }
    async unsetWarning() { this.warning = null; }
  }
  return { default: { Device, Driver: class {}, App: class {} } };
});

// eslint-disable-next-line import/first
import { JsonDevice } from '../drivers/json/device';

function makeDevice(fields: string) {
  const triggers: Record<string, Array<{ tokens: any; state: any }>> = { field_changed: [], fetch_failed: [] };
  const d = new (JsonDevice as any)() as JsonDevice & Record<string, any>;
  d.homey = {
    setTimeout: () => ({}),
    clearTimeout: () => {},
    clock: { getTimezone: () => 'Europe/Copenhagen' },
    __: (k: string, t?: Record<string, string>) => `${k}${t?.detail ? ` (${t.detail})` : ''}`,
    flow: {
      getDeviceTriggerCard: (id: string) => ({
        trigger: async (_d: unknown, tokens: any, state: any) => { triggers[id].push({ tokens, state }); },
      }),
    },
  };
  d.settings = { url: 'https://example.com/stats', headers: '', interval: 60, fields };
  return { d, triggers };
}

let body: unknown;
let status = 200;

beforeEach(() => {
  status = 200;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
});
afterEach(() => vi.unstubAllGlobals());

describe('JsonDevice', () => {
  it('adds labelled capabilities on the first fetch and sets their values', async () => {
    body = { cpu: { usage_percent: 3.5 }, system: { os: 'Ubuntu' }, apps: { tk: { up: true } }, gone: null };
    const { d, triggers } = makeDevice('cpu.usage_percent\nsystem.os | Operating system\napps.tk.up\ngone');
    await d.onInit();
    expect(d.caps).toEqual([]); // nothing known yet
    await d.refresh();
    expect(d.caps).toEqual(['json_number.cpu_usage_percent', 'json_text.system_os', 'json_boolean.apps_tk_up']);
    expect(d.capValues).toEqual({
      'json_number.cpu_usage_percent': 3.5, 'json_text.system_os': 'Ubuntu', 'json_boolean.apps_tk_up': true,
    });
    expect(d.capOptions['json_number.cpu_usage_percent']).toEqual({ title: 'CPU usage', units: '%' });
    expect(d.capOptions['json_text.system_os']).toEqual({ title: 'Operating system' });
    expect(d.store.types).toEqual({ 'cpu.usage_percent': 'number', 'system.os': 'text', 'apps.tk.up': 'boolean' });
    expect(triggers.field_changed).toEqual([]); // first values are not changes
  });

  it('triggers on changes only, and keeps the type when a value turns null', async () => {
    body = { a: 1, b: 'x' };
    const { d, triggers } = makeDevice('a\nb');
    await d.onInit();
    await d.refresh();
    body = { a: 2, b: 'x' };
    await d.refresh();
    expect(triggers.field_changed).toEqual([{ tokens: { field: 'A', value: '2', number: 2 }, state: { path: 'a' } }]);
    body = { a: null, b: 'x' };
    await d.refresh();
    expect(d.caps).toEqual(['json_number.a', 'json_text.b']);
    expect(d.capValues['json_number.a']).toBeNull();
    expect(triggers.field_changed.at(-1)).toEqual({ tokens: { field: 'A', value: '', number: null }, state: { path: 'a' } });
  });

  it('shows Unix timestamps as dates in Homey\'s timezone, with the Unix time as the number token', async () => {
    body = { system: { booted: 1793516400 }, updates: { last_success: 1793602800 }, uptime: 86400 };
    const { d, triggers } = makeDevice('system.booted\nupdates.last_success\nuptime');
    await d.onInit();
    await d.refresh();
    expect(d.caps).toEqual(['json_text.system_booted', 'json_text.updates_last_success', 'json_number.uptime']);
    expect(d.store.types).toEqual({ 'system.booted': 'date', 'updates.last_success': 'date', uptime: 'number' });
    expect(d.capValues['json_text.system_booted']).toBe('2026-11-01 08:00');
    expect(d.capOptions['json_text.system_booted']).toEqual({ title: 'System booted' });
    expect(d.capOptions['json_number.uptime']).toEqual({ title: 'Uptime', units: 's' });
    body = { system: { booted: 1793516400 }, updates: { last_success: 1793689200 }, uptime: 86400 };
    await d.refresh();
    expect(triggers.field_changed).toEqual([{
      tokens: { field: 'Updates last success', value: '2026-11-03 08:00', number: 1793689200 },
      state: { path: 'updates.last_success' },
    }]);
  });

  it('scales and offsets numbers, on the device, in Flow tokens and in conditions', async () => {
    body = { packData: [{ maxTemp: 2890 }], properties: { BatVolt: 2581, name: 'pack' }, plain: 7 };
    const { d, triggers } = makeDevice(
      'packData.0.maxTemp | Pack temp | °C | 0.1 | -273.1\nproperties.BatVolt | Battery | V | 0.01\nproperties.name | Name | | 2 | 1\nplain',
    );
    await d.onInit();
    await d.refresh();
    expect(d.capValues).toEqual({
      'json_number.packdata_0_maxtemp': 15.9,
      'json_number.properties_batvolt': 25.81,
      'json_text.properties_name': 'pack',
      'json_number.plain': 7,
    });
    expect(d.capOptions['json_number.packdata_0_maxtemp']).toEqual({ title: 'Pack temp', units: '°C' });
    expect(d.valueOf('packData.0.maxTemp')).toBe(15.9);
    expect(d.describeValue('properties.BatVolt')).toBe('25.81 V');
    await d.refresh();
    expect(triggers.field_changed).toEqual([]); // the same raw value is no change
    body = { packData: [{ maxTemp: 2903 }], properties: { BatVolt: 2581, name: 'pack' }, plain: 7 };
    await d.refresh();
    expect(triggers.field_changed).toEqual([
      { tokens: { field: 'Pack temp', value: '17.2', number: 17.2 }, state: { path: 'packData.0.maxTemp' } },
    ]);
  });

  it('keeps a value stored as a number a number, even if it looks like a timestamp', async () => {
    body = { system: { booted: 1793516400 } };
    const { d } = makeDevice('system.booted');
    d.store = { types: { 'system.booted': 'number' }, subs: { 'system.booted': 'system_booted' } };
    await d.onInit();
    await d.refresh();
    expect(d.caps).toEqual(['json_number.system_booted']);
    expect(d.capValues['json_number.system_booted']).toBe(1793516400);
  });

  it('warns and triggers once while the URL fails, and clears the warning on recovery', async () => {
    body = { a: 1 };
    const { d, triggers } = makeDevice('a');
    await d.onInit();
    await d.refresh();
    status = 503;
    await expect(d.refresh()).rejects.toThrow();
    await expect(d.refresh()).rejects.toThrow();
    expect(d.warning).toBe('errors.http (503)');
    expect(d.lastFetchFailed).toBe(true);
    expect(triggers.fetch_failed).toHaveLength(1);
    status = 200;
    await d.refresh();
    expect(d.warning).toBeNull();
    expect(d.capValues['json_number.a']).toBe(1);
  });

  it('removes capabilities of paths taken out of the settings, keeping the others', async () => {
    body = { a: 1, b: 2 };
    const { d } = makeDevice('a\nb');
    await d.onInit();
    await d.refresh();
    d.settings.fields = 'b | Bee | W';
    await d.reconfigure();
    await d.refresh();
    expect(d.caps).toEqual(['json_number.b']);
    expect(d.capOptions['json_number.b']).toEqual({ title: 'Bee', units: 'W' });
    expect(d.store.types).toEqual({ b: 'number' });
  });

  it('shares one fetch between overlapping refreshes', async () => {
    body = { a: 1 };
    const { d } = makeDevice('a');
    await d.onInit();
    await Promise.all([d.refresh(), d.refresh(), d.refresh()]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives text that is not a number no number token, and 0 if Homey refuses that', async () => {
    body = { s: 'a' };
    const { d, triggers } = makeDevice('s');
    await d.onInit();
    await d.refresh();
    body = { s: 'b' };
    await d.refresh();
    expect(triggers.field_changed.at(-1)!.tokens).toEqual({ field: 'S', value: 'b', number: null });

    const sent: any[] = [];
    d.homey.flow.getDeviceTriggerCard = () => ({
      trigger: async (_d: unknown, tokens: any) => {
        if (tokens.number === null) throw new Error('Invalid token type');
        sent.push(tokens);
      },
    });
    body = { s: 'c' };
    await d.refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([{ field: 'S', value: 'c', number: 0 }]);
    expect(d.error).not.toHaveBeenCalled();
  });

  it('keeps the capabilities of a device from before sub-ids were stored', async () => {
    const p1 = 'services.documentstore.containers.0.memory_usage_percent';
    const p2 = 'services.documentstore.containers.0.memory_usage_bytes';
    body = { services: { documentstore: { containers: [{ memory_usage_percent: 5, memory_usage_bytes: 9 }] } } };
    const { d } = makeDevice(`${p1}\n${p2}`);
    const legacy = ['json_number.services_documentstore_containers_0_memory_usage', 'json_number.services_documentstore_containers_0_memory_usage_2'];
    d.store = { types: { [p1]: 'number', [p2]: 'number' } };
    d.caps = [...legacy];
    await d.onInit();
    await d.refresh();
    expect(d.caps).toEqual(legacy);
    expect(d.capValues[legacy[1]]).toBe(9);

    // Taking out the first one leaves the second on its own capability.
    d.settings.fields = p2;
    await d.reconfigure();
    await d.refresh();
    expect(d.caps).toEqual([legacy[1]]);
    expect(d.capValues[legacy[1]]).toBe(9);
    expect(Object.keys(d.store.subs)).toEqual([p2]);
  });

  it('follows a list item by name when the list changes order', async () => {
    body = { containers: [{ name: 'web', cpu: 1 }, { name: 'db', cpu: 50 }] };
    const { d, triggers } = makeDevice('containers[name=db].cpu');
    await d.onInit();
    await d.refresh();
    expect(d.capValues).toEqual({ 'json_number.containers_name_db_cpu': 50 });
    body = { containers: [{ name: 'db', cpu: 50 }, { name: 'web', cpu: 1 }] };
    await d.refresh();
    expect(d.capValues).toEqual({ 'json_number.containers_name_db_cpu': 50 });
    expect(triggers.field_changed).toEqual([]);
    expect(d.valueOf('containers[name=db].cpu')).toBe(50);
  });

  it('rejects a bad URL or header in the settings in the user\'s language', async () => {
    const { d } = makeDevice('a');
    await expect(d.onSettings({ oldSettings: {}, newSettings: { ...d.settings, url: 'ftp://x' }, changedKeys: ['url'] }))
      .rejects.toThrow('errors.bad_scheme');
    await expect(d.onSettings({ oldSettings: {}, newSettings: { ...d.settings, headers: 'nope' }, changedKeys: ['headers'] }))
      .rejects.toThrow('errors.header_form');
  });
});
