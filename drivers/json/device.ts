import Homey from 'homey';
import { errorText, fetchJson } from '../../lib/fetch-json';
import {
  assignSubs, CAPABILITY_PREFIX, coerce, DeviceField, deviceFields, epochSeconds, fieldValue, FieldType, flatten, learnTypes, legacySubs,
  lookup, parseFields, parseHeaders, checkUrl, preview, Scalar,
} from '../../lib/fields';

export interface JsonSettings {
  url: string;
  headers: string;
  interval: number;
  fields: string;
}

const OUR_PREFIXES = Object.values(CAPABILITY_PREFIX).map((p) => `${p}.`);
const MIN_INTERVAL_S = 5;

export class JsonDevice extends Homey.Device {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private deleted = false;
  private failing = false;
  /** Latest value of every leaf in the document */
  private values = new Map<string, Scalar>();
  /** Latest value per device field, as set on its capability */
  private last = new Map<string, Scalar>();
  fields: DeviceField[] = [];

  async onInit(): Promise<void> {
    // Devices from before capability sub-ids were stored: keep the ones they have.
    if (this.getStoreValue('subs') === null) {
      await this.setStoreValue('subs', legacySubs(this.specs(), this.types())).catch(this.error);
    }
    this.fields = deviceFields(this.specs(), this.types(), this.values, this.subs());
    await this.syncCapabilities().catch(this.error);
    for (const f of this.fields) {
      if (this.hasCapability(f.capability)) this.last.set(f.path, this.getCapabilityValue(f.capability) as Scalar);
    }
    // Spread first fetches when Homey boots with several devices
    this.schedule(1_000 + Math.random() * 5_000);
  }

  async onDeleted(): Promise<void> {
    this.deleted = true;
    if (this.timer) this.homey.clearTimeout(this.timer);
  }

  async onUninit(): Promise<void> {
    this.deleted = true;
    if (this.timer) this.homey.clearTimeout(this.timer);
  }

  async onSettings({ newSettings, changedKeys }: {
    oldSettings: Record<string, unknown>;
    newSettings: Record<string, unknown>;
    changedKeys: string[];
  }): Promise<string | void> {
    const s = newSettings as unknown as JsonSettings;
    try {
      if (changedKeys.includes('url')) checkUrl(s.url);
      if (changedKeys.includes('headers')) parseHeaders(s.headers);
    } catch (err) {
      throw new Error(this.errorText(err as Error));
    }
    // Settings are stored once this returns: apply them right after.
    this.homey.setTimeout(() => {
      if (changedKeys.includes('fields')) this.forgetUnusedTypes().catch(this.error);
      this.schedule(0);
    }, 100);
  }

  /** After settings were changed from code (repair), which doesn't run onSettings. */
  async reconfigure(): Promise<void> {
    await this.forgetUnusedTypes();
    this.schedule(0);
  }

  // ---------------------------------------------------------------- polling

  private schedule(ms: number): void {
    if (this.deleted) return;
    if (this.timer) this.homey.clearTimeout(this.timer);
    this.timer = this.homey.setTimeout(() => {
      this.refresh()
        .catch(() => {})
        .finally(() => this.schedule(this.intervalMs()));
    }, ms);
  }

  private intervalMs(): number {
    const s = Number(this.getSetting('interval'));
    return Math.max(MIN_INTERVAL_S, Number.isFinite(s) ? s : 60) * 1000;
  }

