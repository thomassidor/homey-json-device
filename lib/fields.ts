/**
 * Turning a JSON document into device fields: every scalar leaf has a path
 * ("cpu.usage_percent", "apps.tallykeeper.state", "items.0.name"), and each chosen
 * path becomes one capability on the device.
 */

/** A `date` is a Unix timestamp in the JSON, shown as text ("2026-12-17 18:58"). */
export type FieldType = 'number' | 'text' | 'boolean' | 'date';
export type Scalar = string | number | boolean | null;

/**
 * A line of the device's "Fields" setting: a path, with an optional title and unit, and
 * for numbers an optional scale and offset: shown = raw × scale + offset.
 */
export interface FieldSpec {
  path: string;
  title?: string;
  units?: string;
  scale?: number;
  offset?: number;
}

/** A leaf found in a document, as offered in pairing. */
export interface FoundField {
  path: string;
  index: string;
  type: FieldType | null;
  value: Scalar;
  title: string;
  units: string;
}

/** A field on the device: its spec, its capability and how that capability is labelled. */
export interface DeviceField {
  path: string;
  type: FieldType;
  capability: string;
  title: string;
  units: string;
  /** For numbers: shown = raw × scale + offset. 1 and 0 when not set. */
  scale: number;
  offset: number;
}

export const CAPABILITY_PREFIX: Record<FieldType, string> = {
  number: 'json_number',
  text: 'json_text',
  boolean: 'json_boolean',
  date: 'json_text',
};

const MAX_DEPTH = 12;
const MAX_LEAVES = 2000;

/**
 * A scalar leaf: its dotted path, the keys that lead to it, and its value. `pick` is the
 * path to offer in pairing: like `path`, but an item of a list whose items all have a
 * unique name or id is picked by it ("containers[name=web].cpu" instead of
 * "containers.0.cpu"), so it stays the same item when the list changes order.
 */
export interface Leaf {
  path: string;
  keys: string[];
  value: Scalar;
  pick: string;
  pickKeys: string[];
}

/** Keys that name the items of a list, most telling first. */
const ID_KEYS = ['name', 'id', 'key', 'slug', 'uuid', 'hostname', 'host', 'title', 'label'];

/** The key every item of `list` has a unique, simple value for, if any. */
export function idKey(list: unknown[]): string | null {
  if (!list.length || !list.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))) return null;
  const items = list as Array<Record<string, unknown>>;
  for (const k of ID_KEYS) {
    const vals = items.map((o) => o[k]);
    if (!vals.every((v) => (typeof v === 'string' || typeof v === 'number') && isSelectorValue(String(v)))) continue;
    if (new Set(vals.map(String)).size === vals.length) return k;
  }
  return null;
}

/** A value that fits in "[key=value]" and survives a line of the Fields setting. */
function isSelectorValue(v: string): boolean {
  return v !== '' && v.length <= 60 && v.trim() === v && !/[[\]|\r\n]/.test(v);
}

/**
 * Every scalar leaf of `doc`, in document order. Empty objects and arrays are skipped.
 * A scalar document is the single leaf "value". Keys may contain dots themselves
 * ("sites.example.com"): `keys` keeps them apart, the path doesn't.
 */
export function leaves(doc: unknown): Leaf[] {
  const out: Leaf[] = [];
  const seen = new Set<string>();
  const walk = (v: unknown, keys: string[], pick: string[], pickKeys: string[]): void => {
    if (out.length >= MAX_LEAVES) return;
    if (v !== null && typeof v === 'object') {
      if (keys.length >= MAX_DEPTH) return;
      if (Array.isArray(v)) {
        const id = idKey(v);
        v.forEach((child, i) => {
          if (!id) {
            walk(child, [...keys, String(i)], [...pick, String(i)], [...pickKeys, String(i)]);
            return;
          }
          const name = String((child as Record<string, unknown>)[id]);
          const sel = `[${id}=${name}]`;
          const nextPick = pick.length ? [...pick.slice(0, -1), pick[pick.length - 1] + sel] : [sel];
          walk(child, [...keys, String(i)], nextPick, [...pickKeys, name]);
        });
        return;
      }
      for (const [k, child] of Object.entries(v)) walk(child, [...keys, k], [...pick, k], [...pickKeys, k]);
      return;
    }
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return;
    const path = keys.length ? keys.join('.') : 'value';
    if (seen.has(path)) return; // {"a.b": 1, "a": {"b": 2}}: the first one wins
    seen.add(path);
    out.push({
      path,
      keys: keys.length ? keys : ['value'],
      value: v as Scalar,
      pick: pick.length ? pick.join('.') : 'value',
      pickKeys: pickKeys.length ? pickKeys : ['value'],
    });
  };
  walk(doc, [], [], []);
  return out;
}

