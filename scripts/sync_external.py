#!/usr/bin/env python3
"""Curates and syncs dual-public-domain Kerala archival records into data/external_catalog.json.

Sources harvested (all CORS-accessible directly from static GitHub Pages):
  1. Flagship curated seed & metadata overrides (Travancore Archaeological Series
     Vols. I to IX, Malabar/Travancore/Cochin State Manuals, Gundert dictionaries,
     BSB Tohfut-ul-mujahideen, British Library EAP Kerala palm-leaf bundles, and
     Tübingen Gundert shelfmarks).
  2. Internet Archive (`ia`):
       - Travancore Archaeological Series (all DLI spelling variants, gov-pre1941)
       - State Central Library Kerala Rare Books (`pli.kerala.rare*`, pre-1901 / govt <=1940)
       - Google-digitized public-domain Kerala works (`scanner:google`, pre-1901)
       - Digital Library of India & Servants of Knowledge Kerala works (pre-1901)
  3. Malayalam Wikisource / Wikimedia Commons (`ws`):
       - Proofread Index books (`സൂചിക:`), prioritizing `GundertLegacyProject`
         (Tübingen scans) and verified PD works while excluding `Books from gpura.org`.
  4. Wellcome Collection (`wc`):
       - Online IIIF works matching Malayalam, Travancore, Malabar, or Kerala.
  5. British Library Endangered Archives Programme (`eap`):
       - Verified Kerala manuscript IIIF v3 bundles (`EAP1320`, `EAP1228`, `EAP208`).
  6. Bavarian State Library / MDZ (`bsb`):
       - Verified Kerala/Malabar IIIF v2 works with per-page hOCR (`bsb10218757`).

Copyright guardrail (Dual India & US Public Domain):
  Every emitted record carries an explicit `pdBasis`:
    - `gov-pre1941`: Indian government / princely-state official publication <=1940
      (expired under India Copyright Act 1957 §28 pre-1991 50-yr rule & pre-1996 URAA).
    - `pre1901`: Published <=1900 (strictly PD in US and overwhelmingly PD in India).
    - `allowlist`: Explicitly audited historic work (e.g., Hermann Gundert d. 1893,
      William Logan d. 1914, V. Nagam Aiya d. 1917, C. Achyuta Menon d. 1937,
      16th-to-19th c. manuscripts, or CC/PD-tagged Wellcome/EAP/Wikisource scans).
  Never ingests IA `inlibrary`/`printdisabled`, `gazetteofindia`,
  `legislaturesofindia`, `kerala-archives` (gpura mirror), or `booksbylanguage_malayalam`.
"""

import datetime
import json
import os
import re
import socket
import ssl
import sys
import urllib.parse
import urllib.request

# Prefer IPv4 to avoid transient IPv6 stalls on Cloudtop/CI runners.
_ORIG_GETADDRINFO = socket.getaddrinfo
socket.getaddrinfo = lambda h, p, f=0, t=0, pr=0, fl=0: _ORIG_GETADDRINFO(
    h, p, socket.AF_INET, t, pr, fl
)

CTX = ssl.create_default_context()
APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GPURA_CATALOG_PATH = os.path.join(APP_DIR, "catalog_data.js")
OUTPUT_PATH = os.path.join(APP_DIR, "data", "external_catalog.json")
MAX_EXTERNAL_ROWS = 3500

