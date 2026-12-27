// EntityAPI client for Node 22 or newer. No dependencies.
// The key is read from ENTITYAPI_KEY. ENTITYAPI_BASE changes the base URL.

export const DEFAULT_BASE = 'https://entityapi.keepoz.app';
export const BATCH_MAX = 100;
export const NAME_MAX = 200;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'host.docker.internal']);

export class ApiError extends Error {
  constructor(status, detail, retryAfter = null) {
    super(`HTTP ${status}: ${detail}`);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.retryAfter = retryAfter; // seconds, or null
  }
}

/** 429 that was not waited out: the wait is longer than the cap, or retries ran out. */
export class RateLimitError extends ApiError {
  constructor(detail, retryAfter) {
    super(429, detail, retryAfter);
    this.name = 'RateLimitError';
  }
}

function baseUrl(value) {
  const url = new URL(value || DEFAULT_BASE);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error('ENTITYAPI_BASE must use https (http is allowed for localhost only)');
  }
  return url.href.replace(/\/+$/, '');
}

const seconds = (header) => (/^\d+$/.test(header ?? '') ? Number(header) : null);

export function createClient({
  env = process.env,
  timeoutMs = 30_000,
  maxWaitSeconds = 60, // a longer Retry-After is raised as an error instead of waited out
  maxRetries = 3,
  fetch: send = fetch,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  onWait = () => {},
} = {}) {
  const key = env.ENTITYAPI_KEY?.trim();
  if (!key) throw new Error('Set the environment variable ENTITYAPI_KEY');
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('ENTITYAPI_KEY has characters that cannot be sent in a header');
  const base = baseUrl(env.ENTITYAPI_BASE);

  async function request(method, path, { query, body } = {}) {
    const url = new URL(base + path);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, value);
    }
    const headers = { 'X-API-Key': key, Accept: 'application/json', 'User-Agent': 'entityapi-examples' };
    if (body) headers['Content-Type'] = 'application/json';

    for (let attempt = 0; ; attempt++) {
      const res = await send(url, {
        method,
        headers,
        body: body && JSON.stringify(body),
        redirect: 'error', // never forward the key to another address
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* handled below */ }
      if (res.ok) {
        if (data === null) throw new ApiError(res.status, 'The answer was not JSON');
        return data;
      }
      const detail = data?.detail ?? res.statusText ?? 'Request failed';
      const retryAfter = seconds(res.headers.get('Retry-After'));
      const retriable = (res.status === 429 || res.status === 503)
        && retryAfter !== null && retryAfter <= maxWaitSeconds && attempt < maxRetries;
      if (retriable) {
        const wait = Math.max(1, retryAfter);
        onWait({ status: res.status, seconds: wait, detail });
        await sleep(wait * 1000);
        continue;
      }
      if (res.status === 429) throw new RateLimitError(detail, retryAfter);
      throw new ApiError(res.status, detail, retryAfter);
    }
  }

  const hint = (countryHint) => (countryHint ? { country_hint: countryHint } : {});
  return {
    enrich: (query, countryHint) => request('POST', '/v1/company/enrich', { body: { query, ...hint(countryHint) } }),
    batchEnrich: (queries, countryHint) => {
      if (queries.length > BATCH_MAX) throw new RangeError(`At most ${BATCH_MAX} names per request`);
      return request('POST', '/v1/company/batch-enrich', { body: { queries, ...hint(countryHint) } });
    },
    search: (q, limit) => request('GET', '/v1/company/search', { query: { q, limit } }),
    /** by: exactly one of { corporate_number }, { domain }, ... plus an optional country */
    lookup: (by) => request('GET', '/v1/company/lookup', { query: by }),
    usage: () => request('GET', '/v1/usage'),
    sources: () => request('GET', '/v1/sources'),
  };
}