/** Every scalar leaf of `doc`, by path. */
export function flatten(doc: unknown): Map<string, Scalar> {
  return new Map(leaves(doc).map((l) => [l.path, l.value]));
}

const SELECTOR = /\[([^\]=]+)=([^\]]*)\]/g;

/**
 * The index path a path with selectors points to in `values`: "containers[name=web].cpu"
 * → "containers.1.cpu" when item 1 is the one named web. Null when no item matches.
 */
export function resolvePath(values: Map<string, Scalar>, path: string): string | null {
  if (!path.includes('[')) return path;
  let resolved = '';
  let last = 0;
  for (const m of path.matchAll(SELECTOR)) {
    resolved += path.slice(last, m.index);
    last = m.index! + m[0].length;
    const [, key, want] = m;
    const base = resolved ? `${resolved}.` : '';
    let index: string | null = null;
    for (const [p, v] of values) {
      if (v === null || !p.startsWith(base) || !p.endsWith(`.${key}`)) continue;
      const i = p.slice(base.length, p.length - key.length - 1);
      if (/^\d+$/.test(i) && String(v) === want) {
        index = i;
        break;
      }
    }
    if (index === null) return null;
    resolved = base + index;
  }
  return resolved + path.slice(last);
}

/** The value at `path` in `values`, following selectors like "containers[name=web].cpu". */
export function lookup(values: Map<string, Scalar>, path: string): Scalar | undefined {
  const p = resolvePath(values, path);
  return p === null ? undefined : values.get(p);
}

/** The keys a path stands for, for titles: "containers[name=web].cpu" → containers, web, cpu. */
export function splitPath(path: string): string[] {
  const out: string[] = [];
  for (const seg of path.match(/(?:[^.[]|\[[^\]]*\])+/g) ?? []) {
    const head = seg.replace(/\[.*$/, '');
    if (head) out.push(head);
    for (const m of seg.matchAll(SELECTOR)) out.push(m[2]);
  }
  return out.length ? out : [path];
}

export function typeOf(v: Scalar): FieldType | null {
  if (v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? 'number' : null;
  if (typeof v === 'boolean') return 'boolean';
  return 'text';
}

/** Words in a key name that say its number is a moment in time: "booted", "last_success", "created_at". */
const DATE_WORDS = new Set([
  'time', 'timestamp', 'ts', 'unix', 'epoch', 'date', 'at', 'since', 'boot', 'booted', 'last', 'updated',
  'created', 'modified', 'changed', 'seen', 'started', 'expires', 'expiry', 'until',
]);

/**
 * Seconds since 1970 for a Unix timestamp in seconds or milliseconds, 2001 to 2286;
 * null for anything else. Numbers outside that range are rarely timestamps.
 */
export function epochSeconds(v: Scalar | undefined): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  if (n >= 1e9 && n < 1e10) return n;
  if (n >= 1e12 && n < 1e13) return n / 1000;
  return null;
}

/** The type of a leaf at a key named `key`: a number that is a timestamp under a time-like name is a date. */
export function fieldType(v: Scalar, key: string): FieldType | null {
  const type = typeOf(v);
  if (type === 'number' && epochSeconds(v) !== null && words(key).some((w) => DATE_WORDS.has(w))) return 'date';
  return type;
}

/** A timestamp as "2026-12-17 18:58" in `timeZone`; in UTC when that zone is unknown. */
export function formatDate(seconds: number, timeZone = 'UTC'): string {
  const date = new Date(Math.round(seconds) * 1000);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
  } catch {
    return timeZone === 'UTC' ? date.toISOString().slice(0, 16).replace('T', ' ') : formatDate(seconds);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** The last key of a path, to tell its type by: "updates.last_success" → last_success. */
function lastKey(path: string): string {
  const keys = splitPath(path);
  return keys[keys.length - 1];
}

/**
 * The value for a capability of `type`, or null when the JSON value doesn't fit it.
 * Dates are shown in `timeZone`.
 */
export function coerce(v: Scalar | undefined, type: FieldType, timeZone?: string): Scalar {
  if (v === undefined || v === null) return null;
  switch (type) {
    case 'date': {
      const s = epochSeconds(v);
      return s === null ? (typeof v === 'string' ? v : String(v)) : formatDate(s, timeZone);
    }
    case 'number': {
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      const n = Number(v.trim());
      return v.trim() !== '' && Number.isFinite(n) ? n : null;
    }
    case 'boolean':
      if (typeof v === 'boolean') return v;
      if (typeof v === 'number') return v !== 0;
      if (/^(true|yes|on|1)$/i.test(v.trim())) return true;
      if (/^(false|no|off|0)$/i.test(v.trim())) return false;
      return null;
    default:
      return typeof v === 'string' ? v : String(v);
  }
}

/** How many decimals a number is written with: 0.01 → 2, 2890 → 0, 1e-7 → 7. */
function decimals(n: number): number {
  const m = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n));
  return m ? Math.max(0, (m[1]?.length ?? 0) - Number(m[2] ?? 0)) : 0;
}

