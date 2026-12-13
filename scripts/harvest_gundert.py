#!/usr/bin/env python3
"""Builds scripts/gundert_seeds.json for the Hermann Gundert / UB Tübingen collection.

What it gathers (all from open, CORS-independent catalog APIs; no Tübingen server
access is needed, so it works even while OpenDigi is restricted):

  1. K10plus union catalog (SRU `opac-de-627`): title records carrying UB
     Tübingen's local Gundert Portal marker (PICA 209B $a `gund`, index
     `pica.abl`) that link to OpenDigi. Yields the OpenDigi id (= shelfmark id,
     e.g. `CiXIV270`), DOI (`10.20345/digitue.N`), and URN
     (`urn:nbn:de:bsz:21-dt-N`).
  2. Internet Archive mirrors of Gundert Portal items (uploaded from Tübingen's
     images or PDFs by Public Resource / Servants of Knowledge). The OpenDigi id
     comes from the item description, and the URN from the description or from
     Tübingen's own METS file stored inside the 2019 mirror items.
  3. DOIs for items missing from K10plus (mostly `Ma I` manuscripts) are derived
     from the URN (`21-dt-<N><check digit>` -> `digitue.<N>`) and kept only when
     the public doi.org resolver confirms they point at the same OpenDigi id.

Output (scripts/gundert_seeds.json):
  - `records`: new open, public-domain catalog records (IA mirrors that were not
    indexed yet), merged as seeds by sync_external.py.
  - `links`:   `"<source>:<sourceId>" -> OpenDigi id` for every catalog record
    (new or existing, on ia / commons / ws / tueb / gpura) that is a copy of a
    Gundert Portal item. Drives shelfmark-based copy linking.
  - `tuebingen`: `OpenDigi id -> {doi, urn}` registry.

Usage:
  python3 scripts/harvest_gundert.py            # full harvest (network)
  python3 scripts/harvest_gundert.py --dry-run  # print the summary only
"""

from concurrent.futures import ThreadPoolExecutor
import datetime
import difflib
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sync_external as se  # pylint: disable=wrong-import-position

OUT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gundert_seeds.json")
GUNDERT_COLLECTION_ID = "63"  # Granthappura "Gundert Legacy Project" collection.

K10_BASE = "https://sru.k10plus.de/opac-de-627?version=1.1&operation=searchRetrieve&recordSchema=picaxml"
K10_NS = {"p": "info:srw/schema/5/picaXML-v1.0", "zs": "http://www.loc.gov/zing/srw/"}
K10_GUNDERT_CQL = "pica.abl=gund and pica.urk=opendigi"

OPENDIGI_RE = re.compile(r"opendigi/([A-Za-z0-9][A-Za-z0-9_\-.]*)")
BOOK_ID_RE = re.compile(r"Book ID:\s*([A-Za-z0-9][A-Za-z0-9_\-.]*)")
URN_RE = re.compile(r"urn:nbn:de:bsz:21-dt-(\d+)")
# Tübingen shelfmark classes seen in the Gundert Portal (Ma I manuscripts, Ci/Ga/Gk
# print classes, and accession-style ids such as 56E279 or 33A11412).
SHELF_CLASS_RE = re.compile(
    r"^(?:\d{1,2}[A-Z]\d|\d{1,2}_\d|MaI\d|Ci[IVXL]+\d|Ga[IVXL]+\d|Gk[IVXL]+\d|Gd\d|Gi\d|"
    r"LXVI\d|LI\d|Eph_|RTa\d|Md\d|Fm\d|nsp\d)"
)
HERMANN_GUNDERT_RE = re.compile(
    r"(?:\bgundert,\s*h(?:\.|ermann)?\b|\bhermann\s+gundert\b(?!\s+harris)|\bh\.\s*gundert\b|ഗുണ്ടർട്ട്|ഗുണ്ടർത്ത്)",
    re.I,
)
EMBEDDED_YEAR_RE = re.compile(r"(?:^|[-_])(1[5-9]\d{2})(?=[-_]|$)")

