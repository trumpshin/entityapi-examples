// ENTITYAPI_KEY=... node node/example.mjs "삼성전자" "トヨタ自動車" "Sony"
import { createClient, ApiError } from './entityapi.mjs';

const names = process.argv.slice(2);
if (!names.length) names.push('삼성전자', 'トヨタ自動車', 'Sony');

try {
  const client = createClient();
  const { results, succeeded, failed } = await client.batchEnrich(names);
  for (const r of results) {
    if (!r.matched) {
      console.log(`${r.query}\tnot confirmed\t${r.message ?? ''}`);
      continue;
    }
    const ids = r.identifiers ?? {};
    const number = ids.corporate_number ?? ids.registration_number ?? ids.business_number ?? '';
    console.log([r.query, r.legal_name?.en || r.legal_name?.ja || r.legal_name?.ko || '', number, r.confidence, r.ambiguous ? 'ambiguous' : ''].join('\t'));
  }
  console.log(`matched ${succeeded}, not matched ${failed}`);
} catch (error) {
  if (error instanceof ApiError && error.status === 429) {
    console.error(`Limit reached. Try again in ${error.retryAfter ?? '?'} seconds. ${error.detail}`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
}
