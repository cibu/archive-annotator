#!/usr/bin/env python3
"""Curates and syncs open public-domain Kerala archival records into data/external_catalog.json.

Sources harvested (all CORS-accessible directly from static GitHub Pages):
  1. Flagship curated seed & metadata overrides (Travancore Archaeological Series
     Vols. I to IX, Malabar/Travancore/Cochin State Manuals, Gundert dictionaries,
     BSB Tohfut-ul-mujahideen, British Library EAP Kerala palm-leaf bundles, and
     Tübingen Gundert shelfmarks).
  2. Internet Archive (`ia`):
       - Paginated open PD (<=1930 / official govt <=1940) Kerala, Malabar,
         Travancore, Cochin, Malayalam, and Hermann Gundert holdings across
         State Central Library Kerala Rare Books (`pli.kerala.rare*`), Digital
         Library of India, Servants of Knowledge, Google Books PD scans,
         `MalayalamHeritage`, `malankara-orthodox-syrian-church`, and general
         open library collections (never `inlibrary`/`printdisabled`/`kerala-archives`).
  3. Multilingual Wikisource (`ws`):
       - Proofread Index books from `ml`, `en`, `ta`, `sa`, and `kn` Wikisource
         (excluding `Books from gpura.org`).
  4. Wikimedia Commons (`commons`):
       - Standalone multi-page PD/CC PDF & DjVu Kerala, Malayalam, and Tübingen
         Hermann Gundert Collection scans not already indexed on Wikisource or gpura.
  5. Wellcome Collection (`wc`):
       - Full paginated online IIIF works matching Malayalam, Travancore,
         Malabar, Kerala, Cochin, Calicut, Trivandrum, Kochi, and Hortus Malabaricus.
  6. British Library Endangered Archives Programme (`eap`):
       - Live IIIF v3 harvest across all six verified Kerala manuscript projects:
         `EAP208` (North Kerala Kasaragod), `EAP908` (Kasaragod temple archives),
         `EAP1039` & `EAP1304` (Thrissur Śaṅkara monasteries), `EAP1320` (Central
         Kerala 16th to 20th c. manas), and `EAP1390` (North Kerala Arabi-Malayalam).
  7. Bavarian State Library / MDZ (`bsb`):
       - Discovered via Europeana API and live-verified against BSB's CORS IIIF v2
         manifest API (`api.digitale-sammlungen.de`, with per-page hOCR).
  8. Austrian National Library (`onb`):
       - Discovered via Europeana API and live-verified against ÖNB's CORS IIIF v2
         manifest API (`iiif.onb.ac.at/presentation/ABO/...`).
  9. Heidelberg University Library (`hei`):
       - Discovered via Europeana API + classic Malabar holdings, unwrapping
         multi-volume IIIF Collections against `digi.ub.uni-heidelberg.de/diglit/iiif/`.
 10. Swiss Rare Books & Manuscripts (`erara`):
       - Discovered via open SRU on `e-rara.ch` and `e-manuscripta.ch` and
         live-verified against CORS IIIF v2 manifests.

Copyright guardrail (Dual India & US Public Domain):
  Every emitted record carries an explicit `pdBasis`:
    - `gov-pre1941`: Indian government / princely-state official publication <=1940.
    - `pre1901`: Published <=1900.
    - `pre1931`: Published <=1930 (95+ years old, US public domain).
    - `allowlist`: Explicitly audited historic work, pre-modern manuscript, or
      CC/PD-licensed Wellcome/EAP/Wikisource/Commons/European library scan.
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import datetime
import json
import os
import re
import socket
import ssl
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

# Prefer IPv4 to avoid transient IPv6 stalls on Cloudtop/CI runners.
_ORIG_GETADDRINFO = socket.getaddrinfo
socket.getaddrinfo = lambda h, p, f=0, t=0, pr=0, fl=0: _ORIG_GETADDRINFO(
    h, p, socket.AF_INET, t, pr, fl
)

CTX = ssl.create_default_context()
UA = "ArchiveAnnotatorSync/1.0 (+https://cibu.github.io/archive-annotator/)"
APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GPURA_CATALOG_PATH = os.path.join(APP_DIR, "catalog_data.js")
OUTPUT_PATH = os.path.join(APP_DIR, "data", "external_catalog.json")
SHORT_IDS_PATH = os.path.join(APP_DIR, "data", "external_short_ids.json")
NATIVE_TITLES_CACHE_PATH = os.path.join(APP_DIR, "data", "native_titles_cache.json")
MAX_EXTERNAL_ROWS = 12000

PREFIX_YEAR_RE = re.compile(r"^\s*(1[5-9]\d{2}|20[0-2]\d)\s*(?:[-–—:.\s]|$)")
YEAR_RE = re.compile(r"\b(1[4-9]\d{2}|20[0-2]\d)\b")
CENTURY_RE = re.compile(r"\b(1[4-9]|20)(?:th|st|nd|rd)\s*centur", re.I)
MALAYALAM_RE = re.compile(r"[\u0D00-\u0D7F]")
TAMIL_RE = re.compile(r"[\u0B80-\u0BFF]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")
ARABIC_RE = re.compile(r"[\u0600-\u06FF]")
INDIC_OR_ARABIC_RE = re.compile(r"[\u0900-\u0D7F\u0600-\u06FF]")
IAST_DIACRITIC_RE = re.compile(r"[āīūṛṝḷḹēōṃḥṅñṭḍṇśṣḻĀĪŪṚṜḶḸĒŌṂḤṄÑṬḌṆŚṢḺ]")
TITLE_META_SUFFIX_RE = re.compile(
    r"(?:\s*\[[^\]]*(?:century|c\.|ad|a\.d|ce)[^\]]*\]"
    r"|\s*\((?:EAP\d+[^)]*|MaI\d+[^)]*|CiX[^)]*|Gk[^)]*|11E[^)]*|13E[^)]*)\))+\s*$",
    re.I,
)

LANG_MAP = {
    "mal": "ml",
    "malayalam": "ml",
    "malayalim": "ml",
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
    "dut": "nl",
    "nld": "nl",
    "dutch": "nl",
    "nl": "nl",
    "por": "pt",
    "portuguese": "pt",
    "pt": "pt",
    "ita": "it",
    "italian": "it",
    "it": "it",
    "spa": "es",
    "spanish": "es",
    "es": "es",
    "ara": "ar",
    "arabic": "ar",
    "ar": "ar",
    "syr": "syr",
    "syriac": "syr",
    "mul": "en",
}

# Positive Kerala / Malabar / Malayalam / South-India historical anchors
KERALA_STRONG_RE = re.compile(
    r"(?:keral|malayal|malabar|travancor|thiruvithamk|calicut|kozhikod|trivandrum|"
    r"thiruvananthap|ernakulam|mattancherr|thrissur|trichur|palghat|palakkad|"
    r"quilon|kollam|alleppey|alappuzha|cannano|kannur|tellicherr|thalasser|"
    r"crangano|kodungallur|anjengo|kottayam|kasaragod|cherpu|ponnani|beypore|"
    r"malankara|syrian\s+christians?\s+(?:of|in)\s+(?:malabar|india|travancore)|"
    r"hortus\s+(?:indicus\s+)?malabar|gundert|paulinus|vatteluttu|kolezhuthu|"
    r"arabi[\s-]?malayalam|kochi\b|cochin\s+(?:state|royal|jews?|synagogue|diocese|"
    r"harbour|port|rajah|raja|government|census|manual|handbook|arch|episcop|malabar|travancore|india))",
    re.I,
)

# Known false-positive traps for Cochin / Malabar / Gundert / `mal` queries
COCHIN_CHINA_RE = re.compile(
    r"(?:cochin[\s-]?chin|cochinchin|cochineal|saigon|tonkin|tonquin|annam|vietnam|mekong|"
    r"cambod|indochin|poultry|fowl|bantam|chicken|h[oô]pital\s+cochin|"
    r"charles[\s-]?nicolas\s+cochin|augustin\s+cochin|denys\s+cochin|henry\s+cochin|"
    r"henri\s+cochin|jacques[\s-]?denis\s+cochin|les\s+cochin\b|monsieur\s+cochin|"
    r"abb[eé]\s+cochin|m\.\s*cochin\b|cochin\s+le\s+fils|cochin\s+grav|"
    r"herculanum|iconologie\s+par\s+figures|voyage\s+d['’]italie|villes\s+d['’]artois|"
    r"malagasy|madagascar|tesitamenta|ny\s+teny\s+n['’]andriamanitra|"
    r"alte\s+geschichten\s+aus\s+hessen|dreißigj[aä]hrige\s+krieg\s+in\s+schwaben|"
    r"ludwig\s+uhland|christliche\s+liebesth[aä]tigkeit|china['’]s\s+missionsgemeinden|"
    r"missions[\s-]?bilder.*china|chinamission)",
    re.I,
)

MODERN_POSTER_NOISE_RE = re.compile(
    r"\b(?:hiv|aids\b|condom|contracepti|family\s+planning|polio\s+campaign|"
    r"immuniz|vaccin.*poster|world\s+health\s+organization|anti[\s-]?smoking|"
    r"red\s+striped\s+shirt|wikiconference|wikipedia|wikimedia|powerpoint|slides)\b",
    re.I,
)

EUROPEAN_KERALA_TOPIC_RE = re.compile(
    r"(?:malabar|malayal|malayalim|travancor|keral|calicut|trivandrum|tellicherr|"
    r"cannano|crangano|quilon|anjengo|diamper|hortus\s+(?:indicus\s+)?malabar|"
    r"tranquebar|st\.?\s*thomas|syrian\s+christ|cochin\s+(?:state|india|malabar|"
    r"jews?|synagogue|rajah|coast|c[oô]te|k[uü]ste|diocese)|"
    r"(?:hermann\s+gundert|rev\.?\s*h\.?\s*gundert)|"
    r"(?:ost[\s-]?indien|indes\s+orientales|indostan|hindustan|madras|mysore|canara|goa)"
    r".*(?:malabar|calicut|cochin|travancor|coromandel|mission|alphabet|grammar|dictionary|psalms|katechism|catechism))",
    re.I,
)

TUEBINGEN_SHELFMARK_RE = re.compile(r"^(?:11E|13E|33A|MaI|CiXII|CiXIV|GaXXXIV|Gk[A-Z]+)\d", re.I)


TDL_TITLE_PREFIX_RE = re.compile(r"^நூல்\s*[-:–—]\s*")

# Identical IA mirror uploads superseded by a cleaner primary record; retired CIDs stay decodable.
RETIRED_DUPLICATE_IDS = {
    # Wraps the exact same ACL-FTS_00568_Travancore_archaeological_series_1913_jp2.zip as cid 3057.
    "ia:tdl.40436-travancore-archaeological-series-vol-1",
}


def clean_title_text(raw: str) -> str:
  """Strips MARC non-sorting marks, Tamil Digital Library 'நூல் -' prefixes, and extra whitespace."""
  s = str(raw or "")
  s = re.sub(r"[\u0098\u009c˜œ]", "", s)
  s = TDL_TITLE_PREFIX_RE.sub("", s.strip())
  return re.sub(r"\s+", " ", s).strip()

MALAY_INDONESIAN_RE = re.compile(
    r"\b(?:bahasa\s+(?:melayu|indonesia)|indonesia|jakarta|malaysia|singapura|"
    r"pemahaman|bacaan|pelajaran|sejarah\s+melayu|kamus\s+(?:melayu|indonesia)|"
    r"hikayat|syair|pantun|surat\s+khabar|universiti|kementerian|pengajian)\b",
    re.I,
)

GOV_PUB_RE = re.compile(
    r"\b(?:travancore|cochin|madras|malabar)\b.*\b(?:archaeolog|manual|census|"
    r"administration\s+report|gazetteer|epigraph|inscriptions?|proclamation|"
    r"regulation|almanac|directory|settlement|survey|legislative|state\s+manual|"
    r"government\s+press|trivandrum\s+sanskrit\s+series|srivanchi|sri\s+mulam)\b",
    re.I,
)

# Flagship curated Kerala historical records (fixes DLI typos & reprint dates).
SEED_ITEMS = [
    # --- Travancore Archaeological Series (complete core volumes on IA) ---
    {
        "source": "ia",
        "sourceId": "acl-fts-00568-travancore-archaeological-series-1913",
        "title": "Travancore Archaeological Series, Vol. I (1910 to 1913)",
        "altTitle": "ACL FTS 00568 Travancore Archaeological Series Vol. 1 (TAS)",
        "year": 1910,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 395,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "tdl.11218-travancore-archaeological-series-vol-1",
        "title": "Travancore Archaeological Series, Vol. I (1988 Reprint, New Edn.)",
        "altTitle": "Travancore Archaeological Series Vol. 1 (TAS), Department of Cultural Publications, Government of Kerala, Trivandrum / Thiruvananthapuram, 1988",
        "year": 1988,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 430,
        # IA ran Tamil-only OCR (`-l tam`) over Latin-script pages.
        "ocr": None,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.367517",
        "title": "Travancore Archaeological Series, Vol. I, Parts VII to XVI",
        "altTitle": "Travancore Archaeological Series Vol. 1 Parts 7 to 16 (TAS)",
        "year": 1911,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 182,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "dlyi_travancore-archaeological-series-no-xii-two-inscriptions-of-vikramaditya-va",
        "title": "Travancore Archaeological Series, Vol. I, No. XII: Two Inscriptions of Vikramaditya-Varaguna (Paliyam Plates of the Vrishni-Kula)",
        "altTitle": "Travancore Archaeological Series Vol. 1 Part 12 (TAS) Paliyam Plates (1912 color scan)",
        "year": 1912,
        "type": "book",
        "lang": "en",
        "langs": ["en", "ta", "ml", "sa"],
        "authors": ["T. A. Gopinatha Rao"],
        "pageCount": 34,
        "pdBasis": "gov-pre1941",
    },
    {
        "source": "ia",
        "sourceId": "in.ernet.dli.2015.367520",
        "title": "Travancore Archaeological Series, Vol. II (Misbound with Vol. I Title Page)",
        "altTitle": "Trvancore Archeological Series Vol-1 DLI misbound scan containing Vol. II body (TAS)",
        "year": 1916,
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


def fetch_bytes(url: str, timeout: int = 20) -> bytes:
  req = urllib.request.Request(url, headers={"User-Agent": UA})
  with urllib.request.urlopen(req, timeout=timeout, context=CTX) as resp:
    return resp.read()


def fetch_json(url: str, timeout: int = 20) -> dict:
  return json.loads(fetch_bytes(url, timeout=timeout).decode("utf-8", "replace"))


def fetch_text(url: str, timeout: int = 20) -> str:
  return fetch_bytes(url, timeout=timeout).decode("utf-8", "replace")


def post_form_json(url: str, params: dict, timeout: int = 25) -> dict:
  body = urllib.parse.urlencode(params).encode("utf-8")
  req = urllib.request.Request(
      url,
      data=body,
      headers={
          "User-Agent": UA,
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
    for item in raw:
      y = extract_year(item)
      if y is not None:
        return y
    return None
  txt = str(raw)
  m = YEAR_RE.search(txt)
  if m:
    y = int(m.group(1))
    if 1450 <= y <= 2026:
      return y
  mc = CENTURY_RE.search(txt)
  if mc:
    c = int(mc.group(1))
    return (c - 1) * 100 + 50
  return None


def normalize_lang(raw, title: str = "") -> tuple[str, list[str]]:
  vals = raw if isinstance(raw, list) else ([raw] if raw else [])
  out: list[str] = []
  for v in vals:
    for token in re.split(r"[,;/|]+", str(v or "")):
      k = token.strip().lower()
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
    elif KANNADA_RE.search(title):
      out.append("kn")
    elif ARABIC_RE.search(title):
      out.append("ar")
    else:
      out.append("en")
  return out[0], out


def is_false_positive_kerala(title: str, authors: list[str] | None = None, extra: str = "") -> bool:
  """Filters out Cochin-China, French surname Cochin, cochineal, Malagasy, and Malay-Indonesian collisions."""
  joined = " ".join([title or "", " ".join(authors or []), extra or ""])
  if MALAYALAM_RE.search(joined):
    return False
  has_strong_kerala = bool(KERALA_STRONG_RE.search(joined))
  if COCHIN_CHINA_RE.search(joined) and not has_strong_kerala:
    return True
  if re.search(r"\bcochineal\b", joined, re.I):
    return True
  if re.search(r"\bmalabar\s+hill\b", joined, re.I) and not re.search(
      r"\b(?:kerala|travancore|malayalam|calicut|cochin|tellicherry|cannano)\b", joined, re.I
  ):
    return True
  if MALAY_INDONESIAN_RE.search(joined) and not has_strong_kerala:
    return True
  # Reject French engraver/writer surname "Cochin" when India/Kerala is absent
  if re.search(r"\bcochin\b", joined, re.I) and not has_strong_kerala:
    if not re.search(r"\b(?:india|indes|indien|oriental|ostindien|hindustan|madras|mysore|deccan|goa|ceylon)\b", joined, re.I):
      return True
  # Reject unrelated Gundert works (e.g., Calwer Verlag Swabia/Hesse books) lacking Hermann/Malayalam/India anchors
  if re.search(r"\bgundert\b", joined, re.I) and not has_strong_kerala:
    if not re.search(r"\b(?:hermann|mangalore|t[uü]bingen|india|indien|malayal|malabar)\b", joined, re.I):
      return True
  return False


def is_european_kerala_relevant(title: str, authors: list[str] | None = None, extra: str = "") -> bool:
  """Positive topical gate for European library catalogs (BSB, ÖNB, Heidelberg, e-rara)."""
  if is_false_positive_kerala(title, authors, extra):
    return False
  joined = " ".join([title or "", " ".join(authors or []), extra or ""])
  if MALAYALAM_RE.search(joined):
    return True
  # Reject generic European chronicles / German Swabia/Hesse books / operas unless explicitly Malabar/Malayalam/Kerala
  if re.search(r"\b(?:cochin,\s*charles|charles[\s-]?nicolas|herculanum|artois|hessen|schwaben|uhland|türckischer|turckischer)\b", joined, re.I):
    return False
  return bool(EUROPEAN_KERALA_TOPIC_RE.search(joined))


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


def _extract_iiif_summary(manifest: dict) -> tuple[int, str, str]:
  """Returns (page_count, first_canvas_thumb_320, label) from a IIIF v2/v3 manifest."""
  label_raw = manifest.get("label")
  label = ""
  if isinstance(label_raw, str):
    label = label_raw.strip()
  elif isinstance(label_raw, list) and label_raw:
    label = str(label_raw[0]).strip()
  elif isinstance(label_raw, dict):
    for k in ("ml", "en", "none", "de", "fr", "la"):
      if label_raw.get(k):
        v = label_raw[k]
        label = str(v[0] if isinstance(v, list) else v).strip()
        break
    if not label and label_raw:
      v = next(iter(label_raw.values()))
      label = str(v[0] if isinstance(v, list) else v).strip()

  # IIIF v3
  if isinstance(manifest.get("items"), list) and manifest["items"]:
    items = manifest["items"]
    thumb = ""
    c0 = items[0]
    try:
      body = (((c0.get("items") or [{}])[0].get("items") or [{}])[0]).get("body") or {}
      svc = body.get("service")
      if isinstance(svc, list):
        svc = svc[0]
      base = (svc.get("id") or svc.get("@id") or "") if isinstance(svc, dict) else ""
      if base:
        thumb = base.rstrip("/") + "/full/320,/0/default.jpg"
      elif body.get("id"):
        thumb = str(body["id"])
    except Exception:
      pass
    return len(items), thumb, label

  # IIIF v2
  seqs = manifest.get("sequences") or []
  if isinstance(seqs, list) and seqs:
    canvases = seqs[0].get("canvases") or []
    thumb = ""
    if canvases:
      try:
        res = (canvases[0].get("images") or [{}])[0].get("resource") or {}
        svc = res.get("service")
        if isinstance(svc, list):
          svc = svc[0]
        base = (svc.get("@id") or svc.get("id") or "") if isinstance(svc, dict) else ""
        if base:
          thumb = base.rstrip("/") + "/full/320,/0/default.jpg"
        elif res.get("@id"):
          thumb = str(res["@id"])
      except Exception:
        pass
    return len(canvases), thumb, label

  return 0, "", label


IA_OCR_FORMATS = {
    "DjVuTXT", "hOCR", "OCR Page Index", "OCR Search Text", "Abbyy GZ", "Djvu XML", "chOCR",
}
IA_TESS_LANG_MAP = {
    "mal": "ml", "eng": "en", "enm": "en", "san": "sa", "tam": "ta", "kan": "kn",
    "hin": "hi", "tel": "te", "ben": "bn", "ara": "ar", "urd": "ur", "mar": "mr",
    "guj": "gu", "ori": "or", "pan": "pa", "sin": "si", "syr": "syr", "heb": "he",
    "deu": "de", "ger": "de", "frk": "de", "deu_frak": "de", "fra": "fr", "fre": "fr",
    "lat": "la", "por": "pt", "nld": "nl", "dut": "nl", "ita": "it", "spa": "es",
    "ell": "el", "grc": "el", "rus": "ru",
}
IA_NATIVE_SCRIPTS = {
    "Malayalam": "ml", "Tamil": "ta", "Kannada": "kn", "Devanagari": "sa",
    "Telugu": "te", "Bengali": "bn", "Arabic": "ar", "Syriac": "syr", "Hebrew": "he",
}


IA_LATIN_TESS_CODES = {
    "eng", "enm", "deu", "ger", "frk", "deu_frak", "fra", "fre",
    "lat", "por", "nld", "dut", "ita", "spa", "latin",
}


def is_ia_ocr_script_mismatched(ocr_params: str, det_script) -> bool:
  """Returns True when Tesseract ran solely non-Latin models on a page set detected purely as Latin."""
  m = re.search(r"-l\s+([a-zA-Z0-9_+]+)", str(ocr_params or ""))
  if not m:
    return False
  toks = [t.lower() for t in m.group(1).split("+") if t]
  if not toks or any(t in IA_LATIN_TESS_CODES for t in toks):
    return False
  raw_scripts = det_script if isinstance(det_script, list) else ([det_script] if det_script else [])
  scripts = [str(s).strip().lower() for s in raw_scripts if str(s).strip()]
  return scripts == ["latin"]


def normalize_existing_ia_record(it: dict) -> bool:
  """Cleans noisy catalog prefixes on an IA item and fixes false Tamil lang tags on Latin titles."""
  if it.get("source") != "ia":
    return False
  orig = str(it.get("title") or "")
  cleaned = clean_title_text(orig)
  if not cleaned or cleaned == orig:
    return False
  it["title"] = cleaned
  if str(it.get("sourceId") or "").startswith("tdl.") and it.get("lang") == "ta" and not TAMIL_RE.search(cleaned):
    lang, langs = normalize_lang(None, cleaned)
    it["lang"] = lang
    it["langs"] = langs
  return True


def backfill_ia_metadata(items: list[dict], filter_substr: str = "") -> tuple[int, int, int]:
  """Fills missing IA page counts (`imagecount` or `_jp2.zip` `filecount`) and clears mismatched OCR tags."""
  targets = [
      it for it in items
      if it.get("source") == "ia"
      and (not it.get("pageCount") or str(it.get("sourceId") or "").startswith("tdl."))
      and (not filter_substr or filter_substr in str(it.get("sourceId") or "").lower())
  ]
  if not targets:
    return 0, 0, 0
  print(f"  [ia-backfill] querying metadata for {len(targets)} IA items...")

  def probe(it: dict):
    ident = it["sourceId"]
    try:
      data = fetch_json(f"https://archive.org/metadata/{urllib.parse.quote(ident)}", timeout=18)
    except Exception:
      return ident, None, False
    meta = data.get("metadata") or {}
    files = data.get("files") or []
    raw_ic = str(meta.get("imagecount") or "").strip()
    pp = int(raw_ic) if raw_ic.isdigit() and int(raw_ic) > 0 else None
    if pp is None:
      jp2 = next((f for f in files if str(f.get("name") or "").endswith("_jp2.zip")), None)
      raw_fc = str((jp2 or {}).get("filecount") or "").strip()
      if raw_fc.isdigit() and int(raw_fc) > 0:
        pp = int(raw_fc)
    mismatched = is_ia_ocr_script_mismatched(meta.get("ocr_parameters"), meta.get("ocr_detected_script"))
    return ident, pp, mismatched

  by_id = {it["sourceId"]: it for it in targets}
  pp_filled = 0
  ocr_cleared = 0
  ocr_synced = 0
  done = 0
  with ThreadPoolExecutor(max_workers=16) as ex:
    for ident, pp, mismatched in ex.map(probe, targets):
      done += 1
      it = by_id[ident]
      if pp and not it.get("pageCount"):
        it["pageCount"] = pp
        pp_filled += 1
      if mismatched and it.get("ocr") is not None:
        it["ocr"] = None
        ocr_cleared += 1
      elif not mismatched and isinstance(it.get("ocr"), dict) and it.get("pageCount") and not it["ocr"].get("p"):
        it["ocr"]["p"] = int(it["pageCount"])
        it["ocr"].pop("f", None)
        ocr_synced += 1
      if done % 200 == 0 or done == len(targets):
        print(f"  [ia-backfill] {done}/{len(targets)} (pageCount+{pp_filled}, ocrCleared={ocr_cleared}, ocrSynced={ocr_synced})")
  return pp_filled, ocr_cleared, ocr_synced


def extract_ia_ocr_meta(doc: dict, langs: list[str], page_count: int | None) -> dict | None:
  """Extracts compact OCR metadata `{p, s, f?}` from an IA Solr doc."""
  fmts = doc.get("format") or []
  if isinstance(fmts, str):
    fmts = [fmts]
  if not (set(fmts) & IA_OCR_FORMATS):
    return None
  params = str(doc.get("ocr_parameters") or "")
  if is_ia_ocr_script_mismatched(params, doc.get("ocr_detected_script")):
    return None
  engine = str(doc.get("ocr") or "").lower()
  det_script = str(doc.get("ocr_detected_script") or "")
  det_lang = str(doc.get("ocr_detected_lang") or "").lower()
  ocr_langs: list[str] = []
  m = re.search(r"-l\s+([a-zA-Z0-9_+]+)", params)
  if m:
    for tok in m.group(1).split("+"):
      code = IA_TESS_LANG_MAP.get(tok.lower())
      if code and code not in ocr_langs:
        ocr_langs.append(code)
  if not ocr_langs:
    eur_codes = ("en", "de", "fr", "la", "pt", "nl", "it", "es")
    if "abbyy" in engine or "finereader" in engine:
      ocr_langs = [lc for lc in langs if lc in eur_codes] or ["en"]
    elif "tesseract" in engine:
      if det_script in IA_NATIVE_SCRIPTS:
        ocr_langs = [IA_NATIVE_SCRIPTS[det_script]]
      elif det_lang in (*eur_codes, "ml", "ta", "kn", "sa", "hi"):
        ocr_langs = [det_lang]
      else:
        ocr_langs = [lc for lc in langs if lc and lc != "und"] or ["en"]
    else:
      ocr_langs = [lc for lc in langs if lc in eur_codes]
      if not ocr_langs:
        ocr_langs = [IA_NATIVE_SCRIPTS[det_script]] if det_script in IA_NATIVE_SCRIPTS else ["en"]
  p = page_count or 0
  return {"p": p, "s": ocr_langs, "f": 1} if p == 0 else {"p": p, "s": ocr_langs}


def fetch_gpura_ocr_summary() -> dict[str, dict]:
  """Fetches compact Granthappura Corpus OCR page/language metadata keyed by gpura slug."""
  try:
    corpus = fetch_json("https://beniza.github.io/gpura-corpus/specimen/index.json", timeout=20)
  except Exception as exc:
    print(f"[warn] gpura-corpus OCR summary fetch failed: {exc}", file=sys.stderr)
    return {}
  if not isinstance(corpus, list):
    return {}
  aliases = {"american-aikyanadu-1971": "1971-american-aikyanadinte-charithram"}
  out: dict[str, dict] = {}
  for c in corpus:
    cid = str((c or {}).get("item") or "").strip()
    pages = int((c or {}).get("pages") or 0)
    if not cid or pages <= 0:
      continue
    slug = aliases.get(cid, cid)
    m = re.search(r"/iiif/\d+/([^/]+?)__$", str(c.get("image_base") or ""))
    if m and slug == cid:
      cand = urllib.parse.unquote(m.group(1))
      if cand:
        slug = cand
    tot = int(c.get("pages_total") or pages)
    lg = str(c.get("language_group") or "").strip()
    if lg == "Malayalam":
      s_codes = ["ml"]
    elif lg == "English":
      s_codes = ["en"]
    elif lg == "Malayalam+English":
      s_codes = ["ml", "en"]
    elif lg == "German":
      s_codes = ["de"]
    else:
      s_codes = ["ml"]
    entry: dict = {"p": pages, "s": s_codes}
    if tot and tot != pages:
      entry["t"] = tot
    out[slug] = entry
  return out


def harvest_internet_archive(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Paginated harvester across open PD Kerala & Malayalam collections on Internet Archive."""
  blocked_cols = {
      "inlibrary",
      "printdisabled",
      "kerala-archives",
      "gazetteofindia",
      "legislaturesofindia",
  }
  base_excl = (
      " AND mediatype:texts AND NOT collection:inlibrary AND NOT collection:printdisabled"
      " AND NOT collection:kerala-archives AND NOT collection:gazetteofindia"
      " AND NOT collection:legislaturesofindia"
  )
  # Tuple: (tag, solr_query, max_pages, rows_per_page, default_pd_basis, max_year, allow_undated, require_kerala_signal)
  queries = [
      (
          "ia-tas",
          'title:("Travancore Archaeological" OR "Trvancore Archeological" OR "Travancore Archeological")' + base_excl,
          2,
          100,
          "gov-pre1941",
          1940,
          True,
          False,
      ),
      (
          "ia-pli-kerala-rare",
          "identifier:pli.kerala.rare* AND date:[1500 TO 1930]" + base_excl,
          4,
          400,
          "pre1931",
          1930,
          False,
          False,
      ),
      (
          "ia-pli-kerala-rare-gov",
          "identifier:pli.kerala.rare* AND date:[1931 TO 1940]" + base_excl,
          2,
          250,
          "gov-pre1941",
          1940,
          False,
          False,
      ),
      (
          "ia-google-kerala",
          "scanner:google AND (travancore OR malabar OR cochin OR kerala OR malayalam OR calicut OR gundert)"
          " AND date:[1500 TO 1930]" + base_excl,
          4,
          300,
          "pre1931",
          1930,
          False,
          False,
      ),
      (
          "ia-dli-sok-pre1931",
          "(collection:digitallibraryindia OR collection:ServantsOfKnowledge)"
          " AND (travancore OR malabar OR cochin OR kerala OR malayalam OR gundert OR calicut OR trivandrum)"
          " AND date:[1500 TO 1930]" + base_excl,
          8,
          400,
          "pre1931",
          1930,
          False,
          False,
      ),
      (
          "ia-dli-sok-gov",
          "(collection:digitallibraryindia OR collection:ServantsOfKnowledge)"
          " AND (travancore OR cochin OR malabar OR kerala)"
          " AND (manual OR archaeological OR report OR census OR gazetteer OR inscription OR proclamation OR sanskrit)"
          " AND date:[1931 TO 1940]" + base_excl,
          3,
          300,
          "gov-pre1941",
          1940,
          False,
          False,
      ),
      (
          "ia-malayalam-lang",
          "(language:mal OR language:Malayalam OR collection:booksbylanguage_malayalam)"
          " AND date:[1500 TO 1930]" + base_excl,
          5,
          400,
          "pre1931",
          1930,
          False,
          True,
      ),
      (
          "ia-open-kerala-title",
          '(title:(travancore OR malabar OR malayalam OR kerala OR calicut OR trivandrum OR tellicherry OR anjengo OR cranganore OR quilon OR "hortus malabaricus")'
          " OR (title:cochin AND (india OR state OR kerala OR malabar OR travancore OR rajah OR jews OR diocese OR harbour)))"
          " AND date:[1500 TO 1930]" + base_excl,
          6,
          400,
          "pre1931",
          1930,
          False,
          False,
      ),
      (
          "ia-gundert",
          '(gundert OR "basel mission") AND (malayalam OR malabar OR kerala OR tellicherry OR mangalore OR tubingen OR tuebingen)'
          " AND date:[1500 TO 1930]" + base_excl,
          3,
          300,
          "pre1931",
          1930,
          False,
          False,
      ),
      (
          "ia-malayalam-heritage",
          "(collection:MalayalamHeritage OR collection:malankara-orthodox-syrian-church)"
          " AND date:[1500 TO 1930]" + base_excl,
          2,
          300,
          "pre1931",
          1930,
          False,
          False,
      ),
  ]

  items: list[dict] = []
  for tag, q, max_pages, rows_per_page, default_pd, max_year, allow_undated, check_malay in queries:
    added = 0
    scanned = 0
    for page in range(1, max_pages + 1):
      qs = urllib.parse.urlencode(
          {
              "q": q,
              "fl[]": [
                  "identifier",
                  "title",
                  "date",
                  "creator",
                  "language",
                  "imagecount",
                  "collection",
                  "subject",
                  "description",
                  "format",
                  "ocr",
                  "ocr_parameters",
                  "ocr_detected_script",
                  "ocr_detected_lang",
              ],
              "rows": rows_per_page,
              "page": page,
              "sort[]": "date asc",
              "output": "json",
          },
          doseq=True,
      )
      try:
        res = fetch_json(f"https://archive.org/advancedsearch.php?{qs}", timeout=25)
      except Exception as exc:
        print(f"[warn] {tag} p{page} failed: {exc}", file=sys.stderr)
        break
      resp = res.get("response") or {}
      docs = resp.get("docs") or []
      scanned += len(docs)
      if not docs:
        break
      for d in docs:
        ident = str(d.get("identifier") or "").strip()
        if not ident or f"ia:{ident}" in seen_ids or f"ia:{ident}" in RETIRED_DUPLICATE_IDS:
          continue
        cols = {str(c).lower() for c in (d.get("collection") or [])}
        if cols & blocked_cols:
          continue
        # Skip 0-page metadata-only stubs
        raw_ic = str(d.get("imagecount") or "").strip()
        if raw_ic == "0":
          continue
        page_count = int(raw_ic) if raw_ic.isdigit() else None

        raw_title = d.get("title")
        title = clean_title_text(
            raw_title[0] if isinstance(raw_title, list) and raw_title else (raw_title or ident)
        )
        raw_creator = d.get("creator")
        authors = (
            [str(x).strip() for x in raw_creator if str(x).strip()]
            if isinstance(raw_creator, list)
            else ([str(raw_creator).strip()] if raw_creator else [])
        )
        subj_str = " ".join(str(x) for x in (d.get("subject") or [])) if isinstance(d.get("subject"), list) else str(d.get("subject") or "")
        desc_str = " ".join(str(x) for x in (d.get("description") or [])) if isinstance(d.get("description"), list) else str(d.get("description") or "")
        extra_ctx = f"{ident} {subj_str} {desc_str[:300]}"

        year = extract_year(d.get("date")) or extract_year(title)
        if year is not None and year > max_year:
          continue
        if not allow_undated and year is None:
          continue
        if tag in ("ia-pli-kerala-rare-gov", "ia-dli-sok-gov"):
          # Only accept 1931..1940 items that are genuine official/government/series publications
          if year and year > 1930 and not GOV_PUB_RE.search(f"{title} {extra_ctx}"):
            continue

        if is_false_positive_kerala(title, authors, extra_ctx):
          continue
        if check_malay:
          # Guard against ISO-639 `mal` / Malay-Indonesian mislabeling on IA
          has_ml_signal = (
              bool(MALAYALAM_RE.search(title))
              or bool(KERALA_STRONG_RE.search(f"{title} {extra_ctx}"))
              or ident.lower().startswith(("pli.kerala.", "dli.mal.", "dli.gk", "in.ernet.dli."))
              or bool(cols & {"booksbylanguage_malayalam", "malayalamheritage", "malankara-orthodox-syrian-church"})
          )
          if not has_ml_signal:
            continue

        dk = norm_dedup_key(title)
        if (dk, year) in gpura_keys:
          continue

        lang, langs = normalize_lang(d.get("language"), title)
        media_type = (
            "manuscript"
            if re.search(r"(?:^|\.)MaI\d", ident)
            or re.search(r"\b(palm[\s-]?leaf|manuscript|papier,\s*gebunden)\b", title, re.I)
            else "book"
        )
        if year is not None and year <= 1900:
          pd_basis = "pre1901"
        elif default_pd == "gov-pre1941":
          pd_basis = "gov-pre1941"
        else:
          pd_basis = "pre1931"

        seen_ids.add(f"ia:{ident}")
        ia_rec = {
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
        }
        ia_ocr = extract_ia_ocr_meta(d, langs, page_count)
        if ia_ocr:
          ia_rec["ocr"] = ia_ocr
        items.append(ia_rec)
        added += 1
      num_found = int(resp.get("numFound") or 0)
      if page * rows_per_page >= num_found:
        break
    print(f"  [{tag}] +{added} items (scanned {scanned})")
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
    if re.fullmatch(r"(?:unknown(?:\s+author)?(?:\s+unknown(?:\s+author)?)?|anonymous|none|n/a)", p, re.I):
      continue
    if norm_t and norm_dedup_key(p) == norm_t:
      continue
    lk = p.lower()
    if lk not in seen:
      seen.add(lk)
      out.append(p)
  return out[:4]


