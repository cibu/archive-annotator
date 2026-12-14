#!/usr/bin/env python3
"""Build static Pagefind full-text search shards for Archive Annotator.

Produces script-optimized, 20-page-chunked Pagefind bundles with exact 1-based
`<h6 id="p-N">` page anchors so the browser can perform instant serverless
full-text search across Granthappura Corpus (Malayalam/bilingual TEI) and
Internet Archive (English/multilingual OCR) without bloating the main catalog.

Design invariants (verified empirically on Pagefind v1.6.0):
  1. Two script-aware shards:
       - `indic`: Built with `--force-language unknown` (54 KB WASM, no English
         stemmer). Queried with `exactDiacritics: true` for Malayalam/Indic
         queries so dependent vowel signs (U+0D3E..U+0D4D) are never stripped.
       - `latin`: Built with `--force-language en` (English Snowball stemming).
         Queried with `exactDiacritics: false` so ASCII `Tiruvalla`/`Kottayam`
         automatically matches `Tiruvallā`/`Kōṭṭayam`.
  2. 20-page HTML chunks with `<h6 id="p-N">p. N</h6>` anchors:
       - Keeps peak `.pf_fragment` downloads ~25 KB (vs 325 KB for whole-book
         records) and keeps snippet extraction ~60x faster (~110ms vs ~6,900ms).
  3. Shared orthographic normalization (mirrored in `src/sources/pagefind_search.js`):
       - Legacy ZWJ chillus -> atomic chillus (`ൺൻർൽൾൿ`), `ൻ്റെ`/`ൻെറ` -> `ന്റെ`,
         dot-reph `◌ൎ` (U+0D4E) -> `ർ` (U+0D7C), strip stray ZWJ/ZWNJ,
         de-hyphenate wrapped Latin words across line breaks, and strip Cyrillic
         OCR hallucinations on South Asian scans.
  4. Incremental book cache (`--cache-dir`) + `--skip-if-unchanged`:
       - Weekly GitHub Actions rebuilds skip unchanged books in milliseconds and
         exit early when upstream manifests have not changed.

Usage:
  python3 scripts/build_pagefind_shards.py --scope pilot
  python3 scripts/build_pagefind_shards.py --scope pilot --skip-if-unchanged
  python3 scripts/build_pagefind_shards.py --scope full --out-dir /tmp/pf_full
"""

import argparse
import concurrent.futures
import gzip
import hashlib
import html
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

BUILDER_VERSION = "1.0.2"
PAGEFIND_VERSION = "1.6.0"
GPURA_CORPUS_INDEX = "https://beniza.github.io/gpura-corpus/specimen/index.json"
GPURA_CORPUS_BASE = "https://beniza.github.io/gpura-corpus/specimen/"
USER_AGENT = "ArchiveAnnotatorPagefindBuilder/1.0 (+https://cibu.github.io/archive-annotator/)"

# Unused Pagefind prebuilt UI assets removed from deployed shards to keep them lean.
UNUSED_UI_FILES = (
    "pagefind-ui.js",
    "pagefind-ui.css",
    "pagefind-modular-ui.js",
    "pagefind-modular-ui.css",
    "pagefind-component-ui.js",
    "pagefind-component-ui.css",
    "pagefind-highlight.js",
)

# High-signal Kerala history, epigraphy, manuals, grammars, dictionaries & travelogues
# for the Pilot 1 Latin/IA shard.
PILOT_IA_INCLUDE_PAT = re.compile(
    r"travancore archaeological|travancore\b|malabar\b|cochin\b|kerala\b|"
    r"permaul|perumal|zamorin|syrian christ|nagam aiya|padmanabha menon|"
    r"mateer|visscher|gundert|bailey.*malayalim|malayalim language|"
    r"malayalam.*grammar|malayalam.*dictionary|moplah|tippoo|"
    r"journey from madras.*malabar|letters from malabar|land of charity|"
    r"lingerings of light|missionary enterprise in the east|"
    r"report of the german mission|madras journal of literature|"
    r"east africa and malabar|church of malabar|coasts of.*malabar|"
    r"calicut|trivandrum|tellicherry|cannanore|quilon|kottayam",
    re.I,
)

# Exclude off-topic false matches (e.g., French engraver Charles-Nicolas Cochin,
# Cochin-China / Vietnam travelogues, and repetitive annual almanac series).
PILOT_IA_EXCLUDE_PAT = re.compile(
    r"cochin[\s-]*china|cochin,?\s*(?:charles|nicolas|m\.)|cochin fils|"
    r"veuve du malabar|herculan|ville de paris|voyage d'italie|"
    r"fastes d'ovide|publii virgilii|télémaque|originedesgrace|"
    r"travancore almanac|report on the administration of (?:travancore|cochin)|"
    r"teatro moderno|prediche ossiano|white elephant|in the far east|"
    r"jubilee tribute|results of (?:emancipation|slavery)|"
    r"medical treatment of malabar coolie|viaggio dalla costa|"
    r"liturgies of s\. mark|^നൂൽ\s*-",
    re.I,
)