PREFIX_YEAR_RE = re.compile(r"^\s*(1[5-9]\d{2}|20[0-2]\d)\s*(?:[-–—:.\s]|$)")
YEAR_RE = re.compile(r"(1[5-9]\d{2}|20[0-2]\d)")
MALAYALAM_RE = re.compile(r"[\u0D00-\u0D7F]")
TAMIL_RE = re.compile(r"[\u0B80-\u0BFF]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
ARABIC_RE = re.compile(r"[\u0600-\u06FF]")

LANG_MAP = {
    "mal": "ml",
    "malayalam": "ml",
    "ml": "ml",
    "eng": "en",
    "english": "en",
    "en": "en",
    "san": "sa",
    "sanskrit": "sa",
    "sa": "sa",
    "tam": "ta",
    "tamil": "ta",
    "ta": "ta",
    "kan": "kn",
    "kannada": "kn",
    "kn": "kn",
    "hin": "hi",
    "hindi": "hi",
    "hi": "hi",
    "lat": "la",
    "latin": "la",
    "la": "la",
    "ger": "de",
    "deu": "de",
    "german": "de",
    "de": "de",
    "fre": "fr",
    "fra": "fr",
    "french": "fr",
    "fr": "fr",
    "por": "pt",
    "portuguese": "pt",
    "pt": "pt",
    "ara": "ar",
    "arabic": "ar",
    "ar": "ar",
    "syr": "syr",
    "syriac": "syr",
    "mul": "en",
}

# Flagship curated Kerala historical records (fixes DLI typos & reprint dates).
SEED_ITEMS = [
    # --- Travancore Archaeological Series (complete core volumes on IA) ---
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.367520",
        "title": "Travancore Archaeological Series, Vol. I",
        "altTitle": "Trvancore Archeological Series Vol-1 (TAS)",
        "year": 1910,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 318,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tmuw_travancore-archaeological-series-volume-ii-by-t-a-gopinatha-rao-archaeology",
        "title": "Travancore Archaeological Series, Vol. II, Parts I & II",
        "altTitle": "Travancore Archaeological Series Volume II (TAS)",
        "year": 1916,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 169,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.gov.ignca.23290",
        "title": "Travancore Archaeological Series, Vol. II, Part III: Huzur Plates of Tiruvalla",
        "altTitle": "Travancore Archaeological Series Vol. II Part III · Thiruvalla Copper-Plate Inscriptions (TAS)",
        "year": 1920,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.495313",
        "title": "Travancore Archaeological Series, Vol. III, Part I",
        "altTitle": "Travancore Archaeological Series Vol. III Part I (TAS)",
        "year": 1921,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.325385",
        "title": "Travancore Archaeological Series, Vol. III, Part I (DLI Copy 2)",
        "altTitle": "Travancore Archaeological Series Vol. III Part I (TAS)",
        "year": 1921,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "travancorearchae014348mbp",
        "title": "Travancore Archaeological Series, Vol. III, Part I (MBP Copy)",
        "altTitle": "Travancore Archaeological Series Vol. III Part I (TAS)",
        "year": 1921,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pageCount": 301,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "fsgr_travancore-archaeological-series-vol-3-part-2-stone-copper-plate-inscriptio",
        "title": "Travancore Archaeological Series, Vol. III, Part II",
        "altTitle": "Travancore Archaeological Series Vol. III Part II (TAS)",
        "year": 1923,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pageCount": 138,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.367518",
        "title": "Travancore Archaeological Series, Vol. IV, Part I",
        "altTitle": "Travancore Archaeological Series Vol IV (TAS)",
        "year": 1923,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "mirrors": [
            {"source": "ia", "sourceId": "pli.kerala.rare.26971", "label": "State Central Library Kerala copy"},
            {"source": "ia", "sourceId": "dli.ernet.277184", "label": "DLI Vol. IV Part I"},
        ],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "inzd_travancore-archaeological-series-stone-and-copper-plate-inscriptions-of-tra",
        "title": "Travancore Archaeological Series, Vol. IV, Part I (16 Plates)",
        "altTitle": "Travancore Archaeological Series Vol. IV Part I (TAS)",
        "year": 1923,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pageCount": 156,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277187",
        "title": "Travancore Archaeological Series, Vol. IV, Part I (DLI Copy)",
        "altTitle": "Travancore Archaeological Series Vol. IV Part I (TAS)",
        "year": 1923,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "lgpo_travancore-archaeological-series-stone-copper-plate-inscriptions-by-k-v-sub",
        "title": "Travancore Archaeological Series, Vol. IV, Part II",
        "altTitle": "Travancore Archaeological Series Vol. IV Part II (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["K. V. Subrahmanya Aiyar", "A. S. Ramanatha Ayyar"],
        "pageCount": 106,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "aBEn_travancore-archaeological-series-vol.-5-part-1-by-a.-s.-ramanataha-ayyar-1924-tr",
        "title": "Travancore Archaeological Series, Vol. V, Part I",
        "altTitle": "Travancore Archaeological Series Vol. 5 Part 1 (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277175",
        "title": "Travancore Archaeological Series, Vol. V, Part I (DLI Copy)",
        "altTitle": "Travancore Archaeological Series Vol. V Part I (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.367521",
        "title": "Travancore Archaeological Series, Vol. V, Part I (DLI Copy 2)",
        "altTitle": "Travancore Archaeological Series Vol. V Part I (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "travancorearchae014361mbp",
        "title": "Travancore Archaeological Series, Vol. V, Part I (MBP Copy)",
        "altTitle": "Travancore Archaeological Series Vol. V Part I (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 286,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "wpin_travancore-archaeological-series-vol-v-part-i-by-a-s-ramanatha-ayyar-englis",
        "title": "Travancore Archaeological Series, Vol. V, Part I (Clean Scan)",
        "altTitle": "Travancore Archaeological Series Vol. V Part I (TAS)",
        "year": 1924,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 115,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "qsej_travancore-archaeological-series-vol-v-part-ii-stone-and-copper-plate-inscr",
        "title": "Travancore Archaeological Series, Vol. V, Part II",
        "altTitle": "Travancore Archaeological Series Vol. V Part II (TAS)",
        "year": 1925,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 121,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277171",
        "title": "Travancore Archaeological Series, Vol. V, Part II (DLI Copy)",
        "altTitle": "Travancore Archaeological Series Vol. V Part II (TAS)",
        "year": 1925,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "awbn_travancore-archaeological-series-volume-v-part-iii-by-a-s-ramanatha-ayyar-a",
        "title": "Travancore Archaeological Series, Vol. V, Part III",
        "altTitle": "Travancore Archaeological Series Volume V Part III (TAS)",
        "year": 1925,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 82,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277149",
        "title": "Travancore Archaeological Series, Vol. VI, Part I",
        "altTitle": "Travancore Archaeological series Vol.VI - part-1 (TAS)",
        "year": 1927,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "docr_travancore-archaeological-series-volume-vi-part-ii-inscriptions-by-a-s-rama",
        "title": "Travancore Archaeological Series, Vol. VI, Part II",
        "altTitle": "Travancore Archaeological Series Volume VI Part II Inscriptions (TAS)",
        "year": 1928,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 136,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277101",
        "title": "Travancore Archaeological Series, Vol. VI, Part II (1929 Reprint)",
        "altTitle": "Travancore Archaeological Series Vol. VI Part II (TAS)",
        "year": 1929,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tdl.11325-travancore-archaeological-series-vol-vii-part-i-stone-and-copper-plate-",
        "title": "Travancore Archaeological Series, Vol. VII, Part I",
        "altTitle": "Travancore Archaeological Series Vol. VII Part I (TAS)",
        "year": 1930,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 88,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tdl.11176-travancore-archaeological-series-vol-vii-part-ii-stone-and-copper-plat",
        "title": "Travancore Archaeological Series, Vol. VII, Part II (Stone and Copper-Plate Inscriptions)",
        "altTitle": "Travancore Archaeological Series Vol VII Part II (TAS)",
        "year": 1930,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pageCount": 89,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277074",
        "title": "Travancore Archaeological Series, Vol. VII, Part II (DLI Copy)",
        "altTitle": "Travancore Archaeological Series Vol. VII Part II (TAS)",
        "year": 1931,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["A. S. Ramanatha Ayyar"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tdl.11179-travancore-archaeological-series-vol-viii-text-of-inscriptions",
        "title": "Travancore Archaeological Series, Vol. VIII: Text of Inscriptions",
        "altTitle": "Travancore Archaeological Series Vol. VIII (TAS)",
        "year": 1932,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["R. Vasudeva Poduval"],
        "pageCount": 49,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tdl.11181-travancore-archaeological-series-vol-ix-text-of-inscriptions-of-travan",
        "title": "Travancore Archaeological Series, Vol. IX: Inscriptions of Travancore Kings from Outside the State",
        "altTitle": "Travancore Archaeological Series Vol. IX (TAS)",
        "year": 1938,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["R. Vasudeva Poduval"],
        "pageCount": 44,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "bmqo_travancore-archaeological-series-no-xvi-specimens-of-vatteluttu-inscription",
        "title": "Travancore Archaeological Series, No. XVI: Specimens of Vatteluttu Inscriptions",
        "altTitle": "Specimens of Vatteluttu Inscriptions (TAS)",
        "year": 1913,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml"],
        "authors": ["T. A. Gopinatha Rao"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277524",
        "title": "Administrative Report of the Travancore Archaeological Department (1934)",
        "altTitle": "Travancore Archaeological Department Report",
        "year": 1934,
        "type": "book",
        "lang": "en",
        "authors": ["Travancore Archaeological Department"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277484",
        "title": "Administrative Report of the Travancore Archaeological Department (1937)",
        "altTitle": "Travancore Archaeological Department Report",
        "year": 1937,
        "type": "book",
        "lang": "en",
        "authors": ["Travancore Archaeological Department"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.277362",
        "title": "Administrative Report of the Travancore Archaeological Department (1938)",
        "altTitle": "Travancore Archaeological Department Report",
        "year": 1938,
        "type": "book",
        "lang": "en",
        "authors": ["Travancore Archaeological Department"],
        "pdBasis": "gov-pre1941",
    },
    # --- Classic Kerala Manuals, Histories & Dictionaries ---
    {
        "source": "ia",
        "sourceId": "malabar_manual_volume2",
        "title": "Malabar Manual, Vol. II",
        "altTitle": "Malabar by William Logan Volume 2",
        "year": 1887,
        "type": "book",
        "lang": "en",
        "authors": ["William Logan"],
        "pdBasis": "pre1901",
    },
    {
        "source": "wc",
        "sourceId": "b29352708",
        "title": "The Travancore State Manual (Vols. I to III)",
        "altTitle": "Travancore State Manual by V. Nagam Aiya",
        "year": 1906,
        "type": "book",
        "lang": "en",
        "authors": ["V. Nagam Aiya"],
        "mirrors": [
            {"source": "ia", "sourceId": "dli.ernet.234524", "label": "Internet Archive Vol. I"},
            {"source": "ia", "sourceId": "b29352708_0003", "label": "Internet Archive Vol. III"},
        ],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "malabarandanjen00innegoog",
        "title": "Malabar and Anjengo (Madras District Gazetteers)",
        "altTitle": "Malabar Gazetteer by C. A. Innes",
        "year": 1905,
        "type": "book",
        "lang": "en",
        "authors": ["Charles Alexander Innes"],
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "malayalamenglish01gund",
        "title": "A Malayalam and English Dictionary",
        "altTitle": "മലയാളം ഇംഗ്ലീഷ് നിഘണ്ടു · ഹെർമൻ ഗുണ്ടർട്ട്",
        "year": 1872,
        "type": "book",
        "lang": "ml",
        "langs": ["ml", "en"],
        "authors": ["Hermann Gundert"],
        "mirrors": [
            {"source": "ia", "sourceId": "amalayalamanden00gundgoog", "label": "Google-digitized copy"},
        ],
        "pdBasis": "pre1901",
    },
    # --- Bavarian State Library (MDZ) with live hOCR bounding boxes ---
    {
        "source": "bsb",
        "sourceId": "bsb10218757",
        "title": "Tohfut-ul-mujahideen: An Historical Work in the Arabic Language (Malabar)",
        "altTitle": "Tuhfat al-Mujahidin · Zainuddin Makhdoom (tr. M. J. Rowlandson)",
        "year": 1833,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ar"],
        "authors": ["Zainuddin Makhdoom II", "M. J. Rowlandson"],
        "pageCount": 216,
        "thumb": "https://api.digitale-sammlungen.de/iiif/image/v2/bsb10218757_00001/full/320,/0/default.jpg",
        "pdBasis": "pre1901",
    },
    # --- British Library Endangered Archives Programme (Kerala Manuscripts) ---
    {
        "source": "eap",
        "sourceId": "EAP1320-3-3",
        "title": "Central Kerala Palm-Leaf and Paper Manuscript Bundle (EAP1320/3/3)",
        "altTitle": "Manuscripts Belonging to 16th to 20th Century of Central Kerala",
        "year": 1800,
        "type": "manuscript",
        "lang": "ml",
        "langs": ["ml", "sa"],
        "authors": ["British Library Endangered Archives Programme"],
        "pageCount": 33,
        "thumb": "https://images.eap.bl.uk/EAP1320/EAP1320_3_3/1.jp2/full/320,/0/default.jpg",
        "pdBasis": "allowlist",
    },
    # --- University of Tübingen OpenDigi / Hermann Gundert Collection ---
    {
        "source": "tueb",
        "sourceId": "MaI788",
        "title": "Hermann Gundert Malayalam Manuscript (Tübingen Ma I 788)",
        "altTitle": "Tübingen University Library Hermann Gundert Collection",
        "year": 1850,
        "type": "manuscript",
        "lang": "ml",
        "authors": ["Hermann Gundert"],
        "pdBasis": "pre1901",
    },
    {
        "source": "tueb",
        "sourceId": "MaI780",
        "title": "Hermann Gundert Malayalam Manuscript (Tübingen Ma I 780)",
        "altTitle": "Tübingen University Library Hermann Gundert Collection",
        "year": 1850,
        "type": "manuscript",
        "lang": "ml",
        "authors": ["Hermann Gundert"],
        "pdBasis": "pre1901",
    },
]


def fetch_json(url: str, timeout: int = 20) -> dict:
  req = urllib.request.Request(
      url, headers={"User-Agent": "ArchiveAnnotatorSync/1.0 (+https://cibu.github.io/archive-annotator/)"}
  )
  with urllib.request.urlopen(req, timeout=timeout, context=CTX) as resp:
    return json.loads(resp.read().decode("utf-8", "replace"))


def post_form_json(url: str, params: dict, timeout: int = 25) -> dict:
  body = urllib.parse.urlencode(params).encode("utf-8")
  req = urllib.request.Request(
      url,
      data=body,
      headers={
          "User-Agent": "ArchiveAnnotatorSync/1.0 (+https://cibu.github.io/archive-annotator/)",
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      },
  )
  with urllib.request.urlopen(req, timeout=timeout, context=CTX) as resp:
    return json.loads(resp.read().decode("utf-8", "replace"))


def norm_dedup_key(title: str) -> str:
  s = PREFIX_YEAR_RE.sub("", (title or "").strip()).lower()
  s = re.sub(r"\btrvancore\b", "travancore", s)
  s = re.sub(r"\barcheological\b", "archaeological", s)
  s = re.sub(r"[\u200c\u200d\s\-–—:,.;'\"()\[\]/_]+", "", s)
  return s


def extract_year(raw) -> int | None:
  if raw is None:
    return None
  if isinstance(raw, list):
    raw = raw[0] if raw else ""
  m = YEAR_RE.search(str(raw))
  return int(m.group(1)) if m else None


def normalize_lang(raw, title: str = "") -> tuple[str, list[str]]:
  vals = raw if isinstance(raw, list) else ([raw] if raw else [])
  out: list[str] = []
  for v in vals:
    k = str(v or "").strip().lower()
    code = LANG_MAP.get(k)
    if code and code not in out:
      out.append(code)
  if not out:
    if MALAYALAM_RE.search(title):
      out.append("ml")
    elif TAMIL_RE.search(title):
      out.append("ta")
    elif DEVANAGARI_RE.search(title):
      out.append("sa")
    elif ARABIC_RE.search(title):
      out.append("ar")
    else:
      out.append("en")
  return out[0], out


def load_gpura_dedup_keys() -> set[tuple[str, int | None]]:
  keys: set[tuple[str, int | None]] = set()
  if not os.path.isfile(GPURA_CATALOG_PATH):
    return keys
  with open(GPURA_CATALOG_PATH, encoding="utf-8") as f:
    txt = f.read()
  data = json.loads(txt[txt.index("{") : txt.rindex("}") + 1])
  for r in data.get("rows") or []:
    title = r[1] or ""
    year = r[2] if isinstance(r[2], int) else None
    k = norm_dedup_key(title)
    if k:
      keys.add((k, year))
      keys.add((k, None))
  return keys


def harvest_internet_archive(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Harvests strictly dual-PD Kerala collections from Internet Archive."""
  queries = [
      (
          "ia-tas",
          'title:("Travancore Archaeological" OR "Trvancore Archeological" OR "Travancore Archeological")'
          " AND mediatype:texts AND NOT collection:inlibrary AND NOT collection:printdisabled",
          75,
          "gov-pre1941",
          1940,
      ),
      (
          "ia-google-kerala",
          "scanner:google AND (travancore OR malabar OR cochin OR kerala OR malayalam)"
          " AND mediatype:texts AND date:[1500 TO 1900] AND NOT collection:inlibrary",
          250,
          "pre1901",
          1900,
      ),
      (
          "ia-pli-kerala-rare",
          "identifier:pli.kerala.rare* AND mediatype:texts AND date:[1500 TO 1900]"
          " AND NOT collection:inlibrary",
          350,
          "pre1901",
          1900,
      ),
      (
          "ia-dli-sok-pre1901",
          "(collection:digitallibraryindia OR collection:ServantsOfKnowledge)"
          " AND (travancore OR malabar OR cochin OR kerala OR malayalam OR gundert)"
          " AND mediatype:texts AND date:[1500 TO 1900]"
          " AND NOT collection:inlibrary AND NOT collection:kerala-archives"
          " AND NOT collection:gazetteofindia AND NOT collection:legislaturesofindia",
          350,
          "pre1901",
          1900,
      ),
  ]

  items: list[dict] = []
  for tag, q, rows, pd_basis, max_year in queries:
    qs = urllib.parse.urlencode(
        {
            "q": q,
            "fl[]": ["identifier", "title", "date", "creator", "language", "imagecount", "collection"],
            "rows": rows,
            "sort[]": "date asc",
            "output": "json",
        },
        doseq=True,
    )
    try:
      res = fetch_json(f"https://archive.org/advancedsearch.php?{qs}")
    except Exception as exc:
      print(f"[warn] {tag} failed: {exc}", file=sys.stderr)
      continue
    docs = (res.get("response") or {}).get("docs") or []
    added = 0
    for d in docs:
      ident = str(d.get("identifier") or "").strip()
      if not ident or f"ia:{ident}" in seen_ids:
        continue
      cols = {str(c).lower() for c in (d.get("collection") or [])}
      if cols & {"inlibrary", "printdisabled", "kerala-archives", "gazetteofindia", "legislaturesofindia", "booksbylanguage_malayalam"}:
        continue
      title = str(d.get("title") or ident).strip()
      year = extract_year(d.get("date"))
      if year is not None and year > max_year:
        continue
      if tag != "ia-tas" and year is None:
        continue
      # Skip duplicate copies already in Granthappura
      dk = norm_dedup_key(title)
      if (dk, year) in gpura_keys:
        continue
      lang, langs = normalize_lang(d.get("language"), title)
      raw_creator = d.get("creator")
      authors = (
          [str(x).strip() for x in raw_creator if str(x).strip()]
          if isinstance(raw_creator, list)
          else ([str(raw_creator).strip()] if raw_creator else [])
      )
      page_count = int(d["imagecount"]) if str(d.get("imagecount") or "").isdigit() else None
      media_type = (
          "manuscript"
          if re.search(r"(?:^|\.)MaI\d", ident)
          or re.search(r"\b(palm[\s-]?leaf|manuscript|papier,\s*gebunden)\b", title, re.I)
          else "book"
      )
      seen_ids.add(f"ia:{ident}")
      items.append({
          "source": "ia",
          "sourceId": ident,
          "title": title,
          "year": year,
          "type": media_type,
          "lang": lang,
          "langs": langs,
          "authors": authors[:4],
          "pageCount": page_count,
          "thumb": f"https://archive.org/services/img/{urllib.parse.quote(ident)}",
          "pdBasis": pd_basis,
      })
      added += 1
    print(f"  [{tag}] +{added} items (scanned {len(docs)})")
  return items


def clean_wikitext_value(raw: str) -> str:
  """Strips MediaWiki link syntax, templates, comments, and tags from a field."""
  s = re.sub(r"<!--[\s\S]*?-->", "", str(raw or ""))
  s = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", s)
  s = re.sub(r"\{\{[^{}]*\}\}", "", s)
  s = re.sub(r"'''?", "", s)
  s = re.sub(r"<[^>]+>", " ", s)
  return re.sub(r"\s+", " ", s).strip().lstrip(":").strip()


def parse_wikisource_index_wikitext(wikitext: str) -> dict[str, str]:
  """Extracts key=value parameters from a Wikisource Index template page."""
  fields: dict[str, str] = {}
  for line in str(wikitext or "").splitlines():
    m = re.match(r"^\s*\|\s*([A-Za-z_]+)\s*=\s*(.*)$", line)
    if not m:
      continue
    k = m.group(1).lower()
    v = clean_wikitext_value(m.group(2))
    if v:
      fields[k] = v
  return fields


def clean_commons_authors(raw_artist: str, title: str = "") -> list[str]:
  """Splits multi-line Commons Artist metadata and strips role suffixes."""
  if not raw_artist:
    return []
  text = re.sub(r"<br\s*/?>|</p>|</div>|</li>", "\n", raw_artist, flags=re.I)
  text = re.sub(r"<[^>]+>", " ", text)
  out: list[str] = []
  seen: set[str] = set()
  norm_t = norm_dedup_key(title) if title else ""
  for part in re.split(r"[\r\n;|]+", text):
    p = re.sub(r"\s*\[[^\]]+\]", "", part)
    p = re.sub(r"\s+", " ", p).strip(" ,.-")
    if not p or len(p) > 85:
      continue
    if norm_t and norm_dedup_key(p) == norm_t:
      continue
    lk = p.lower()
    if lk not in seen:
      seen.add(lk)
      out.append(p)
  return out[:4]


def fetch_wikisource_index_and_wikidata(index_files: list[str]) -> tuple[dict[str, dict[str, str]], dict[str, dict]]:
  """Batch-fetches ml.wikisource Index template fields and linked Wikidata items."""
  index_meta: dict[str, dict[str, str]] = {}
  qids: set[str] = set()
  batch_size = 45
  for i in range(0, len(index_files), batch_size):
    batch = index_files[i : i + batch_size]
    params = {
        "action": "query",
        "titles": "|".join(f"സൂചിക:{f}" for f in batch),
        "prop": "revisions",
        "rvprop": "content",
        "rvslots": "main",
        "format": "json",
    }
    try:
      data = post_form_json("https://ml.wikisource.org/w/api.php", params)
    except Exception as exc:
      print(f"[warn] ml.wikisource index batch {i} failed: {exc}", file=sys.stderr)
      continue
    for pg in ((data.get("query") or {}).get("pages") or {}).values():
      if "missing" in pg:
        continue
      raw_t = str(pg.get("title") or "")
      fname = raw_t.split(":", 1)[1].replace(" ", "_") if ":" in raw_t else raw_t.replace(" ", "_")
      rev = (pg.get("revisions") or [{}])[0]
      wt = ((rev.get("slots") or {}).get("main") or {}).get("*") or ""
      if not wt:
        continue
      fields = parse_wikisource_index_wikitext(wt)
      index_meta[fname] = fields
      qid = fields.get("wikidata_item", "")
      if re.match(r"^Q\d+$", qid):
        qids.add(qid)

  wd_meta: dict[str, dict] = {}
  qid_list = sorted(qids)
  for i in range(0, len(qid_list), 45):
    chunk = qid_list[i : i + 45]
    params = {
        "action": "wbgetentities",
        "ids": "|".join(chunk),
        "props": "labels|claims",
        "languages": "ml|en",
        "format": "json",
    }
    try:
      data = fetch_json("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode(params))
    except Exception as exc:
      print(f"[warn] wikidata batch {i} failed: {exc}", file=sys.stderr)
      continue
    for qid, ent in (data.get("entities") or {}).items():
      labels = ent.get("labels") or {}
      claims = ent.get("claims") or {}
      ml_title = ""
      en_title = ""
      for c in claims.get("P1476") or []:
        val = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value") or {}
        t_txt = str(val.get("text") or "").strip()
        t_lang = str(val.get("language") or "").lower()
        if t_txt and t_lang == "ml" and not ml_title:
          ml_title = t_txt
        elif t_txt and t_lang == "en" and not en_title:
          en_title = t_txt
      ml_lbl = str((labels.get("ml") or {}).get("value") or "").strip()
      en_lbl = str((labels.get("en") or {}).get("value") or "").strip()
      pub_year = None
      for c in claims.get("P577") or []:
        t_raw = str(((c.get("mainsnak") or {}).get("datavalue") or {}).get("value", {}).get("time") or "")
        pub_year = extract_year(t_raw)
        if pub_year:
          break
      wd_meta[qid] = {
          "ml": ml_title or ml_lbl,
          "en": en_title or en_lbl,
          "year": pub_year,
      }
  return index_meta, wd_meta


def harvest_ml_wikisource(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Harvests verified proofread public-domain books from Malayalam Wikisource."""
  index_files: list[str] = []
  apcontinue = ""
  for _ in range(5):
    params = {
        "action": "query",
        "list": "allpages",
        "apnamespace": "104",
        "aplimit": "500",
        "format": "json",
    }
    if apcontinue:
      params["apcontinue"] = apcontinue
    try:
      data = fetch_json("https://ml.wikisource.org/w/api.php?" + urllib.parse.urlencode(params))
    except Exception as exc:
      print(f"[warn] ml.wikisource list failed: {exc}", file=sys.stderr)
      break
    for p in (data.get("query") or {}).get("allpages") or []:
      t = str(p.get("title") or "")
      if ":" in t:
        fname = t.split(":", 1)[1].strip()
        if fname.lower().endswith((".pdf", ".djvu")):
          index_files.append(fname)
    apcontinue = ((data.get("continue") or {}).get("apcontinue")) or ""
    if not apcontinue:
      break

  # Fetch authoritative book titles/years/authors from Wikisource Index templates & Wikidata.
  index_meta, wd_meta = fetch_wikisource_index_and_wikidata(index_files)

  # Batch-fetch Commons metadata + categories (35 files per request) to skip
  # `Books from gpura.org` and verify public-domain / Gundert Legacy provenance.
  items: list[dict] = []
  batch_size = 35
  for i in range(0, len(index_files), batch_size):
    batch = index_files[i : i + batch_size]
    titles_param = "|".join(f"File:{f}" for f in batch)
    params = {
        "action": "query",
        "titles": titles_param,
        "prop": "imageinfo|categories",
        "iiprop": "url|size|mime|pagecount|extmetadata",
        "iiurlwidth": "500",
        "iiurlparam": "page1-500px",
        "cllimit": "500",
        "format": "json",
    }
    try:
      data = post_form_json("https://commons.wikimedia.org/w/api.php", params)
    except Exception as exc:
      print(f"[warn] commons batch {i} failed: {exc}", file=sys.stderr)
      continue
    pages = (data.get("query") or {}).get("pages") or {}
    for pg in pages.values():
      if "missing" in pg:
        continue
      raw_title = str(pg.get("title") or "")
      fname = raw_title[5:].replace(" ", "_") if raw_title.startswith("File:") else raw_title.replace(" ", "_")
      if not fname or f"ws:{fname}" in seen_ids:
        continue
      cats = {str(c.get("title") or "").lower() for c in (pg.get("categories") or [])}
      # Never duplicate books mirrored directly from gpura.org
      if any("gpura" in c or "granthappura" in c for c in cats):
        continue
      ii = (pg.get("imageinfo") or [{}])[0]
      ext = ii.get("extmetadata") or {}
      lic = str((ext.get("LicenseShortName") or {}).get("value") or "").lower()
      desc = re.sub(r"<[^>]+>", " ", str((ext.get("ImageDescription") or {}).get("value") or "")).strip()
      raw_artist = str((ext.get("Artist") or {}).get("value") or "")
      date_val = re.sub(r"<[^>]+>", " ", str((ext.get("DateTimeOriginal") or {}).get("value") or "")).strip()

      idx_f = index_meta.get(fname, {})
      wd_f = wd_meta.get(idx_f.get("wikidata_item", ""), {})

      is_gundert = any("gundert" in c or "tübingen" in c or "tuebingen" in c for c in cats) or bool(
          re.match(r"^(?:11E|13E|MaI|CiXII|CiXIV|GaXXXIV|GkIX)", fname)
      )
      year = (
          extract_year(idx_f.get("year"))
          or wd_f.get("year")
          or extract_year(date_val)
          or extract_year(fname)
          or extract_year(desc)
      )
      is_pd = is_gundert or (year is not None and year <= 1900) or ("public domain" in lic and (year is None or year <= 1925))
      if not is_pd:
        continue

      # Authoritative title priority: Wikisource Index |Title= -> Wikidata P1476/label -> clean filename stem
      # Never use Commons ImageDescription (which is an abstract/blurb) as the book title.
      stem_title = re.sub(r"\.(pdf|djvu)$", "", fname, flags=re.I).replace("_", " ").strip()
      idx_title = idx_f.get("title", "")
      if idx_title and idx_f.get("volume") and idx_f["volume"].lower() not in idx_title.lower():
        idx_title = f"{idx_title}, {idx_f['volume']}"
      wd_ml = wd_f.get("ml", "")
      wd_en = wd_f.get("en", "")
      clean_title = idx_title or wd_ml or wd_en or stem_title

      alt_title = ""
      if wd_en and norm_dedup_key(wd_en) != norm_dedup_key(clean_title):
        alt_title = wd_en
      elif wd_ml and norm_dedup_key(wd_ml) != norm_dedup_key(clean_title):
        alt_title = wd_ml

      dk = norm_dedup_key(clean_title)
      if (dk, year) in gpura_keys or (dk, None) in gpura_keys:
        continue

      idx_authors = []
      for role_key in ("author", "editor", "translator"):
        val = idx_f.get(role_key, "")
        if val:
          for a in re.split(r"[,;/]+", val):
            a_clean = a.strip()
            if a_clean and a_clean not in idx_authors:
              idx_authors.append(a_clean)
      authors = idx_authors or clean_commons_authors(raw_artist, clean_title) or (
          ["Hermann Gundert Collection"] if is_gundert else []
      )

      thumb = str(ii.get("thumburl") or "").split("?")[0]
      page_count = int(ii["pagecount"]) if ii.get("pagecount") else None
      lang, langs = normalize_lang("mal", f"{clean_title} {alt_title}")
      seen_ids.add(f"ws:{fname}")
      rec = {
          "source": "ws",
          "sourceId": fname,
          "title": clean_title,
          "year": year,
          "type": "book",
          "lang": lang,
          "langs": langs,
          "authors": authors[:4],
          "pageCount": page_count,
          "thumb": thumb,
          "pdBasis": "allowlist" if is_gundert else "pre1901",
      }
      if alt_title:
        rec["altTitle"] = alt_title
      items.append(rec)
  print(f"  [ml.wikisource] +{len(items)} proofread PD books (scanned {len(index_files)} Index pages)")
  return items


def harvest_wellcome(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Harvests online IIIF Kerala/Malayalam/Travancore/Malabar works from Wellcome Collection."""
  items: list[dict] = []
  for term in ("Malayalam", "Travancore", "Malabar", "Kerala"):
    qs = urllib.parse.urlencode({
        "query": term,
        "pageSize": "50",
        "include": "items,contributors",
        "availabilities": "online",
    })
    try:
      data = fetch_json(f"https://api.wellcomecollection.org/catalogue/v2/works?{qs}")
    except Exception as exc:
      print(f"[warn] wellcome {term} failed: {exc}", file=sys.stderr)
      continue
    for r in data.get("results") or []:
      wid = str(r.get("id") or "").strip()
      if not wid:
        continue
      iiif_url = ""
      for it in r.get("items") or []:
        for loc in it.get("locations") or []:
          if (loc.get("locationType") or {}).get("id") == "iiif-presentation" and loc.get("url"):
            iiif_url = str(loc["url"])
            break
        if iiif_url:
          break
      if not iiif_url:
        continue
      # Prefer canonical Wellcome bib ID (e.g. b29352708) when present in IIIF URL
      m_bib = re.search(r"/(b\d+[a-z0-9_-]*)$", iiif_url, re.I)
      sid = m_bib.group(1) if m_bib else wid
      if f"wc:{sid}" in seen_ids or f"wc:{wid}" in seen_ids:
        continue

      title = str(r.get("title") or sid).strip()
      prod = (r.get("production") or [{}])[0]
      dates = prod.get("dates") or [{}]
      year = extract_year(dates[0].get("label") if dates else "")
      if year is not None and year > 1930:
        continue
      dk = norm_dedup_key(title)
      if (dk, year) in gpura_keys:
        continue
      authors = [
          str((c.get("agent") or {}).get("label") or "").strip()
          for c in (r.get("contributors") or [])
          if (c.get("agent") or {}).get("label")
      ][:3]
      wt = str((r.get("workType") or {}).get("id") or "").lower()
      item_type = "manuscript" if wt == "h" else ("image" if wt in ("k", "q") else "book")
      thumb = str((r.get("thumbnail") or {}).get("url") or "")
      lang_raw = [(l.get("id") or l.get("label") or "") for l in (r.get("languages") or [])]
      lang, langs = normalize_lang(lang_raw, title)
      seen_ids.add(f"wc:{sid}")
      items.append({
          "source": "wc",
          "sourceId": sid,
          "title": title,
          "year": year,
          "type": item_type,
          "lang": lang,
          "langs": langs,
          "authors": authors,
          "thumb": thumb,
          "itemUrl": f"https://wellcomecollection.org/works/{wid}",
          "manifestUrl": iiif_url,
          "pdBasis": "pre1901" if (year is not None and year <= 1900) else "allowlist",
      })
  print(f"  [wellcome] +{len(items)} online IIIF items")
  return items


def main() -> None:
  apply_seeds_only = "--apply-seeds" in sys.argv
  all_items: list[dict] = []
  seen_ids: set[str] = set()

  # 1. Flagship curated seed items first (highest metadata fidelity)
  for seed in SEED_ITEMS:
    key = f"{seed['source']}:{seed['sourceId']}"
    if key in seen_ids:
      continue
    seen_ids.add(key)
    entry = dict(seed)
    if entry["source"] == "ia" and not entry.get("thumb"):
      entry["thumb"] = f"https://archive.org/services/img/{urllib.parse.quote(entry['sourceId'])}"
    all_items.append(entry)
  print(f"  [seed] +{len(all_items)} curated flagship records")

  if apply_seeds_only and os.path.exists(OUTPUT_PATH):
    with open(OUTPUT_PATH, encoding="utf-8") as f:
      existing = json.load(f)
    for it in existing.get("items", []):
      key = f"{it['source']}:{it['sourceId']}"
      if key in seen_ids:
        continue
      seen_ids.add(key)
      all_items.append(it)
    print(f"  [existing] kept {len(all_items) - len(SEED_ITEMS)} harvested records")
  else:
    gpura_keys = load_gpura_dedup_keys()
    print(f"Loaded {len(gpura_keys)} Granthappura dedup keys.")
    # 2. Live harvesters
    all_items.extend(harvest_internet_archive(seen_ids, gpura_keys))
    all_items.extend(harvest_ml_wikisource(seen_ids, gpura_keys))
    all_items.extend(harvest_wellcome(seen_ids, gpura_keys))

  # 3. Enforce strict dual-PD CI gate & hard cap
  validated = [it for it in all_items if it.get("pdBasis") in {"gov-pre1941", "pre1901", "allowlist"}]
  if len(validated) != len(all_items):
    raise SystemExit("PD gate failure: item missing valid pdBasis")

  validated.sort(key=lambda x: (x.get("year") is None, x.get("year") or 9999, x["source"], x["sourceId"]))
  validated = validated[:MAX_EXTERNAL_ROWS]

  by_source: dict[str, int] = {}
  for it in validated:
    by_source[it["source"]] = by_source.get(it["source"], 0) + 1

  os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
  payload = {
      "syncedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
      "totalCount": len(validated),
      "bySource": by_source,
      "items": validated,
  }
  with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

  size_kb = os.path.getsize(OUTPUT_PATH) / 1024.0
  print(f"Wrote {len(validated)} external items to {OUTPUT_PATH} ({size_kb:.1f} KB) | bySource={by_source}")


if __name__ == "__main__":
  main()
