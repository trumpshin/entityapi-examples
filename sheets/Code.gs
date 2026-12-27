/**
 * EntityAPI custom function for Google Sheets.
 *
 * Setup: Extensions > Apps Script, paste this file, then under Project Settings >
 * Script Properties add ENTITYAPI_KEY. Anyone who can edit the sheet can read it.
 * ENTITYAPI_BASE is optional.
 */
var ENTITYAPI_CACHE_SECONDS = 21600; // 6 hours, the most CacheService keeps

/**
 * Looks up company names. Columns: decision, English name, Korean name,
 * Japanese name, company number, LEI, ticker, confidence, ambiguous.
 *
 * @param {A2:A101} range Company names, one per row (first column is used).
 * @param {"JP"} country Optional two-letter country hint.
 * @return Nine columns for each row.
 * @customfunction
 */
function ENTITY_MATCH(range, country) {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('ENTITYAPI_KEY');
  if (!key) throw new Error('Set the script property ENTITYAPI_KEY');
  var base = (props.getProperty('ENTITYAPI_BASE') || 'https://entityapi.keepoz.app').replace(/\/+$/, '');
  var hint = String(country || '').trim().toUpperCase();
  var cells = Array.isArray(range) ? range.map(function (row) { return row[0]; }) : [range];
  var names = cells.map(function (v) { return String(v).trim().slice(0, 200); });

  var cache = CacheService.getScriptCache();
  var keys = {};
  names.forEach(function (name) {
    if (name) keys[name] = entityCacheKey_(base, hint, name);
  });
  var wanted = Object.keys(keys);
  var cached = wanted.length ? cache.getAll(wanted.map(function (n) { return keys[n]; })) : {};
  var rows = {};
  var missing = [];
  wanted.forEach(function (name) {
    if (cached[keys[name]]) rows[name] = JSON.parse(cached[keys[name]]);
    else missing.push(name);
  });
  if (missing.length > 100) throw new Error('Select 100 new names or fewer at a time');

  if (missing.length) {
    var results = entityBatch_(base, key, missing, hint);
    var store = {};
    missing.forEach(function (name, n) {
      var r = results[n];
      rows[name] = entityRow_(r);
      // An answer that could not be fully checked is not cached.
      if (!/could not be checked/i.test(r.message || '')) store[keys[name]] = JSON.stringify(rows[name]);
    });
    cache.putAll(store, ENTITYAPI_CACHE_SECONDS);
  }
  return names.map(function (name) {
    return name ? rows[name] : ['', '', '', '', '', '', '', '', ''];
  });
}

function entityBatch_(base, key, names, hint) {
  var body = { queries: names };
  if (hint) body.country_hint = hint;
  var options = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-API-Key': key },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false,
  };
  var url = base + '/v1/company/batch-enrich';
  var res = UrlFetchApp.fetch(url, options);
  if (res.getResponseCode() === 429) {
    var wait = entityRetryAfter_(res);
    // A custom function may run for 30 seconds only, so long waits become an error.
    if (!(wait >= 0 && wait <= 20)) throw new Error(entityLimitMessage_(wait));
    Utilities.sleep(Math.max(1, wait) * 1000);
    res = UrlFetchApp.fetch(url, options);
    if (res.getResponseCode() === 429) throw new Error(entityLimitMessage_(entityRetryAfter_(res)));
  }
  var status = res.getResponseCode();
  if (status !== 200) {
    var detail = '';
    try { detail = JSON.parse(res.getContentText()).detail; } catch (e) { /* not JSON */ }
    throw new Error('EntityAPI ' + status + ' ' + detail);
  }
  return JSON.parse(res.getContentText()).results;
}

function entityRetryAfter_(res) {
  var headers = res.getHeaders();
  var value = headers['Retry-After'] || headers['retry-after'];
  return value === undefined ? NaN : Number(value);
}

function entityLimitMessage_(wait) {
  return 'Limit reached.' + (wait >= 0 ? ' Try again in ' + wait + ' seconds.' : '');
}

function entityRow_(r) {
  var solid = ['name', 'alias', 'brand', 'domain'].indexOf(r.matched_on) >= 0;
  var decision = r.matched && !r.ambiguous && solid && r.confidence >= 0.95 ? 'accept'
    : r.matched || (r.candidates || []).length ? 'review' : 'reject';
  var ids = r.identifiers || {};
  var name = r.legal_name || {};
  // No verdict for an answer that could not be checked: it must not read as a rejection.
  if (!r.matched && /could not be checked/i.test(r.message || '')) decision = 'unchecked';
  return [
    decision, name.en, name.ko, name.ja,
    ids.corporate_number || ids.registration_number || ids.business_number,
    ids.lei, ids.ticker, r.confidence, r.ambiguous === true,
  ].map(entitySafe_);
}

/** Text that a spreadsheet would read as a formula gets a leading apostrophe. */
function entitySafe_(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r＝＋－＠]/.test(value) ? "'" + value : value;
}

function entityCacheKey_(base, hint, name) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, base + '\n' + hint + '\n' + name, Utilities.Charset.UTF_8);
  return 'entityapi:' + Utilities.base64Encode(digest);
}