const MAX_DECIMALS = 12;

/**
 * raw × scale + offset, rounded to the decimals the three numbers can give, so that
 * 2890 × 0.1 − 273.1 is 15.9 and not 15.899999999999977.
 */
export function scaled(raw: number, scale = 1, offset = 0): number {
  if (scale === 1 && offset === 0) return raw;
  const result = raw * scale + offset;
  if (!Number.isFinite(result)) return result;
  const places = Math.min(MAX_DECIMALS, Math.max(decimals(raw) + decimals(scale), decimals(offset)));
  return Number(result.toFixed(places)) + 0; // + 0: no -0
}

/** The value a device field shows for the JSON value `raw`: coerced to its type, a number scaled. */
export function fieldValue(
  raw: Scalar | undefined,
  field: Pick<DeviceField, 'type' | 'scale' | 'offset'>,
  timeZone?: string,
): Scalar {
  const value = coerce(raw, field.type, timeZone);
  return field.type === 'number' && typeof value === 'number' ? scaled(value, field.scale, field.offset) : value;
}

// ------------------------------------------------------------------ units & titles

/** Name suffixes (as `_`-separated words) and the unit they mean, longest first. */
const UNIT_SUFFIXES: Array<[string[], string]> = [
  [['bytes', 'per', 'second'], 'B/s'],
  [['bytes', 'per', 'sec'], 'B/s'],
  [['bytes', 'per', 's'], 'B/s'],
  [['bits', 'per', 's'], 'bit/s'],
  [['per', 'second'], '/s'],
  [['per', 's'], '/s'],
  [['bps'], 'B/s'],
  [['percent'], '%'],
  [['percentage'], '%'],
  [['pct'], '%'],
  [['bytes'], 'B'],
  [['kb'], 'KB'],
  [['mb'], 'MB'],
  [['gb'], 'GB'],
  [['tb'], 'TB'],
  [['ms'], 'ms'],
  [['seconds'], 's'],
  [['secs'], 's'],
  [['sec'], 's'],
  [['minutes'], 'min'],
  [['mins'], 'min'],
  [['hours'], 'h'],
  [['celsius'], '°C'],
  [['fahrenheit'], '°F'],
  [['kwh'], 'kWh'],
  [['wh'], 'Wh'],
  [['watts'], 'W'],
  [['watt'], 'W'],
  [['kw'], 'kW'],
  [['volts'], 'V'],
  [['volt'], 'V'],
  [['amps'], 'A'],
  [['mbps'], 'Mbit/s'],
  [['hz'], 'Hz'],
  [['rpm'], 'rpm'],
];

const ACRONYMS = new Set([
  'api', 'cpu', 'gpu', 'io', 'iowait', 'ip', 'os', 'rx', 'tx', 'tcp', 'udp', 'ram', 'url', 'id', 'http', 'https',
  'ssl', 'tls', 'dns', 'uv', 'co2', 'pm25', 'pm10', 'voc', 'ac', 'dc', 'ssd', 'hdd', 'vpn', 'lan', 'wan', 'nas',
]);

function words(segment: string): string[] {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2') // camelCase → camel_Case
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** The unit a key name implies ("used_percent" → %), and the name without it. */
export function unitFromName(key: string): { units: string; rest: string[] } {
  const w = words(key);
  for (const [suffix, units] of UNIT_SUFFIXES) {
    if (w.length > suffix.length && suffix.every((s, i) => w[w.length - suffix.length + i] === s)) {
      return { units, rest: w.slice(0, w.length - suffix.length) };
    }
  }
  // Uptime with no unit in its name is nearly always seconds (Linux, sysinfo, most status APIs).
  if (w[w.length - 1] === 'uptime') return { units: 's', rest: w };
  return { units: '', rest: w };
}

function wordsTitle(ws: string[]): string {
  return ws.map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w)).join(' ');
}

