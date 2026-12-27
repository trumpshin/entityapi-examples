#!/bin/sh
set -eu
: "${ENTITYAPI_KEY:?Set the environment variable ENTITYAPI_KEY}"
BASE="${ENTITYAPI_BASE:-https://entityapi.keepoz.app}"
# --retry waits for Retry-After on 429 and 503. A wait that does not fit in
# --retry-max-time (such as the daily limit) ends with an error instead.
# Usage: lookup.sh [field] [value], for example: lookup.sh domain samsung.com
# The body goes to a file first, so that a retried 429 is not printed before the answer.
body=$(mktemp)
trap 'rm -f "$body"' EXIT
status=0
curl -o "$body" --silent --show-error --fail-with-body --max-time 30 --retry 2 --retry-max-time 120 \
  --get "$BASE/v1/company/lookup" \
  --data-urlencode "${1:-corporate_number}=${2:-1180301018771}" \
  -H "X-API-Key: $ENTITYAPI_KEY" || status=$?
cat "$body"
exit "$status"
