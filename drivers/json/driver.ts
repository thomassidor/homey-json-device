import { randomUUID } from 'crypto';
import Homey from 'homey';
import { errorText, fetchJson } from '../../lib/fetch-json';
import {
  assignSubs, checkUrl, coerce, describe, describeAll, deviceFields, FieldSpec, flatten, formatFields, learnTypes, parseFields,
  parseHeaders, preview, Scalar, scaled,
} from '../../lib/fields';
import type { JsonDevice, JsonSettings } from './device';

interface ProbeInput { url: string; headers: string }
interface FinishInput extends ProbeInput { name?: string; interval: number; fields: FieldSpec[] }
interface FieldArg { id: string; name: string; description?: string }

const ANY = '*';
const MAX_LISTED = 500;

class JsonDriver extends Homey.Driver {
  async onInit(): Promise<void> {
    this.registerFlowCards();
  }

  // ---------------------------------------------------------------- pairing & repair

  async onPair(session: Homey.Driver.PairSession): Promise<void> {
    this.registerSession(session);
  }

  async onRepair(session: Homey.Driver.PairSession, device: Homey.Device): Promise<void> {
    this.registerSession(session, device as unknown as JsonDevice);
  }

  private registerSession(session: Homey.Driver.PairSession, device?: JsonDevice): void {
    let values = new Map<string, Scalar>();
    /** Titles from the probed document, which knows keys with dots in them */
    let titles = new Map<string, string>();

    session.setHandler('init', async () => {
      if (!device) return { mode: 'pair', url: '', headers: '', interval: 60, specs: [] };
      const s = device.getSettings() as JsonSettings;
      return { mode: 'repair', url: s.url, headers: s.headers, interval: s.interval, specs: parseFields(s.fields) };
    });

    session.setHandler('probe', async (input: ProbeInput) => {
      const url = this.checked(() => checkUrl(input.url));
      const headers = this.checked(() => parseHeaders(input.headers));
      let doc: unknown;
      try {
        doc = await fetchJson(url.toString(), headers);
      } catch (err) {
        throw new Error(this.errorText(err as Error));
      }
      values = flatten(doc);
      let found = describeAll(doc);
      /** The lines the device has now: their scale and offset show in the listed values. */
      const lines = new Map<string, FieldSpec>();
      if (device) {
        // A value the device already shows by list position stays listed that way, so it stays ticked
        // and keeps its capability; picking it by name instead would start a new one.
        const current = new Set(parseFields(String(device.getSetting('fields') ?? '')).map((f) => f.path));
        found = found.map((f) => (current.has(f.index) && !current.has(f.path) ? { ...f, path: f.index } : f));
        for (const spec of parseFields(String(device.getSetting('fields') ?? ''))) lines.set(spec.path, spec);
      }
      const shown = (f: { path: string; type: string | null; value: Scalar }): Scalar => {
        if (f.type === 'date') return coerce(f.value, 'date', this.timeZone());
        const line = lines.get(f.path);
        return line && typeof f.value === 'number' ? scaled(f.value, line.scale, line.offset) : f.value;
      };
      titles = new Map(found.map((f) => [f.path, f.title]));
      if (!found.length) throw new Error(this.homey.__('pair.no_fields'));
      return {
        name: url.hostname,
        total: found.length,
        fields: found.slice(0, MAX_LISTED).map((f) => ({
          path: f.path, title: f.title, units: f.units, type: f.type,
          value: preview(shown(f), 40),
        })),
      };
    });

    session.setHandler('finish', async (input: FinishInput) => {
      const url = this.checked(() => checkUrl(input.url)).toString();
      this.checked(() => parseHeaders(input.headers));
      const specs = (input.fields ?? [])
        .filter((f) => f && typeof f.path === 'string' && f.path)
        .map((f) => {
          // The path alone can't tell "sites.example.com" from sites → example → com: keep the better title.
          const title = titles.get(f.path);
          return !f.title && title && title !== describe(f.path).title ? { ...f, title } : f;
        });
      if (!specs.length) throw new Error(this.homey.__('pair.pick_one'));
      const interval = Math.max(5, Math.min(86_400, Math.round(Number(input.interval) || 60)));
      const settings: JsonSettings = { url, headers: input.headers ?? '', interval, fields: formatFields(specs) };

      if (device) {
        await device.setSettings(settings);
        await device.reconfigure();
        return {};
      }

      const types = learnTypes(specs, {}, values) ?? {};
      const subs = assignSubs(specs, types, {}) ?? {};
      const fields = deviceFields(specs, types, values, subs);
      return {
        name: (input.name ?? '').trim() || new URL(url).hostname,
        data: { id: randomUUID() },
        settings,
        store: { types, subs },
        capabilities: fields.map((f) => f.capability),
        capabilitiesOptions: Object.fromEntries(fields.map((f) => [
          f.capability,
          f.type === 'number' ? { title: f.title, units: f.units } : { title: f.title },
        ])),
      };
    });
  }

