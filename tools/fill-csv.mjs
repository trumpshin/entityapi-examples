#!/usr/bin/env node
// Fill a CSV of company names with names, official numbers, LEI and ticker.
// Usage: node tools/fill-csv.mjs input.csv [-o output.csv] [--name-column name]
//        [--country JP] [--address-column address] [--website-column url]
//        [--number-column number] [--country-column country]
//        [--batch-size 100] [--max-wait 60]
import { readFile, rename, rm, stat, writeFile, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createClient, ApiError, BATCH_MAX, NAME_MAX } from '../node/entityapi.mjs';

export const COLUMNS = [
  'state', 'decision', 'reason', 'matched_on', 'confidence', 'ambiguous',
  'name_en', 'name_ko', 'name_ja',
  'corporate_number', 'registration_number', 'business_number', 'lei', 'ticker',
  'country', 'status', 'invoice_number', 'invoice_status', 'invoice_as_of', 'sent_with', 'country_hint',
].map((name) => `entityapi_${name}`);
const DONE = new Set(['matched', 'not_matched']);
// Extra columns that may be sent with a name, and the values the API takes. Other values are left out.
const EXTRA = { address: /^.{1,200}$/s, website: /^.{1,200}$/s, number: /^.{1,40}$/s, country: /^[A-Za-z]{2}$/ };
const NAME_HEADERS = ['name', 'company', 'company_name', '회사명', '会社名'];

// ---- CSV ----
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, wasQuoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => {
    const blank = !row.length && cell === '' && !wasQuoted;
    wasQuoted = false;
    if (blank) return;
    endCell(); rows.push(row); row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') { quoted = true; wasQuoted = true; }
    else if (c === ',') endCell();
    else if (c === '\n') endRow();
    else if (c === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
    else cell += c;
  }
  if (quoted) throw new Error('The CSV has a quoted field that is never closed');
  endRow();
  return rows;
}

/** A cell that a spreadsheet would read as a formula gets a leading apostrophe. */
export const safeCell = (value) => {
  const text = String(value ?? '');
  return /^[=+\-@\t\r＝＋－＠]/.test(text) ? `'${text}` : text;
};

export const toCsv = (rows, eol = '\n') => rows.map((row) => row.map((value) => {
  const text = safeCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}).join(',')).join(eol) + eol;

