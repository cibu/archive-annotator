# Archive Annotator

A fast, modular, zero-backend web reader and annotator for Kerala historical archives and any CORS-accessible IIIF or Internet Archive scan.

## Supported Archives

All cataloged records merge transparently into one unified bilingual search and reading experience, with a direct link to the original repository inside every item's details header:

- **Granthappura (`gpura.org`)** + **Gpura Corpus** side-by-side curated OCR (`9,242+` items, live incremental background sync)
- **Internet Archive (`archive.org`)**: Travancore Archaeological Series (TAS), State Central Library Kerala Rare Books (`pli.kerala.rare`), pre-1901 Google-digitized Kerala public-domain scans (`scanner:google`), Digital Library of India, and Servants of Knowledge (IIIF v3 + browser-decompressed page OCR)
- **Malayalam Wikisource (`ml.wikisource.org`) & Wikimedia Commons**: proofread public-domain books including `GundertLegacyProject` Tübingen University Library scans (width-bucketed page renders + proofread side-by-side text)
- **Wellcome Collection (`wellcomecollection.org`)**: Kerala, Travancore, Malabar, and Malayalam historical IIIF works
- **British Library Endangered Archives Programme (`eap.bl.uk`)**: Central Kerala palm-leaf and paper manuscript bundles (IIIF v3)
- **Bavarian State Library / MDZ (`digitale-sammlungen.de`)**: Malabar & South Asian historical prints (IIIF v2 + per-page bounding-box hOCR)
- **University of Tübingen OpenDigi & Universal IIIF / PDF URLs**: open and annotate any IIIF Presentation v2/v3 manifest, Gallica, Bodleian, Cambridge CUDL, Staatsbibliothek zu Berlin, or direct CORS PDF URL on demand (plus a 1-click Internet Archive mirror lookup when pasting a Google Books URL)

## Architecture

```text
index.html                         Editorial UI shell (Light & Dark themes)
style.css                          Editorial typography, charts & viewer styles
catalog_data.js                    Granthappura base catalog snapshot
data/external_catalog.json         Async-loaded curated dual-PD external catalog
data/toc_index.json                Pre-extracted calibrated Table of Contents index
data/pagefind/                     Static Pagefind OCR search shards (indic + latin) & manifest
query_parser.js                    Natural-language, Malayalam/Manglish phonetic parser, series coalescing & v1-v4 permalinks
src/
  sources/registry.js              Canonical archive registry, string keys, URL canonicalizer, citations & actions
  sources/iiif_parser.js           Universal IIIF Presentation v2/v3 parser, Image v2/v3 URL builder & Commons buckets
  sources/document_providers.js    Strategy-pattern DocumentProvider adapters (IA, Wikisource, EAP, Wellcome, BSB, Tuebingen, IIIF, PDF)
  sources/ocr_providers.js         Multi-source OCR adapters (IA DjVuXML/hOCR codepoint-sliced OCR, Wikisource proofread text, BSB hOCR)
  sources/content_search.js        TOC section matching & live cross-volume OCR search (IA inside.php, Wikisource, Gpura)
  sources/pagefind_search.js       Lazy dual-shard Pagefind WASM client (exactDiacritics for Indic, diacritic-folding for Latin)
  permalink_v5.js                  Collision-free ?p=~<b64u> v5 multi-archive permalink codec (100% compatible with v1-v4)
  ui/open_url_dialog.js            Open & Annotate Any URL dialog with Google Books mirror resolver
app.js                             Catalog hydration, charts, table/grid views, viewer & cross-pane annotator
scripts/
  sync_catalog.py                  Refreshes Granthappura base snapshot (catalog_data.js)
  sync_external.py                 Curates & deduplicates dual-PD external catalog (data/external_catalog.json)
  extract_toc.py                   Extracts & calibrates book Tables of Contents (data/toc_index.json)
  build_pagefind_shards.py         Builds incremental static Pagefind OCR shards (data/pagefind/)
  serve_cloudtop.py                Local static + live-proxy dev server
tests/
  test_query_parser.js             Parser, phonetic, series, OCR & legacy permalink assertions
  test_multi_archive.js            Multi-archive registry, IIIF v2/v3, OCR, TOC, Pagefind & v5 permalink tests
```

## Running Locally & Testing

```bash
python3 scripts/serve_cloudtop.py --port 8794
node tests/test_query_parser.js
node tests/test_multi_archive.js
```

## Refreshing Catalog & Search Indexes

```bash
python3 scripts/sync_catalog.py --fetch-api --merge-existing catalog_data.js --output catalog_data.js
python3 scripts/sync_external.py
python3 scripts/build_pagefind_shards.py --scope pilot --skip-if-unchanged
```