IA_FIELDS = [
    "identifier", "title", "date", "creator", "language", "imagecount", "collection",
    "subject", "description", "format", "ocr", "ocr_parameters", "ocr_detected_script",
    "ocr_detected_lang", "licenseurl", "rights", "contributor", "source", "ppi",
    "access-restricted-item",
]
IA_QUERIES = {
    "contributor": 'contributor:("Universitätsbibliothek Tübingen" OR "University Library Tübingen" OR "Tübingen University Library") AND mediatype:texts',
    "description": '(description:(opendigi) OR description:("idb.ub.uni-tuebingen.de") OR description:("Gundert Portal") OR description:("Hermann Gundert collection")) AND mediatype:texts',
    "subject": '(subject:("Hermann Gundert") OR subject:("Gundert Legacy") OR subject:(Gundert)) AND mediatype:texts',
    "creator": "(creator:(Gundert) OR title:(Gundert)) AND mediatype:texts",
    "id-mal": "identifier:dli.mal.* AND mediatype:texts",
    "id-MaI": "identifier:dli.MaI* AND mediatype:texts",
    "id-Ci": "identifier:dli.Ci* AND mediatype:texts",
    "id-Ga": "identifier:dli.Ga* AND mediatype:texts",
    "id-Gk": "identifier:dli.Gk* AND mediatype:texts",
    "id-Gd-Gi": "(identifier:dli.Gd* OR identifier:dli.Gi*) AND mediatype:texts",
    "id-digit": "(identifier:dli.1* OR identifier:dli.2* OR identifier:dli.3* OR identifier:dli.4* OR identifier:dli.5* OR identifier:dli.6* OR identifier:dli.7* OR identifier:dli.8* OR identifier:dli.9*) AND mediatype:texts",
}
# Lending-only or deliberately excluded IA collections. `kerala-archives` is the IA
# home of the same scans already indexed from gpura.org, so it is skipped to avoid
# listing every Granthappura item twice.
IA_BLOCKED_COLLECTIONS = {"inlibrary", "printdisabled", "kerala-archives"}
# Open IA items that mention Gundert but are out of scope for this catalog
# (unrelated namesakes, or Gundert-edited works about West Africa).
IA_OUT_OF_SCOPE_RE = re.compile(r"^(?:arxiv-|pubmed-|gov\.uscourts\.)|ashant|harris,\s*hermann\s+gundert", re.I)


def http_get(url: str, timeout: int = 45, attempts: int = 4) -> bytes:
  last: Exception | None = None
  for attempt in range(attempts):
    try:
      req = urllib.request.Request(url, headers={"User-Agent": se.UA})
      with urllib.request.urlopen(req, timeout=timeout, context=se.CTX) as resp:
        return resp.read()
    except urllib.error.HTTPError as exc:
      if exc.code in (403, 404):
        raise
      last = exc
    except Exception as exc:  # pylint: disable=broad-except
      last = exc
    time.sleep(1.5 + attempt * 2)
  raise RuntimeError(f"GET failed after {attempts} attempts: {url}: {last}")


def as_text(v) -> str:
  if isinstance(v, list):
    return " ".join(str(x) for x in v)
  return str(v or "")


# ----------------------------------------------------------------------------
# 1. K10plus Gundert Portal registry
# ----------------------------------------------------------------------------


def _pica_subfields(df) -> list[tuple[str, str]]:
  return [(sf.get("code"), sf.text or "") for sf in df.findall("p:subfield", K10_NS)]


def _pica_first(dfs, code: str) -> str:
  for df in dfs:
    for c, v in _pica_subfields(df):
      if c == code and v:
        return v
  return ""


def parse_k10_record(rec) -> dict | None:
  """Extracts the OpenDigi id, DOI, URN, and core bibliographic fields from a PICA record."""
  fields: dict[str, list] = {}
  for df in rec.findall("p:datafield", K10_NS):
    fields.setdefault(df.get("tag"), []).append(df)
  tid = ""
  for df in fields.get("017C", []) + fields.get("017F", []):
    for c, v in _pica_subfields(df):
      m = OPENDIGI_RE.search(v) if c == "u" else None
      if m:
        tid = m.group(1).rstrip(".")
        break
    if tid:
      break
  if not tid:
    return None
  year_df = fields.get("011@", [])
  orig_year = ""
  for df in fields.get("039I", []) + fields.get("039D", []):
    sd = dict(_pica_subfields(df))
    if sd.get("f"):
      orig_year = sd["f"]
      break
  journal_year = ""
  for df in fields.get("031A", []):
    journal_year = dict(_pica_subfields(df)).get("j", "") or journal_year
  title = re.sub(r"\s+", " ", _pica_first(fields.get("021A", []), "a").replace("@", "")).strip()
  return {
      "tid": tid,
      "doi": _pica_first(fields.get("004V", []), "0"),
      "urn": _pica_first(fields.get("004U", []), "0"),
      "title": title,
      "langs": [v for df in fields.get("010@", []) for c, v in _pica_subfields(df) if c == "a"],
      # 011@ $r is the original (print) year of a digitized reproduction; $a is the
      # year of the online edition (usually 2018 or later).
      "yearOrig": _pica_first(year_df, "r") or orig_year or journal_year,
  }


