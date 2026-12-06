#!/usr/bin/env python3
"""Serves the Granthappura Smart Search app with live metadata/sync proxies.

Endpoints exposed when running locally:
  - GET  /api/health              -> {"ok": true, "geminiAvailable": bool, "liveProxy": true}
  - GET  /api/catalog/page?page=N -> cached proxy to gpura.space paginated catalog
  - GET  /api/catalog/item/<id>   -> cached proxy to gpura.space rich item metadata
  - POST /api/parse               -> optional silent Gemini natural-language filter refinement
"""

import argparse
import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

GENERATE_BIN = "/google/bin/releases/gemini-agents-generate/generate"
APP_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Thread-safe in-memory TTL caches so background refreshes & item clicks stay
# fast while staying polite to upstream Granthappura endpoints.
_CACHE_LOCK = threading.Lock()
_PAGE_CACHE: dict[int, tuple[float, bytes]] = {}
_ITEM_CACHE: dict[str, tuple[float, int, bytes]] = {}
_IIIF_CACHE: dict[str, tuple[float, int, bytes]] = {}
_PDF_CACHE: dict[str, tuple[float, str]] = {}
PAGE_TTL_SECS = 1800  # 30 minutes
ITEM_TTL_SECS = 3600  # 60 minutes
ALLOWED_IIIF_HOSTS = frozenset({
    "artifacts.keraladigitalarchive.org",
    "artifacts.gpura.org",
})
ALLOWED_PDF_HOSTS = frozenset({
    "artifacts.keraladigitalarchive.org",
    "artifacts.gpura.org",
    "kerala-digital-archive.sgp1.digitaloceanspaces.com",
})
ALLOWED_PDF_PREFIXES = (
    "https://gpura.org/archive/files/",
    "https://beta.gpura.org/archive/files/",
)
ALLOWED_PDF_RE = re.compile(r"https://(?:beta\.)?gpura\.org/archive/files/\d+/?")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
  def redirect_request(self, req, fp, code, msg, headers, newurl):
    return None


def resolve_pdf_redirect(file_url: str, timeout: int = 10) -> str:
  """Resolves beta.gpura.org/archive/files/<id>/ to its frameless CDN PDF URL."""
  # Use curl -I (not urllib) because Cloudflare WAF allows curl cleanly.
  proc = subprocess.run(
      ["curl", "-sS", "-I", "--max-time", str(timeout), file_url],
      capture_output=True,
      text=True,
      check=False,
  )
  for line in proc.stdout.splitlines():
    if line.lower().startswith("location:"):
      target = line.split(":", 1)[1].strip()
      if target.startswith("https://"):
        return target
  return ""


def build_prompt(query: str) -> str:
  cur_year = datetime.datetime.now(datetime.timezone.utc).year
  return (
      "Convert this Granthappura Kerala Digital Archive search query into a single JSON object.\n"
      f"Current year: {cur_year}.\n"
      "Schema keys (all required, output ONLY raw JSON with no markdown fences):\n"
      '  "types": subset of ["book","periodical","manuscript","newspaper","map","audio","image","video"], or [] for all.\n'
      '  "languages": subset of ["ml","en","sa","hi","la","ta","kn","ar","de","ur","he","pt"], or [] for all.\n'
      '  "excludeLanguages": array of language codes to exclude (e.g. ["ml"] for non-Malayalam).\n'
      '  "yearMin": integer or null. Note: "from Y onwards for N years" -> yearMin=Y, yearMax=Y+N-1. Kollavarsham M -> M + 825.\n'
      '  "yearMax": integer or null.\n'
      '  "authorQuery": string (author name if requested, else "").\n'
      '  "keywords": array of remaining topic/title search words (do NOT include "books", years, or sort words).\n'
      '  "sortBy": one of "year" or "title".\n'
      '  "sortOrder": "asc" (increasing/oldest first) or "desc" (decreasing/newest first).\n'
      '  "limit": integer or null.\n\n'
      f"Query: {json.dumps(query, ensure_ascii=False)}"
  )


def fetch_upstream(url: str, timeout: int = 12) -> tuple[int, bytes]:
  req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
  try:
    with urllib.request.urlopen(req, timeout=timeout) as resp:
      return resp.status, resp.read()
  except urllib.error.HTTPError as err:
    return err.code, err.read() or b'{"error":"Upstream error"}'