  /** Fetches the document now and updates the capabilities. Concurrent calls share one fetch. */
  refresh(): Promise<void> {
    this.running ??= this.doRefresh().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async doRefresh(): Promise<void> {
    const s = this.getSettings() as JsonSettings;
    let doc: unknown;
    try {
      doc = await fetchJson(checkUrl(s.url).toString(), parseHeaders(s.headers));
    } catch (err) {
      await this.failed(err as Error);
      throw err;
    }
    if (this.deleted) return;

    this.values = flatten(doc);
    const specs = this.specs();
    const learned = learnTypes(specs, this.types(), this.values);
    if (learned) await this.setStoreValue('types', learned);
    const subs = assignSubs(specs, this.types(), this.subs());
    if (subs) await this.setStoreValue('subs', subs);
    this.fields = deviceFields(specs, this.types(), this.values, this.subs());
    await this.syncCapabilities();

    const changed: Array<{ field: DeviceField; value: Scalar; raw: Scalar | undefined }> = [];
    const timeZone = this.timeZone();
    for (const f of this.fields) {
      const raw = lookup(this.values, f.path);
      const value = fieldValue(raw, f, timeZone);
      if (this.getCapabilityValue(f.capability) !== value) {
        await this.setCapabilityValue(f.capability, value).catch((e) => this.error(f.capability, e.message));
      }
      if (this.last.has(f.path) && this.last.get(f.path) !== value) changed.push({ field: f, value, raw });
      this.last.set(f.path, value);
    }

    if (this.failing) {
      this.failing = false;
      await this.unsetWarning().catch(this.error);
    }

    const trigger = this.homey.flow.getDeviceTriggerCard('field_changed');
    for (const { field, value, raw } of changed) {
      // No number for text that isn't one, rather than a 0 that looks real. A date's number is its Unix time.
      const number = field.type === 'date'
        ? epochSeconds(raw)
        : typeof value === 'number' ? value : (coerce(value, 'number') as number | null);
      const tokens = { field: field.title, value: value === null ? '' : String(value), number };
      const state = { path: field.path };
      trigger.trigger(this, tokens, state)
        // In case Homey insists on a number: the Flow should still run.
        .catch((err) => (number === null ? trigger.trigger(this, { ...tokens, number: 0 }, state) : Promise.reject(err)))
        .catch(this.error);
    }
  }

  private async failed(err: Error): Promise<void> {
    const message = this.errorText(err);
    this.log('Fetch failed:', message);
    await this.setWarning(message).catch(this.error);
    if (this.failing) return;
    this.failing = true;
    await this.homey.flow.getDeviceTriggerCard('fetch_failed').trigger(this, { error: message }).catch(this.error);
  }

  /** Homey's timezone, for dates. */
  timeZone(): string | undefined {
    try {
      return this.homey.clock.getTimezone();
    } catch {
      return undefined;
    }
  }

  errorText(err: Error): string {
    return errorText((k, t) => this.homey.__(k, t), err);
  }

  get lastFetchFailed(): boolean {
    return this.failing;
  }

  // ---------------------------------------------------------------- fields

  private specs() {
    return parseFields(String(this.getSetting('fields') ?? ''));
  }

  private subs(): Record<string, string> {
    return (this.getStoreValue('subs') as Record<string, string> | null) ?? {};
  }

  private types(): Record<string, FieldType> {
    return (this.getStoreValue('types') as Record<string, FieldType> | null) ?? {};
  }

  /** Drops the type and sub-id of paths no longer in the Fields setting, so re-adding one starts afresh. */
  private async forgetUnusedTypes(): Promise<void> {
    const keep = new Set(this.specs().map((s) => s.path));
    for (const key of ['types', 'subs']) {
      const all = (this.getStoreValue(key) as Record<string, unknown> | null) ?? {};
      const next = Object.fromEntries(Object.entries(all).filter(([p]) => keep.has(p)));
      if (Object.keys(next).length !== Object.keys(all).length) await this.setStoreValue(key, next);
    }
  }

  /** Adds, removes and labels capabilities to match `this.fields`. */
  private async syncCapabilities(): Promise<void> {
    const want = new Set(this.fields.map((f) => f.capability));
    for (const cap of this.getCapabilities()) {
      if (OUR_PREFIXES.some((p) => cap.startsWith(p)) && !want.has(cap)) {
        await this.removeCapability(cap);
      }
    }
    for (const f of this.fields) {
      if (!this.hasCapability(f.capability)) await this.addCapability(f.capability);
      let current: { title?: unknown; units?: unknown } = {};
      try {
        current = this.getCapabilityOptions(f.capability) ?? {};
      } catch { /* no options yet */ }
      const options: Record<string, string> = { title: f.title };
      if (f.type === 'number') options.units = f.units;
      if (current.title !== options.title || (f.type === 'number' && (current.units ?? '') !== options.units)) {
        await this.setCapabilityOptions(f.capability, options).catch((e) => this.error(f.capability, e.message));
      }
    }
  }

  /** The current value of a field, for flow conditions. */
  valueOf(path: string): Scalar {
    const f = this.fields.find((x) => x.path === path);
    if (f && this.hasCapability(f.capability)) return this.getCapabilityValue(f.capability) as Scalar;
    const raw = lookup(this.values, path) ?? null;
    return f ? fieldValue(raw, f, this.timeZone()) : raw;
  }

  describeValue(path: string): string {
    const f = this.fields.find((x) => x.path === path);
    const v = this.valueOf(path);
    return f?.units && v !== null ? `${preview(v)} ${f.units}` : preview(v);
  }
}

module.exports = JsonDevice;
