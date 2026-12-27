# EntityAPI examples

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md)

Sample code for [EntityAPI](https://entityapi.keepoz.app/). Send a company name in Korean, Japanese or English and get the official company number, legal names, LEI and ticker, where known. Manual: [https://entityapi.keepoz.app/docs/](https://entityapi.keepoz.app/docs/).

## Get a key

Sign in on the [account page](https://entityapi.keepoz.app/account/) with your Keepoz account and make a key. The key is shown only once. Keep it in an environment variable or a secret store, not in code.

## Quick start

```sh
export ENTITYAPI_KEY=eap_example_not_a_real_key   # fake value, use your own key

curl "https://entityapi.keepoz.app/v1/company/enrich" \
  -H "X-API-Key: $ENTITYAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"トヨタ自動車","country_hint":"JP"}'
```

Run the samples from the repository folder:

```sh
sh curl/enrich.sh
sh curl/lookup.sh domain samsung.com
node node/example.mjs "삼성전자" "Sony"
python3 python/entityapi.py "삼성전자" "Sony"
node tools/fill-csv.mjs examples/companies.csv
```

The samples read the key from `ENTITYAPI_KEY` (the Sheets function reads it from Script Properties). `ENTITYAPI_BASE` changes the base URL. Plain http is accepted by the Node and Python clients for local addresses only. The Node samples need Node 22 or newer, the Python client Python 3.8 or newer. There are no packages to install.

## Samples

| Path | What it is |
| --- | --- |
| `curl/` | enrich, batch-enrich, search, lookup by number or domain |
| `node/entityapi.mjs`, `node/example.mjs` | Node client with timeout and 429 handling, and an example |
| `python/entityapi.py` | Python client, standard library only |
| `tools/fill-csv.mjs` | Command-line tool that fills a CSV of company names |
| `sheets/Code.gs` | Google Sheets custom function |
| `openapi.json` | API description (OpenAPI 3.1) |
| `test/` | Tests, run with `node --test`. No key or network needed |

## Fill a CSV

```sh
node tools/fill-csv.mjs input.csv --name-column name --country JP -o output.csv
```

- The input is a UTF-8 CSV with a header row. The name column is `name`, `company`, `company_name`, `회사명` or `会社名`, or the one you give with `--name-column`.
- The output is a new file (default `<input>.enriched.csv`). The input is never written to. Blank lines are dropped.
- Added columns start with `entityapi_`: state, decision, reason, matched_on, confidence, ambiguous, names in English, Korean and Japanese, corporate, registration and business numbers, LEI, ticker, country, status, invoice_number, invoice_status, invoice_as_of, sent_with, country_hint.
- The `invoice_` columns are the Japanese qualified invoice registration (corporations only): `registered`, `cancelled`, `expired` or `not_listed`, as of the date in `invoice_as_of`. They are edited from National Tax Agency data and are not an official confirmation. They stay empty for companies outside Japan.
- `entityapi_state` is `matched`, `not_matched`, `unchecked`, `pending`, `no_name` or `name_too_long` (over 200 characters).
- Up to 100 names go in one request. A name that appears several times is sent once.
- `--address-column`, `--website-column`, `--number-column` and `--country-column` send that column with the name. An address helps most when several companies share a name. A value that is too long, or a country that is not a two-letter code, is left out and the name is sent without it. Rows with the same name but different values are sent, and counted, separately.
- When a limit or a failed request stops the run, finished rows are saved and the exit code is 2. Run the same command again to continue. `--max-wait 3600` lets the tool wait for the hourly reset.
- A request that needs more names than you have left is refused as a whole. Use `--batch-size` to send fewer.
- Cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return (or their full-width forms) get a leading `'`, so a spreadsheet does not run them as formulas.
- Import number columns as text, otherwise a spreadsheet may change long numbers or drop leading zeros.

## Google Sheets

1. In a sheet, open Extensions > Apps Script and paste `sheets/Code.gs`.
2. In Project Settings > Script Properties, add `ENTITYAPI_KEY`.
3. Enter `=ENTITY_MATCH(A2:A101)` or `=ENTITY_MATCH(A2:A101, "JP")` in a cell with empty columns to its right.

Columns: decision, English, Korean and Japanese name, company number, LEI, ticker, confidence, ambiguous. The decision is `unchecked` when the answer could not be fully checked; run it again later. Results are cached for up to 6 hours. Sheets may run the function again later, and names that are no longer cached count again, so paste the results as values when you are done. Anyone who can edit the sheet can open the script and read the key.

## Limits

Everything is free for now.

| Current limits |  |
| --- | --- |
| Requests a minute, per account | 60 |
| Names an hour, per account | 1,000 |
| Names a day, per account | 1,000 |
| Names a day, all accounts together | 40,000 |

A batch counts every name in it. These limits may change with usage. Hourly limits reset on the hour and daily limits at midnight UTC. All users also share one daily cap, so you can get 429 while your own limit is not reached. In the last quarter of it, a request is accepted only if your total for the day, including that request, is 100 names or fewer. Your first 10 names of the day still work after it is used up, until the total reaches 60,000. One network address can send about 300 requests a minute, whichever keys it uses.

## Errors

Errors are JSON like `{"detail": "..."}`, in English.

| Code | Meaning |
| --- | --- |
| 400 | A value is wrong, such as more than 100 names |
| 401 | No key was sent |
| 403 | The key is wrong, deleted or replaced, or the account is suspended |
| 413 | The body is over 200 KB |
| 422 | A field is missing, too long or badly formed |
| 429 | A limit is reached. Wait the seconds in `Retry-After` |
| 503 | Temporarily unavailable. Try again later |

The Node and Python clients wait and retry on 429 and 503 when `Retry-After` is 60 seconds or less, at most 3 times. A longer wait, such as the daily limit, is raised as an error that carries the number of seconds. They do not retry after a timeout.

A name that is not found is not an error: the answer is 200 with `matched: false`. In a batch, `succeeded` and `failed` count these.

## Check before you use a result

A match is a suggestion with a score, not a guarantee. Each answer has a `decision`: `accept` to use it, `review` to have a person look at it, `reject` when nothing fits. `reason` says why, for example `exact_name`, `address` or `name_number_conflict`. The CSV tool and the Sheets function show the decision as the API gives it. Do not use results as the only basis for credit, legal, identity or sanctions decisions.

## Data sources

See [where the data comes from](https://entityapi.keepoz.app/#sources), the [data policy](https://entityapi.keepoz.app/data/) and `GET /v1/sources`. EntityAPI merges and edits public data, and the source organizations do not endorse or guarantee it. If you pass the data on to others, name the original sources and say that the data was edited.

## Licence

The [MIT licence](LICENSE) covers the sample code in this repository only. Data returned by the API is not covered by it; each source has its own terms.