# Redundant alternate scans of titles already represented by a cleaner primary copy in Pilot 1.
PILOT_IA_SKIP_IDS = {
    "bub_gb_HMFw5dFAEK8C",        # dup of lettersfrommala00vissgoog
    "pli.kerala.rare.3291",       # dup of landcharityades00mategoog
    "dli.csl.5468",               # dup of ajourneyfrommad00compgoog (Buchanan)
    "dli.ministry.26058",         # dup of Buchanan
    "in.ernet.dli.2015.31945",    # dup of Buchanan
    "in.ernet.dli.2015.31946",    # dup of Buchanan
    "in.ernet.dli.2015.31947",    # dup of Buchanan
    "in.ernet.dli.2015.62632",    # dup of Buchanan
    "dli.ernet.277056",           # dup of AdminReportTravancoreArchaeologicalDept1932
    "dli.ernet.277057",           # dup of AdminReportTravancoreArchaeologicalDept1932
    "in.ernet.dli.2015.277524",   # dup of AdminReportTravancoreArchaeologicalDept1934
    "in.ernet.dli.2015.277484",   # dup of AdminReportTravancoreArchaeologicalDept1937
}

# Legacy Malayalam ZWJ chillu sequences -> Unicode 5.1+ atomic chillus.
ZWJ_CHILLU_MAP = (
    ("\u0d23\u0d4d\u200d", "\u0d7a"),  # ണ്‍ -> ൺ
    ("\u0d28\u0d4d\u200d", "\u0d7b"),  # ന് -> ൻ
    ("\u0d30\u0d4d\u200d", "\u0d7c"),  # ര്‍ -> ർ
    ("\u0d32\u0d4d\u200d", "\u0d7d"),  # ല് -> ൽ
    ("\u0d33\u0d4d\u200d", "\u0d7e"),  # ള്‍ -> ൾ
    ("\u0d15\u0d4d\u200d", "\u0d7f"),  # ക് -> ൿ
)


def fetch_bytes(url: str, timeout: int = 45, retries: int = 3) -> bytes:
    """Fetches a URL with polite retries, backoff, and a bounded total read deadline."""
    last_err = None
    max_total_s = max(timeout * 2, 90)
    for attempt in range(retries):
        try:
            started = time.monotonic()
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                chunks = []
                while True:
                    chunk = resp.read(262144)
                    if not chunk:
                        break
                    chunks.append(chunk)
                    if time.monotonic() - started > max_total_s:
                        raise TimeoutError(f"Timed out after {max_total_s}s reading {url}")
                return b"".join(chunks)
        except (urllib.error.URLError, TimeoutError, OSError) as err:
            last_err = err
            if isinstance(err, urllib.error.HTTPError) and err.code in (400, 403, 404, 410):
                raise
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
    raise last_err


def fetch_json(url: str, timeout: int = 30):
    return json.loads(fetch_bytes(url, timeout=timeout))


def clean_text_for_index(text: str) -> str:
    """Normalizes OCR text for consistent Pagefind indexing (mirrored in JS client).

    Example:
      clean_text_for_index('inscrip-\\ntion നിൻ്റെ മാൎജെരി റൈസ്\\u200c')
      -> 'inscription നിന്റെ മാർജെരി റൈസ്'
    """
    if not text:
        return ""
    s = str(text)
    # 1. De-hyphenate wrapped Latin words across OCR line breaks
    s = re.sub(r"([A-Za-z\u00C0-\u024F\u1E00-\u1EFF])-\s*\n\s*([A-Za-z\u00C0-\u024F\u1E00-\u1EFF])", r"\1\2", s)
    # 2. Malayalam legacy ZWJ chillus -> atomic chillus
    for seq, ch in ZWJ_CHILLU_MAP:
        if seq in s:
            s = s.replace(seq, ch)
    # 3. Malayalam /nṯa/ orthographic variants (ൻ്റെ, ൻെറ -> ന്റെ)
    if "\u0d7b" in s:
        s = s.replace("\u0d7b\u0d4d\u0d31\u0d46", "\u0d28\u0d4d\u0d31\u0d46")
        s = s.replace("\u0d7b\u0d46\u0d31", "\u0d28\u0d4d\u0d31\u0d46")
    # 4. Dot-reph ◌ൎ (U+0D4E) -> atomic chillu ർ (U+0D7C)
    if "\u0d4e" in s:
        s = s.replace("\u0d4e", "\u0d7c")
    # 5. Remove invisible joiner format characters that split or mismatch tokens
    if "\u200c" in s or "\u200d" in s:
        s = s.replace("\u200c", "").replace("\u200d", "")
    # 6. Drop Cyrillic OCR hallucinations (never a corpus language in South Asian scans)
    if re.search(r"[\u0400-\u04ff]", s):
        s = re.sub(r"\S*[\u0400-\u04ff]\S*", " ", s)
    # 7. Collapse whitespace cleanly
    return re.sub(r"\s+", " ", s).strip()


