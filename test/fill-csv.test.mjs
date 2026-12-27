import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillCsv, parseCsv, safeCell, toCsv, toFields, COLUMNS } from '../tools/fill-csv.mjs';
import { RateLimitError } from '../node/entityapi.mjs';

const answer = (query) => ({
  query, matched: true, confidence: 1, matched_on: 'name', ambiguous: false, candidates: [],
  legal_name: { en: `=${query}`, ko: '', ja: '' }, country: 'JP', status: null,
  identifiers: { corporate_number: '0000000000000' }, message: null, decision: 'accept', reason: 'exact_name',
});

function fakeClient({ failAt = Infinity } = {}) {
  const sent = [];
  return {
    sent,
    async batchEnrich(names) {
      if (sent.length >= failAt) throw new RateLimitError('day limit', 40000);
      sent.push(names);
      return { results: names.map((n) => answer(n.name ?? n)) };
    },
  };
}

async function folder(t, content) {
  const dir = await mkdtemp(join(tmpdir(), 'entityapi-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = join(dir, 'in.csv');
  await writeFile(input, content);
  return { dir, input };
}

const table = async (path) => {
  const rows = parseCsv((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  return rows.slice(1).map((row) => Object.fromEntries(rows[0].map((h, i) => [h, row[i]])));
};

test('parses quoted fields, doubled quotes, line breaks and CRLF', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x,1","say ""hi""\r\nthere"\r\n\r\n""\r\n'), [
    ['a', 'b'], ['x,1', 'say "hi"\r\nthere'], [''],
  ]);
  assert.throws(() => parseCsv('a\n"open'), /never closed/);
});

test('neutralises formulas', () => {
  for (const value of ['=1+1', '+1', '-1', '@x', '\tx', '＝1']) assert.equal(safeCell(value), `'${value}`);
  assert.equal(safeCell('Sony'), 'Sony');
  assert.equal(toCsv([['=HYPERLINK("a")']]), '"\'=HYPERLINK(""a"")"\n');
});

test('keeps BOM and CRLF, leaves the input alone, sends each name once', async (t) => {
  const source = '\uFEFFid,name\r\n1,"Acme, Inc."\r\n2,=cmd\r\n3,"Acme, Inc."\r\n4,\r\n';
  const { input } = await folder(t, source);
  const client = fakeClient();
  const done = await fillCsv({ input, client });
  assert.equal(await readFile(input, 'utf8'), source);
  assert.deepEqual(client.sent, [['Acme, Inc.', '=cmd']]);
  const text = await readFile(done.output, 'utf8');
  assert.ok(text.startsWith('\uFEFFid,name,entityapi_state,'));
  assert.ok(text.includes('\r\n'));
  const rows = await table(done.output);
  assert.equal(rows[1].name, "'=cmd");
  assert.equal(rows[1].entityapi_name_en, "'==cmd");
  assert.equal(rows[2].entityapi_corporate_number, '0000000000000');
  assert.equal(rows[3].entityapi_state, 'no_name');
});

test('keeps finished rows after a limit and resumes', async (t) => {
  const { input } = await folder(t, 'name\nA\nB\nC\n');
  const first = await fillCsv({ input, batchSize: 2, client: fakeClient({ failAt: 1 }) });
  assert.equal(first.stopped.retryAfter, 40000);
  assert.deepEqual((await table(first.output)).map((r) => r.entityapi_state), ['matched', 'matched', 'pending']);
  const client = fakeClient();
  const second = await fillCsv({ input, batchSize: 2, client });
  assert.deepEqual(client.sent, [['C']]);
  assert.equal(second.counts.matched, 3);
});

test('sends the chosen columns with the name and asks again when they change', async (t) => {
  const { input } = await folder(t, `name,addr\nA,Tokyo\nA,Osaka\nA,Tokyo\nB,\nC,${'x'.repeat(201)}\n`);
  const client = fakeClient();
  const done = await fillCsv({ input, extraColumns: { address: 'addr' }, client });
  assert.deepEqual(client.sent, [[{ name: 'A', address: 'Tokyo' }, { name: 'A', address: 'Osaka' }, 'B', 'C']]);
  const rows = await table(done.output);
  assert.deepEqual([rows[0].entityapi_decision, rows[0].entityapi_reason, rows[0].entityapi_sent_with], ['accept', 'exact_name', 'address']);
  const same = fakeClient(), other = fakeClient();
  await fillCsv({ input, extraColumns: { address: 'addr' }, client: same });
  assert.equal(same.sent.length, 0);
  await fillCsv({ input, client: other });
  assert.deepEqual(other.sent, [['A', 'B', 'C']]);
  const countries = await folder(t, 'name,where\nD,JP\nE,Japan\nF,J\n'), third = fakeClient();
  await fillCsv({ input: countries.input, extraColumns: { country: 'where' }, client: third });
  assert.deepEqual(third.sent, [[{ name: 'D', country: 'JP' }, 'E', 'F']]);
  await assert.rejects(fillCsv({ input, extraColumns: { number: 'nope' }, client: other }), /No column nope/);
});

test('asks again for rows that could not be checked', async (t) => {
  const { input } = await folder(t, 'name\nA\n');
  const client = { batchEnrich: async () => ({ results: [{ ...answer('A'), message: 'It could not be checked.' }] }) };
  assert.equal((await fillCsv({ input, client })).counts.unchecked, 1);
  const again = fakeClient();
  await fillCsv({ input, client: again });
  assert.equal(again.sent.length, 1);
});

test('never writes over the input, whatever the path', async (t) => {
  const { dir, input } = await folder(t, 'name\nA\n');
  await symlink(input, join(dir, 'soft.csv'));
  await link(input, join(dir, 'hard.csv'));
  for (const output of [input, join(dir, 'soft.csv'), join(dir, 'hard.csv')]) {
    await assert.rejects(fillCsv({ input, output, client: fakeClient() }), /must not be the input/);
  }
  assert.equal(await readFile(input, 'utf8'), 'name\nA\n');
});

test('does not overwrite an unrelated output file', async (t) => {
  const { dir, input } = await folder(t, 'name\nA\n');
  const output = join(dir, 'other.csv');
  await writeFile(output, 'keep,me\n');
  await assert.rejects(fillCsv({ input, output, client: fakeClient() }), /not made from this input/);
  assert.equal(await readFile(output, 'utf8'), 'keep,me\n');
});

test('rejects input that is not UTF-8', async (t) => {
  const { input } = await folder(t, Buffer.from([0x6e, 0x0a, 0xbb, 0xef, 0x0a]));
  await assert.rejects(fillCsv({ input, client: fakeClient() }), /not UTF-8/);
});

test('writes the Japanese invoice registration, and leaves it empty when there is none', () => {
  const field = (r, name) => toFields(r, '', '')[COLUMNS.indexOf(`entityapi_${name}`)];
  const names = ['invoice_number', 'invoice_status', 'invoice_as_of'];
  const invoice = { number: 'T0000000000000', status: 'registered', registered_on: '2023-10-01', ended_on: null, as_of: '2026-11-30' };
  assert.deepEqual(names.map((n) => field({ ...answer('A'), invoice }, n)), ['T0000000000000', 'registered', '2026-11-30']);
  assert.deepEqual(names.map((n) => field({ ...answer('A'), invoice: { ...invoice, number: null, status: 'not_listed' } }, n)), ['', 'not_listed', '2026-11-30']);
  assert.deepEqual(names.map((n) => field({ ...answer('A'), invoice: null }, n)), ['', '', '']);
  assert.equal(toFields(answer('A'), '', '').length, COLUMNS.length);
});

test('writes the documented columns', () => {
  for (const c of ['name_en', 'name_ko', 'name_ja', 'lei', 'ticker', 'confidence', 'ambiguous']) {
    assert.ok(COLUMNS.includes(`entityapi_${c}`));
  }
});