/**
 * A readable title and unit for a path, or for the keys that lead to a leaf:
 * "cpu.usage_percent" → "CPU usage", "%"; "apps.tallykeeper.state" → "Tallykeeper state";
 * "items.0.name" → "Items 1 name". A key that only groups ("apps", "sites") is left out
 * when a deeper one names the thing. Keys that look like hostnames are kept as they are.
 */
export function describe(pathOrKeys: string | string[]): { title: string; units: string } {
  const segs = typeof pathOrKeys === 'string' ? splitPath(pathOrKeys) : pathOrKeys;
  const path = typeof pathOrKeys === 'string' ? pathOrKeys : segs.join('.');
  const last = segs[segs.length - 1];
  const { units, rest } = unitFromName(last);
  const parts: string[] = [];
  const word = (s: string): string => {
    if (/^\d+$/.test(s)) return String(Number(s) + 1);
    if (/[.:/@]/.test(s)) return s; // a hostname, address or similar
    return wordsTitle(words(s));
  };
  segs.slice(0, -1).forEach((s) => parts.push(word(s)));
  parts.push(/[.:/@]/.test(last) ? last : wordsTitle(rest.length ? rest : words(last)));
  // Two levels deep under a plural collection ("apps.tallykeeper.state"), the collection adds nothing.
  if (segs.length >= 3 && /s$/.test(segs[0]) && !/^\d+$/.test(segs[1])) parts.shift();
  let title = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (!title) title = path;
  if (!/[.:/@]/.test(parts[0] ?? '')) title = title.charAt(0).toUpperCase() + title.slice(1);
  return { title, units };
}

/** Every leaf of `doc` as offered in pairing, by its `pick` path. `index` is its plain path. */
export function describeAll(doc: unknown): FoundField[] {
  return leaves(doc).map(({ path, pick, pickKeys, value }) => ({
    path: pick, index: path, value, type: fieldType(value, pickKeys[pickKeys.length - 1]), ...describe(pickKeys),
  }));
}

// ------------------------------------------------------------------ the Fields setting

/** A scale or offset as typed: "0.1", "-273,15". Undefined when empty or not a number. */
function parseNumber(text: string | undefined): number | undefined {
  const t = (text ?? '').replace(',', '.');
  const n = Number(t);
  return t !== '' && Number.isFinite(n) ? n : undefined;
}

/**
 * Parses the "Fields" setting: one path per line, optionally "path | Title | unit", and
 * for a number that needs converting "path | Title | unit | scale | offset".
 */
export function parseFields(text: string): FieldSpec[] {
  const seen = new Set<string>();
  const out: FieldSpec[] = [];
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [path, title, units, scale, offset] = line.split('|').map((s) => s.trim());
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const spec: FieldSpec = { path };
    if (title) spec.title = title;
    if (units !== undefined) spec.units = units;
    const factor = parseNumber(scale);
    const shift = parseNumber(offset);
    if (factor !== undefined) spec.scale = factor;
    if (shift !== undefined) spec.offset = shift;
    out.push(spec);
  }
  return out;
}

export function formatFields(specs: FieldSpec[]): string {
  return specs
    .map((s) => {
      const head = `${s.path} | ${s.title ?? ''} | ${s.units ?? ''}`;
      if (s.offset !== undefined) return `${head} | ${s.scale ?? 1} | ${s.offset}`;
      if (s.scale !== undefined) return `${head} | ${s.scale}`;
      if (s.units !== undefined) return `${s.path} | ${s.title ?? ''} | ${s.units}`;
      if (s.title) return `${s.path} | ${s.title}`;
      return s.path;
    })
    .join('\n');
}

const MAX_SUB = 48;

/** Lowercase letters, digits and underscores, from any text. */
function clean(path: string): string {
  return path
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Capability sub-id for a path as it was before sub-ids were stored: cut at 48 characters. */
export function slug(path: string): string {
  return clean(path).slice(0, MAX_SUB) || 'field';
}

/** A short hash of a path, in base 36 (FNV-1a). */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36).padStart(7, '0');
}

/**
 * A new capability sub-id for `path`, not in `used`. It depends only on the path: a long
 * one ends in a hash of the whole path instead of being cut where it may match another.
 */