def load_gpura_slug_to_id(repo_root: str) -> dict:
    """Loads `slug -> canonical numeric string id` from `catalog_data.js`."""
    cat_path = os.path.join(repo_root, "catalog_data.js")
    if not os.path.exists(cat_path):
        return {}
    raw = open(cat_path, encoding="utf-8").read()
    obj = json.loads(raw[raw.index("{") :].rstrip().rstrip(";"))
    cols = obj.get("columns") or []
    try:
        id_i = cols.index("id")
        slug_i = cols.index("slug")
    except ValueError:
        return {}
    out = {}
    for row in obj.get("rows") or []:
        if len(row) > max(id_i, slug_i) and row[slug_i]:
            out[str(row[slug_i])] = str(row[id_i])
    return out


# Raw pre-normalization Unicode patterns tracked in `data/ocr_chars.json` so
# searches for invisible format characters and Malayalam encoding variants work
# even though full-text search indexes strip or fold them.
OCR_CHAR_PATTERNS = (
    ("zwnj", re.compile(r"\u200c")),
    ("zwj", re.compile(r"\u200d")),
    ("legacyChillu", re.compile(r"[\u0d23\u0d28\u0d30\u0d32\u0d33\u0d15]\u0d4d\u200d")),
    ("dotReph", re.compile(r"\u0d4e")),
    ("ntaChillu", re.compile(r"\u0d7b\u0d4d\u0d31")),
    ("ntaNa", re.compile(r"\u0d28\u0d4d\u0d31")),
    ("nteVisual", re.compile(r"\u0d7b\u0d46\u0d31")),
)


def record_page_char_hits(pno: int, raw_text: str, char_hits: dict) -> None:
    """Records total count and matching 1-based page numbers before text normalization."""
    if not raw_text:
        return
    for key, pat in OCR_CHAR_PATTERNS:
        cnt = len(pat.findall(raw_text))
        if cnt > 0:
            bucket = char_hits.get(key)
            if bucket is None:
                char_hits[key] = [cnt, pno]
            else:
                bucket[0] += cnt
                if bucket[-1] != pno:
                    bucket.append(pno)


