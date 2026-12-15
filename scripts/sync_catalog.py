#!/usr/bin/env python3
"""Syncs and merges Granthappura catalog data into compact catalog_data.js.

Default mode (`--fetch-api`) fetches the first-party CORS-enabled public API at
https://gpura.org/api/catalog/ (items with `slug`, `alternate_title`,
`year_end`, `page_count`, `added`, multi-`languages`, curated collections,
official `featured` & `rare` shelves, and format/type tags), and merges
historical `Media Type` labels (`book`, `periodical`, `manuscript`, ...) plus
production Omeka item IDs from an existing `catalog_data.js`
(`--merge-existing`) so nothing is lost while gpura.org finishes migrating
Omeka media types.
"""

import argparse
import concurrent.futures
import datetime
import json
import os
import random
import re
import subprocess
import time
import urllib.parse
import urllib.request

THUMB_PREFIX = "https://kerala-digital-archive.sgp1.digitaloceanspaces.com/large/"
API_BASE = "https://gpura.org/api/catalog"
# Umbrella archive buckets omitted from collection pills/facets (saves ~95 sync pages)
UMBRELLA_COLLECTION_IDS = {49, 50}
PREFIX_YEAR_RE = re.compile(r"^\s*(1[5-9]\d{2}|20[0-2]\d)\s*(?:[-–—:.\s]|$)")
MALAYALAM_RE = re.compile(r"[\u0D00-\u0D7F]")
TAMIL_RE = re.compile(r"[\u0B80-\u0BFF]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")
ARABIC_RE = re.compile(r"[\u0600-\u06FF]")
LATIN_ONLY_RE = re.compile(r"^[A-Za-z0-9\s.,:;!?'\"()\-–—/&+\[\]]+$")

# Curated beta collections that unambiguously indicate media type for new items
PERIODICAL_COL_SLUGS = {
    "kerala-periodicals",
    "grandhalokam-periodical",
    "past-issues-of-sathyadeepam-weekly",
}
NEWSPAPER_COL_SLUGS = {
    "thozhilaali-dinappathratthinte-prathikal",
}


def curl_json(url: str, retries: int = 5) -> dict:
  """Fetches JSON via curl with polite backoff (handles Cloudflare TLS & rate limits)."""
  for attempt in range(retries):
    try:
      out = subprocess.check_output(
          ["curl", "-sS", "--fail", "--max-time", "25", url],
          text=True,
          stderr=subprocess.DEVNULL,
      )
      return json.loads(out)
    except Exception:
      if attempt == retries - 1:
        raise
      time.sleep(0.75 * (1.7 ** attempt) + random.uniform(0.05, 0.35))
  return {}


def infer_language(title: str) -> str | None:
  """Infers ISO language code from script when catalog metadata left it blank."""
  if MALAYALAM_RE.search(title):
    return "ml"
  if TAMIL_RE.search(title):
    return "ta"
  if KANNADA_RE.search(title):
    return "kn"
  if DEVANAGARI_RE.search(title):
    return "hi"
  if ARABIC_RE.search(title):
    return "ar"
  if LATIN_ONLY_RE.match(title) and re.search(r"[A-Za-z]{3,}", title):
    return "en"
  return None


def norm_title_key(title: str) -> str:
  s = re.sub(r"\s+", " ", (title or "").strip().lower())
  s = re.sub(r"[\u200c\u200d\-–—:,.;'\"()\[\]/_]+", "", s)
  return s


def load_existing_catalog(
    path: str,
) -> tuple[dict[str, dict], dict[str, dict], dict[tuple, dict]]:
  """Loads an existing catalog_data.js to preserve frozen IDs & Media Types."""
  by_slug: dict[str, dict] = {}
  by_thumb: dict[str, dict] = {}
  by_title_year: dict[tuple, dict] = {}
  if not path or not os.path.isfile(path):
    return by_slug, by_thumb, by_title_year

  with open(path, encoding="utf-8") as f:
    text = f.read()
  start = text.index("{")
  end = text.rindex("}") + 1
  data = json.loads(text[start:end])
  for r in data.get("rows") or []:
    slug = (r[9] or "").strip() if len(r) > 9 else ""
    rec = {
        "omeka_id": int(r[0]),
        "title": r[1] or "",
        "year": r[2],
        "type": r[4] or "untyped",
        "lang": r[5] or "und",
        "thumb": r[8] or "",
        "slug": slug,
    }
    if slug:
      by_slug[slug] = rec
    if rec["thumb"]:
      by_thumb[rec["thumb"]] = rec
    tk = (norm_title_key(rec["title"]), rec["year"])
    if tk[0]:
      by_title_year[tk] = rec
  return by_slug, by_thumb, by_title_year


