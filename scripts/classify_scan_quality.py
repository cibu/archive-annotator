#!/usr/bin/env python3
"""Classifies archival scan quality for Internet Archive items in external_catalog.json.

Produces a compact cached map in data/scan_quality_cache.json keyed by IA identifier:
  - "hi"  : Continuous-tone color or smooth grayscale scan (width >= 1050 px)
  - "bw"  : 1-bit bitonal (hard black-and-white thresholded) scan (e.g. DLI / Kerala Rare B&W)
  - "low" : Low-resolution scan (width < 1050 px)

Strategy:
  Stage A (batch-20 Solr): fetches `scanner` for uncached items; confirmed Scribe/Kirtas
    camera rigs and 1-page museum JPEGs are marked "hi" immediately.
  Stage B (single-request 1:1 native IIIF crop): fetches ONE interior native-resolution crop
    `/iiif/<id>$<leaf>/pct:35,35,12,12/full/0/default.jpg` per remaining item using pooled
    HTTP keep-alive connections to measure true color saturation, midtones, extreme B&W
    ratio, and native page width (`crop_w / 0.12`).
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import io
import json
import os
import re
import socket
import ssl
import sys
import threading
import time
import urllib.parse
import urllib.request

from PIL import Image

try:
  import requests
  from requests.adapters import HTTPAdapter
except ImportError:
  requests = None

# Prefer IPv4 to avoid transient IPv6 stalls on Cloudtop/CI runners.
_ORIG_GETADDRINFO = socket.getaddrinfo
socket.getaddrinfo = lambda h, p, f=0, t=0, pr=0, fl=0: _ORIG_GETADDRINFO(
    h, p, socket.AF_INET, t, pr, fl
)

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG_PATH = os.path.join(APP_DIR, "data", "external_catalog.json")
SEEDS_PATH = os.path.join(APP_DIR, "scripts", "epigraphy_seeds.json")
CACHE_PATH = os.path.join(APP_DIR, "data", "scan_quality_cache.json")

CTX = ssl.create_default_context()
UA = "ArchiveAnnotatorQualityClassifier/1.0 (+https://cibu.github.io/archive-annotator/)"
SCRIBE_SCANNER_RE = re.compile(r"(?:ttscribe|scribe\d*\.|kirtas|bookeye|zeutschel|atiz)", re.I)

_TLS = threading.local()


def _get_session():
  if requests is None:
    return None
  sess = getattr(_TLS, "sess", None)
  if sess is None:
    sess = requests.Session()
    sess.headers.update({"User-Agent": UA})
    adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
    sess.mount("https://", adapter)
    sess.mount("http://", adapter)
    _TLS.sess = sess
  return sess


def fetch_bytes(url: str, timeout: int = 12) -> tuple[int, bytes]:
  sess = _get_session()
  if sess is not None:
    resp = sess.get(url, timeout=timeout)
    return resp.status_code, resp.content
  req = urllib.request.Request(url, headers={"User-Agent": UA})
  try:
    with urllib.request.urlopen(req, context=CTX, timeout=timeout) as resp:
      return resp.status, resp.read()
  except urllib.error.HTTPError as e:
    return e.code, b""


def fetch_json(url: str, timeout: int = 15) -> dict:
  code, raw = fetch_bytes(url, timeout=timeout)
  if code != 200 or not raw:
    return {}
  return json.loads(raw.decode("utf-8", "replace"))


def load_ia_targets() -> list[dict]:
  by_id: dict[str, dict] = {}
  if os.path.exists(CATALOG_PATH):
    with open(CATALOG_PATH, encoding="utf-8") as f:
      for it in json.load(f).get("items", []):
        if it.get("source") == "ia":
          by_id[it["sourceId"]] = it
  if os.path.exists(SEEDS_PATH):
    with open(SEEDS_PATH, encoding="utf-8") as f:
      for it in json.load(f):
        if it.get("source") == "ia":
          by_id[it["sourceId"]] = it
  return list(by_id.values())


def batch_fetch_solr_meta(ids: list[str]) -> dict[str, dict]:
  """Fetches scanner metadata for IA IDs in compact batches of 20 (avoids URL length 414)."""
  out: dict[str, dict] = {}
  chunks = [ids[i : i + 20] for i in range(0, len(ids), 20)]

  def query_chunk(chunk: list[str]) -> list[dict]:
    q = "identifier:(" + " OR ".join(f'"{x}"' for x in chunk) + ")"
    params = urllib.parse.urlencode(
        {
            "q": q,
            "fl[]": ["identifier", "scanner"],
            "rows": len(chunk) + 5,
            "output": "json",
        },
        doseq=True,
    )
    try:
      data = fetch_json(f"https://archive.org/advancedsearch.php?{params}", timeout=16)
      return data.get("response", {}).get("docs", [])
    except Exception:
      return []

  with ThreadPoolExecutor(max_workers=10) as ex:
    for docs in ex.map(query_chunk, chunks):
      for d in docs:
        ident = d.get("identifier")
        if ident:
          out[ident] = d
  return out


def probe_item_pixels(it: dict, scanner: str) -> tuple[str, dict | None]:
  ident = it["sourceId"]
  pp = int(it.get("pageCount") or 0)
  if pp >= 30:
    leaves = [min(max(12, pp // 4), pp - 4), min(max(6, pp // 2), pp - 2)]
  elif pp >= 6:
    leaves = [max(2, pp // 2), 1]
  else:
    leaves = [0]

  q_id = urllib.parse.quote(ident, safe="")
  for leaf in leaves:
    url = f"https://iiif.archive.org/iiif/{q_id}${leaf}/pct:35,35,12,12/full/0/default.jpg"
    try:
      code, crop = fetch_bytes(url, timeout=12)
      if code == 429:
        time.sleep(1.0)
        code, crop = fetch_bytes(url, timeout=14)
      if code != 200 or not crop:
        if code in (404, 410):
          break
        continue
      im = Image.open(io.BytesIO(crop)).convert("RGB")
      cw, ch = im.size
      if cw <= 0 or ch <= 0:
        continue
      est_w = round(cw / 0.12)
      px = list(im.get_flattened_data()) if hasattr(im, "get_flattened_data") else list(im.getdata())
      n = len(px)
      if n == 0:
        continue
      sat = sum(1 for r, g, b in px if max(r, g, b) - min(r, g, b) > 10) / n
      lumas = [0.299 * r + 0.587 * g + 0.114 * b for r, g, b in px]
      white248 = sum(1 for y in lumas if y >= 248) / n
      ext_bw = sum(1 for y in lumas if y <= 25 or y >= 245) / n
      mid = sum(1 for y in lumas if 35 <= y <= 220) / n

      # Blank white leaf -> try fallback interior leaf before classifying.
      if white248 > 0.995 and leaf != leaves[-1]:
        continue

      is_bitonal = sat < 0.02 and ext_bw >= 0.70 and mid <= 0.22 and white248 >= 0.50
      if est_w < 1050:
        q = "low"
      elif is_bitonal:
        q = "bw"
      else:
        q = "hi"
      return ident, {
          "q": q,
          "w": est_w,
          "sat": round(sat, 3),
          "ext": round(ext_bw, 3),
          "sc": scanner[:24] if scanner else "",
      }
    except Exception:
      continue
  return ident, None


def save_cache(cache: dict) -> None:
  os.makedirs(os.path.dirname(CACHE_PATH), exist_ok=True)
  tmp = CACHE_PATH + ".tmp"
  with open(tmp, "w", encoding="utf-8") as f:
    json.dump(cache, f, ensure_ascii=False, separators=(",", ":"))
  os.replace(tmp, CACHE_PATH)


def main() -> None:
  refresh = "--refresh" in sys.argv
  skip_solr = "--skip-solr" in sys.argv
  workers = 14
  for arg in sys.argv[1:]:
    if arg.startswith("--workers="):
      workers = max(4, min(32, int(arg.split("=", 1)[1])))
  cache: dict[str, dict] = {}
  if not refresh and os.path.exists(CACHE_PATH):
    with open(CACHE_PATH, encoding="utf-8") as f:
      cache = json.load(f)

  items = load_ia_targets()
  uncached = [it for it in items if it["sourceId"] not in cache]
  print(f"Total IA items: {len(items)}, cached: {len(cache)}, to classify: {len(uncached)} (requests={requests is not None}, workers={workers})")
  if not uncached:
    return

  need_solr: list[dict] = []
  fast_hi = 0
  for it in uncached:
    sid = it["sourceId"]
    if it.get("scanQuality") in ("hi", "bw", "low"):
      cache[sid] = {"q": it["scanQuality"], "via": "seed"}
      fast_hi += 1
    elif it.get("type") == "image":
      cache[sid] = {"q": "hi", "via": "image"}
      fast_hi += 1
    else:
      need_solr.append(it)

  need_probe: list[tuple[dict, str]] = []
  if skip_solr:
    need_probe = [(it, "") for it in need_solr]
    print(f"  [fast-path] +{fast_hi}; skipping Solr, pixel-probing {len(need_probe)} items...")
  else:
    print(f"  [fast-path] +{fast_hi}; querying Solr (batch=20) for {len(need_solr)} items...")
    t0 = time.time()
    solr_meta = batch_fetch_solr_meta([it["sourceId"] for it in need_solr])
    print(f"  [solr] fetched {len(solr_meta)}/{len(need_solr)} in {time.time() - t0:.1f}s")
    solr_hi = 0
    for it in need_solr:
      sid = it["sourceId"]
      doc = solr_meta.get(sid) or {}
      scanner = str(doc.get("scanner") or "")
      if SCRIBE_SCANNER_RE.search(scanner):
        cache[sid] = {"q": "hi", "sc": scanner[:24], "via": "scribe"}
        solr_hi += 1
      else:
        need_probe.append((it, scanner))
    save_cache(cache)
    print(f"  [stage-a] auto-tagged {solr_hi} Scribe/Kirtas camera scans as 'hi'; pixel-probing {len(need_probe)} items...")

  t1 = time.time()
  probed_ok = 0
  probed_fail = 0
  done = 0
  with ThreadPoolExecutor(max_workers=workers) as ex:
    futs = {ex.submit(probe_item_pixels, it, sc): it["sourceId"] for it, sc in need_probe}
    for fut in as_completed(futs):
      done += 1
      ident, res = fut.result()
      if res is not None:
        cache[ident] = res
        probed_ok += 1
      else:
        probed_fail += 1
      if done % 200 == 0 or done == len(need_probe):
        save_cache(cache)
        elapsed = max(0.1, time.time() - t1)
        rate = done / elapsed
        eta = (len(need_probe) - done) / rate if rate > 0 else 0
        print(f"  [stage-b] {done}/{len(need_probe)} (ok={probed_ok}, fail={probed_fail}, {rate:.1f}/s, ETA {eta:.0f}s)", flush=True)

  counts: dict[str, int] = {}
  for v in cache.values():
    q = v.get("q", "?")
    counts[q] = counts.get(q, 0) + 1
  print(f"Done! Cached {len(cache)}/{len(items)} IA quality classifications -> {counts}")


if __name__ == "__main__":
  main()