def fetch_wikisource_index_and_wikidata(
    index_files: list[str], wiki_host: str = "ml.wikisource.org", index_prefix: str = "സൂചിക"
) -> tuple[dict[str, dict[str, str]], dict[str, dict]]:
  """Batch-fetches Wikisource Index template fields and linked Wikidata items."""
  index_meta: dict[str, dict[str, str]] = {}
  qids: set[str] = set()
  batch_size = 45
  for i in range(0, len(index_files), batch_size):
    batch = index_files[i : i + batch_size]
    params = {
        "action": "query",
        "titles": "|".join(f"{index_prefix}:{f}" for f in batch),
        "prop": "revisions",
        "rvprop": "content",
        "rvslots": "main",
        "format": "json",
    }
    try:
      data = post_form_json(f"https://{wiki_host}/w/api.php", params)
    except Exception as exc:
      print(f"[warn] {wiki_host} index batch {i} failed: {exc}", file=sys.stderr)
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
        "languages": "ml|en|ta|sa|kn",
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


def _batch_fetch_commons_files(file_names: list[str]) -> list[dict]:
  """Batch-fetches Commons imageinfo & categories for a list of filenames."""
  out: list[dict] = []
  batch_size = 35
  for i in range(0, len(file_names), batch_size):
    batch = file_names[i : i + batch_size]
    params = {
        "action": "query",
        "titles": "|".join(f"File:{f}" for f in batch),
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
    for pg in ((data.get("query") or {}).get("pages") or {}).values():
      if "missing" not in pg:
        out.append(pg)
  return out


def harvest_wikisource(
    seen_ids: set[str], gpura_keys: set[tuple[str, int | None]], ws_commons_files: set[str]
) -> list[dict]:
  """Harvests proofread PD/CC books across ml, en, sa, kn, and ta Wikisource editions."""
  items: list[dict] = []

  # 1. Malayalam Wikisource (enumerate all സൂചിക: Index pages)
  ml_files: list[str] = []
  apcontinue = ""
  for _ in range(6):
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
          ml_files.append(fname)
    apcontinue = ((data.get("continue") or {}).get("apcontinue")) or ""
    if not apcontinue:
      break

  index_meta, wd_meta = fetch_wikisource_index_and_wikidata(ml_files, "ml.wikisource.org", "സൂചിക")
  ml_added = 0
  for pg in _batch_fetch_commons_files(ml_files):
    raw_title = str(pg.get("title") or "")
    fname = raw_title[5:].replace(" ", "_") if raw_title.startswith("File:") else raw_title.replace(" ", "_")
    if not fname or f"ws:{fname}" in seen_ids:
      continue
    cats = {str(c.get("title") or "").lower() for c in (pg.get("categories") or [])}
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
    is_open_lic = any(k in lic for k in ("public domain", "pd", "cc0", "cc-by", "cc by"))
    is_pd = (
        is_gundert
        or (year is not None and year <= 1930)
        or (is_open_lic and (year is None or year <= 1955))
    )
    if not is_pd:
      continue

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
    ws_commons_files.add(fname)
    pd_basis = "pre1901" if (year is not None and year <= 1900) else ("pre1931" if (year is not None and year <= 1930) else "allowlist")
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
        "pdBasis": pd_basis,
    }
    if alt_title:
      rec["altTitle"] = alt_title
    items.append(rec)
    ml_added += 1
  print(f"  [ml.wikisource] +{ml_added} proofread PD/CC books (scanned {len(ml_files)} Index pages)")

  # 2. Multilingual Wikisource editions (en, sa, kn, ta) for Kerala/Malabar/Malayalam/Kerala-school works
  editions = [
      ("en", "en.wikisource.org", "106", "Index", "malabar OR travancore OR malayalam OR cochin OR kerala OR gundert"),
      ("sa", "sa.wikisource.org", "106", "अनुक्रमणिका", "केरल OR मलय OR तन्त्रसंग्रह OR युक्तिभाष OR लग्न OR चन्द्र OR सिद्धान्त OR नारदीय"),
      ("kn", "kn.wikisource.org", "106", "ಪರಿವಿಡಿ", "ಮಲಯಾಳಂ OR ಕೇರಳ OR ಮಲಬಾರ್ OR ಕೊಚ್ಚಿ OR ತುಳು"),
      ("ta", "ta.wikisource.org", "252", "அட்டவணை", "மலையாளம் OR கேரள OR திருவிதாங்கூர் OR கொச்சி OR மலபார் OR சேர"),
  ]
  for lang_code, host, ns, idx_pref, q in editions:
    found_files: list[str] = []
    qs = urllib.parse.urlencode({
        "action": "query",
        "list": "search",
        "srsearch": q,
        "srnamespace": ns,
        "srlimit": "50",
        "format": "json",
    })
    try:
      data = fetch_json(f"https://{host}/w/api.php?{qs}")
    except Exception as exc:
      print(f"[warn] {host} search failed: {exc}", file=sys.stderr)
      continue
    for hit in (data.get("query") or {}).get("search") or []:
      t = str(hit.get("title") or "")
      if ":" in t:
        fn = t.split(":", 1)[1].strip().replace(" ", "_")
        if fn.lower().endswith((".pdf", ".djvu")):
          found_files.append(fn)
    if not found_files:
      print(f"  [{host}] +0 items")
      continue
    ed_idx, ed_wd = fetch_wikisource_index_and_wikidata(found_files, host, idx_pref)
    ed_added = 0
    for pg in _batch_fetch_commons_files(found_files):
      raw_t = str(pg.get("title") or "")
      fname = raw_t[5:].replace(" ", "_") if raw_t.startswith("File:") else raw_t.replace(" ", "_")
      sid = f"{lang_code}:{fname}"
      if not fname or f"ws:{sid}" in seen_ids or fname in ws_commons_files:
        continue
      cats = {str(c.get("title") or "").lower() for c in (pg.get("categories") or [])}
      if any("gpura" in c or "granthappura" in c for c in cats):
        continue
      ii = (pg.get("imageinfo") or [{}])[0]
      ext = ii.get("extmetadata") or {}
      desc = re.sub(r"<[^>]+>", " ", str((ext.get("ImageDescription") or {}).get("value") or "")).strip()
      raw_artist = str((ext.get("Artist") or {}).get("value") or "")
      date_val = re.sub(r"<[^>]+>", " ", str((ext.get("DateTimeOriginal") or {}).get("value") or "")).strip()
      idx_f = ed_idx.get(fname, {})
      wd_f = ed_wd.get(idx_f.get("wikidata_item", ""), {})
      year = (
          extract_year(idx_f.get("year"))
          or wd_f.get("year")
          or extract_year(date_val)
          or extract_year(fname)
          or extract_year(desc)
      )
      if year is not None and year > 1940:
        continue
      stem_title = re.sub(r"\.(pdf|djvu)$", "", fname, flags=re.I).replace("_", " ").strip()
      clean_title = idx_f.get("title") or wd_f.get("en") or wd_f.get("ml") or stem_title
      authors = [idx_f[k] for k in ("author", "editor", "translator") if idx_f.get(k)] or clean_commons_authors(raw_artist, clean_title)
      if is_false_positive_kerala(clean_title, authors, desc):
        continue
      dk = norm_dedup_key(clean_title)
      if (dk, year) in gpura_keys:
        continue
      thumb = str(ii.get("thumburl") or "").split("?")[0]
      page_count = int(ii["pagecount"]) if ii.get("pagecount") else None
      lang, langs = normalize_lang(lang_code, clean_title)
      seen_ids.add(f"ws:{sid}")
      ws_commons_files.add(fname)
      items.append({
          "source": "ws",
          "sourceId": sid,
          "title": clean_title,
          "year": year,
          "type": "book",
          "lang": lang,
          "langs": langs,
          "authors": authors[:4],
          "pageCount": page_count,
          "thumb": thumb,
          "pdBasis": "pre1901" if (year is not None and year <= 1900) else ("pre1931" if (year is not None and year <= 1930) else "allowlist"),
      })
      ed_added += 1
    print(f"  [{host}] +{ed_added} items (scanned {len(found_files)} Index pages)")
  return items


