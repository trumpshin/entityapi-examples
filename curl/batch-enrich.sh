#!/bin/sh
set -eu
: "${ENTITYAPI_KEY:?Set the environment variable ENTITYAPI_KEY}"
BASE="${ENTITYAPI_BASE:-https://entityapi.keepoz.app}"
# --retry waits for Retry-After on 429 and 503. A wait that does not fit in
# --retry-max-time (such as the daily limit) ends with an error instead.
# The body goes to a file first, so that a retried 429 is not printed before the answer.
body=$(mktemp)
trap 'rm -f "$body"' EXIT
status=0
curl -o "$body" --silent --show-error --fail-with-body --max-time 30 --retry 2 --retry-max-time 120 \
  "$BASE/v1/company/batch-enrich" \
  -H "X-API-Key: $ENTITYAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"queries":["삼성전자","トヨタ自動車","Sony"]}' || status=$?
cat "$body"
exit "$status"