def write_ocr_chars_index(out_path: str, gp_books: list, ia_books: list, scope: str) -> dict:
    """Writes compact `data/ocr_chars.json` sidecar mapping pattern key -> bookId -> [count, ...pages]."""
    patterns = {key: {} for key, _ in OCR_CHAR_PATTERNS}
    indic_count = 0
    latin_count = 0
    for is_gp, bk in [(True, b) for b in gp_books] + [(False, b) for b in ia_books]:
        if bk.get("type") == "manuscript" and bk.get("source") == "ia":
            continue
        if is_gp:
            indic_count += 1
        else:
            latin_count += 1
        bid = str(bk.get("id") or "")
        hits = bk.get("charHits") or {}
        if not bid or not hits:
            continue
        for key, bucket in hits.items():
            if key in patterns and isinstance(bucket, list) and len(bucket) >= 2 and bucket[0] > 0:
                patterns[key][bid] = bucket
    payload = {
        "version": 1,
        "scope": scope,
        "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "indexedBooks": indic_count + latin_count,
        "indicBooks": indic_count,
        "latinBooks": latin_count,
        "patterns": patterns,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    return payload


def parse_gpura_tei_pages(tei_xml: str, char_hits: dict = None) -> list:
    """Mirrors `query_parser.js:parseOcrTeiPages` for Gpura Corpus TEI XML."""
    m = re.search(r"<body\b[^>]*>([\s\S]*?)</body>", tei_xml, re.I)
    body = m.group(1) if m else tei_xml
    body = re.sub(r"<note\b[^>]*type=[\"'](?:unplaced|holding)[\"'][^>]*>[\s\S]*?</note>", "", body, flags=re.I)
    body = re.sub(r"<figDesc\b[^>]*>[\s\S]*?</figDesc>", "", body, flags=re.I)
    body = re.sub(r"<reg\b[^>]*>[\s\S]*?</reg>", "", body, flags=re.I)

    parts = re.split(r"<pb\b([^>]*)/>", body, flags=re.I)
    pages = []
    for i in range(1, len(parts), 2):
        attrs = parts[i]
        chunk = parts[i + 1] if i + 1 < len(parts) else ""
        cm = re.search(r'facs=["\']#?p?0*(\d+)', attrs) or re.search(r'n=["\']0*(\d+)', attrs)
        pno = int(cm.group(1)) if cm else (len(pages) + 1)
        chunk = re.sub(r"<lb\b[^>]*break=[\"']no[\"'][^>]*/>", "", chunk, flags=re.I)
        chunk = re.sub(r"<lb\b[^>]*/>", "\n", chunk, flags=re.I)
        chunk = re.sub(r"</(?:p|ab|head|l|div)>", "\n", chunk, flags=re.I)
        chunk = re.sub(r"<[^>]+>", " ", chunk)
        chunk = html.unescape(chunk)
        if char_hits is not None:
            record_page_char_hits(pno, chunk, char_hits)
        cleaned = clean_text_for_index(chunk)
        if cleaned:
            pages.append({"page": pno, "text": cleaned})
    return pages


def parse_djvu_xml_pages(xml_bytes: bytes, char_hits: dict = None) -> list:
    """Extracts 1-based page text from an Internet Archive `_djvu.xml` file."""
    text_str = xml_bytes.decode("utf-8", "replace")
    objs = re.findall(r"<OBJECT\b[^>]*>([\s\S]*?)</OBJECT>", text_str)
    pages = []
    for idx, obj in enumerate(objs, 1):
        lines = []
        for lm in re.finditer(r"<LINE\b[^>]*>([\s\S]*?)</LINE>", obj):
            words = re.findall(r"<WORD\b[^>]*>([^<]*)</WORD>", lm.group(1))
            if words:
                lines.append(html.unescape(" ".join(words)))
        if lines:
            raw_page = "\n".join(lines)
            if char_hits is not None:
                record_page_char_hits(idx, raw_page, char_hits)
            cleaned = clean_text_for_index(raw_page)
            if cleaned:
                pages.append({"page": idx, "text": cleaned})
    return pages


def fetch_gpura_book(entry: dict, slug_to_id: dict, cache_dir: str) -> dict:
    """Fetches (or loads from incremental cache) a single Granthappura Corpus book."""
    corpus_slug = str(entry.get("item") or "").strip()
    fp = f"gp:{corpus_slug}:{entry.get('pages', 0)}:{entry.get('lines', 0)}:{BUILDER_VERSION}"
    cache_path = os.path.join(cache_dir, "books", f"gp_{re.sub(r'[^a-zA-Z0-9._-]', '_', corpus_slug)}.json")

    if os.path.exists(cache_path):
        cached = json.load(open(cache_path, encoding="utf-8"))
        if cached.get("fingerprint") == fp:
            # Refresh canonical id in case catalog_data.js updated
            slug = cached.get("slug") or corpus_slug
            if slug in slug_to_id:
                cached["id"] = slug_to_id[slug]
            return cached

    bk = fetch_json(f"{GPURA_CORPUS_BASE}{urllib.parse.quote(corpus_slug)}/book.json")
    # Resolve gpura.org item slug from book.json -> gpura_item or image_base -> fallback to corpus_slug
    gpura_slug = ""
    gpura_item_url = str(bk.get("gpura_item") or "")
    m_item = re.search(r"/items?/([^/?#]+)", gpura_item_url)
    if m_item:
        gpura_slug = urllib.parse.unquote(m_item.group(1))
    if not gpura_slug or gpura_slug not in slug_to_id:
        m_img = re.search(r"/iiif/\d+/([^/]+?)__$", str(entry.get("image_base") or ""))
        if m_img:
            cand = urllib.parse.unquote(m_img.group(1))
            if cand in slug_to_id:
                gpura_slug = cand
    if not gpura_slug:
        gpura_slug = corpus_slug

    canonical_id = slug_to_id.get(gpura_slug) or slug_to_id.get(corpus_slug) or f"gpura:{gpura_slug}"
    tei_name = str(bk.get("tei") or "tei-source.txt").strip()
    tei_raw = fetch_bytes(
        f"{GPURA_CORPUS_BASE}{urllib.parse.quote(corpus_slug)}/{urllib.parse.quote(tei_name)}"
    ).decode("utf-8", "replace")
    char_hits = {}
    pages = parse_gpura_tei_pages(tei_raw, char_hits)

    rec = {
        "fingerprint": fp,
        "id": canonical_id,
        "slug": gpura_slug,
        "corpusSlug": corpus_slug,
        "source": "gpura",
        "title": str(entry.get("title") or bk.get("title") or entry.get("title_en") or corpus_slug),
        "year": str(entry.get("date") or "")[:4],
        "lang": str(entry.get("language_group") or "ml"),
        "ocrFormat": "tei",
        "pages": pages,
        "charHits": char_hits,
    }
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    json.dump(rec, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False)
    return rec


def fetch_ia_book(item: dict, cache_dir: str) -> dict:
    """Fetches (or loads from incremental cache) a single Internet Archive book."""
    ia_id = str(item["sourceId"])
    fp = f"ia:{ia_id}:{item.get('pageCount', '')}:{BUILDER_VERSION}"
    cache_path = os.path.join(cache_dir, "books", f"ia_{re.sub(r'[^a-zA-Z0-9._-]', '_', ia_id)}.json")

    if os.path.exists(cache_path):
        cached = json.load(open(cache_path, encoding="utf-8"))
        if cached.get("fingerprint") == fp:
            return cached

    meta = fetch_json(f"https://archive.org/metadata/{urllib.parse.quote(ia_id)}")
    files = meta.get("files") or []
    hocr_txt = next((f["name"] for f in files if str(f.get("name", "")).endswith("_hocr_searchtext.txt.gz")), None)
    hocr_idx = next((f["name"] for f in files if str(f.get("name", "")).endswith("_hocr_pageindex.json.gz")), None)
    djvu_xml = next((f["name"] for f in files if str(f.get("name", "")).endswith("_djvu.xml")), None)
    djvu_txt = next((f["name"] for f in files if str(f.get("name", "")).endswith("_djvu.txt")), None)

    pages = []
    char_hits = {}
    ocr_fmt = "none"
    if hocr_txt and hocr_idx:
        raw_txt = gzip.decompress(
            fetch_bytes(f"https://archive.org/download/{urllib.parse.quote(ia_id)}/{urllib.parse.quote(hocr_txt)}")
        ).decode("utf-8", "replace")
        pidx = json.loads(
            gzip.decompress(
                fetch_bytes(f"https://archive.org/download/{urllib.parse.quote(ia_id)}/{urllib.parse.quote(hocr_idx)}")
            )
        )
        # IA _hocr_pageindex.json.gz emits Python Unicode codepoint offsets.
        for i, entry in enumerate(pidx, 1):
            if isinstance(entry, list) and len(entry) >= 2:
                s, e = int(entry[0]), int(entry[1])
                if e > s:
                    raw_slice = raw_txt[s:e]
                    record_page_char_hits(i, raw_slice, char_hits)
                    cleaned = clean_text_for_index(raw_slice)
                    if cleaned:
                        pages.append({"page": i, "text": cleaned})
        ocr_fmt = "hocr_searchtext"
    elif djvu_xml:
        xml_bytes = fetch_bytes(
            f"https://archive.org/download/{urllib.parse.quote(ia_id)}/{urllib.parse.quote(djvu_xml)}",
            timeout=90,
        )
        pages = parse_djvu_xml_pages(xml_bytes, char_hits)
        ocr_fmt = "djvu_xml"
    elif djvu_txt:
        raw_txt = fetch_bytes(
            f"https://archive.org/download/{urllib.parse.quote(ia_id)}/{urllib.parse.quote(djvu_txt)}",
            timeout=60,
        ).decode("utf-8", "replace")
        parts = raw_txt.split("\f")
        for i, part in enumerate(parts, 1):
            record_page_char_hits(i, part, char_hits)
            cleaned = clean_text_for_index(part)
            if cleaned:
                pages.append({"page": i, "text": cleaned})
        ocr_fmt = "djvu_txt"

    rec = {
        "fingerprint": fp,
        "id": f"ia:{ia_id}",
        "slug": ia_id,
        "source": "ia",
        "type": str(item.get("type") or "book"),
        "title": str(item.get("title") or ia_id),
        "year": str(item.get("year") or "")[:4],
        "lang": str(item.get("lang") or "en"),
        "ocrFormat": ocr_fmt,
        "pages": pages,
        "charHits": char_hits,
    }
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    json.dump(rec, open(cache_path, "w", encoding="utf-8"), ensure_ascii=False)
    return rec


def select_ia_books(ext_items: list, scope: str) -> list:
    """Selects Internet Archive books for `pilot` (~80 core Kerala works) or `full`."""
    ia_items = [x for x in ext_items if x.get("source") == "ia"]
    if scope == "full":
        return [
            x
            for x in ia_items
            if not (x["sourceId"].startswith("dli.mal.") or (set(x.get("langs") or [x.get("lang")]) == {"ml"}))
        ]

    # Pilot 1: all Travancore Archaeological Series + canonical Kerala English works (deduplicated)
    selected = []
    seen_sig = {}
    for x in sorted(
        ia_items,
        key=lambda it: (
            0 if re.search(r"travancore archaeological", it.get("title", ""), re.I) else 1,
            0 if it.get("pageCount") else 1,
            it.get("year") or 9999,
            it["sourceId"],
        ),
    ):
        sid = x["sourceId"]
        if sid in PILOT_IA_SKIP_IDS:
            continue
        lang = str(x.get("lang") or "").lower()
        langs = set(x.get("langs") or ([lang] if lang else []))
        if langs == {"ml"} or sid.startswith("dli.mal."):
            continue
        title = str(x.get("title") or "")
        hay = f"{title} {x.get('altTitle') or ''} {' '.join(x.get('authors') or [])}"
        if PILOT_IA_EXCLUDE_PAT.search(hay):
            continue
        is_tas = bool(re.search(r"travancore archaeological", title, re.I))
        if not is_tas:
            if lang not in ("en", ""):
                continue
            if not PILOT_IA_INCLUDE_PAT.search(hay):
                continue
            # Deduplicate multi-copy editions of the exact same non-TAS book
            norm = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()
            norm = re.sub(r"\b(vol|volume|part|pt|copy|ed|edition|the|a|an|of|in)\b", "", norm)
            norm = re.sub(r"\s+", " ", norm).strip()[:42]
            # Keep distinct multi-volume sets (e.g. Vol 1 vs Vol 2)
            vol_m = re.search(r"\b(?:vol(?:ume)?\.?\s*([0-9ivx]+))", title, re.I)
            vol_key = vol_m.group(1).lower() if vol_m else ""
            sig = (norm, vol_key)
            if sig in seen_sig:
                continue
            seen_sig[sig] = sid
        selected.append(x)
    return selected


def ensure_pagefind_binary(explicit_bin: str, cache_dir: str) -> str:
    """Returns path to `pagefind_extended`, downloading the official release binary if needed."""
    if explicit_bin:
        return explicit_bin
    for name in ("pagefind_extended", "pagefind"):
        found = shutil.which(name)
        if found:
            return found

    bin_dir = os.path.join(cache_dir, "bin")
    bin_path = os.path.join(bin_dir, "pagefind_extended")
    if os.path.exists(bin_path) and os.access(bin_path, os.X_OK):
        return bin_path

    sys_name = platform.system().lower()
    mach = platform.machine().lower()
    if sys_name == "linux" and mach in ("x86_64", "amd64"):
        target = "x86_64-unknown-linux-musl"
    elif sys_name == "linux" and mach in ("aarch64", "arm64"):
        target = "aarch64-unknown-linux-musl"
    elif sys_name == "darwin" and mach in ("arm64", "aarch64"):
        target = "aarch64-apple-darwin"
    elif sys_name == "darwin":
        target = "x86_64-apple-darwin"
    else:
        raise RuntimeError(f"Unsupported platform for auto-download: {sys_name}/{mach}; pass --pagefind-bin")

    url = (
        f"https://github.com/Pagefind/pagefind/releases/download/"
        f"v{PAGEFIND_VERSION}/pagefind_extended-v{PAGEFIND_VERSION}-{target}.tar.gz"
    )
    print(f"Downloading Pagefind extended v{PAGEFIND_VERSION} ({target})...", flush=True)
    os.makedirs(bin_dir, exist_ok=True)
    tgz_bytes = fetch_bytes(url, timeout=90)
    tmp_tgz = os.path.join(bin_dir, "pagefind.tar.gz")
    with open(tmp_tgz, "wb") as f:
        f.write(tgz_bytes)
    with tarfile.open(tmp_tgz, "r:gz") as tf:
        try:
            tf.extractall(bin_dir, filter="data")
        except TypeError:
            tf.extractall(bin_dir)
    os.remove(tmp_tgz)
    os.chmod(bin_path, 0o755)
    return bin_path


def build_shard(
    pf_bin: str,
    shard_id: str,
    books: list,
    out_shard_dir: str,
    force_lang: str,
    chunk_pages: int,
    max_fragments: int,
) -> dict:
    """Generates chunked HTML files for `books` and runs `pagefind_extended` into `out_shard_dir`."""
    shutil.rmtree(out_shard_dir, ignore_errors=True)
    os.makedirs(out_shard_dir, exist_ok=True)

    total_pages = 0
    total_chunks = 0
    raw_bytes = 0
    book_ids = []

    with tempfile.TemporaryDirectory(prefix=f"pf_site_{shard_id}_") as site_dir:
        for bk in books:
            pages = bk.get("pages") or []
            if not pages:
                continue
            book_ids.append(bk["id"])
            safe_id = re.sub(r"[^a-zA-Z0-9._-]", "_", bk["id"])
            meta_id = html.escape(str(bk["id"]), True)
            meta_slug = html.escape(str(bk.get("slug") or ""), True)
            meta_src = html.escape(str(bk.get("source") or ""), True)
            title_esc = html.escape(str(bk.get("title") or bk["id"]))

            for start in range(0, len(pages), chunk_pages):
                ch = pages[start : start + chunk_pages]
                p_start = ch[0]["page"]
                p_end = ch[-1]["page"]
                secs = []
                for p in ch:
                    txt = p["text"]
                    raw_bytes += len(txt.encode("utf-8"))
                    total_pages += 1
                    secs.append(f'<section><h6 id="p-{p["page"]}">p. {p["page"]}</h6><p>{html.escape(txt)}</p></section>')
                doc = (
                    f'<!doctype html><html lang="{force_lang}"><head><meta charset="utf-8">'
                    f"<title>{title_esc}</title></head><body>"
                    f'<article data-pagefind-body data-pagefind-meta="id:{meta_id}">'
                    f'<span data-pagefind-meta="slug:{meta_slug}"></span>'
                    f'<span data-pagefind-meta="source:{meta_src}"></span>'
                    f'<span data-pagefind-meta="pages:{p_start}-{p_end}"></span>'
                    f"{''.join(secs)}</article></body></html>"
                )
                fname = f"{safe_id}__p{p_start}.html"
                with open(os.path.join(site_dir, fname), "w", encoding="utf-8") as f:
                    f.write(doc)
                total_chunks += 1

        cmd = [
            pf_bin,
            "--site",
            site_dir,
            "--output-path",
            out_shard_dir,
            "--force-language",
            force_lang,
            "--max-fragments",
            str(max_fragments),
            "--quiet",
        ]
        t0 = time.time()
        res = subprocess.run(cmd, capture_output=True, text=True)
        build_sec = round(time.time() - t0, 2)
        if res.returncode != 0:
            raise RuntimeError(f"Pagefind failed on shard {shard_id}: {res.stderr}")

    # Strip unused prebuilt UI assets (client uses pagefind.js headless API directly)
    for unused in UNUSED_UI_FILES:
        up = os.path.join(out_shard_dir, unused)
        if os.path.exists(up):
            os.remove(up)

    size_bytes = 0
    file_count = 0
    for root_d, _, files in os.walk(out_shard_dir):
        for fn in files:
            size_bytes += os.path.getsize(os.path.join(root_d, fn))
            file_count += 1

    return {
        "id": shard_id,
        "path": shard_id,
        "forceLanguage": force_lang,
        "defaultExactDiacritics": shard_id == "indic",
        "books": len(book_ids),
        "pages": total_pages,
        "chunks": total_chunks,
        "rawTextBytes": raw_bytes,
        "sizeBytes": size_bytes,
        "fileCount": file_count,
        "buildSec": build_sec,
        "bookIds": sorted(set(book_ids)),
    }


def main():
    parser = argparse.ArgumentParser(description="Build Archive Annotator static Pagefind shards.")
    parser.add_argument("--repo-root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    parser.add_argument("--out-dir", default="")
    parser.add_argument("--cache-dir", default="/tmp/archive_annotator_pf_cache")
    parser.add_argument("--scope", choices=("pilot", "full"), default="pilot")
    parser.add_argument("--chunk-pages", type=int, default=20)
    parser.add_argument("--max-fragments", type=int, default=200)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--pagefind-bin", default="")
    parser.add_argument("--skip-if-unchanged", action="store_true")
    parser.add_argument("--chars-only", action="store_true", help="Only build data/ocr_chars.json without rebuilding Pagefind shards")
    parser.add_argument("--chars-out", default="", help="Output path for ocr_chars.json (default: <repo>/data/ocr_chars.json)")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    out_dir = args.out_dir or os.path.join(args.repo_root, "data", "pagefind")
    ext_path = os.path.join(args.repo_root, "data", "external_catalog.json")
    ext_items = json.load(open(ext_path, encoding="utf-8")).get("items") or []
    slug_to_id = load_gpura_slug_to_id(args.repo_root)

    print("Fetching Granthappura Corpus manifest...", flush=True)
    gp_index = fetch_json(GPURA_CORPUS_INDEX)
    ia_selected = select_ia_books(ext_items, args.scope)

    # Deterministic input fingerprint for --skip-if-unchanged
    fp_payload = {
        "builder": BUILDER_VERSION,
        "pagefind": PAGEFIND_VERSION,
        "scope": args.scope,
        "chunkPages": args.chunk_pages,
        "maxFragments": args.max_fragments,
        "gpura": sorted((str(x.get("item")), int(x.get("pages") or 0), int(x.get("lines") or 0)) for x in gp_index),
        "ia": sorted((str(x["sourceId"]), str(x.get("pageCount") or "")) for x in ia_selected),
    }
    input_hash = hashlib.sha256(json.dumps(fp_payload, sort_keys=True).encode("utf-8")).hexdigest()[:16]

    print(
        f"Scope={args.scope} | Granthappura Corpus={len(gp_index)} books | "
        f"Internet Archive={len(ia_selected)} books | fingerprint={input_hash}",
        flush=True,
    )

    if args.dry_run:
        for i, x in enumerate(ia_selected, 1):
            print(f"  IA {i:3d}. {x['sourceId']:45s} | {str(x.get('year')):4s} | {x.get('title','')[:65]}")
        return

    chars_out = args.chars_out or os.path.join(args.repo_root, "data", "ocr_chars.json")
    manifest_path = os.path.join(out_dir, "manifest.json")
    if not args.chars_only and args.skip_if_unchanged and os.path.exists(manifest_path):
        prev = json.load(open(manifest_path, encoding="utf-8"))
        if prev.get("inputHash") == input_hash and os.path.exists(chars_out):
            print(f"Index already up to date (fingerprint {input_hash}); skipping rebuild.")
            return

    pf_bin = "" if args.chars_only else ensure_pagefind_binary(args.pagefind_bin, args.cache_dir)

    # Fetch Granthappura Corpus books (parallel + cached)
    t0 = time.time()
    gp_books = []
    gp_errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(fetch_gpura_book, entry, slug_to_id, args.cache_dir): entry.get("item") for entry in gp_index}
        for fut in concurrent.futures.as_completed(futs):
            slug = futs[fut]
            try:
                bk = fut.result()
                if bk.get("pages"):
                    gp_books.append(bk)
            except Exception as err:
                gp_errors.append((slug, str(err)))
    print(f"Loaded {len(gp_books)}/{len(gp_index)} Gpura Corpus books in {time.time() - t0:.1f}s ({len(gp_errors)} errors)", flush=True)

    # Fetch Internet Archive books (parallel + cached)
    t1 = time.time()
    ia_books = []
    ia_errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(fetch_ia_book, it, args.cache_dir): it["sourceId"] for it in ia_selected}
        done_n = 0
        for fut in concurrent.futures.as_completed(futs):
            sid = futs[fut]
            done_n += 1
            try:
                bk = fut.result()
                if bk.get("pages"):
                    ia_books.append(bk)
            except Exception as err:
                ia_errors.append((sid, str(err)))
            if done_n % 15 == 0 or done_n == len(ia_selected):
                print(f"  IA progress: {done_n}/{len(ia_selected)} ({len(ia_books)} ok, {len(ia_errors)} errors)", flush=True)
    print(f"Loaded {len(ia_books)}/{len(ia_selected)} IA books in {time.time() - t1:.1f}s", flush=True)

    chars_payload = write_ocr_chars_index(chars_out, gp_books, ia_books, args.scope)
    chars_size = os.path.getsize(chars_out)
    counts_str = ", ".join(f"{k}={len(v)}" for k, v in chars_payload["patterns"].items())
    print(f"Wrote {chars_out} ({chars_size:,} bytes; {counts_str})", flush=True)
    if args.chars_only:
        return

    os.makedirs(out_dir, exist_ok=True)
    shards = []
    shards.append(
        build_shard(
            pf_bin=pf_bin,
            shard_id="indic",
            books=gp_books,
            out_shard_dir=os.path.join(out_dir, "indic"),
            force_lang="unknown",
            chunk_pages=args.chunk_pages,
            max_fragments=args.max_fragments,
        )
    )
    shards.append(
        build_shard(
            pf_bin=pf_bin,
            shard_id="latin",
            books=ia_books,
            out_shard_dir=os.path.join(out_dir, "latin"),
            force_lang="en",
            chunk_pages=args.chunk_pages,
            max_fragments=args.max_fragments,
        )
    )

    manifest = {
        "version": 1,
        "builderVersion": BUILDER_VERSION,
        "pagefindVersion": PAGEFIND_VERSION,
        "scope": args.scope,
        "inputHash": input_hash,
        "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "totalBooks": sum(s["books"] for s in shards),
        "totalPages": sum(s["pages"] for s in shards),
        "totalSizeBytes": sum(s["sizeBytes"] for s in shards),
        "shards": shards,
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print("\n=== Built Pagefind Shards Summary ===")
    for s in shards:
        print(
            f"  shard={s['id']:6s} | books={s['books']:3d} | pages={s['pages']:6,d} | "
            f"raw={s['rawTextBytes']/1048576:5.2f} MiB | index={s['sizeBytes']/1048576:5.2f} MiB | "
            f"files={s['fileCount']:3d} | build={s['buildSec']}s"
        )
    print(
        f"TOTAL: {manifest['totalBooks']} books, {manifest['totalPages']:,} pages, "
        f"{manifest['totalSizeBytes']/1048576:.2f} MiB -> {out_dir}"
    )
    if gp_errors or ia_errors:
        print(f"Skipped/errored: gpura={len(gp_errors)}, ia={len(ia_errors)}")
        for slug, msg in (gp_errors + ia_errors)[:10]:
            print(f"  ERR {slug}: {msg}")


if __name__ == "__main__":
    main()