def harvest_k10plus(cql: str) -> list[dict]:
  out: list[dict] = []
  start, total = 1, None
  while True:
    url = f"{K10_BASE}&maximumRecords=100&startRecord={start}&query=" + urllib.parse.quote(cql)
    root = ET.fromstring(http_get(url, timeout=60).decode("utf-8", "replace"))
    if total is None:
      n = root.find("zs:numberOfRecords", K10_NS)
      total = int(n.text) if n is not None and n.text else 0
    recs = root.findall(".//p:record", K10_NS)
    if not recs:
      break
    for r in recs:
      parsed = parse_k10_record(r)
      if parsed:
        out.append(parsed)
    start += len(recs)
    if start > total:
      break
    time.sleep(0.3)
  return out


def lookup_k10plus_ids(tids: list[str]) -> dict[str, dict]:
  """Looks up OpenDigi ids that lack the `gund` marker via the URL keyword index."""
  found: dict[str, dict] = {}

  def probe(tid: str):
    # The URL keyword index tokenizes on punctuation; plain ids such as
    # `CiXIV257` are single tokens. Ids with `-`/`_` are verified after fetch.
    token = re.split(r"[-_.]", tid)[0]
    try:
      recs = harvest_k10plus(f'pica.urk=opendigi and pica.urk="{token}"')
    except Exception:  # pylint: disable=broad-except
      return tid, None
    for r in recs:
      if r["tid"] == tid:
        return tid, r
    return tid, None

  with ThreadPoolExecutor(max_workers=6) as ex:
    for tid, rec in ex.map(probe, tids):
      if rec:
        found[tid] = rec
  return found


# ----------------------------------------------------------------------------
# 2. Internet Archive enumeration
# ----------------------------------------------------------------------------


def enumerate_internet_archive() -> dict[str, dict]:
  union: dict[str, dict] = {}
  for tag, q in IA_QUERIES.items():
    page, got = 1, 0
    while True:
      qs = urllib.parse.urlencode(
          {"q": q, "fl[]": IA_FIELDS, "rows": 500, "page": page, "sort[]": "identifier asc", "output": "json"},
          doseq=True,
      )
      res = json.loads(http_get(f"https://archive.org/advancedsearch.php?{qs}", timeout=50).decode("utf-8", "replace"))
      resp = res.get("response") or {}
      docs = resp.get("docs") or []
      total = int(resp.get("numFound") or 0)
      for d in docs:
        ident = str(d.get("identifier") or "")
        if ident:
          union.setdefault(ident, d)
      got += len(docs)
      if not docs or got >= total or page >= 20:
        break
      page += 1
    print(f"  [ia:{tag}] numFound={total} union={len(union)}", flush=True)
  return union


def ia_tuebingen_id(ident: str, doc: dict) -> str:
  """Returns the OpenDigi id an IA item mirrors, or '' when it is not a Tübingen mirror."""
  blob = as_text(doc.get("description")) + " " + as_text(doc.get("source"))
  m = OPENDIGI_RE.search(blob) or BOOK_ID_RE.search(blob)
  if m:
    return m.group(1).rstrip(".")
  m = re.match(r"^dli\.(?:mal\.)?(.+)$", ident)
  if m and SHELF_CLASS_RE.match(m.group(1)):
    return m.group(1)
  return ""


def ia_is_open(doc: dict) -> bool:
  cols = {str(c).lower() for c in (doc.get("collection") or [])} if isinstance(doc.get("collection"), list) else {str(doc.get("collection") or "").lower()}
  if cols & IA_BLOCKED_COLLECTIONS:
    return False
  return str(doc.get("access-restricted-item") or "").lower() != "true"


def ia_mentions_gundert(doc: dict) -> bool:
  blob = " ".join(as_text(doc.get(k)) for k in ("title", "creator", "subject", "description", "contributor")).lower()
  return "gundert" in blob or "ഗുണ്ടർ" in blob


def normalize_ia_lang(raw, title: str) -> tuple[str, list[str]]:
  vals = raw if isinstance(raw, list) else ([raw] if raw else [])
  split: list[str] = []
  for v in vals:
    toks = [t for t in re.split(r"[\s,;/|]+", str(v or "")) if t]
    split.extend(toks if all(t.lower() in se.LANG_MAP for t in toks) else [str(v)])
  return se.normalize_lang(split, title)