def fetch_beta_all_items(max_workers: int = 4) -> list[dict]:
  """Fetches all public documents from gpura.org/api/catalog/items/."""
  first = curl_json(f"{API_BASE}/items/?per_page=100&page=1")
  total_pages = int(first.get("pages") or 1)
  print(f"gpura.org reports {first.get('total')} items across {total_pages} pages")

  pages: dict[int, list[dict]] = {1: first.get("results") or []}

  def fetch_page(p: int) -> tuple[int, list[dict]]:
    d = curl_json(f"{API_BASE}/items/?per_page=100&page={p}")
    return p, d.get("results") or []

  with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
    futs = [pool.submit(fetch_page, p) for p in range(2, total_pages + 1)]
    for fut in concurrent.futures.as_completed(futs):
      p, items = fut.result()
      pages[p] = items

  seen = set()
  merged = []
  for p in sorted(pages):
    for it in pages[p]:
      bid = int(it["id"])
      if bid not in seen:
        seen.add(bid)
        merged.append(it)
  return merged


def fetch_beta_collections_map(
    max_workers: int = 4,
) -> tuple[dict[str, dict], dict[int, list[int]]]:
  """Fetches all curated collections & shelves and maps item_id -> [collection_id, ...]."""
  col_list = [
      c for c in (curl_json(f"{API_BASE}/collections/?per_page=100").get("results") or [])
      if int(c["id"]) not in UMBRELLA_COLLECTION_IDS
  ]
  collections_meta: dict[str, dict] = {}
  item_to_cols: dict[int, list[int]] = {}

  def fetch_collection_items(col: dict) -> tuple[dict, list[int]]:
    cid = int(col["id"])
    slug = col.get("slug") or ""
    first = curl_json(f"{API_BASE}/items/?collection={cid}&per_page=100&page=1")
    num_pages = int(first.get("pages") or 0)
    ids = [int(x["id"]) for x in (first.get("results") or [])]
    for p in range(2, num_pages + 1):
      d = curl_json(f"{API_BASE}/items/?collection={cid}&per_page=100&page={p}")
      ids.extend(int(x["id"]) for x in (d.get("results") or []))
    return (
        {
            "id": cid,
            "slug": slug,
            "title": (col.get("title") or "").strip(),
            "alt": (col.get("alternate_title") or "").strip(),
            "count": int(first.get("total") or len(ids)),
        },
        ids,
    )

  with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
    futs = [pool.submit(fetch_collection_items, c) for c in col_list]
    for fut in concurrent.futures.as_completed(futs):
      meta, ids = fut.result()
      cid = meta["id"]
      if meta["count"] > 0:
        collections_meta[str(cid)] = {
            "slug": meta["slug"],
            "title": meta["title"],
            "alt": meta["alt"],
        }
      for bid in ids:
        item_to_cols.setdefault(bid, []).append(cid)

  for bid in item_to_cols:
    item_to_cols[bid].sort()

  # Also index the official Featured & Rare shelves exposed on gpura.org/api-mcp/
  shelves = [
      ("featured", 901, "featured-documents", "തിരഞ്ഞെടുത്ത രേഖകൾ", "Featured documents"),
      ("rare", 902, "rare-documents", "അപൂർവ്വ രേഖകൾ", "Rare documents"),
  ]
  for shelf_key, cid, slug, ml_title, en_alt in shelves:
    try:
      first = curl_json(f"{API_BASE}/items/?shelf={shelf_key}&per_page=100&page=1")
      ids = [int(x["id"]) for x in (first.get("results") or [])]
      for p in range(2, int(first.get("pages") or 1) + 1):
        d = curl_json(f"{API_BASE}/items/?shelf={shelf_key}&per_page=100&page={p}")
        ids.extend(int(x["id"]) for x in (d.get("results") or []))
      if ids:
        collections_meta[str(cid)] = {"slug": slug, "title": ml_title, "alt": en_alt}
        for bid in ids:
          arr = item_to_cols.setdefault(bid, [])
          if cid not in arr:
            arr.append(cid)
    except Exception:
      pass

  for bid in item_to_cols:
    item_to_cols[bid].sort()
  print(f"Indexed {len(collections_meta)} populated collections & shelves across {len(item_to_cols)} items")
  return collections_meta, item_to_cols