export function newSub(path: string, used: Set<string>): string {
  const full = clean(path) || 'field';
  const hashed = `${full.slice(0, MAX_SUB - 8).replace(/_+$/, '')}_${hash(path)}`;
  let sub = full.length <= MAX_SUB && !used.has(full) ? full : hashed;
  for (let i = 2; used.has(sub); i++) sub = `${hashed}_${i}`;
  return sub;
}

/**
 * The sub-ids of devices from before they were stored, worked out the way they were made:
 * in the order of the Fields setting, cut at 48 characters, "_2" on a clash.
 */
export function legacySubs(specs: FieldSpec[], types: Record<string, FieldType>): Record<string, string> {
  const used = new Set<string>();
  const out: Record<string, string> = {};
  for (const { path } of specs) {
    if (!types[path]) continue;
    let sub = slug(path);
    for (let i = 2; used.has(sub); i++) sub = `${slug(path)}_${i}`;
    used.add(sub);
    out[path] = sub;
  }
  return out;
}

/**
 * Sub-ids for the typed paths in `specs` that `subs` has none for yet. A path keeps its
 * sub-id for as long as it is on the device, so taking out or moving another path never
 * moves its capability, and with it its Insights history and Flows.
 */
export function assignSubs(
  specs: FieldSpec[],
  types: Record<string, FieldType>,
  subs: Record<string, string>,
): Record<string, string> | null {
  const used = new Set(Object.values(subs));
  let next: Record<string, string> | null = null;
  for (const { path } of specs) {
    if (subs[path] || !types[path]) continue;
    next ??= { ...subs };
    next[path] = newSub(path, used);
    used.add(next[path]);
  }
  return next;
}

/**
 * The device's fields from its spec list. `types` remembers each path's type once seen;
 * `values` (the latest document) supplies it for paths not seen before. A path whose type
 * is still unknown (missing or null in every document so far) gets no capability yet.
 * `subs` holds the capability sub-id of each path; paths without one get a new one.
 */
export function deviceFields(
  specs: FieldSpec[],
  types: Record<string, FieldType>,
  values: Map<string, Scalar>,
  subs: Record<string, string> = {},
): DeviceField[] {
  const used = new Set(Object.values(subs));
  const out: DeviceField[] = [];
  for (const spec of specs) {
    const type = types[spec.path] ?? fieldType(lookup(values, spec.path) ?? null, lastKey(spec.path));
    if (!type) continue;
    let sub = subs[spec.path];
    if (!sub) {
      sub = newSub(spec.path, used);
      used.add(sub);
    }
    const auto = describe(spec.path);
    out.push({
      path: spec.path,
      type,
      capability: `${CAPABILITY_PREFIX[type]}.${sub}`,
      title: spec.title || auto.title,
      units: type === 'number' ? (spec.units ?? auto.units) : '',
      scale: type === 'number' ? (spec.scale ?? 1) : 1,
      offset: type === 'number' ? (spec.offset ?? 0) : 0,
    });
  }
  return out;
}

/** Types for the paths in `specs` that `values` reveals and `types` doesn't know yet. */
export function learnTypes(
  specs: FieldSpec[],
  types: Record<string, FieldType>,
  values: Map<string, Scalar>,
): Record<string, FieldType> | null {
  let changed = false;
  const next = { ...types };
  for (const { path } of specs) {
    if (next[path]) continue;
    const t = fieldType(lookup(values, path) ?? null, lastKey(path));
    if (t) {
      next[path] = t;
      changed = true;
    }
  }
  return changed ? next : null;
}

// ------------------------------------------------------------------ settings helpers

export type InputErrorCode = 'bad_url' | 'bad_scheme' | 'header_form' | 'header_name';

/** A setting that can't be used. `params` fill in the translated message. */
export class InputError extends Error {
  constructor(readonly code: InputErrorCode, message: string, readonly params: Record<string, string> = {}) {
    super(message);
  }
}

/** Parses "Name: value" lines into request headers. */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i <= 0) throw new InputError('header_form', `Header "${line}" needs the form "Name: value"`, { line });
    const name = line.slice(0, i).trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new InputError('header_name', `"${name}" is not a valid header name`, { name });
    out[name] = line.slice(i + 1).trim();
  }
  return out;
}

export function checkUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL((url ?? '').trim());
  } catch {
    throw new InputError('bad_url', 'Enter a full URL, starting with http:// or https://');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new InputError('bad_scheme', 'Only http:// and https:// URLs work');
  return u;
}

/** A short text for a value, for previews and flow tokens. */
export function preview(v: Scalar | undefined, max = 60): string {
  if (v === undefined || v === null) return '–';
  const s = String(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