async function readCsv(path) {
  const bytes = await readFile(path);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${basename(path)} is not UTF-8. Save it as "CSV UTF-8" first`);
  }
  const bom = text.startsWith('\uFEFF');
  if (bom) text = text.slice(1);
  return { bom, eol: text.includes('\r\n') ? '\r\n' : '\n', rows: parseCsv(text) };
}

// ---- results ----
export function toFields(r, sentWith, countryHint) {
  // The API says so when it could not finish checking. Such a row is asked again next time.
  const unchecked = /could not be checked/i.test(r.message ?? '');
  const ids = r.identifiers ?? {};
  const values = [
    unchecked ? 'unchecked' : r.matched ? 'matched' : 'not_matched',
    // No verdict for an answer that could not be checked: it must not read as a rejection.
    unchecked && !r.matched ? '' : r.decision, r.reason, r.matched_on,
    r.confidence, r.ambiguous === undefined ? '' : String(r.ambiguous),
    r.legal_name?.en, r.legal_name?.ko, r.legal_name?.ja,
    ids.corporate_number, ids.registration_number, ids.business_number, ids.lei, ids.ticker,
    // Japanese qualified invoice registration. Empty when the answer has none.
    r.country, r.status, r.invoice?.number, r.invoice?.status, r.invoice?.as_of, sentWith, countryHint,
  ];
  return values.map((v) => safeCell(v));
}

const emptyFields = (state, sentWith, countryHint) => {
  const fields = COLUMNS.map(() => '');
  fields[0] = state;
  fields.splice(-2, 2, sentWith, countryHint);
  return fields;
};

async function sameFile(a, b) {
  try {
    const [x, y] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
    return x.dev === y.dev && x.ino === y.ino;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Finished answers kept in an earlier output: row key -> fields. */
async function finished(output, header, keyOf, sentWith, countryHint) {
  let old;
  try {
    old = await readCsv(output);
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
  const expected = [...header, ...COLUMNS].map(safeCell);
  if (JSON.stringify(old.rows[0]) !== JSON.stringify(expected)) {
    throw new Error(`${basename(output)} exists and was not made from this input. Choose another -o or move it away`);
  }
  const kept = new Map();
  for (const row of old.rows.slice(1)) {
    const fields = row.slice(header.length);
    // Answers asked with other columns or another country are asked again.
    if (DONE.has(fields[0]) && fields.at(-2) === sentWith && fields.at(-1) === safeCell(countryHint)) kept.set(keyOf(row), fields);
  }
  return kept;
}

export async function fillCsv({
  input, output, nameColumn, extraColumns = {}, country = '', batchSize = BATCH_MAX, client, log = () => {},
}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > BATCH_MAX) {
    throw new Error(`--batch-size must be from 1 to ${BATCH_MAX}`);
  }
  if (country && !/^[A-Za-z]{2}$/.test(country)) throw new Error('--country must be two letters such as KR or JP');
  country = country.toUpperCase();
  output ??= join(dirname(input), `${basename(input, extname(input))}.enriched.csv`);
  const source = await readCsv(input);
  const inputReal = await realpath(input);
  if (resolve(output) === resolve(input) || resolve(output) === inputReal || await sameFile(input, output)) {
    throw new Error('The output must not be the input file');
  }

  const [header, ...rows] = source.rows;
  if (!header) throw new Error('The CSV is empty');
  if (header.some((h) => h.startsWith('entityapi_'))) {
    throw new Error('The input already has entityapi_ columns. To resume, pass the original input again');
  }
  const wanted = nameColumn ? [nameColumn] : NAME_HEADERS;
  let nameAt = header.findIndex((h) => wanted.includes(h.trim()) || (!nameColumn && wanted.includes(h.trim().toLowerCase())));
  if (nameAt < 0 && !nameColumn && header.length === 1) nameAt = 0;
  if (nameAt < 0) throw new Error(`No name column. Use --name-column with one of: ${header.join(', ')}`);
  const extras = Object.keys(EXTRA).filter((field) => extraColumns[field]).map((field) => {
    const at = header.findIndex((h) => h.trim() === extraColumns[field]);
    if (at < 0) throw new Error(`No column ${extraColumns[field]}. The columns are: ${header.join(', ')}`);
    return [field, at];
  });
  const sentWith = extras.map(([field]) => field).join(' ');
  // Rows with the same name but another address are different questions.
  const keyOf = (row) => JSON.stringify([nameAt, ...extras.map(([, at]) => at)].map((at) => safeCell(row[at])));
  rows.forEach((row, n) => {
    if (row.length > header.length) throw new Error(`Data row ${n + 1} has more fields than the header`);
    while (row.length < header.length) row.push('');
  });

  const kept = await finished(output, header, keyOf, sentWith, country);
  const results = new Map(); // row key -> fields
  const pending = new Map(); // row key -> what to send (each different row is sent once)
  for (const row of rows) {
    const id = keyOf(row), name = row[nameAt].trim();
    if (!name) results.set(id, emptyFields('no_name', sentWith, country));
    else if (name.length > NAME_MAX) results.set(id, emptyFields('name_too_long', sentWith, country));
    else if (kept.has(id)) results.set(id, kept.get(id));
    else {
      const values = extras.map(([field, at]) => [field, row[at].trim()]).filter(([field, v]) => EXTRA[field].test(v));
      pending.set(id, values.length ? { name, ...Object.fromEntries(values) } : name);
    }
  }

  const write = async () => {
    const table = [[...header, ...COLUMNS], ...rows.map((row) => [
      ...row, ...(results.get(keyOf(row)) ?? emptyFields('pending', sentWith, country)),
    ])];
    const temp = `${output}.${process.pid}.tmp`;
    try {
      await writeFile(temp, (source.bom ? '\uFEFF' : '') + toCsv(table, source.eol), { flag: 'wx' });
      await rename(temp, output); // replaces the old output in one step
    } finally {
      await rm(temp, { force: true });
    }
  };

  const queue = [...pending];
  let sent = 0, stopped = null;
  await write(); // finds a bad output path before any name is counted
  while (sent < queue.length) {
    const batch = queue.slice(sent, sent + batchSize);
    let answer;
    try {
      answer = await client.batchEnrich(batch.map(([, item]) => item), country);
    } catch (error) {
      stopped = error;
      break;
    }
    if (answer.results?.length !== batch.length) {
      stopped = new Error('The answer does not have one result for each name');
      break;
    }
    batch.forEach(([id], n) => results.set(id, toFields(answer.results[n], sentWith, country)));
    sent += batch.length;
    await write();
    log(`${sent}/${queue.length} names`);
  }

  const count = (state) => rows.filter((row) => (results.get(keyOf(row))?.[0] ?? 'pending') === state).length;
  const counts = Object.fromEntries(
    ['matched', 'not_matched', 'unchecked', 'pending', 'no_name', 'name_too_long'].map((s) => [s, count(s)]),
  );
  return { output, rows: rows.length, sent, counts, stopped };
}

const HELP = `Usage: node tools/fill-csv.mjs input.csv [options]
  -o, --output FILE     default: <input>.enriched.csv
  --name-column NAME    default: name, company, company_name, 회사명 or 会社名
  --country XX          country hint for every row, such as KR or JP
  --address-column NAME, --website-column NAME, --number-column NAME, --country-column NAME
                        columns to send with the name. An address helps most
                        when several companies share a name
  --batch-size N        names per request, 1-100 (default 100)
  --max-wait SECONDS    longest Retry-After to wait out (default 60)
The key is read from ENTITYAPI_KEY. Run the same command again to resume.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      'name-column': { type: 'string' },
      country: { type: 'string' },
      ...Object.fromEntries(Object.keys(EXTRA).map((field) => [`${field}-column`, { type: 'string' }])),
      'batch-size': { type: 'string', default: '100' },
      'max-wait': { type: 'string', default: '60' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length !== 1) {
    console.log(HELP);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const maxWaitSeconds = Number(values['max-wait']);
  if (!Number.isFinite(maxWaitSeconds) || maxWaitSeconds < 0) throw new Error('--max-wait must be a number of seconds');
  const client = createClient({
    maxWaitSeconds,
    onWait: ({ seconds }) => console.error(`Waiting ${seconds} s`),
  });
  const done = await fillCsv({
    input: positionals[0],
    output: values.output,
    nameColumn: values['name-column'],
    extraColumns: Object.fromEntries(Object.keys(EXTRA).map((field) => [field, values[`${field}-column`]])),
    country: values.country,
    batchSize: Number(values['batch-size']),
    client,
    log: (line) => console.error(line),
  });
  console.log(`${done.output}: ${done.rows} rows, ${Object.entries(done.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (done.stopped) {
    const e = done.stopped;
    console.error(`Stopped: ${e.message}`);
    if (e instanceof ApiError && e.retryAfter) console.error(`Try again in ${e.retryAfter} seconds.`);
    console.error('Finished rows are saved. Run the same command again to continue.');
    process.exitCode = 2;
  } else if (done.counts.unchecked) {
    console.error('Some rows could not be fully checked. Run the same command again to retry them.');
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