  private checked<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      throw new Error(this.errorText(err as Error));
    }
  }

  /** Homey's timezone, for dates. */
  private timeZone(): string | undefined {
    try {
      return this.homey.clock.getTimezone();
    } catch {
      return undefined;
    }
  }

  private errorText(err: Error): string {
    return errorText((k, t) => this.homey.__(k, t), err);
  }

  // ---------------------------------------------------------------- flow

  private fieldOptions(device: JsonDevice, query: string, withAny: boolean): FieldArg[] {
    const q = (query ?? '').trim().toLowerCase();
    const items: FieldArg[] = device.fields.map((f) => ({
      id: f.path,
      name: f.title,
      description: `${f.path} · ${device.describeValue(f.path)}`,
    }));
    const hits = items.filter((i) => !q || i.name.toLowerCase().includes(q) || i.id.toLowerCase().includes(q));
    return withAny ? [{ id: ANY, name: this.homey.__('flow.any_field') }, ...hits] : hits;
  }

  private registerFlowCards(): void {
    const changed = this.homey.flow.getDeviceTriggerCard('field_changed');
    changed.registerRunListener(async (args: { field: FieldArg }, state: { path: string }) => (
      args.field?.id === ANY || args.field?.id === state.path
    ));
    changed.registerArgumentAutocompleteListener('field', async (query: string, args: { device: JsonDevice }) => (
      this.fieldOptions(args.device, query, true)
    ));

    const above = this.homey.flow.getConditionCard('field_above');
    above.registerRunListener(async (args: { device: JsonDevice; field: FieldArg; number: number }) => {
      const v = coerce(args.device.valueOf(args.field.id), 'number');
      return typeof v === 'number' && v > args.number;
    });
    above.registerArgumentAutocompleteListener('field', async (query: string, args: { device: JsonDevice }) => (
      this.fieldOptions(args.device, query, false)
    ));

    const equals = this.homey.flow.getConditionCard('field_equals');
    equals.registerRunListener(async (args: { device: JsonDevice; field: FieldArg; value: string }) => {
      const v = args.device.valueOf(args.field.id);
      return v !== null && String(v).trim().toLowerCase() === String(args.value ?? '').trim().toLowerCase();
    });
    equals.registerArgumentAutocompleteListener('field', async (query: string, args: { device: JsonDevice }) => (
      this.fieldOptions(args.device, query, false)
    ));

    this.homey.flow.getConditionCard('fetch_ok')
      .registerRunListener(async (args: { device: JsonDevice }) => !args.device.lastFetchFailed);

    this.homey.flow.getActionCard('refresh').registerRunListener(async (args: { device: JsonDevice }) => {
      try {
        await args.device.refresh();
      } catch (err) {
        throw new Error(args.device.errorText(err as Error));
      }
    });
  }
}

module.exports = JsonDriver;
