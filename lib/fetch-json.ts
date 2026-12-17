/** Fetching the JSON document, with a timeout and a size cap. */

import { InputError } from './fields';

export type FetchErrorCode = 'timeout' | 'network' | 'http' | 'too_large' | 'not_json';

export class FetchError extends Error {
  constructor(readonly code: FetchErrorCode, readonly detail: string) {
    super(`${code}: ${detail}`);
  }
}

export const MAX_BYTES = 2 * 1024 * 1024;
export const TIMEOUT_MS = 15_000;

export async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  // fetch() refuses URLs with a login in them ("http://user:pass@nas.local/"): send it as Basic auth.
  const target = new URL(url);
  const login: Record<string, string> = {};
  if (target.username || target.password) {
    const user = `${decodeURIComponent(target.username)}:${decodeURIComponent(target.password)}`;
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'authorization')) {
      login.Authorization = `Basic ${Buffer.from(user, 'utf8').toString('base64')}`;
    }
    target.username = '';
    target.password = '';
  }

  let res: Response;
  try {
    res = await fetchImpl(target.toString(), {
      headers: { Accept: 'application/json', 'User-Agent': 'Homey JSON Device', ...login, ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new FetchError('timeout', `${TIMEOUT_MS / 1000} s`);
    throw new FetchError('network', e.cause?.code || e.cause?.message || e.message);
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new FetchError('http', `${res.status} ${res.statusText}`.trim());
  }

  const declared = Number(res.headers.get('content-length'));
  if (declared > MAX_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw new FetchError('too_large', `${Math.round(declared / 1024)} KB`);
  }

  const text = await readCapped(res);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    const start = text.trimStart().slice(0, 40).replace(/\s+/g, ' ');
    throw new FetchError('not_json', start ? `"${start}${text.length > 40 ? '…' : ''}"` : 'empty response');
  }
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new FetchError('too_large', `over ${MAX_BYTES / 1024 / 1024} MB`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A fetch or settings error in the user's language, via Homey's `__`. */
export function errorText(
  translate: (key: string, tokens?: Record<string, string>) => string,
  err: Error,
): string {
  if (err instanceof FetchError) return translate(`errors.${err.code}`, { detail: err.detail });
  if (err instanceof InputError) return translate(`errors.${err.code}`, err.params);
  return err.message;
}