def fetch_beta_format_sets() -> tuple[set[int], set[int]]:
  """Returns (manuscript_ids, periodical_type_ids) from gpura.org format/type facets."""
  ms_ids: set[int] = set()
  per_ids: set[int] = set()
  try:
    formats = curl_json(f"{API_BASE}/facets/formats/?per_page=50").get("results") or []
    for fmt in formats:
      name = (fmt.get("name") or "").lower()
      if "manuscript" in name or "palm" in name:
        fid = int(fmt["id"])
        first = curl_json(f"{API_BASE}/items/?format={fid}&per_page=100&page=1")
        for x in first.get("results") or []:
          ms_ids.add(int(x["id"]))
        for p in range(2, int(first.get("pages") or 1) + 1):
          for x in curl_json(f"{API_BASE}/items/?format={fid}&per_page=100&page={p}").get("results") or []:
            ms_ids.add(int(x["id"]))
  except Exception:
    pass

  try:
    types = curl_json(f"{API_BASE}/facets/types/?per_page=50").get("results") or []
    for t in types:
      if (t.get("name") or "").lower() == "periodical":
        tid = int(t["id"])
        first = curl_json(f"{API_BASE}/items/?type={tid}&per_page=100&page=1")
        for x in first.get("results") or []:
          per_ids.add(int(x["id"]))
        for p in range(2, int(first.get("pages") or 1) + 1):
          for x in curl_json(f"{API_BASE}/items/?type={tid}&per_page=100&page={p}").get("results") or []:
            per_ids.add(int(x["id"]))
  except Exception:
    pass
  return ms_ids, per_ids


def normalize_beta_items(
    beta_items: list[dict],
    collections_meta: dict[str, dict],
    item_to_cols: dict[int, list[int]],
    ms_ids: set[int],
    per_ids: set[int],
    by_slug: dict[str, dict],
    by_thumb: dict[str, dict],
    by_title_year: dict[tuple, dict],
) -> tuple[list[list], dict[str, int]]:
  """Builds compact 16-column rows merging beta fields with preserved Omeka types.

  Row schema (16 columns, backward-compatible with indices 0..8):
    [0]  id           (int: Omeka ID when matched, else beta ID)
    [1]  title        (str)
    [2]  year         (int | null)
    [3]  yearInferred (0 | 1)
    [4]  type         (str: 'book', 'periodical', ..., 'untyped')
    [5]  lang         (str: primary ISO code)
    [6]  langInferred (0 | 1)
    [7]  authors      (list[str])
    [8]  thumb        (str: Spaces filename or full URL)
    [9]  slug         (str: gpura.org slug for API & item links)
    [10] altTitle     (str: alternate_title)
    [11] yearEnd      (int | null)
    [12] pageCount    (int | null)
    [13] added        (str: 'YYYY-MM-DD')
    [14] langsExtra   (list[str]: extra language codes beyond [5])
    [15] colIds       (list[int]: curated collection IDs)
  """
  rows = []
  used_ids: set[int] = set()
  stats = {
      "matched_slug": 0,
      "matched_thumb": 0,
      "matched_title": 0,
      "new_beta_only": 0,
      "typed": 0,
  }
  # Reserve IDs already owned by a surviving slug so heuristic thumb/title
  # matches on unrelated items can never steal an existing permalink ID.
  incoming_slugs = {(it.get("slug") or "").strip() for it in beta_items}
  reserved_slug_ids = {
      rec["omeka_id"] for s, rec in by_slug.items() if s and s in incoming_slugs
  }

  # Map collection IDs -> slugs for type inference on brand-new records
  cid_to_slug = {int(k): v["slug"] for k, v in collections_meta.items()}

  for it in beta_items:
    beta_id = int(it["id"])
    slug = (it.get("slug") or "").strip()
    title = (it.get("title") or "").strip()
    alt_title = (it.get("alternate_title") or "").strip()
    year = it.get("year") if isinstance(it.get("year"), int) else None
    year_end = it.get("year_end") if isinstance(it.get("year_end"), int) else None
    year_inferred = 0
    if year is None:
      m = PREFIX_YEAR_RE.match(title)
      if m:
        year = int(m.group(1))
        year_inferred = 1

    page_count = it.get("page_count") if isinstance(it.get("page_count"), int) else None
    added = str(it.get("added") or "")[:10]

    cover = (it.get("cover") or "").strip()
    thumb = cover[len(THUMB_PREFIX):] if cover.startswith(THUMB_PREFIX) else cover

    # Match against existing snapshot by exact slug first so existing permalink
    # IDs stay frozen even when a title, year, or cover thumbnail is edited.
    legacy = None
    matched_by_slug = False
    if slug and slug in by_slug:
      legacy = by_slug[slug]
      matched_by_slug = True
      stats["matched_slug"] += 1
    elif thumb and thumb in by_thumb and by_thumb[thumb]["omeka_id"] not in reserved_slug_ids:
      legacy = by_thumb[thumb]
      stats["matched_thumb"] += 1
    else:
      tk = (norm_title_key(title), year)
      if tk[0] and tk in by_title_year and by_title_year[tk]["omeka_id"] not in reserved_slug_ids:
        legacy = by_title_year[tk]
        stats["matched_title"] += 1
      else:
        stats["new_beta_only"] += 1

    # Preserve existing ID when available (unique); otherwise use deterministic 1000000 + beta_id
    item_id = legacy["omeka_id"] if legacy else (1000000 + beta_id)
    if item_id in used_ids or (not matched_by_slug and item_id in reserved_slug_ids):
      item_id = 1000000 + beta_id
    used_ids.add(item_id)

    # Languages array (supports genuinely multilingual items)
    raw_langs = [
        (l.get("code") or "").strip().lower()
        for l in (it.get("languages") or [])
        if isinstance(l, dict) and l.get("code")
    ]
    raw_langs = [c for i, c in enumerate(raw_langs) if c and c not in raw_langs[:i]]
    lang_inferred = 0
    if raw_langs:
      lang = raw_langs[0]
      langs_extra = raw_langs[1:]
    else:
      inferred = infer_language(title) or (legacy["lang"] if legacy and legacy["lang"] != "und" else None)
      if inferred:
        lang = inferred
        lang_inferred = 1
      else:
        lang = "und"
      langs_extra = []

    authors = [
        (a.get("name") or "").strip()
        for a in (it.get("authors") or [])
        if isinstance(a, dict) and (a.get("name") or "").strip()
    ]

    col_ids = item_to_cols.get(beta_id) or []
    col_slugs = {cid_to_slug.get(c, "") for c in col_ids}

    # Media Type: prefer Omeka type when known; fill from beta facets/collections for new items
    item_type = legacy["type"] if (legacy and legacy["type"] != "untyped") else "untyped"
    if item_type == "untyped":
      if beta_id in ms_ids:
        item_type = "manuscript"
      elif beta_id in per_ids or (col_slugs & PERIODICAL_COL_SLUGS):
        item_type = "periodical"
      elif col_slugs & NEWSPAPER_COL_SLUGS:
        item_type = "newspaper"
    if item_type != "untyped":
      stats["typed"] += 1

    rows.append([
        item_id,
        title,
        year,
        year_inferred,
        item_type,
        lang,
        lang_inferred,
        authors,
        thumb,
        slug,
        alt_title,
        year_end,
        page_count,
        added,
        langs_extra,
        col_ids,
    ])

  rows.sort(key=lambda r: (r[2] is None, r[2] or 9999, r[0]))
  return rows, stats