class GpuraHandler(SimpleHTTPRequestHandler):
  """Static file server with live catalog proxy and optional Gemini parse."""

  def __init__(self, *args, **kwargs):
    super().__init__(*args, directory=APP_ROOT, **kwargs)

  def end_headers(self):
    self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
    super().end_headers()

  def log_message(self, fmt, *args):
    pass

  def _send_bytes(self, status: int, raw: bytes, content_type: str = "application/json; charset=utf-8") -> None:
    self.send_response(status)
    self.send_header("Content-Type", content_type)
    self.send_header("Content-Length", str(len(raw)))
    self.end_headers()
    self.wfile.write(raw)

  def _send_json(self, status: int, payload: dict) -> None:
    self._send_bytes(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"))

  def _handle_catalog_page(self, query_str: str) -> None:
    qs = urllib.parse.parse_qs(query_str)
    try:
      page = max(1, int((qs.get("page") or ["1"])[0]))
    except ValueError:
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid page"})
      return

    now = time.monotonic()
    with _CACHE_LOCK:
      hit = _PAGE_CACHE.get(page)
      if hit and now - hit[0] < PAGE_TTL_SECS:
        self._send_bytes(HTTPStatus.OK, hit[1])
        return

    upstream = "https://gpura.space/api/search?" + urllib.parse.urlencode({
        "page": str(page),
        "filters": json.dumps({"_all": 1}),
    })
    try:
      status, body = fetch_upstream(upstream, timeout=15)
      if status == 200:
        with _CACHE_LOCK:
          _PAGE_CACHE[page] = (now, body)
      self._send_bytes(status, body)
    except Exception as exc:
      self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})

  def _handle_catalog_item(self, item_id: str) -> None:
    if not re.fullmatch(r"\d{1,10}", item_id):
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid item ID"})
      return

    now = time.monotonic()
    with _CACHE_LOCK:
      hit = _ITEM_CACHE.get(item_id)
      if hit and now - hit[0] < ITEM_TTL_SECS:
        self._send_bytes(hit[1], hit[2])
        return

    try:
      status, body = fetch_upstream(f"https://gpura.space/api/item/{item_id}", timeout=10)
      if status in (200, 404):
        with _CACHE_LOCK:
          _ITEM_CACHE[item_id] = (now, status, body)
      self._send_bytes(status, body)
    except Exception as exc:
      self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})

  def _handle_iiif_manifest(self, query_str: str) -> None:
    qs = urllib.parse.parse_qs(query_str)
    manifest_url = ((qs.get("url") or [""])[0]).strip()
    parsed = urllib.parse.urlparse(manifest_url)
    if (
        parsed.scheme != "https"
        or parsed.hostname not in ALLOWED_IIIF_HOSTS
        or not parsed.path.endswith(".json")
    ):
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Unsupported IIIF manifest URL"})
      return

    now = time.monotonic()
    with _CACHE_LOCK:
      hit = _IIIF_CACHE.get(manifest_url)
      if hit and now - hit[0] < ITEM_TTL_SECS:
        self._send_bytes(hit[1], hit[2])
        return

    try:
      status, body = fetch_upstream(manifest_url, timeout=12)
      if status in (200, 404):
        with _CACHE_LOCK:
          _IIIF_CACHE[manifest_url] = (now, status, body)
      self._send_bytes(status, body)
    except Exception as exc:
      self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})

  def _handle_pdf_resolve(self, query_str: str) -> None:
    qs = urllib.parse.parse_qs(query_str)
    file_url = ((qs.get("url") or [""])[0]).strip()
    if not file_url.startswith(ALLOWED_PDF_PREFIXES) or not ALLOWED_PDF_RE.fullmatch(file_url):
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Unsupported PDF URL"})
      return

    now = time.monotonic()
    with _CACHE_LOCK:
      hit = _PDF_CACHE.get(file_url)
      if hit and now - hit[0] < ITEM_TTL_SECS:
        self._send_json(HTTPStatus.OK, {"url": hit[1]})
        return

    try:
      resolved = resolve_pdf_redirect(file_url)
      if resolved:
        with _CACHE_LOCK:
          _PDF_CACHE[file_url] = (now, resolved)
        self._send_json(HTTPStatus.OK, {"url": resolved})
      else:
        self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "Could not resolve PDF target"})
    except Exception as exc:
      self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})

  def _handle_pdf_proxy(self, query_str: str, head_only: bool = False) -> None:
    qs = urllib.parse.parse_qs(query_str)
    pdf_url = ((qs.get("url") or [""])[0]).strip()
    if pdf_url.startswith(ALLOWED_PDF_PREFIXES) and ALLOWED_PDF_RE.fullmatch(pdf_url):
      now = time.monotonic()
      with _CACHE_LOCK:
        hit = _PDF_CACHE.get(pdf_url)
      if hit and now - hit[0] < ITEM_TTL_SECS:
        pdf_url = hit[1]
      else:
        resolved = resolve_pdf_redirect(pdf_url)
        if not resolved:
          self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "Could not resolve PDF target"})
          return
        with _CACHE_LOCK:
          _PDF_CACHE[pdf_url] = (now, resolved)
        pdf_url = resolved

    parsed = urllib.parse.urlparse(pdf_url)
    if (
        parsed.scheme != "https"
        or parsed.hostname not in ALLOWED_PDF_HOSTS
        or not parsed.path.lower().endswith(".pdf")
    ):
      self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Unsupported PDF proxy URL"})
      return

    hdrs = {"User-Agent": "Mozilla/5.0"}
    rng = (self.headers.get("Range") or "").strip()
    if rng and re.fullmatch(r"bytes=\d*-\d*", rng):
      hdrs["Range"] = rng

    req = urllib.request.Request(pdf_url, headers=hdrs, method="HEAD" if head_only else "GET")
    try:
      with urllib.request.urlopen(req, timeout=25) as resp:
        self.send_response(resp.status)
        self.send_header("Content-Type", resp.headers.get("Content-Type") or "application/pdf")
        self.send_header("Accept-Ranges", resp.headers.get("Accept-Ranges") or "bytes")
        if resp.headers.get("Content-Length"):
          self.send_header("Content-Length", resp.headers["Content-Length"])
        if resp.headers.get("Content-Range"):
          self.send_header("Content-Range", resp.headers["Content-Range"])
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Length")
        self.end_headers()
        if not head_only:
          while True:
            chunk = resp.read(65536)
            if not chunk:
              break
            try:
              self.wfile.write(chunk)
            except BrokenPipeError:
              break
    except urllib.error.HTTPError as err:
      self._send_bytes(err.code, err.read() or b"Upstream PDF error", "text/plain; charset=utf-8")
    except Exception as exc:
      self._send_json(HTTPStatus.BAD_GATEWAY, {"error": str(exc)})

  def do_HEAD(self):
    path_only, _, query_str = self.path.partition("?")
    if path_only == "/api/catalog/pdf-proxy":
      self._handle_pdf_proxy(query_str, head_only=True)
      return
    super().do_HEAD()

  def do_GET(self):
    path_only, _, query_str = self.path.partition("?")
    if path_only == "/api/health":
      self._send_json(
          HTTPStatus.OK,
          {
              "ok": True,
              "liveProxy": True,
              "iiifProxy": True,
              "pdfResolveProxy": True,
              "pdfProxy": True,
              "geminiAvailable": os.path.isfile(GENERATE_BIN) and os.access(GENERATE_BIN, os.X_OK),
          },
      )
      return
    if path_only == "/api/catalog/page":
      self._handle_catalog_page(query_str)
      return
    if path_only == "/api/catalog/iiif":
      self._handle_iiif_manifest(query_str)
      return
    if path_only == "/api/catalog/pdf-resolve":
      self._handle_pdf_resolve(query_str)
      return
    if path_only == "/api/catalog/pdf-proxy":
      self._handle_pdf_proxy(query_str, head_only=False)
      return
    if path_only.startswith("/api/catalog/item/"):
      self._handle_catalog_item(path_only.rsplit("/", 1)[-1])
      return
    super().do_GET()

  def do_POST(self):
    if self.path.split("?", 1)[0] != "/api/parse":
      self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
      return

    try:
      length = int(self.headers.get("Content-Length") or 0)
      body = json.loads(self.rfile.read(length).decode("utf-8"))
      query = str(body.get("query") or "").strip()
      if not query:
        self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty query"})
        return

      proc = subprocess.run(
          [GENERATE_BIN, "-prod", "text", "-model=gemini-3.8-flash", build_prompt(query)],
          capture_output=True,
          text=True,
          timeout=25,
          check=True,
      )
      match = re.search(r"\{[\s\S]*\}", proc.stdout)
      if not match:
        raise ValueError(f"No JSON object in output: {proc.stdout[:200]}")
      parsed_filter = json.loads(match.group(0))
      self._send_json(HTTPStatus.OK, {"filter": parsed_filter})
    except Exception as exc:
      self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})


def main() -> None:
  parser = argparse.ArgumentParser()
  parser.add_argument("--port", type=int, default=8794)
  args = parser.parse_args()

  server = ThreadingHTTPServer(("0.0.0.0", args.port), GpuraHandler)
  print(f"Serving Granthappura Smart Search on http://0.0.0.0:{args.port}/", flush=True)
  server.serve_forever()


if __name__ == "__main__":
  main()
