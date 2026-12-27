import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, ApiError, RateLimitError } from '../node/entityapi.mjs';

const env = { ENTITYAPI_KEY: 'eap_example_not_a_real_key' };
const reply = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });

function setup(replies, options = {}) {
  const calls = [], waits = [];
  const client = createClient({
    env,
    fetch: async (url, init) => { calls.push({ url: String(url), init }); return replies.shift()(); },
    sleep: async (ms) => { waits.push(ms); },
    ...options,
  });
  return { client, calls, waits };
}

test('sends the key, the body and a timeout signal', async () => {
  const { client, calls } = setup([() => reply(200, { matched: false })]);
  await client.enrich('Sony', 'JP');
  const [{ url, init }] = calls;
  assert.equal(url, 'https://entityapi.keepoz.app/v1/company/enrich');
  assert.equal(init.headers['X-API-Key'], env.ENTITYAPI_KEY);
  assert.deepEqual(JSON.parse(init.body), { query: 'Sony', country_hint: 'JP' });
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
});

test('waits for a short Retry-After and tries again', async () => {
  const { client, waits } = setup([
    () => reply(429, { detail: 'slow down' }, { 'Retry-After': '7' }),
    () => reply(200, { results: [], total: 0, succeeded: 0, failed: 0 }),
  ]);
  await client.batchEnrich(['Sony']);
  assert.deepEqual(waits, [7000]);
});

test('raises a long Retry-After without sleeping', async () => {
  const { client, waits, calls } = setup([() => reply(429, { detail: 'day' }, { 'Retry-After': '40000' })]);
  await assert.rejects(client.usage(), (e) => e instanceof RateLimitError && e.retryAfter === 40000);
  assert.deepEqual(waits, []);
  assert.equal(calls.length, 1);
});

test('gives up after the retry limit', async () => {
  const again = () => reply(429, { detail: 'slow down' }, { 'Retry-After': '1' });
  const { client, calls } = setup([again, again, again], { maxRetries: 2 });
  await assert.rejects(client.usage(), RateLimitError);
  assert.equal(calls.length, 3);
});

test('reports 401, 403 and 422 without retrying', async () => {
  for (const status of [401, 403, 422]) {
    const { client, calls } = setup([() => reply(status, { detail: 'no' })]);
    await assert.rejects(client.search('x'), (e) => e instanceof ApiError && e.status === status && e.detail === 'no');
    assert.equal(calls.length, 1);
  }
});

test('refuses a missing key, plain http and too large a batch', () => {
  assert.throws(() => createClient({ env: {} }), /ENTITYAPI_KEY/);
  assert.throws(() => createClient({ env: { ...env, ENTITYAPI_BASE: 'http://example.com' } }), /https/);
  assert.throws(() => setup([]).client.batchEnrich(Array(101).fill('a')), RangeError);
});