def fetch_ia_urn_from_mets(ident: str, tid: str) -> str:
  """Reads the URN from Tübingen's own METS file stored inside 2019 mirror items."""
  try:
    txt = http_get(
        f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(tid)}.mets",
        timeout=40,
        attempts=2,
    ).decode("utf-8", "replace")
  except Exception:  # pylint: disable=broad-except
    return ""
  m = URN_RE.search(txt)
  return m.group(0) if m else ""


def verify_derived_doi(tid: str, urn: str) -> str:
  """Derives `10.20345/digitue.N` from the URN and confirms it via the public doi.org resolver."""
  m = URN_RE.search(urn or "")
  if not m or len(m.group(1)) < 2:
    return ""
  doi = f"10.20345/digitue.{m.group(1)[:-1]}"
  try:
    data = json.loads(http_get(f"https://doi.org/api/handles/{doi}", timeout=25, attempts=2).decode("utf-8", "replace"))
  except Exception:  # pylint: disable=broad-except
    return ""
  for v in data.get("values") or []:
    if v.get("type") == "URL":
      mm = OPENDIGI_RE.search(str((v.get("data") or {}).get("value") or ""))
      if mm and mm.group(1).rstrip(".").lower() == tid.lower():
        return doi
  return ""


# ----------------------------------------------------------------------------
# 3. Granthappura title index (for gpura <-> Tübingen links)
# ----------------------------------------------------------------------------


def load_gpura_rows() -> list[dict]:
  if not os.path.isfile(se.GPURA_CATALOG_PATH):
    return []
  with open(se.GPURA_CATALOG_PATH, encoding="utf-8") as f:
    txt = f.read()
  data = json.loads(txt[txt.index("{") : txt.rindex("}") + 1])
  rows = []
  for r in data.get("rows") or []:
    rows.append({
        "id": str(r[0]),
        "title": r[1] or "",
        "year": r[2] if isinstance(r[2], int) else None,
        "slug": r[9] if len(r) > 9 and isinstance(r[9], str) else "",
        "pages": r[12] if len(r) > 12 and isinstance(r[12], int) else None,
        "cols": [str(c) for c in (r[15] if len(r) > 15 and isinstance(r[15], list) else [])],
    })
  return rows


def is_gundert_legacy_row(g: dict) -> bool:
  """Granthappura marks Gundert Legacy Project scans by collection 63 or a `-glp` slug."""
  return GUNDERT_COLLECTION_ID in g["cols"] or g.get("slug", "").endswith("-glp")


SHELF_TAG_RE = re.compile(r"\((?:MaI|Ci|Ga|Gk)[^)]*\)")


def _title_key(title: str, core_only: bool) -> str:
  """Normalized title for fuzzy matching; `core_only` drops ' - author / edition' tails."""
  t = SHELF_TAG_RE.sub("", title or "")
  if core_only:
    t = re.sub(r"\s[-–—]\s.*$", "", se.PREFIX_YEAR_RE.sub("", t.strip()))
  return se.norm_dedup_key(t)


def pages_compatible(a: int | None, b: int | None) -> bool:
  if not a or not b:
    return True
  return abs(a - b) <= max(12, round(min(a, b) * 0.12))


# ----------------------------------------------------------------------------
# Main assembly
# ----------------------------------------------------------------------------


