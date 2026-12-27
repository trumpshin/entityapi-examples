"""EntityAPI client. Python 3.8 or newer, standard library only.

The key is read from ENTITYAPI_KEY. ENTITYAPI_BASE changes the base URL.

    ENTITYAPI_KEY=... python3 python/entityapi.py "삼성전자" "Sony"
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_BASE = "https://entityapi.keepoz.app"
BATCH_MAX = 100
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}


class ApiError(Exception):
    def __init__(self, status, detail, retry_after=None):
        super().__init__("HTTP %s: %s" % (status, detail))
        self.status = status
        self.detail = detail
        self.retry_after = retry_after  # seconds, or None


class RateLimitError(ApiError):
    """429 that was not waited out: the wait is over the cap, or retries ran out."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # Never forward the key to another address.
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, env=None, timeout=30, max_wait=60, max_retries=3, sleep=time.sleep):
        env = os.environ if env is None else env
        key = env.get("ENTITYAPI_KEY", "").strip()
        if not key:
            raise ValueError("Set the environment variable ENTITYAPI_KEY")
        if not all("!" <= c <= "~" for c in key):
            raise ValueError("ENTITYAPI_KEY has characters that cannot be sent in a header")
        base = (env.get("ENTITYAPI_BASE") or DEFAULT_BASE).rstrip("/")
        parts = urllib.parse.urlsplit(base)
        if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in LOCAL_HOSTS):
            raise ValueError("ENTITYAPI_BASE must use https (http is allowed for localhost only)")
        self._key = key
        self.base = base
        self.timeout = timeout
        self.max_wait = max_wait  # a longer Retry-After is raised instead of waited out
        self.max_retries = max_retries
        self._sleep = sleep
        self._opener = urllib.request.build_opener(_NoRedirect)

    def _request(self, method, path, query=None, body=None):
        url = self.base + path
        if query:
            url += "?" + urllib.parse.urlencode(
                {k: v for k, v in query.items() if v not in (None, "")})
        headers = {"X-API-Key": self._key, "Accept": "application/json",
                   "User-Agent": "entityapi-examples"}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")

        attempt = 0
        while True:
            request = urllib.request.Request(url, data=data, headers=headers, method=method)
            try:
                with self._opener.open(request, timeout=self.timeout) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                with error:
                    status = error.code
                    header = error.headers.get("Retry-After") or ""
                    try:
                        detail = json.load(error)["detail"]
                    except (ValueError, KeyError, TypeError):
                        detail = error.reason
            retry_after = int(header) if header.isdigit() else None
            if (status in (429, 503) and retry_after is not None
                    and retry_after <= self.max_wait and attempt < self.max_retries):
                attempt += 1
                self._sleep(max(1, retry_after))
                continue
            kind = RateLimitError if status == 429 else ApiError
            raise kind(status, detail, retry_after)

    def enrich(self, query, country_hint=None):
        body = {"query": query}
        if country_hint:
            body["country_hint"] = country_hint
        return self._request("POST", "/v1/company/enrich", body=body)

    def batch_enrich(self, queries, country_hint=None):
        queries = list(queries)
        if len(queries) > BATCH_MAX:
            raise ValueError("At most %d names per request" % BATCH_MAX)
        body = {"queries": queries}
        if country_hint:
            body["country_hint"] = country_hint
        return self._request("POST", "/v1/company/batch-enrich", body=body)

    def search(self, q, limit=None):
        return self._request("GET", "/v1/company/search", query={"q": q, "limit": limit})

    def lookup(self, **by):
        """Exactly one number or domain, for example lookup(domain="samsung.com")."""
        return self._request("GET", "/v1/company/lookup", query=by)

    def usage(self):
        return self._request("GET", "/v1/usage")


def main(argv):
    names = argv or ["삼성전자", "トヨタ自動車", "Sony"]
    try:
        answer = Client().batch_enrich(names)
    except RateLimitError as error:
        print("Limit reached. Try again in %s seconds. %s" % (error.retry_after, error.detail),
              file=sys.stderr)
        return 1
    except (ApiError, ValueError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    for r in answer["results"]:
        if not r["matched"]:
            print(r["query"], "not confirmed", r.get("message") or "", sep="\t")
            continue
        ids = r.get("identifiers") or {}
        number = (ids.get("corporate_number") or ids.get("registration_number")
                  or ids.get("business_number") or "")
        print(r["query"], next((v for v in ((r.get("legal_name") or {}).get(k) for k in ("en", "ja", "ko")) if v), ""), number, r["confidence"],
              "ambiguous" if r.get("ambiguous") else "", sep="\t")
    print("matched %d, not matched %d" % (answer["succeeded"], answer["failed"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