def harvest_wikimedia_commons(
    seen_ids: set[str], gpura_keys: set[tuple[str, int | None]], ws_commons_files: set[str]
) -> list[dict]:
  """Harvests standalone multi-page PD/CC Kerala, Malayalam & Gundert PDF/DjVu scans from Wikimedia Commons."""
  candidate_files: list[str] = []
  cand_set: set[str] = set()

  def add_cand(raw_title: str) -> None:
    fn = raw_title[5:].replace(" ", "_") if raw_title.startswith("File:") else raw_title.replace(" ", "_")
    if fn and fn.lower().endswith((".pdf", ".djvu")) and fn not in cand_set and fn not in ws_commons_files:
      cand_set.add(fn)
      candidate_files.append(fn)

  # 1. Authoritative Commons categories (Hermann Gundert Collection & Malayalam books)
  categories = [
      "Category:Hermann_Gundert",
      "Category:Books_from_Hermann_Gundert_Collection",
      "Category:Hermann_Gundert_Portal",
      "Category:Malayalam_books",
      "Category:Books_in_Malayalam",
      "Category:Books_about_Kerala",
      "Category:Books_about_Travancore",
      "Category:Books_about_Malabar",
  ]
  for cat in categories:
    cmcontinue = ""
    for _ in range(4):
      params = {
          "action": "query",
          "list": "categorymembers",
          "cmtitle": cat,
          "cmnamespace": "6",
          "cmlimit": "500",
          "format": "json",
      }
      if cmcontinue:
        params["cmcontinue"] = cmcontinue
      try:
        data = fetch_json("https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode(params))
      except Exception:
        break
      for m in (data.get("query") or {}).get("categorymembers") or []:
        add_cand(str(m.get("title") or ""))
      cmcontinue = ((data.get("continue") or {}).get("cmcontinue")) or ""
      if not cmcontinue:
        break

  # 2. Full-text Commons PDF/DjVu search (excluding gpura mirrors)
  search_queries = [
      "filetype:office|djvu (malayalam OR travancore OR malabar OR kerala OR gundert) -gpura -granthappura",
      'filetype:office|djvu (cochin OR calicut OR trivandrum OR "hortus malabaricus" OR malankara) -gpura -granthappura',
  ]
  for sq in search_queries:
    sroffset = 0
    for _ in range(6):
      params = {
          "action": "query",
          "list": "search",
          "srsearch": sq,
          "srnamespace": "6",
          "srlimit": "100",
          "sroffset": str(sroffset),
          "format": "json",
      }
      try:
        data = fetch_json("https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode(params))
      except Exception:
        break
      hits = (data.get("query") or {}).get("search") or []
      for h in hits:
        add_cand(str(h.get("title") or ""))
      nxt = (data.get("continue") or {}).get("sroffset")
      if nxt is None or not hits:
        break
      sroffset = int(nxt)

  items: list[dict] = []
  for pg in _batch_fetch_commons_files(candidate_files):
    raw_t = str(pg.get("title") or "")
    fname = raw_t[5:].replace(" ", "_") if raw_t.startswith("File:") else raw_t.replace(" ", "_")
    if not fname or f"commons:{fname}" in seen_ids or fname in ws_commons_files:
      continue
    cats = {str(c.get("title") or "").lower() for c in (pg.get("categories") or [])}
    if any("gpura" in c or "granthappura" in c for c in cats):
      continue
    ii = (pg.get("imageinfo") or [{}])[0]
    page_count = int(ii["pagecount"]) if ii.get("pagecount") else 0
    # Only multi-page publications (>=2 pages) so single-page diagrams/modern brochures stay out
    if page_count < 2:
      continue
    ext = ii.get("extmetadata") or {}
    lic = str((ext.get("LicenseShortName") or {}).get("value") or "").lower()
    desc = re.sub(r"<[^>]+>", " ", str((ext.get("ImageDescription") or {}).get("value") or "")).strip()
    raw_artist = str((ext.get("Artist") or {}).get("value") or "")
    date_val = re.sub(r"<[^>]+>", " ", str((ext.get("DateTimeOriginal") or {}).get("value") or "")).strip()

    is_gundert = any("gundert" in c or "tübingen" in c or "tuebingen" in c for c in cats) or bool(
        TUEBINGEN_SHELFMARK_RE.match(fname)
    )
    # Deduplicate against Internet Archive if this Commons file is a direct `(IA <id>)` mirror
    m_ia_mirror = re.search(r"_\(IA_([^)]+)\)\.(?:pdf|djvu)$", fname, re.I)
    if m_ia_mirror and f"ia:{m_ia_mirror.group(1)}" in seen_ids:
      continue

    stem_title = re.sub(r"\.(pdf|djvu)$", "", fname, flags=re.I).replace("_", " ").strip()
    cat_blob = " ".join(cats)
    meta_blob = f"{stem_title} {cat_blob} {desc[:400]}"

    # CRITICAL: Reject non-Kerala full-text OCR hits (e.g., House of Lords, John Adams Library)
    # Require a genuine Kerala/Malayalam/Malabar/Travancore/Gundert signal in metadata/title/categories.
    has_kerala_meta = (
        is_gundert
        or bool(MALAYALAM_RE.search(meta_blob))
        or bool(KERALA_STRONG_RE.search(meta_blob))
        or bool(re.search(r"\b(?:kerala|malayalam|malabar|travancore|calicut|trivandrum|cochin\s+state|cochin\s+jews|syrian\s+christians)\b", meta_blob, re.I))
    )
    if not has_kerala_meta:
      continue
    if m_ia_mirror and not (is_gundert or MALAYALAM_RE.search(stem_title) or KERALA_STRONG_RE.search(stem_title)):
      # For `(IA ...)` re-uploads, require the actual book title (not just a category tag) to be Kerala/Malayalam
      continue

    # Prefer explicit 4-digit year in filename (e.g., `_1868.djvu`), then DateTimeOriginal, then description
    fname_yr_m = re.search(r"(?:^|[^0-9])(1[5-9]\d{2}|20[0-2]\d)(?:[^0-9]|$)", fname)
    year = (
        (int(fname_yr_m.group(1)) if fname_yr_m else None)
        or extract_year(date_val)
        or extract_year(desc)
    )
    if year is not None and year > 1955 and not is_gundert:
      continue
    is_open_lic = any(k in lic for k in ("public domain", "pd", "cc0", "cc-by", "cc by"))
    if not (is_gundert or (year is not None and year <= 1930) or (is_open_lic and (year is None or year <= 1955))):
      continue

    if MODERN_POSTER_NOISE_RE.search(f"{stem_title} {desc[:250]}"):
      continue
    if re.search(r"\b(?:brochure|newsletter|annual\s+report\s+20\d\d|presentation)\b", f"{stem_title} {desc[:200]}", re.I):
      continue

    # Enrich bare Tübingen shelfmark filenames (e.g. `MaI765-01` -> `തലശ്ശേരി രേഖകൾ (MaI765-01)`)
    clean_title = stem_title
    if TUEBINGEN_SHELFMARK_RE.match(fname) and desc:
      first_line = re.sub(r"^(?:Malayalam|English|German|Description|Title)\s*:\s*", "", desc.split("\n")[0], flags=re.I).strip()
      first_line = re.sub(r"\s+", " ", first_line).strip(" .:-")
      if 3 <= len(first_line) <= 95 and norm_dedup_key(first_line) != norm_dedup_key(stem_title):
        clean_title = f"{first_line} ({stem_title})"
      elif len(first_line) > 95:
        short_d = first_line[:92].rsplit(" ", 1)[0].strip(" ,.;:-")
        if short_d:
          clean_title = f"{short_d} ({stem_title})"

    authors = clean_commons_authors(raw_artist, clean_title) or (
        ["Hermann Gundert Collection"] if is_gundert else []
    )
    if is_false_positive_kerala(clean_title, authors, desc[:400]):
      continue
    dk = norm_dedup_key(clean_title)
    if (dk, year) in gpura_keys or (dk, None) in gpura_keys:
      continue

    thumb = str(ii.get("thumburl") or "").split("?")[0]
    if not thumb:
      continue
    lang_hint = "mal" if (is_gundert or MALAYALAM_RE.search(clean_title) or any("malayalam" in c for c in cats)) else ""
    lang, langs = normalize_lang(lang_hint, f"{clean_title} {desc[:120]}")
    media_type = (
        "manuscript"
        if re.match(r"^MaI\d", fname) or re.search(r"\b(manuscript|palm[\s-]?leaf|olai|താളിയോല)\b", f"{clean_title} {desc[:200]}", re.I)
        else "book"
    )
    seen_ids.add(f"commons:{fname}")
    items.append({
        "source": "commons",
        "sourceId": fname,
        "title": clean_title,
        "year": year,
        "type": media_type,
        "lang": lang,
        "langs": langs,
        "authors": authors[:4],
        "pageCount": page_count,
        "thumb": thumb,
        "pdBasis": "pre1901" if (year is not None and year <= 1900) else ("pre1931" if (year is not None and year <= 1930) else "allowlist"),
    })
  print(f"  [commons] +{len(items)} standalone PD/CC books (scanned {len(candidate_files)} Commons files)")
  return items


def harvest_wellcome(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Paginated harvester for online IIIF (presentation & single-plate image) Kerala works from Wellcome Collection."""
  items: list[dict] = []
  queries: list[tuple[str, dict[str, str]]] = [
      ("lang:mal", {"languages": "mal"}),
      ("Malayalam", {"query": "Malayalam"}),
      ("Travancore", {"query": "Travancore"}),
      ("Malabar", {"query": "Malabar"}),
      ("Kerala", {"query": "Kerala"}),
      ("Cochin", {"query": "Cochin"}),
      ("Calicut", {"query": "Calicut"}),
      ("Trivandrum", {"query": "Trivandrum"}),
      ("Kochi", {"query": "Kochi"}),
      ("Hortus Malabaricus", {"query": "Hortus Malabaricus"}),
      ("Rheede", {"query": "Rheede"}),
      ("Tellicherry", {"query": "Tellicherry"}),
      ("Quilon", {"query": "Quilon"}),
  ]
  for label, extra_params in queries:
    base_params = {
        "pageSize": "100",
        "include": "items,contributors,subjects,production",
        "availabilities": "online",
    }
    base_params.update(extra_params)
    next_url: str | None = "https://api.wellcomecollection.org/catalogue/v2/works?" + urllib.parse.urlencode(base_params)
    pages_fetched = 0
    while next_url and pages_fetched < 5:
      try:
        data = fetch_json(next_url, timeout=20)
      except Exception as exc:
        print(f"[warn] wellcome {label} p{pages_fetched + 1} failed: {exc}", file=sys.stderr)
        break
      pages_fetched += 1
      for r in data.get("results") or []:
        wid = str(r.get("id") or "").strip()
        if not wid:
          continue
        iiif_url = ""
        is_single_img = False
        for it in r.get("items") or []:
          for loc in it.get("locations") or []:
            if (loc.get("locationType") or {}).get("id") == "iiif-presentation" and loc.get("url"):
              iiif_url = str(loc["url"])
              break
          if iiif_url:
            break
        if not iiif_url:
          for it in r.get("items") or []:
            for loc in it.get("locations") or []:
              if (loc.get("locationType") or {}).get("id") == "iiif-image" and loc.get("url"):
                iiif_url = str(loc["url"])
                is_single_img = True
                break
            if iiif_url:
              break
        if not iiif_url:
          continue
        m_bib = re.search(r"/(b\d+[a-z0-9_-]*)$", iiif_url, re.I)
        sid = m_bib.group(1) if (m_bib and not is_single_img) else wid
        if f"wc:{sid}" in seen_ids or f"wc:{wid}" in seen_ids:
          continue

        title = clean_title_text(r.get("title") or sid)
        prod = (r.get("production") or [{}])[0]
        dates = prod.get("dates") or [{}]
        prod_lbl = str(prod.get("label") or "")
        year = extract_year(dates[0].get("label") if dates else "") or extract_year(prod_lbl) or extract_year(title)
        wt = str((r.get("workType") or {}).get("id") or "").lower()
        item_type = "manuscript" if wt == "h" else ("image" if (wt in ("k", "q") or is_single_img) else "book")
        if year is not None and year > 1940:
          continue

        authors = [
            str((c.get("agent") or {}).get("label") or "").strip()
            for c in (r.get("contributors") or [])
            if (c.get("agent") or {}).get("label")
        ][:3]
        subjs = " ".join(str(s.get("label") or "") for s in (r.get("subjects") or []))
        desc = str(r.get("description") or "")
        lang_raw = [(l.get("id") or l.get("label") or "") for l in (r.get("languages") or [])]
        lang_str = " ".join(lang_raw)
        is_mal_lang = label == "lang:mal" or any(x.lower() in ("mal", "malayalam") for x in lang_raw)
        ctx = f"{title} {subjs} {desc[:400]} {prod_lbl} {lang_str}"
        if MODERN_POSTER_NOISE_RE.search(ctx):
          continue
        if item_type == "image" and year is None:
          if not re.search(r"\b(?:gouache|watercolour|engraving|lithograph|etching|woodcut|photograph|18--|17--|16--|century|malabar|travancore|cochin|calicut|kerala|hortus|rheede)\b", ctx, re.I):
            continue
        if is_false_positive_kerala(title, authors, f"{subjs} {desc[:300]}"):
          continue
        if not (
            is_mal_lang
            or KERALA_STRONG_RE.search(ctx)
            or MALAYALAM_RE.search(ctx)
            or re.search(r"\b(?:malabar|travancore|malayalam|kerala|calicut|trivandrum|kochi|cochin|rheede|hortus)\b", ctx, re.I)
        ):
          continue

        dk = norm_dedup_key(title)
        if (dk, year) in gpura_keys:
          continue
        thumb = str((r.get("thumbnail") or {}).get("url") or "")
        if not thumb and is_single_img and iiif_url.endswith("/info.json"):
          thumb = iiif_url[:-10] + "/full/320,/0/default.jpg"
        lang, langs = normalize_lang(lang_raw or (["mal"] if is_mal_lang else []), title)
        seen_ids.add(f"wc:{sid}")
        seen_ids.add(f"wc:{wid}")
        rec = {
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
            "pdBasis": "pre1901" if (year is not None and year <= 1900) else ("pre1931" if (year is not None and year <= 1930) else "allowlist"),
        }
        if is_single_img:
          rec["pageCount"] = 1
        items.append(rec)
      next_url = data.get("nextPage")
  print(f"  [wellcome] +{len(items)} online IIIF items")
  return items


def _fetch_eap_manifest(eid: str) -> dict | None:
  url = f"https://eap.bl.uk/archive-file/{eid}/manifest"
  try:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=10, context=CTX) as resp:
      if resp.status != 200:
        return None
      return json.loads(resp.read().decode("utf-8", "replace"))
  except Exception:
    return None


def harvest_bl_eap(seen_ids: set[str]) -> list[dict]:
  """Walks verified Kerala BL EAP IIIF v3 projects (EAP208, EAP908, EAP1039, EAP1304, EAP1320, EAP1390)."""
  # (project_id, subtitle, depth, max_colls, max_files_per_coll)
  projects = [
      ("EAP1320", "Central Kerala Manuscripts (Thrissur)", 2, 12, 120),
      ("EAP208", "Northern Kerala Palm-Leaf Manuscripts (Kasaragod)", 2, 45, 50),
      ("EAP1039", "Thrissur Śaṅkara Monastery Manuscripts (Pilot)", 2, 12, 60),
      ("EAP1304", "Thrissur Monastic Complexes Manuscripts", 2, 18, 800),
      ("EAP1390", "North Kerala Arabic & Arabi-Malayalam Manuscripts", 2, 15, 80),
      ("EAP908", "Kasaragod Temple & Ritual Palm-Leaf Archives", 3, 12, 45),
  ]

  items: list[dict] = []

  def parse_manifest_record(eid: str, subtitle: str, mf: dict) -> dict | None:
    if f"eap:{eid}" in seen_ids:
      return None
    page_count, thumb, label = _extract_iiif_summary(mf)
    if page_count <= 0:
      return None
    md_map: dict[str, str] = {}
    for entry in mf.get("metadata") or []:
      k_raw = entry.get("label") or {}
      v_raw = entry.get("value") or {}
      k = str((k_raw.get("en") or [next(iter(k_raw.values()), "")])[0] if isinstance(k_raw, dict) else k_raw).strip().lower()
      v = str((v_raw.get("en") or [next(iter(v_raw.values()), "")])[0] if isinstance(v_raw, dict) else v_raw).strip()
      if k and v:
        md_map[k] = re.sub(r"<[^>]+>", " ", v).strip()
    title = label or md_map.get("title") or f"{subtitle} ({eid})"
    # Make generic "Mixed bundle" labels informative with EAP ID & region
    if title.lower() in ("mixed bundle", "untitled", "unidentified", "unknown"):
      title = f"{title} ({eid.replace('-', '/')} · {subtitle})"
    elif eid.replace("-", "/") not in title and eid not in title and len(title) < 50:
      title = f"{title} ({eid.replace('-', '/')})"
    date_str = md_map.get("creation date") or md_map.get("date") or title
    year = extract_year(date_str)
    lang_raw = md_map.get("language") or ""
    lang, langs = normalize_lang(lang_raw, title)
    if not lang_raw and not MALAYALAM_RE.search(title) and not ARABIC_RE.search(title):
      lang, langs = "ml", ["ml", "sa"]
    seen_ids.add(f"eap:{eid}")
    return {
        "source": "eap",
        "sourceId": eid,
        "title": title,
        "altTitle": subtitle,
        "year": year,
        "type": "manuscript",
        "lang": lang,
        "langs": langs,
        "authors": ["British Library Endangered Archives Programme"],
        "pageCount": page_count,
        "thumb": thumb,
        "pdBasis": "allowlist",
    }

  with ThreadPoolExecutor(max_workers=20) as ex:
    for proj, subtitle, depth, max_colls, max_files in projects:
      proj_added = 0
      empty_colls = 0
      for c in range(1, max_colls + 1):
        if depth == 2:
          # Probe collection existence cleanly in chunks of 10 with early stop
          coll_found = 0
          consec_miss = 0
          for start_f in range(1, max_files + 1, 10):
            batch = [f"{proj}-{c}-{f}" for f in range(start_f, min(start_f + 10, max_files + 1))]
            futs = {ex.submit(_fetch_eap_manifest, eid): eid for eid in batch}
            batch_res: dict[str, dict | None] = {}
            for fut in as_completed(futs):
              batch_res[futs[fut]] = fut.result()
            for eid in batch:
              mf = batch_res.get(eid)
              if mf:
                consec_miss = 0
                coll_found += 1
                rec = parse_manifest_record(eid, subtitle, mf)
                if rec:
                  items.append(rec)
                  proj_added += 1
              else:
                consec_miss += 1
            if consec_miss >= 4:
              break
          if coll_found == 0:
            empty_colls += 1
            if empty_colls >= 3:
              break
          else:
            empty_colls = 0
        else:
          # 3-level tree (e.g., EAP908-c-s-f)
          coll_found = 0
          empty_subs = 0
          for s in range(1, 15):
            sub_found = 0
            consec_miss = 0
            for start_f in range(1, max_files + 1, 8):
              batch = [f"{proj}-{c}-{s}-{f}" for f in range(start_f, min(start_f + 8, max_files + 1))]
              futs = {ex.submit(_fetch_eap_manifest, eid): eid for eid in batch}
              batch_res = {futs[fut]: fut.result() for fut in as_completed(futs)}
              for eid in batch:
                mf = batch_res.get(eid)
                if mf:
                  consec_miss = 0
                  sub_found += 1
                  coll_found += 1
                  rec = parse_manifest_record(eid, subtitle, mf)
                  if rec:
                    items.append(rec)
                    proj_added += 1
                else:
                  consec_miss += 1
              if consec_miss >= 4:
                break
            if sub_found == 0:
              empty_subs += 1
              if empty_subs >= 2:
                break
            else:
              empty_subs = 0
          if coll_found == 0:
            empty_colls += 1
            if empty_colls >= 2:
              break
          else:
            empty_colls = 0
      print(f"  [eap:{proj}] +{proj_added} Kerala manuscript bundles")
  return items


def _query_europeana_provider(data_provider: str, max_rows: int = 300) -> list[dict]:
  """Paginates Europeana open API for a specific DATA_PROVIDER across Kerala/Malabar queries."""
  out: list[dict] = []
  query = '(malabar OR malayalam OR travancore OR cochin OR kerala OR calicut OR gundert OR "hortus malabaricus" OR tranquebar)'
  start = 1
  while start <= max_rows:
    url = "https://api.europeana.eu/record/v2/search.json?" + urllib.parse.urlencode(
        {
            "wskey": "api2demo",
            "query": query,
            "qf": ["TYPE:TEXT", f'DATA_PROVIDER:"{data_provider}"'],
            "rows": "100",
            "start": str(start),
            "profile": "rich",
        },
        doseq=True,
    )
    try:
      data = fetch_json(url, timeout=20)
    except Exception as exc:
      print(f"[warn] europeana '{data_provider}' start={start} failed: {exc}", file=sys.stderr)
      break
    batch = data.get("items") or []
    out.extend(batch)
    total = int(data.get("totalResults") or 0)
    if not batch or start + len(batch) > total:
      break
    start += len(batch)
  return out


def harvest_bsb_mdz(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Discovers BSB MDZ Kerala/Malabar books via Europeana and verifies each CORS IIIF v2 manifest."""
  eu_items = _query_europeana_provider("Bavarian State Library", max_rows=300)
  cands: dict[str, dict] = {}
  for it in eu_items:
    blob = json.dumps(it, ensure_ascii=False)
    m = re.search(r"(bsb\d{8})", blob)
    if not m:
      continue
    bsb_id = m.group(1).lower()
    if f"bsb:{bsb_id}" in seen_ids or bsb_id in cands:
      continue
    title = clean_title_text((it.get("title") or [bsb_id])[0])
    authors = [str(x).strip() for x in (it.get("dcCreator") or []) if str(x).strip()][:3]
    year = extract_year(it.get("year")) or extract_year(title)
    if year is not None and year > 1930:
      continue
    desc = " ".join(str(x) for x in (it.get("dcDescription") or []))
    subjs = " ".join(str(x) for x in (it.get("dcSubject") or []))
    if not is_european_kerala_relevant(title, authors, f"{subjs} {desc[:400]}"):
      continue
    dk = norm_dedup_key(title)
    if (dk, year) in gpura_keys:
      continue
    lang, langs = normalize_lang(it.get("dcLanguage") or it.get("language"), title)
    cands[bsb_id] = {
        "bsb_id": bsb_id,
        "title": title,
        "year": year,
        "authors": authors,
        "lang": lang,
        "langs": langs,
    }

  def verify_bsb(info: dict) -> dict | None:
    bid = info["bsb_id"]
    try:
      mf = fetch_json(f"https://api.digitale-sammlungen.de/iiif/presentation/v2/{bid}/manifest", timeout=12)
      pp, thumb, mf_label = _extract_iiif_summary(mf)
      if pp <= 0:
        return None
      return {
          "source": "bsb",
          "sourceId": bid,
          "title": info["title"] or mf_label or bid,
          "year": info["year"],
          "type": "book",
          "lang": info["lang"],
          "langs": info["langs"],
          "authors": info["authors"],
          "pageCount": pp,
          "thumb": thumb or f"https://api.digitale-sammlungen.de/iiif/image/v2/{bid}_00001/full/320,/0/default.jpg",
          "pdBasis": "pre1901" if (info["year"] is not None and info["year"] <= 1900) else ("pre1931" if (info["year"] is not None and info["year"] <= 1930) else "allowlist"),
      }
    except Exception:
      return None

  items: list[dict] = []
  with ThreadPoolExecutor(max_workers=14) as ex:
    for rec in ex.map(verify_bsb, cands.values()):
      if rec and f"bsb:{rec['sourceId']}" not in seen_ids:
        seen_ids.add(f"bsb:{rec['sourceId']}")
        items.append(rec)
  print(f"  [bsb] +{len(items)} verified IIIF+hOCR books (from {len(eu_items)} Europeana candidates)")
  return items


def harvest_onb_austria(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Discovers Austrian National Library (ÖNB) Kerala/Malabar books via Europeana and verifies CORS IIIF."""
  eu_items = _query_europeana_provider("Austrian National Library", max_rows=200)
  cands: dict[str, dict] = {}
  for it in eu_items:
    shown_at = " ".join(str(x) for x in (it.get("edmIsShownAt") or []))
    m = re.search(r"ABO/(?:%2B|\+)?(Z[A-Za-z0-9]+)", shown_at, re.I)
    if not m:
      continue
    abo_id = "+" + m.group(1)
    if f"onb:{abo_id}" in seen_ids or abo_id in cands:
      continue
    title = clean_title_text((it.get("title") or [abo_id])[0])
    authors = [str(x).strip() for x in (it.get("dcCreator") or []) if str(x).strip()][:3]
    year = extract_year(it.get("year")) or extract_year(title)
    if year is not None and year > 1930:
      continue
    desc = " ".join(str(x) for x in (it.get("dcDescription") or []))
    subjs = " ".join(str(x) for x in (it.get("dcSubject") or []))
    if not is_european_kerala_relevant(title, authors, f"{subjs} {desc[:400]}"):
      continue
    dk = norm_dedup_key(title)
    if (dk, year) in gpura_keys:
      continue
    lang, langs = normalize_lang(it.get("dcLanguage") or it.get("language"), title)
    cands[abo_id] = {
        "abo_id": abo_id,
        "title": title,
        "year": year,
        "authors": authors,
        "lang": lang,
        "langs": langs,
    }

  def verify_onb(info: dict) -> dict | None:
    aid = info["abo_id"]
    try:
      mf = fetch_json(f"https://iiif.onb.ac.at/presentation/ABO/{aid}/manifest", timeout=18)
      pp, thumb, mf_label = _extract_iiif_summary(mf)
      if pp <= 0:
        return None
      return {
          "source": "onb",
          "sourceId": aid,
          "title": info["title"] or mf_label or aid,
          "year": info["year"],
          "type": "book",
          "lang": info["lang"],
          "langs": info["langs"],
          "authors": info["authors"],
          "pageCount": pp,
          "thumb": thumb,
          "pdBasis": "pre1901" if (info["year"] is not None and info["year"] <= 1900) else ("pre1931" if (info["year"] is not None and info["year"] <= 1930) else "allowlist"),
      }
    except Exception:
      return None

  items: list[dict] = []
  with ThreadPoolExecutor(max_workers=10) as ex:
    for rec in ex.map(verify_onb, cands.values()):
      if rec and f"onb:{rec['sourceId']}" not in seen_ids:
        seen_ids.add(f"onb:{rec['sourceId']}")
        items.append(rec)
  print(f"  [onb] +{len(items)} verified IIIF books (from {len(eu_items)} Europeana candidates)")
  return items


def harvest_heidelberg(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Harvests Heidelberg University Library historic Malabar/South-India IIIF volumes (unwrapping Collections)."""
  eu_items = _query_europeana_provider("Heidelberg University Library", max_rows=100)
  cands: dict[str, dict] = {
      # Flagship 17th-century Malabar classic on Heidelberg IIIF
      "baldaeus1672": {
          "slug": "baldaeus1672",
          "title": "Wahrhaftige ausführliche Beschreibung der berühmten Ost-Indischen Kusten Malabar und Coromandel",
          "year": 1672,
          "authors": ["Philippus Baldaeus"],
          "lang": "de",
          "langs": ["de"],
      },
      "buchanan1807ga": {
          "slug": "buchanan1807ga",
          "title": "A Journey from Madras through the Countries of Mysore, Canara, and Malabar",
          "year": 1807,
          "authors": ["Francis Buchanan"],
          "lang": "en",
          "langs": ["en"],
      },
  }
  for it in eu_items:
    shown_at = " ".join(str(x) for x in (it.get("edmIsShownAt") or []))
    m = re.search(r"digi\.ub\.uni-heidelberg\.de/diglit/([A-Za-z0-9_.-]+)", shown_at)
    if not m:
      continue
    slug = m.group(1)
    if slug in cands:
      continue
    title = clean_title_text((it.get("title") or [slug])[0])
    authors = [str(x).strip() for x in (it.get("dcCreator") or []) if str(x).strip()][:3]
    year = extract_year(it.get("year")) or extract_year(title) or extract_year(slug)
    if year is not None and year > 1930:
      continue
    desc = " ".join(str(x) for x in (it.get("dcDescription") or []))
    subjs = " ".join(str(x) for x in (it.get("dcSubject") or []))
    if not is_european_kerala_relevant(title, authors, f"{slug} {subjs} {desc[:400]}"):
      continue
    lang, langs = normalize_lang(it.get("dcLanguage") or it.get("language"), title)
    cands[slug] = {
        "slug": slug,
        "title": title,
        "year": year,
        "authors": authors,
        "lang": lang,
        "langs": langs,
    }

  items: list[dict] = []

  def expand_slug(info: dict) -> list[dict]:
    slug = info["slug"]
    out: list[dict] = []
    try:
      mf = fetch_json(f"https://digi.ub.uni-heidelberg.de/diglit/iiif/{slug}/manifest.json", timeout=15)
    except Exception:
      return out
    raw_type = str(mf.get("@type") or mf.get("type") or "")
    # Unwrap multi-volume IIIF Collection (e.g., buchanan1807ga -> bd1, bd2, bd3)
    if "Collection" in raw_type:
      child_list = mf.get("manifests") or mf.get("items") or []
      for child in child_list:
        cid = str(child.get("@id") or child.get("id") or "")
        cm = re.search(r"/diglit/iiif/([A-Za-z0-9_.-]+)/manifest\.json", cid)
        if not cm:
          continue
        c_slug = cm.group(1)
        c_lbl = str(child.get("label") or "").strip()
        try:
          cmf = fetch_json(cid, timeout=15)
          pp, thumb, mf_lbl = _extract_iiif_summary(cmf)
          if pp <= 0:
            continue
          vol_title = mf_lbl or (f"{info['title']} ({c_lbl})" if c_lbl else info["title"])
          out.append({
              "source": "hei",
              "sourceId": c_slug,
              "title": vol_title,
              "year": info["year"] or extract_year(vol_title),
              "type": "book",
              "lang": info["lang"],
              "langs": info["langs"],
              "authors": info["authors"],
              "pageCount": pp,
              "thumb": thumb,
              "pdBasis": "pre1901" if (info["year"] is not None and info["year"] <= 1900) else "pre1931",
          })
        except Exception:
          continue
      return out

    pp, thumb, mf_lbl = _extract_iiif_summary(mf)
    if pp > 0:
      title = info["title"] or mf_lbl or slug
      out.append({
          "source": "hei",
          "sourceId": slug,
          "title": title,
          "year": info["year"] or extract_year(title),
          "type": "book",
          "lang": info["lang"],
          "langs": info["langs"],
          "authors": info["authors"],
          "pageCount": pp,
          "thumb": thumb,
          "pdBasis": "pre1901" if (info["year"] is not None and info["year"] <= 1900) else "pre1931",
      })
    return out

  with ThreadPoolExecutor(max_workers=8) as ex:
    for recs in ex.map(expand_slug, cands.values()):
      for rec in recs:
        dk = norm_dedup_key(rec["title"])
        if f"hei:{rec['sourceId']}" in seen_ids or (dk, rec["year"]) in gpura_keys:
          continue
        seen_ids.add(f"hei:{rec['sourceId']}")
        items.append(rec)
  print(f"  [hei] +{len(items)} verified Heidelberg IIIF volumes")
  return items


def harvest_erara_swiss(seen_ids: set[str], gpura_keys: set[tuple[str, int | None]]) -> list[dict]:
  """Harvests Swiss Rare Books & Manuscripts (e-rara.ch & e-manuscripta.ch) via open SRU + CORS IIIF v2."""
  hosts = [
      ("www.e-rara.ch", "", "book"),
      ("www.e-manuscripta.ch", "em:", "manuscript"),
  ]
  terms = ("Malabar", "Malayalam", "Travancore", "Cochin", "Calicut", "Gundert", "Tranquebar", "Hortus Malabaricus")
  cands: dict[str, dict] = {}

  for host, prefix, media_type in hosts:
    for term in terms:
      url = f"https://{host}/sru?version=1.2&operation=searchRetrieve&maximumRecords=50&query=" + urllib.parse.quote(term)
      try:
        xml_txt = fetch_text(url, timeout=15)
        root = ET.fromstring(xml_txt)
      except Exception:
        continue
      for rec_el in root.iter():
        if not rec_el.tag.endswith("recordData"):
          continue
        # Extract all <vl:id> candidates (last is usually the leaf item; first may be parent)
        vlids: list[str] = []
        title = ""
        year_txt = ""
        authors: list[str] = []
        lang_vals: list[str] = []
        for el in rec_el.iter():
          tag = el.tag.split("}")[-1]
          txt = (el.text or "").strip()
          if tag == "id" and "visuallibrary" in el.tag and txt.isdigit():
            if txt not in vlids:
              vlids.append(txt)
          elif tag == "title" and txt and not title:
            title = clean_title_text(txt)
          elif tag in ("dateIssued", "dateCreated", "date") and txt and not year_txt:
            year_txt = txt
          elif tag == "namePart" and txt and len(txt) < 80:
            if txt not in authors:
              authors.append(txt)
          elif tag == "languageTerm" and txt:
            lang_vals.append(txt)
        if not vlids:
          continue
        year = extract_year(year_txt) or extract_year(title)
        if year is not None and year > 1930:
          continue
        if not is_european_kerala_relevant(title, authors, term):
          continue
        # Prefer the most-specific (last) vlid; fall back to earlier vlids during verification
        vlid = vlids[-1]
        sid = f"{prefix}{vlid}"
        if f"erara:{sid}" in seen_ids or sid in cands:
          continue
        lang, langs = normalize_lang(lang_vals, title)
        cands[sid] = {
            "sid": sid,
            "host": host,
            "vlids": list(reversed(vlids)),
            "title": title,
            "year": year,
            "authors": authors[:3],
            "lang": lang,
            "langs": langs,
            "type": media_type,
            "prefix": prefix,
        }

  def verify_erara(info: dict) -> dict | None:
    for vlid in info["vlids"]:
      try:
        mf = fetch_json(f"https://{info['host']}/i3f/v20/{vlid}/manifest", timeout=15)
        pp, thumb, mf_label = _extract_iiif_summary(mf)
        if pp <= 0:
          continue
        title = info["title"] or clean_title_text(mf_label) or f"{info['prefix']}{vlid}"
        if not is_european_kerala_relevant(title, info["authors"]):
          return None
        return {
            "source": "erara",
            "sourceId": f"{info['prefix']}{vlid}",
            "title": title,
            "year": info["year"] or extract_year(title),
            "type": info["type"],
            "lang": info["lang"],
            "langs": info["langs"],
            "authors": info["authors"],
            "pageCount": pp,
            "thumb": thumb,
            "pdBasis": "pre1901" if (info["year"] is not None and info["year"] <= 1900) else ("pre1931" if (info["year"] is not None and info["year"] <= 1930) else "allowlist"),
        }
      except Exception:
        continue
    return None

  items: list[dict] = []
  with ThreadPoolExecutor(max_workers=10) as ex:
    for rec in ex.map(verify_erara, cands.values()):
      if not rec:
        continue
      dk = norm_dedup_key(rec["title"])
      if f"erara:{rec['sourceId']}" in seen_ids or (dk, rec["year"]) in gpura_keys:
        continue
      seen_ids.add(f"erara:{rec['sourceId']}")
      items.append(rec)
  print(f"  [erara] +{len(items)} verified Swiss IIIF books & manuscripts (from {len(cands)} SRU hits)")
  return items


def _target_native_script(it: dict) -> str | None:
  """Maps a Latin-titled Indic record to its natural native script."""
  lang = str(it.get("lang") or "en").lower()
  src = str(it.get("source") or "").lower()
  sid = str(it.get("sourceId") or "")
  title = str(it.get("title") or "")
  if lang == "ml":
    return "Malayalam"
  if lang == "ta":
    return "Tamil"
  if lang == "kn":
    return "Kannada"
  if lang == "hi":
    return "Devanagari"
  if lang == "sa":
    # Kerala palm-leaf manuscripts (BL EAP & Tübingen MaI*) are written in Malayalam script.
    if src == "eap" or re.search(r"(?:^|\.)MaI\d", sid):
      return "Malayalam"
    return "Devanagari"
  if lang == "en" and (IAST_DIACRITIC_RE.search(title) or sid == "10250468bsb"):
    if re.search(r"(?:kannaḍa|karnāṭaka|bhāratavu|pustakavu|katheḷu|prārthaneḷu|vidyeyu|rūpavu|sūcane|tuḷu)", title, re.I):
      return "Kannada"
    if re.search(r"(?:malayāḷ|kēraḷ|keralolpatti|talaśśēri|kōḻikkōṭ)", title, re.I):
      return "Malayalam"
    if re.search(r"(?:tamiḻ|tamul)", title, re.I):
      return "Tamil"
    return "Devanagari"
  return None


def apply_native_titles(items: list[dict]) -> int:
  """Replaces romanized Indic titles with native script from native_titles_cache.json, keeping romanization in altTitle."""
  if not os.path.isfile(NATIVE_TITLES_CACHE_PATH):
    return 0
  with open(NATIVE_TITLES_CACHE_PATH, encoding="utf-8") as f:
    cache: dict[str, str] = json.load(f)
  script_to_lang = {"Malayalam": "ml", "Tamil": "ta", "Kannada": "kn", "Devanagari": "sa"}
  updated = 0
  for it in items:
    title = str(it.get("title") or "")
    if not title or INDIC_OR_ARABIC_RE.search(title):
      continue
    sc = _target_native_script(it)
    if not sc:
      continue
    m_suf = TITLE_META_SUFFIX_RE.search(title)
    suffix = m_suf.group(0) if m_suf else ""
    core = title[: m_suf.start()].strip() if m_suf else title.strip()
    native_core = cache.get(f"{sc}::{core}", "").strip()
    if not native_core:
      continue
    old_alt = str(it.get("altTitle") or "").strip()
    if not old_alt:
      it["altTitle"] = core
    elif core.lower() not in old_alt.lower():
      it["altTitle"] = f"{core} · {old_alt}"
    it["title"] = f"{native_core}{suffix}"
    # Upgrade mislabeled lang='en' IAST records to their true Indic language
    if it.get("lang") == "en" and sc in script_to_lang:
      inferred_lang = script_to_lang[sc]
      it["lang"] = inferred_lang
      langs = list(it.get("langs") or [])
      if inferred_lang not in langs:
        langs.insert(0, inferred_lang)
      it["langs"] = langs
    updated += 1
  return updated


def assign_catalog_short_ids(items: list[dict]) -> dict[str, str]:
  """Assigns immutable 1-based catalog short IDs (`cid`) via an append-only registry.

  Never renumbers or reuses previously assigned IDs so published v6 `?~...`
  permalinks remain valid even if the catalog is re-sorted or items are pruned.
  Returns a map of any retired `str(cid) -> "source:sourceId"` keys no longer
  present in `items`.
  """
  keys: list[str] = []
  if os.path.exists(SHORT_IDS_PATH):
    with open(SHORT_IDS_PATH, encoding="utf-8") as f:
      raw = json.load(f)
    if isinstance(raw, dict) and isinstance(raw.get("keys"), list):
      keys = [str(k) for k in raw["keys"]]

  key_to_cid: dict[str, int] = {}
  for idx, k in enumerate(keys, start=1):
    if k and k not in key_to_cid:
      key_to_cid[k] = idx

  active_keys: set[str] = set()
  added = 0
  for it in items:
    key = f"{it['source']}:{it['sourceId']}"
    active_keys.add(key)
    cid = key_to_cid.get(key)
    if cid is None:
      keys.append(key)
      cid = len(keys)
      key_to_cid[key] = cid
      added += 1
    it["cid"] = cid

  os.makedirs(os.path.dirname(SHORT_IDS_PATH), exist_ok=True)
  with open(SHORT_IDS_PATH, "w", encoding="utf-8") as f:
    json.dump({"version": 1, "keys": keys}, f, ensure_ascii=False, separators=(",", ":"))

  retired = {str(cid): k for k, cid in key_to_cid.items() if k not in active_keys}
  print(f"  [short-ids] {len(items)} active ({added} new, {len(retired)} retired) in {SHORT_IDS_PATH}")
  return retired


def main() -> None:
  if "--assign-short-ids" in sys.argv:
    if not os.path.exists(OUTPUT_PATH):
      raise SystemExit(f"Missing {OUTPUT_PATH}")
    with open(OUTPUT_PATH, encoding="utf-8") as f:
      payload = json.load(f)
    items = payload.get("items", [])
    retired = assign_catalog_short_ids(items)
    if retired:
      payload["retiredCids"] = retired
    else:
      payload.pop("retiredCids", None)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
      json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    size_kb = os.path.getsize(OUTPUT_PATH) / 1024.0
    print(f"Updated {OUTPUT_PATH} ({size_kb:.1f} KB) with immutable catalog short IDs.")
    return

  apply_seeds_only = "--apply-seeds" in sys.argv
  apply_native_only = "--apply-native-titles" in sys.argv
  backfill_ia = "--backfill-ia-meta" in sys.argv
  backfill_filter = ""
  enabled_sources: set[str] | None = None
  for arg in sys.argv[1:]:
    if arg.startswith("--sources="):
      enabled_sources = {x.strip().lower() for x in arg.split("=", 1)[1].split(",") if x.strip()}
    elif arg.startswith("--backfill-filter="):
      backfill_filter = arg.split("=", 1)[1].strip().lower()

  def want(src: str) -> bool:
    return enabled_sources is None or src in enabled_sources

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

  if (apply_seeds_only or apply_native_only or backfill_ia) and os.path.exists(OUTPUT_PATH):
    with open(OUTPUT_PATH, encoding="utf-8") as f:
      existing = json.load(f)
    cleaned_titles = 0
    for it in existing.get("items", []):
      key = f"{it['source']}:{it['sourceId']}"
      if key in seen_ids or key in RETIRED_DUPLICATE_IDS:
        continue
      seen_ids.add(key)
      if normalize_existing_ia_record(it):
        cleaned_titles += 1
      all_items.append(it)
    print(f"  [existing] kept {len(all_items) - len(SEED_ITEMS)} harvested records (cleaned_titles={cleaned_titles})")
  else:
    gpura_keys = load_gpura_dedup_keys()
    print(f"Loaded {len(gpura_keys)} Granthappura dedup keys.")
    ws_commons_files: set[str] = set()
    if want("ia"):
      all_items.extend(harvest_internet_archive(seen_ids, gpura_keys))
    if want("ws"):
      all_items.extend(harvest_wikisource(seen_ids, gpura_keys, ws_commons_files))
    if want("commons"):
      all_items.extend(harvest_wikimedia_commons(seen_ids, gpura_keys, ws_commons_files))
    if want("wc"):
      all_items.extend(harvest_wellcome(seen_ids, gpura_keys))
    if want("eap"):
      all_items.extend(harvest_bl_eap(seen_ids))
    if want("bsb"):
      all_items.extend(harvest_bsb_mdz(seen_ids, gpura_keys))
    if want("onb"):
      all_items.extend(harvest_onb_austria(seen_ids, gpura_keys))
    if enabled_sources is not None and "hei" in enabled_sources:
      all_items.extend(harvest_heidelberg(seen_ids, gpura_keys))
    if want("erara"):
      all_items.extend(harvest_erara_swiss(seen_ids, gpura_keys))

  # 3. Enforce strict dual-PD CI gate, apply native-script titles & hard cap
  validated = [
      it for it in all_items if it.get("pdBasis") in {"gov-pre1941", "pre1901", "pre1931", "allowlist"}
  ]
  if len(validated) != len(all_items):
    raise SystemExit("PD gate failure: item missing valid pdBasis")

  native_updated = apply_native_titles(validated)
  print(f"  [native-titles] converted {native_updated} romanized Indic titles to native script")

  validated.sort(key=lambda x: (x.get("year") is None, x.get("year") or 9999, x["source"], x["sourceId"]))
  validated = validated[:MAX_EXTERNAL_ROWS]

  by_source: dict[str, int] = {}
  for it in validated:
    by_source[it["source"]] = by_source.get(it["source"], 0) + 1

  existing_gpura_ocr: dict = {}
  existing_ocr_by_key: dict[str, dict] = {}
  if os.path.exists(OUTPUT_PATH):
    try:
      with open(OUTPUT_PATH, encoding="utf-8") as f:
        prev_data = json.load(f)
      if isinstance(prev_data.get("gpuraOcr"), dict):
        existing_gpura_ocr = prev_data["gpuraOcr"]
      for pit in prev_data.get("items", []):
        if isinstance(pit.get("ocr"), dict):
          existing_ocr_by_key[f"{pit['source']}:{pit['sourceId']}"] = pit["ocr"]
    except Exception:
      pass

  for it in validated:
    if "ocr" not in it:
      prev_ocr = existing_ocr_by_key.get(f"{it['source']}:{it['sourceId']}")
      if prev_ocr:
        it["ocr"] = prev_ocr
    if isinstance(it.get("ocr"), dict) and it.get("pageCount") and not it["ocr"].get("p"):
      it["ocr"] = dict(it["ocr"], p=int(it["pageCount"]))
      it["ocr"].pop("f", None)

  if backfill_ia:
    backfill_ia_metadata(validated, filter_substr=backfill_filter)

  for it in validated:
    if it.get("ocr") is None:
      it.pop("ocr", None)

  gpura_ocr = existing_gpura_ocr if (apply_seeds_only or apply_native_only or backfill_ia) and existing_gpura_ocr else (fetch_gpura_ocr_summary() or existing_gpura_ocr)

  retired_cids = assign_catalog_short_ids(validated)

  os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
  payload = {
      "syncedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
      "totalCount": len(validated),
      "bySource": by_source,
      "items": validated,
      "gpuraOcr": gpura_ocr,
  }
  if retired_cids:
    payload["retiredCids"] = retired_cids
  with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

  size_kb = os.path.getsize(OUTPUT_PATH) / 1024.0
  print(f"Wrote {len(validated)} external items to {OUTPUT_PATH} ({size_kb:.1f} KB) | bySource={by_source}")


if __name__ == "__main__":
  main()
