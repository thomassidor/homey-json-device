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
    expect(triggers.field_changed.at(-1)).toEqual({ tokens: { field: 'A', value: '', number: 0 }, state: { path: 'a' } });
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
});
