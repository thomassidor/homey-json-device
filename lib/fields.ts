/**
 * Turning a JSON document into device fields: every scalar leaf has a path
 * ("cpu.usage_percent", "apps.tallykeeper.state", "items.0.name"), and each chosen
 * path becomes one capability on the device.
 */

export type FieldType = 'number' | 'text' | 'boolean';
export type Scalar = string | number | boolean | null;

/** A line of the device's "Fields" setting: a path, with an optional title and unit. */
export interface FieldSpec {
  path: string;
  title?: string;
  units?: string;
}

/** A leaf found in a document, as offered in pairing. */
export interface FoundField {
  path: string;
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
}

export const CAPABILITY_PREFIX: Record<FieldType, string> = {
  number: 'json_number',
  text: 'json_text',
  boolean: 'json_boolean',
};

const MAX_DEPTH = 12;
const MAX_LEAVES = 2000;

/** A scalar leaf: its dotted path, the keys that lead to it, and its value. */
export interface Leaf {
  path: string;
  keys: string[];
  value: Scalar;
}

/**
 * Every scalar leaf of `doc`, in document order. Empty objects and arrays are skipped.
 * A scalar document is the single leaf "value". Keys may contain dots themselves
 * ("sites.example.com"): `keys` keeps them apart, the path doesn't.
 */
export function leaves(doc: unknown): Leaf[] {
  const out: Leaf[] = [];
  const seen = new Set<string>();
  const walk = (v: unknown, keys: string[]): void => {
    if (out.length >= MAX_LEAVES) return;
    if (v !== null && typeof v === 'object') {
      if (keys.length >= MAX_DEPTH) return;
      const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x] as const) : Object.entries(v);
      for (const [k, child] of entries) walk(child, [...keys, k]);
      return;
    }
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return;
    const path = keys.length ? keys.join('.') : 'value';
    if (seen.has(path)) return; // {"a.b": 1, "a": {"b": 2}}: the first one wins
    seen.add(path);
    out.push({ path, keys: keys.length ? keys : ['value'], value: v as Scalar });
  };
  walk(doc, []);
  return out;
}

/** Every scalar leaf of `doc`, by path. */
export function flatten(doc: unknown): Map<string, Scalar> {
  return new Map(leaves(doc).map((l) => [l.path, l.value]));
}

export function typeOf(v: Scalar): FieldType | null {
  if (v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? 'number' : null;
  if (typeof v === 'boolean') return 'boolean';
  return 'text';
}

/** The value for a capability of `type`, or null when the JSON value doesn't fit it. */
export function coerce(v: Scalar | undefined, type: FieldType): Scalar {
  if (v === undefined || v === null) return null;
  switch (type) {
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
  const segs = typeof pathOrKeys === 'string' ? pathOrKeys.split('.') : pathOrKeys;
  const path = segs.join('.');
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

export function describeAll(doc: unknown): FoundField[] {
  return leaves(doc).map(({ path, keys, value }) => ({ path, value, type: typeOf(value), ...describe(keys) }));
}

// ------------------------------------------------------------------ the Fields setting

/** Parses the "Fields" setting: one path per line, optionally "path | Title | unit". */
export function parseFields(text: string): FieldSpec[] {
  const seen = new Set<string>();
  const out: FieldSpec[] = [];
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [path, title, units] = line.split('|').map((s) => s.trim());
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const spec: FieldSpec = { path };
    if (title) spec.title = title;
    if (units !== undefined) spec.units = units;
    out.push(spec);
  }
  return out;
}

export function formatFields(specs: FieldSpec[]): string {
  return specs
    .map((s) => {
      if (s.units !== undefined) return `${s.path} | ${s.title ?? ''} | ${s.units}`;
      if (s.title) return `${s.path} | ${s.title}`;
      return s.path;
    })
    .join('\n');
}

/** Capability sub-id for a path: lowercase letters, digits and underscores. */
export function slug(path: string): string {
  const s = path
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return s || 'field';
}

/**
 * The device's fields from its spec list. `types` remembers each path's type once seen;
 * `values` (the latest document) supplies it for paths not seen before. A path whose type
 * is still unknown (missing or null in every document so far) gets no capability yet.
 */
export function deviceFields(
  specs: FieldSpec[],
  types: Record<string, FieldType>,
  values: Map<string, Scalar>,
): DeviceField[] {
  const used = new Set<string>();
  const out: DeviceField[] = [];
  for (const spec of specs) {
    const type = types[spec.path] ?? typeOf(values.get(spec.path) ?? null);
    if (!type) continue;
    let sub = slug(spec.path);
    for (let i = 2; used.has(sub); i++) sub = `${slug(spec.path)}_${i}`;
    used.add(sub);
    const auto = describe(spec.path);
    out.push({
      path: spec.path,
      type,
      capability: `${CAPABILITY_PREFIX[type]}.${sub}`,
      title: spec.title || auto.title,
      units: type === 'number' ? (spec.units ?? auto.units) : '',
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
    const t = typeOf(values.get(path) ?? null);
    if (t) {
      next[path] = t;
      changed = true;
    }
  }
  return changed ? next : null;
}

// ------------------------------------------------------------------ settings helpers

/** Parses "Name: value" lines into request headers. */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i <= 0) throw new Error(`Header "${line}" needs the form "Name: value"`);
    const name = line.slice(0, i).trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new Error(`"${name}" is not a valid header name`);
    out[name] = line.slice(i + 1).trim();
  }
  return out;
}

export function checkUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL((url ?? '').trim());
  } catch {
    throw new Error('Enter a full URL, starting with http:// or https://');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http:// and https:// URLs work');
  return u;
}

/** A short text for a value, for previews and flow tokens. */
export function preview(v: Scalar | undefined, max = 60): string {
  if (v === undefined || v === null) return '–';
  const s = String(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