def main() -> None:
  parser = argparse.ArgumentParser()
  parser.add_argument("--fetch-api", "--fetch-beta", dest="fetch_api", action="store_true", help="Fetch fresh from gpura.org/api/catalog/")
  parser.add_argument("--merge-existing", help="Existing catalog_data.js to preserve Omeka IDs & types")
  parser.add_argument("--output", required=True, help="Output catalog_data.js path")
  args = parser.parse_args()

  if not args.fetch_api:
    raise SystemExit("Pass --fetch-api to sync from https://gpura.org/api/catalog/")

  by_slug, by_thumb, by_title_year = load_existing_catalog(args.merge_existing or args.output)
  beta_items = fetch_beta_all_items()
  collections_meta, item_to_cols = fetch_beta_collections_map()
  ms_ids, per_ids = fetch_beta_format_sets()
  rows, stats = normalize_beta_items(
      beta_items,
      collections_meta,
      item_to_cols,
      ms_ids,
      per_ids,
      by_slug,
      by_thumb,
      by_title_year,
  )

  latest_added = max((r[13] for r in rows if r[13]), default="")
  payload = {
      "syncedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
      "latestAdded": latest_added,
      "totalCount": len(rows),
      "thumbMediumBase": "https://kerala-digital-archive.sgp1.digitaloceanspaces.com/medium/",
      "thumbLargeBase": "https://kerala-digital-archive.sgp1.digitaloceanspaces.com/large/",
      "itemUrlBase": "https://gpura.org/item/",
      "betaItemUrlBase": "https://gpura.org/items/",
      "betaApiBase": API_BASE,
      "collections": collections_meta,
      "columns": [
          "id", "title", "year", "yearInferred",
          "type", "lang", "langInferred", "authors", "thumb",
          "slug", "altTitle", "yearEnd", "pageCount", "added", "langsExtra", "colIds",
      ],
      "rows": rows,
  }

  os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
  with open(args.output, "w", encoding="utf-8") as f:
    f.write("// Auto-generated by scripts/sync_catalog.py — Granthappura (gpura.org) metadata index.\n")
    f.write("window.GPURA_CATALOG = ")
    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    f.write(";\n")

  size_mb = os.path.getsize(args.output) / (1024 * 1024)
  print(
      f"Wrote {len(rows)} enriched items to {args.output} ({size_mb:.2f} MB) | "
      f"stats={stats} | latestAdded={latest_added}"
  )


if __name__ == "__main__":
  main()