def main() -> None:
  dry_run = "--dry-run" in sys.argv
  stats: dict[str, int] = {}

  print("K10plus: harvesting Gundert Portal records...", flush=True)
  k10 = {}
  for r in harvest_k10plus(K10_GUNDERT_CQL):
    k10.setdefault(r["tid"], r)
  stats["k10plusGundertIds"] = len(k10)
  print(f"  {len(k10)} OpenDigi ids with DOI/URN", flush=True)

  print("Internet Archive: enumerating Gundert / Tübingen items...", flush=True)
  ia_docs = enumerate_internet_archive()

  with open(se.OUTPUT_PATH, encoding="utf-8") as f:
    catalog = json.load(f)
  # Records this script seeded on an earlier run are regenerated from scratch, so
  # treat the catalog as if they were not there yet (keeps reruns idempotent).
  prev_seed_keys: set[str] = set()
  prev_registry: dict[str, dict] = {}
  if os.path.exists(OUT_PATH):
    with open(OUT_PATH, encoding="utf-8") as f:
      prev_seeds = json.load(f)
    prev_seed_keys = {f"{r['source']}:{r['sourceId']}" for r in (prev_seeds.get("records") or [])}
    prev_registry = prev_seeds.get("tuebingen") or {}
  cat_items = [
      it for it in (catalog.get("items") or []) if f"{it['source']}:{it['sourceId']}" not in prev_seed_keys
  ]
  indexed_ia = {it["sourceId"] for it in cat_items if it["source"] == "ia"}

  # --- Tübingen mirrors on IA -------------------------------------------------
  mirrors: dict[str, list[str]] = {}  # tid -> [ia identifiers]
  ia_tid: dict[str, str] = {}
  for ident, d in ia_docs.items():
    tid = ia_tuebingen_id(ident, d)
    if not tid:
      continue
    if tid not in k10 and not ia_mentions_gundert(d):
      continue  # OpenDigi hosts all of UB Tübingen; keep only Gundert Portal items.
    ia_tid[ident] = tid
    mirrors.setdefault(tid, []).append(ident)
  stats["iaTuebingenMirrors"] = len(ia_tid)
  stats["iaTuebingenUniqueIds"] = len(mirrors)

  # --- K10plus lookups for ids without the `gund` marker ---------------------
  missing_k10 = sorted(t for t in mirrors if t not in k10 and not t.startswith("MaI"))
  print(f"K10plus: looking up {len(missing_k10)} mirrored ids without the Gundert marker...", flush=True)
  extra_k10 = lookup_k10plus_ids(missing_k10)
  stats["k10plusExtraIds"] = len(extra_k10)
  k10_all = dict(k10)
  k10_all.update(extra_k10)

  # --- New IA records ----------------------------------------------------------
  gpura_rows = load_gpura_rows()
  gpura_by_key: dict[tuple[str, int | None], list[dict]] = {}
  for g in gpura_rows:
    k = se.norm_dedup_key(g["title"])
    if k:
      gpura_by_key.setdefault((k, g["year"]), []).append(g)

  def resolve_year(ident: str, d: dict, tid: str) -> int | None:
    y = se.extract_year(d.get("date"))
    if y is None and tid in k10_all:
      y = se.extract_year(k10_all[tid].get("yearOrig"))
    if y is None:
      m = EMBEDDED_YEAR_RE.search(tid or ident)
      if m:
        y = int(m.group(1))
    return y

  have_ia_for_tid = {ia_tid[i] for i in indexed_ia if i in ia_tid}
  new_records: list[dict] = []
  skipped: dict[str, list[str]] = {}

  def skip(reason: str, ident: str) -> None:
    skipped.setdefault(reason, []).append(ident)

  def candidate_rank(ident: str) -> tuple:
    # Prefer the 2019 mirrors built from Tübingen's original images over later
    # mirrors derived from the downloadable PDFs (IA reports ppi=96 for those).
    d = ia_docs[ident]
    return (0 if ident.startswith("dli.mal.") else 1, 0 if not as_text(d.get("ppi")) else 1, ident)

  for tid in sorted(mirrors):
    if tid in have_ia_for_tid:
      for ident in mirrors[tid]:
        if ident not in indexed_ia:
          skip("duplicate IA mirror of an indexed shelfmark", ident)
      continue
    cands = sorted((i for i in mirrors[tid] if i not in indexed_ia), key=candidate_rank)
    chosen = None
    for ident in cands:
      d = ia_docs[ident]
      if not ia_is_open(d):
        skip("lending-only or excluded IA collection", ident)
        continue
      if str(d.get("imagecount") or "").strip() == "0":
        skip("no page images", ident)
        continue
      if chosen is not None:
        skip("duplicate IA mirror of a new shelfmark", ident)
        continue
      year = resolve_year(ident, d, tid)
      if year is not None and year > 1930:
        skip("published after 1930 (not public domain under the catalog gate)", ident)
        continue
      if year is None and not tid.startswith("MaI"):
        skip("undated print item (no year in IA or K10plus)", ident)
        continue
      chosen = (ident, d, year)
    if chosen is None:
      continue
    ident, d, year = chosen
    raw_title = d.get("title")
    title = se.clean_title_text(raw_title[0] if isinstance(raw_title, list) and raw_title else (raw_title or ident))
    raw_creator = d.get("creator")
    authors = (
        [str(x).strip() for x in raw_creator if str(x).strip()]
        if isinstance(raw_creator, list)
        else ([str(raw_creator).strip()] if raw_creator else [])
    )
    lang, langs = normalize_ia_lang(d.get("language"), title)
    raw_ic = str(d.get("imagecount") or "").strip()
    page_count = int(raw_ic) if raw_ic.isdigit() and int(raw_ic) > 0 else None
    if year is None:
      pd_basis = "allowlist"  # Undated pre-modern manuscript from Gundert's estate (he died in 1893).
    elif year <= 1900:
      pd_basis = "pre1901"
    else:
      pd_basis = "pre1931"
    rec = {
        "source": "ia",
        "sourceId": ident,
        "title": title,
        "year": year,
        "type": "manuscript" if tid.startswith("MaI") else "book",
        "lang": lang,
        "langs": langs,
        "authors": authors[:4],
        "pageCount": page_count,
        "thumb": f"https://archive.org/services/img/{urllib.parse.quote(ident)}",
        "pdBasis": pd_basis,
    }
    if year is None:
      rec.pop("year")
    if page_count is None:
      rec.pop("pageCount")
    ocr = se.extract_ia_ocr_meta(d, langs, page_count)
    if ocr:
      rec["ocr"] = ocr
    new_records.append(rec)

  # --- Non-Tübingen open copies of Hermann Gundert's own works -----------------
  existing_title_keys = {(se.norm_dedup_key(it.get("title") or ""), it.get("year")) for it in cat_items}
  existing_title_keys |= {(se.norm_dedup_key(it.get("altTitle") or ""), it.get("year")) for it in cat_items if it.get("altTitle")}
  seed_mirror_ids = {m.get("sourceId") for it in cat_items for m in (it.get("mirrors") or [])}
  for ident, d in sorted(ia_docs.items()):
    if ident in ia_tid or ident in indexed_ia or ident in seed_mirror_ids:
      continue
    creator_blob = as_text(d.get("creator")) + " " + as_text(d.get("title"))
    if not HERMANN_GUNDERT_RE.search(creator_blob):
      continue
    if IA_OUT_OF_SCOPE_RE.search(ident) or IA_OUT_OF_SCOPE_RE.search(creator_blob):
      skip("out of scope (not South Asia related or not Hermann Gundert)", ident)
      continue
    if not ia_is_open(d):
      skip("lending-only or excluded IA collection", ident)
      continue
    if str(d.get("imagecount") or "").strip() == "0":
      skip("no page images", ident)
      continue
    year = se.extract_year(d.get("date"))
    if year is None or year > 1930:
      skip("published after 1930 or undated (non-Tübingen copy)", ident)
      continue
    raw_title = d.get("title")
    title = se.clean_title_text(raw_title[0] if isinstance(raw_title, list) and raw_title else (raw_title or ident))
    key = (se.norm_dedup_key(title), year)
    if key in existing_title_keys or key in gpura_by_key:
      skip("same title and year already listed (curated copy or Granthappura)", ident)
      continue
    raw_creator = d.get("creator")
    authors = (
        [str(x).strip() for x in raw_creator if str(x).strip()]
        if isinstance(raw_creator, list)
        else ([str(raw_creator).strip()] if raw_creator else [])
    )
    lang, langs = normalize_ia_lang(d.get("language"), title)
    raw_ic = str(d.get("imagecount") or "").strip()
    page_count = int(raw_ic) if raw_ic.isdigit() and int(raw_ic) > 0 else None
    rec = {
        "source": "ia",
        "sourceId": ident,
        "title": title,
        "year": year,
        "type": "book",
        "lang": lang,
        "langs": langs,
        "authors": authors[:4],
        "thumb": f"https://archive.org/services/img/{urllib.parse.quote(ident)}",
        "pdBasis": "pre1901" if year <= 1900 else "pre1931",
    }
    if page_count:
      rec["pageCount"] = page_count
    ocr = se.extract_ia_ocr_meta(d, langs, page_count)
    if ocr:
      rec["ocr"] = ocr
    new_records.append(rec)
    existing_title_keys.add(key)

  # --- Links: every catalog copy of a Gundert Portal item ----------------------
  links: dict[str, str] = {}
  known_tids = set(k10_all) | set(mirrors)
  new_ids = {r["sourceId"] for r in new_records}
  for ident in sorted(indexed_ia | new_ids):
    if ident in ia_tid:
      links[f"ia:{ident}"] = ia_tid[ident]
  shelf_named = 0
  for it in cat_items:
    src, sid = it["source"], str(it["sourceId"])
    if src == "tueb":
      links[f"tueb:{sid}"] = sid
    elif src in ("commons", "ws"):
      stem = re.sub(r"\.(?:pdf|djvu)$", "", sid, flags=re.I)
      if stem in known_tids:
        links[f"{src}:{sid}"] = stem
      elif SHELF_CLASS_RE.match(stem) and re.fullmatch(r"[A-Za-z0-9_\-.]+", stem):
        links[f"{src}:{sid}"] = stem
        shelf_named += 1
    elif src == "ia" and sid not in ia_tid:
      m = re.match(r"^dli\.(?:mal\.)?(.+)$", sid)
      if m and m.group(1) in known_tids:
        links[f"ia:{sid}"] = m.group(1)
  stats["commonsWsShelfNamedOnly"] = shelf_named

  # gpura <-> Tübingen through the mirrored IA title and year (the 2019 IA mirrors
  # and Granthappura's Gundert Legacy items share the same curated titles).
  gpura_links = 0
  for ident, tid in sorted(ia_tid.items()):
    d = ia_docs[ident]
    raw_title = d.get("title")
    title = se.clean_title_text(raw_title[0] if isinstance(raw_title, list) and raw_title else (raw_title or ""))
    key = (se.norm_dedup_key(title), se.extract_year(d.get("date")) or se.extract_year(title))
    raw_ic = str(d.get("imagecount") or "").strip()
    ia_pages = int(raw_ic) if raw_ic.isdigit() else None
    for g in gpura_by_key.get(key, []):
      if f"gpura:{g['id']}" in links:
        continue
      if is_gundert_legacy_row(g) or (g["pages"] and ia_pages and abs(g["pages"] - ia_pages) <= 3):
        links[f"gpura:{g['id']}"] = tid
        gpura_links += 1
  stats["gpuraLinks"] = gpura_links

  # Second pass for Gundert Legacy rows whose Granthappura title was re-edited
  # (author or edition suffixes, spelling reforms): match against every known
  # title of a shelfmark (IA mirror, Commons, Wikisource) and accept only a
  # clear, page-count-consistent winner that no other Granthappura row claimed.
  title_cands: list[tuple[str, str, int | None, int | None]] = []
  for ident, tid in ia_tid.items():
    d = ia_docs[ident]
    raw_title = d.get("title")
    title = se.clean_title_text(raw_title[0] if isinstance(raw_title, list) and raw_title else (raw_title or ""))
    raw_ic = str(d.get("imagecount") or "").strip()
    title_cands.append((tid, title, se.extract_year(d.get("date")) or se.extract_year(title), int(raw_ic) if raw_ic.isdigit() else None))
  for it in cat_items:
    tid = links.get(f"{it['source']}:{it['sourceId']}")
    if tid and it["source"] in ("commons", "ws"):
      for t in (it.get("title"), it.get("altTitle")):
        if t:
          title_cands.append((tid, str(t), it.get("year"), it.get("pageCount")))
  claimed = {tid for key, tid in links.items() if key.startswith("gpura:")}
  fuzzy_pairs: list[tuple[float, str, str, str]] = []
  for g in gpura_rows:
    if f"gpura:{g['id']}" in links or not is_gundert_legacy_row(g) or not g["pages"]:
      continue
    g_full, g_core = _title_key(g["title"], False), _title_key(g["title"], True)
    if not g_full:
      continue
    best: dict[str, float] = {}
    for tid, title, year, pages in title_cands:
      if not pages or abs(pages - g["pages"]) > 3:
        continue
      if year is not None and g["year"] is not None and year != g["year"]:
        continue
      c_full, c_core = _title_key(title, False), _title_key(title, True)
      if not c_full:
        continue
      sim = difflib.SequenceMatcher(None, c_full, g_full).ratio()
      if c_core and g_core:
        sim = max(sim, difflib.SequenceMatcher(None, c_core, g_core).ratio())
        if len(c_core) >= 6 and len(g_core) >= 6 and (c_core in g_full or g_core in c_full):
          sim = max(sim, 0.9)
      if sim > best.get(tid, 0.0):
        best[tid] = sim
    ranked = sorted(best.items(), key=lambda kv: -kv[1])
    if not ranked or ranked[0][1] < 0.72:
      continue
    if len(ranked) > 1 and ranked[0][1] - ranked[1][1] < 0.08:
      continue
    if ranked[0][0] in claimed:
      continue
    fuzzy_pairs.append((ranked[0][1], g["id"], ranked[0][0], g["title"]))
  # A shelfmark may be claimed by one fuzzy row only; drop contested ones.
  fuzzy_tid_counts: dict[str, int] = {}
  for _, _, tid, _ in fuzzy_pairs:
    fuzzy_tid_counts[tid] = fuzzy_tid_counts.get(tid, 0) + 1
  fuzzy_links = 0
  for score, gid, tid, title in sorted(fuzzy_pairs):
    if fuzzy_tid_counts[tid] != 1:
      continue
    links[f"gpura:{gid}"] = tid
    fuzzy_links += 1
    print(f"  [gpura~] {score:.2f} gpura:{gid} {title[:48]!r} -> {tid}")
  stats["gpuraFuzzyLinks"] = fuzzy_links

  # --- DOI / URN registry -------------------------------------------------------
  linked_tids = sorted(set(links.values()))
  registry: dict[str, dict] = {}
  need_urn: list[tuple[str, str]] = []
  for tid in linked_tids:
    rec = k10_all.get(tid)
    if rec and (rec.get("doi") or rec.get("urn")):
      registry[tid] = {k: rec[k] for k in ("doi", "urn") if rec.get(k)}
      continue
    urn = ""
    for ident in mirrors.get(tid, []):
      m = URN_RE.search(as_text(ia_docs[ident].get("description")))
      if m:
        urn = m.group(0)
        break
    if urn:
      registry[tid] = {"urn": urn}
    else:
      ident = next((i for i in sorted(mirrors.get(tid, [])) if i.startswith("dli.mal.")), "")
      if ident:
        need_urn.append((tid, ident))
  print(f"Internet Archive: reading Tübingen METS files for {len(need_urn)} ids without a URN...", flush=True)
  with ThreadPoolExecutor(max_workers=8) as ex:
    for (tid, _), urn in zip(need_urn, ex.map(lambda p: fetch_ia_urn_from_mets(p[1], p[0]), need_urn)):
      if urn:
        registry[tid] = {"urn": urn}
  need_doi = [tid for tid, v in registry.items() if v.get("urn") and not v.get("doi")]
  print(f"doi.org: verifying {len(need_doi)} URN-derived DOIs...", flush=True)
  with ThreadPoolExecutor(max_workers=8) as ex:
    for tid, doi in zip(need_doi, ex.map(lambda t: verify_derived_doi(t, registry[t]["urn"]), need_doi)):
      if doi:
        registry[tid]["doi"] = doi
  # Identifiers verified on an earlier run survive a transient lookup failure now.
  for tid in linked_tids:
    for field in ("doi", "urn"):
      prev_val = (prev_registry.get(tid) or {}).get(field)
      if prev_val and not (registry.get(tid) or {}).get(field):
        registry.setdefault(tid, {})[field] = prev_val

  # --- Summary -------------------------------------------------------------------
  represented = {links[k] for k in links if k.split(":", 1)[0] != "ia" or k.split(":", 1)[1] in indexed_ia}
  new_tueb = [r for r in new_records if r["sourceId"] in ia_tid]
  stats.update({
      "newRecords": len(new_records),
      "newTuebingenMirrors": len(new_tueb),
      "newTuebingenMirrorsOfListedWorks": sum(1 for r in new_tueb if ia_tid[r["sourceId"]] in represented),
      "newOtherGundertWorks": len(new_records) - len(new_tueb),
      "linkedCatalogCopies": len(links),
      "linkedShelfmarks": len(linked_tids),
      "shelfmarksWithDoi": sum(1 for v in registry.values() if v.get("doi")),
      "shelfmarksWithUrn": sum(1 for v in registry.values() if v.get("urn")),
  })
  stats["newTuebingenMirrorsNewWorks"] = stats["newTuebingenMirrors"] - stats["newTuebingenMirrorsOfListedWorks"]
  by_src: dict[str, int] = {}
  for k in links:
    s = k.split(":", 1)[0]
    by_src[s] = by_src.get(s, 0) + 1
  print("\n=== Summary ===")
  for k, v in stats.items():
    print(f"  {k}: {v}")
  print(f"  linkedCopiesBySource: {by_src}")
  for reason, ids in sorted(skipped.items(), key=lambda kv: -len(kv[1])):
    print(f"  skipped ({len(ids)}): {reason}: {', '.join(ids[:6])}{' ...' if len(ids) > 6 else ''}")

  if dry_run:
    return
  payload = {
      "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
      "collectionId": GUNDERT_COLLECTION_ID,
      "stats": stats,
      "skipped": {reason: sorted(ids) for reason, ids in skipped.items()},
      "tuebingen": {tid: registry[tid] for tid in sorted(registry)},
      "links": {k: links[k] for k in sorted(links)},
      "records": new_records,
  }
  with open(OUT_PATH, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, indent=1)
  print(f"\nWrote {OUT_PATH} ({os.path.getsize(OUT_PATH) / 1024.0:.1f} KB)")


if __name__ == "__main__":
  main()
