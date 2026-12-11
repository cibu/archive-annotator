#!/usr/bin/env python3
"""Extracts and calibrates Table of Contents / Section entries into data/toc_index.json.

Combines:
  1. Verified, OCR-cleaned Tables of Contents for flagship multi-volume Kerala
     reference series (Travancore Archaeological Series Vols. I to IX, Malabar
     Manual Vol. II, etc.), automatically mapped onto EVERY IA scan copy in
     `data/external_catalog.json` using per-scan `_scandata.xml` `<pageNumber>`
     tables or calibrated leaf offsets so clicking any section jumps straight to
     the exact 1-based scan page (accounting for front matter & inserted plates).
  2. Automated Contents-page extraction from IA `_scandata.xml` (`Contents`
     leaves) + `_hocr_searchtext.txt.gz` for additional Kerala reference works.

Output schema (`data/toc_index.json`):
  {
    "generatedAt": "YYYY-MM-DD",
    "bookCount": N,
    "entryCount": M,
    "books": {
      "ia:<sourceId>": [
        { "t": "<section title>", "p": "<printed page>", "l": <1-based leaf>, "pe": <optional end page>, "ap": [[<alt start>, <alt end>]] }
      ]
    }
  }
"""

from concurrent.futures import ThreadPoolExecutor
import datetime
import gzip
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

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT_CATALOG_PATH = os.path.join(APP_DIR, "data", "external_catalog.json")
OUTPUT_PATH = os.path.join(APP_DIR, "data", "toc_index.json")
HDR = {"User-Agent": "ArchiveAnnotator/1.0 (https://cibu.github.io/archive-annotator/)"}
CTX = ssl.create_default_context()


def fetch_bytes(url: str, timeout: int = 18, headers_extra: dict | None = None) -> bytes:
  hdr = dict(HDR)
  if headers_extra:
    hdr.update(headers_extra)
  req = urllib.request.Request(url, headers=hdr)
  with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
    return r.read()


# ---------------------------------------------------------------------------
# Curated, OCR-cleaned Tables of Contents for Travancore Archaeological Series
# (Vols. I to IX) and key Kerala reference manuals.
# Each entry is (title, printed_page_int_or_str, optional_fallback_leaf).
# ---------------------------------------------------------------------------

def build_paired_edition_toc(
    base_rows: list[tuple[str, int]],
    alt_starts: list[int],
    primary_end: int,
    alt_end: int,
    swap: bool = False,
) -> list[dict]:
  """Builds curated TOC rows with inclusive end page (`pe`) and paired edition range (`ap`)."""
  prim_starts = [p for _, p in base_rows]
  if swap:
    prim_starts, alt_starts = alt_starts, prim_starts
    primary_end, alt_end = alt_end, primary_end
  rows = []
  for i, (title, _) in enumerate(base_rows):
    ps = prim_starts[i]
    pe = prim_starts[i + 1] - 1 if i + 1 < len(prim_starts) else primary_end
    as_ = alt_starts[i]
    ae = alt_starts[i + 1] - 1 if i + 1 < len(alt_starts) else alt_end
    rows.append({"t": title, "p": ps, "pe": pe, "ap": [[as_, ae]]})
  return rows


_TAS_VOL1_BASE = [
    ("I. Three Inscriptions of Ko-kKarunandadakkar (Huzur Office & Tiruvidaikkodu)", 1),
    ("II. The Huzur Office Plate of Vikramaditya-Varaguna", 17),
    ("III. Inscription of the Ninth Year of Parantaka-Pandya at Kanyakumari", 23),
    ("IV. Paliyam Plates of the 322nd Year of the Pudu-Vaippu Era", 31),
    ("V. Three Sanskrit Inscriptions at Trivandrum", 39),
    ("VI. Some Inscriptions of the Later Pandyas (Decline of the Pandya Power)", 41),
    ("VII. Trivandrum Museum Stone Inscription of Maranjadaiyan", 153),
    ("VIII. Six Chola Inscriptions at Kanyakumari", 160),
    ("IX. Three Sanskrit Inscriptions of Adityavarman alias Sarvanganatha", 171),
    ("X. Three Inscriptions of Vira Ravi Ravivarman", 175),
    ("XI. The Fort at Pallippuram (Oldest European Building in India)", 181),
    ("XII. Two Inscriptions of Vikramaditya-Varaguna (Paliyam Plates of the Vrishni-Kula)", 187),
    ("XIII. The Tirupparappu Fragmentary Copper-Plate Inscription", 196),
    ("XIV. Some Chola Inscriptions & Evolution of the Tamil-Grantha Alphabet", 201),
    ("XV. Some Later Pandya Inscriptions (Continued)", 251),
    ("XVI. Specimens of Vatteluttu Inscriptions", 283),
]
# Printed starting pages from the 1988 Dept. of Cultural Publications reprint
# (tdl.11218-travancore-archaeological-series-vol-1, scan leaf 8 List of Inscriptions).
_TAS_VOL1_1988_STARTS = [15, 41, 49, 61, 81, 87, 227, 239, 251, 257, 265, 275, 291, 299, 361, 395]
TAS_VOL1_TOC = build_paired_edition_toc(_TAS_VOL1_BASE, _TAS_VOL1_1988_STARTS, 303, 431)
TAS_VOL1_1988_TOC = build_paired_edition_toc(_TAS_VOL1_BASE, _TAS_VOL1_1988_STARTS, 303, 431, swap=True)
RETIRED_CURATED_KEYS = {
    # Misbound DLI copy: Vol. I title page + contents bound over Vol. II body.
    "ia:in.ernet.dli.2015.367520",
}

TAS_VOL2_P12_TOC = [
    ("No. 1. Suchindram Inscription of the 15th Year of Rajaraja I", 1),
    ("No. 2. Inscription of Rajaraja I at Darsanamkoppu", 7),
    ("No. 3. Inscription of Vira-Pandyadeva at Suchindram", 15),
    ("No. 4. Two Inscriptions of Srivallabhangodai at Tiruvanvandur", 22),
    ("No. 5. Inscription of Jayasimha Virakeralavarman (Kollam 671)", 26),
    ("No. 6. Inscription of Vira-Ravivarman at Trivandrum (Kollam 782)", 28),
    ("No. 7. Inscriptions of Bhaskara Ravivarman Tiruvadi (Tirukkadittanam, Peruneydal, Tirukkakkarai, Tirumulikkalam)", 31),
    ("No. 8. Note on the Dates of Bhaskara Ravivarman (L. D. Swamikkannu Pillai)", 53),
    ("No. 9. Inscription of Ravivarman Sangramadhira", 56),
    ("No. 10. Kottayam Syrian Christian Copper-Plates of Sthanu Ravi (Nos. I & II)", 60),
    ("No. 11. Tiruvalla Copper-Plate of Muvidattu-mel-cheri Illam (Tiruvarruvay)", 85),
]

TAS_VOL2_P3_TOC = [
    ("Vol. II, Part III: Title Page & Introduction to Huzur Plates of Tiruvalla", "131", 6),
    ("The Huzur Treasury Copper-Plates of the Vishnu Temple at Tiruvalla (Text & Notes)", "131", 8),
    ("Vol. II Complete Table of Contents (Parts I to III)", "i", 85),
    ("Vol. II List of Plates, Addenda, Corrigenda & Index", "iii", 89),
]

TAS_VOL3_P1_TOC = [
    ("I.1. Mitranandapuram Copper-Plates (Set of Five Plates)", 1),
    ("I.2. Mitranandapuram Odd Copper-Plate", 21),
    ("II.3–7. Stone Inscriptions of Mitranandapuram (Brahma & Vishnu Shrines, Kollam 660)", 25),
    ("III.8. A Copper-Plate Inscription of Tiruvalla", 31),
    ("IV.9. Vellani Inscription of Vira-Ramavarman of Venadu (Kollam 371)", 33),
    ("V.10–12. Stone Inscriptions of Tiruvallam (Kollam 399, 411, 412)", 37),
    ("VI.13–15. Stone Inscriptions of Trivandrum (Padmanabhasvamin Temple)", 44),
    ("VII.16. Parthivapuram Vishnu Temple Stone Inscription", 52),
    ("VIII.17–18. Alagiyapandiyapuram Inscriptions (Kollam 252 & 299)", 56),
    ("IX.19–20. Stone Inscriptions of Manalikkarai (Ravikeralavarman, Kollam 412)", 59),
    ("X.21–24. Stone Inscriptions of Puravasari and Cholapuram", 69),
    ("XI.25–28. Inscriptions of Tirunandikkarai & Peruneydal", 88),
    ("XII.29–31. Inscriptions of Suchindram and Nagercoil", 104),
    ("XIII.32–34. Copper-Plate & Stone Records of Venadu Chiefs", 130),
]

TAS_VOL3_P2_TOC = [
    ("XV.35–37. Tirukkakkarai Inscriptions of Indukodaivarman (16th & 10th Regnal Years)", 161),
    ("XV.38–41. Tirukkakkarai Inscriptions of Yakkan Kunrappolan & Kannan Puraiyan", 173),
    ("XV.42–43. Tirukkakkarai Inscriptions of Bhaskara Ravivarman (6th & 31st Years)", 182),
    ("XV.44–47. Tirukkakkarai Inscriptions (Year 3705, Polan Ravi, Keralakesari)", 185),
    ("XVI.48. Tirumulikkalam Inscription of Indukodai (6th Year)", 191),
    ("XVII.49. Kumaranallur Bhagavati Temple Inscription", 196),
    ("XVIII.50. Tiruvarruvay Siva Temple Inscription", 197),
    ("XIX.51. Tiruppatisaram Vishnu Temple Inscription", 198),
    ("XX.52–53. Two Inscriptions of Tiruvidaikkodu", 200),
    ("XXI.54–56. Three Inscriptions of Tirunandikkarai (Rock-Cut Cave & Pillars)", 203),
    ("XXII.57. Minchirai Matham Copper-Plates", 207),
    ("XXII.58. Palaiyur Copper-Plates", 211),
    ("XXII.59. Napier Museum Copper-Plate (Kollam 697)", 214),
    ("XXIII.60–62. Three Inscriptions of Sivagiri and Eraniel (Kollam 857 & 929)", 217),
]

TAS_VOL4_P1_TOC = [
    ("1. Mamballi Copper-Plate of Srivallabhangodai (Kollam 149)", 1),
    ("2. Fragmentary Odd Plate of Mamballi", 11),
    ("3. Cholapuram Inscription of Vira-Keralavarman (Kollam 302)", 17),
    ("4–6. Suchindram Inscriptions of Kodai-Keralavarman (Kollam 320 & 325)", 19),
    ("7. Kollur-Madam Plates of Vira-Udaiyamarttandavarman (Kollam 364)", 22),
    ("8. Kanyakumari Inscription of Kollam 376", 65),
    ("9. Trivandrum Inscription of Raman-Keralavarman (Kollam 384)", 66),
    ("10. Kadinangulam Inscription of Raman-Keralavarman (Kollam 390)", 69),
    ("11. Vellalur Inscription of Raman-Keralavarman Tiruvadi", 71),
    ("12. Mamballi Plates of Devadaran-Keralavarman", 75),
    ("13–14. Tirunayinarkurichchi Inscriptions (Kollam 395 & 405)", 83),
    ("15. Arrur Plate of Vira-Ravi-Udaiyamarttandavarman (Kollam 426)", 86),
    ("16. Keralapuram Inscription of Vira-Udaiyamarttandavarman (Kollam 491)", 89),
    ("17. Suchindram Inscription of Vira Rama Ramavarman (Kollam 646)", 93),
    ("18. Quilon (Kollam) Inscription of Kollam 653", 96),
    ("19–20. Tovalai Inscriptions of Bhutalavira Udaiyamarttandavarman (Kollam 708)", 98),
    ("21–22. Suchindram Inscriptions of Ravivarman (Kollam 712) & Virakeralavarman (Kollam 720)", 103),
]

TAS_VOL4_P2_TOC = [
    ("24–27. Suchindram Inscriptions of Maranjadaiyan & Sadaiyamaran", 117),
    ("28. Suchindram Inscription of Maravarman Srivallabha", 126),
    ("29. Suchindram Inscription of Rajaraja I (14th Regnal Year)", 127),
    ("30–34. Suchindram Inscriptions of Abhaya & Jatavarman Sundara-Chola-Pandya", 130),
    ("35–36. Tiruvidangodu Inscriptions (Sundara-Chola-Pandya & Kali Day 1451191)", 139),
    ("37. Pakodu Inscription (Kali Day 1489759)", 142),
    ("38. Tirunandikkarai Inscription of Vijayaragadeva", 144),
    ("39. Tiruvalur Inscription of Kulasekhara-Perumal", 145),
    ("40–42. Chitaral Jain Inscriptions (Vikramaditya-Varaguna & Kollam 540)", 146),
    ("43. Varkalai Inscription of Marttandavarman (Kollam 427)", 150),
    ("44. Arrur Copper-Plate of Ravivarman (Kollam 821)", 152),
    ("45. Sattankulankarai Inscription", 161),
    ("46. Epitaphs & Pahlavi Cross Inscriptions in the Valiyapalli Church at Kottayam", 166),
]

TAS_VOL5_P1_TOC = [
    ("1. The Rock-Cut Cave Temple at Kaviyur (near Tiruvalla)", 1),
    ("2–3. Kaviyur Inscriptions of Kali 4052 & Kali 4051", 6),
    ("4. Copper-Plate Record of Ramnad Setupati (Kollam 945)", 7),
    ("5. Ramavarmayasobhushanam and Vasulakshmikalyanam", 18),
    ("6. Balamarttandavarman's Record of Kollam 924", 26),
    ("7–8. Cheramangalam Records of Jatavarman Sundarasola-Pandya", 28),
    ("9. An Inscription from Tiruvanvandur", 31),
    ("10. Fragmentary Record of Indukodaivarman", 33),
    ("11–12. Peruneyil Inscriptions (11th Century & Kulasekhara-Koyiladhikari)", 34),
    ("13–15. Quilon (Kollam) Inscriptions (Kollam 278, 513, 516)", 40),
    ("16–19. Tiruvelramannur Records (Kollam 711, 715, 793)", 52),
    ("20–23. Records Dated in Kollam 878, 839 & 240", 55),
    ("24. Kilimanur Copper-Plate Record of Kollam 343", 63),
    ("25–26. Tiruvidangodu Inscriptions (Kollam 865)", 86),
]

TAS_VOL5_P2_TOC = [
    ("27–30. Keralapuram Inscriptions (Cheraman-Perumal & Kulasekhara-Perumal)", 93),
    ("31–35. Krishnankoyil & Vadaseri Copper-Plate and Stone Records (Kollam 639, 887, 945)", 114),
    ("36–38. Trivandrum Museum & Pudur Inscriptions (Kollam 836, 839, 957)", 128),
    ("39–44. Tiruvidaikkodu Records of Ravi-Ravivarman (Kollam 335, 548, Saka 1649)", 141),
    ("45–48. Kalliyangadu, Tiruppatisaram & Kulitturai Inscriptions", 154),
    ("49. Three Chera Coins", 163),
    ("50–52. Copper-Plate Record (Kollam 925) & Ilamba Record (Kollam 781)", 165),
    ("53–54. Suchindram Copper-Plate (Kollam 621) & Parthivapuram Inscription", 170),
    ("55–62. Tirukkadittanam Records of Ravi-Rama, Bhaskara Ravivarman & Sculptured Panels", 174),
]

TAS_VOL5_P3_TOC = [
    ("63–66. Four Records of Muttu-Virappa-Nayaka (Shencottah, Saka 1526–1527)", 192),
    ("67–68. Cape Comorin Records of Muttu-Virappa-Nayaka & Chokkanatha-Nayaka", 195),
    ("69. Label-Inscriptions in the Cape Comorin Temple", 201),
    ("70–72. Olai Document (Kollam 810) & Vadaseri Records of Queen Mangammal", 208),
    ("73–80. Olai Documents (Idarayakkudi, Isantimangalam, Kadukkarai, Kollam 878–900)", 212),
    ("81. A Telugu Copper-Plate of Queen Minakshi (Saka 1660)", 229),
]

TAS_VOL6_P1_TOC = [
    ("1–4. Cholapuram Inscriptions (Sundarasola-Pandya & Kulottunga-Chola 30th Year)", 1),
    ("5–7. Alvarkoyil (Kollam 578), Kalakkuttam (Kollam 645) & Tonnal (Kollam 650)", 29),
    ("8. Haripad Inscriptions", 35),
    ("9–13. Kariyamanikkapuram & Adityavarman Records (Kollam 643, 685, 734)", 43),
    ("14. The Udayagiri Epitaphs (De Lannoy & Dutch Tombstones)", 50),
    ("15. Trivikramangalam Records", 58),
    ("16. Udiyamperur Record of Kodai-Ravi", 63),
    ("17. Six Epitaphs at Udiyamperur (Diamper Church)", 65),
    ("18. Kandanad Church Epitaphs", 71),
    ("19–20. Tirupparappu & Tiruvidangodu Records", 74),
    ("21–24. Attingal (Kollam 628), Kupaka Queen (Kollam 752) & Navaykkulam Records", 80),
    ("25. Two Copper-Plate Records from Palaiyur", 84),
    ("26. Epitaphs from Aruvittura, Adiramvila and Kanjur", 91),
    ("27. Pattali Copper-Scroll (Kollam 971)", 93),
    ("28–30. Aruvaymoli (Kollam 822), Balamarttandavarman (Kollam 923) & Talakkudi", 97),
]

TAS_VOL6_P2_TOC = [
    ("76–82. Parakkai Inscriptions (Vira Ravi-Ravivarman, Vira Keralavarman, Kollam 627–762)", 108),
    ("83–88. Cape Comorin, Vadasseri & Talakkudi Records of Udaiyamarttandavarman (Kollam 708)", 122),
    ("89–90. Vettikkavila & Kochchepidaram Inscriptions", 136),
    ("91–99. Early Chola Records from South Travancore (Rajaraja & Rajendra Chola)", 142),
    ("100–103. Four Chola-Pandya Records from Cape Comorin", 160),
    ("104–112. Nine Records from Nagercoil, Valvichchakottam, Tovalai & Muttam", 171),
]

TAS_VOL9_TOC = [
    ("1–2. Kallidaikkurichchi Inscriptions (Pagalikkuttar & Kulasekharam-udaiyar Temples)", 1),
    ("3–6. Pallakkal & Ambasamudram Temple Inscriptions", 5),
    ("7–10. Karisulndamangalam, Suttamalli, Tirukkurungudi & Kil-Ambur Inscriptions", 11),
    ("11–14. Tiruppudaimarudur, Mannarkoil, Brahmadesam & Ten-Tribhuvanam Inscriptions", 17),
    ("15–18. Tenkasi, Shermadevi & Alvar-Tirunagari Inscriptions", 23),
    ("19–22. Melachcheval, Gudalur, Manappadaividu & Srivilliputtur Inscriptions", 29),
]

MALABAR_MANUAL_VOL2_TOC = [
    ("Appendix I. Statistics of Malabar", "iii", 15),
    ("Appendix II–V. Fauna of Malabar (Animals, Fishes, Birds, Butterflies)", "xxxv", 47),
    ("Appendix VI. Timber Trees of Malabar", "lxii", 74),
    ("Appendix VII–IX. Roads & Port Rules (Major and Minor Ports)", "lxxx", 92),
    ("Appendix X. Malayalam Proverbs", "xcix", 111),
    ("Appendix XI. Mahl Vocabulary (Minicoy / Maldivian)", "cx", 122),
    ("Appendix XII. Collection of Ancient Deeds (Syrian Christian, Jewish & Zamorin Charters)", "cxv", 127),
    ("Appendix XIII. Mr. Graeme's Glossary with Notes and Etymological Headings", "clxiv", 176),
    ("Appendix XIV. Lists of Chiefs, Residents, Commissioners and Collectors", "ccxlviii", 260),
    ("Appendix XV–XX. Land Revenue Assessment, Prices & Malikhana Recipients", "ccliii", 265),
    ("Appendix XXI. Short Descriptive Notices of Taluks (Chirakkal, Kottayam, Kurumbranad, Calicut, Ernad, Walluvanad, Palghat, Ponnani, Cochin, Wynaad)", "cclx", 272),
]

# Map each IA sourceId to its curated TOC + optional manual leaf calibration anchor
# (printed_page -> exact 1-based leaf) for scans whose _scandata.xml lacks <pageNumber>.
CURATED_BOOK_SPECS = [
    # TAS Vol. I (1910 to 1913 original complete copy, 1988 reprint, Parts VII to XVI, standalone No. XII)
    (
        "ia:acl-fts-00568-travancore-archaeological-series-1913",
        TAS_VOL1_TOC,
        {1: 6, 17: 28, 23: 32, 31: 41, 39: 61, 41: 65, 153: 198, 160: 207, 171: 218, 175: 223, 181: 229, 187: 236, 196: 247, 201: 253, 251: 304, 283: 337},
    ),
    (
        "ia:tdl.11218-travancore-archaeological-series-vol-1",
        TAS_VOL1_1988_TOC,
        {15: 13, 275: 272},
    ),
    (
        "ia:in.ernet.dli.2015.367517",
        TAS_VOL1_TOC[6:],
        {153: 3, 160: 13, 171: 25, 175: 29, 181: 35, 187: 43, 196: 54, 201: 61, 251: 112, 283: 149},
    ),
    (
        "ia:dlyi_travancore-archaeological-series-no-xii-two-inscriptions-of-vikramaditya-va",
        [TAS_VOL1_TOC[11]],
        {187: 5},
    ),
    # TAS Vol. II, Parts I & II
    ("ia:tmuw_travancore-archaeological-series-volume-ii-by-t-a-gopinatha-rao-archaeology", TAS_VOL2_P12_TOC, {1: 4, 31: 50, 60: 95, 85: 140}),
    # TAS Vol. II, Part III (Huzur Plates of Tiruvalla)
    ("ia:in.gov.ignca.23290", TAS_VOL2_P3_TOC, None),
    # TAS Vol. III, Part I (+ Part II in combined 301-page DLI scans!)
    ("ia:in.ernet.dli.2015.495313", TAS_VOL3_P1_TOC + TAS_VOL3_P2_TOC, {1: 7, 31: 44, 161: 191}),
    ("ia:in.ernet.dli.2015.325385", TAS_VOL3_P1_TOC + TAS_VOL3_P2_TOC, {1: 5, 31: 42, 161: 189}),
    ("ia:travancorearchae014348mbp", TAS_VOL3_P1_TOC + TAS_VOL3_P2_TOC, {1: 9, 31: 46, 161: 193}),
    # TAS Vol. III, Part II (standalone)
    ("ia:fsgr_travancore-archaeological-series-vol-3-part-2-stone-copper-plate-inscriptio", TAS_VOL3_P2_TOC, {161: 7}),
    # TAS Vol. IV, Part I
    ("ia:inzd_travancore-archaeological-series-stone-and-copper-plate-inscriptions-of-tra", TAS_VOL4_P1_TOC, {1: 7}),
    ("ia:in.ernet.dli.2015.367518", TAS_VOL4_P1_TOC, {1: 7}),
    ("ia:in.ernet.dli.2015.277187", TAS_VOL4_P1_TOC, {1: 7}),
    ("ia:dli.ernet.277184", TAS_VOL4_P1_TOC, {1: 7}),
    ("ia:pli.kerala.rare.26971", TAS_VOL4_P1_TOC, {1: 7}),
    # TAS Vol. IV, Part II
    ("ia:lgpo_travancore-archaeological-series-stone-copper-plate-inscriptions-by-k-v-sub", TAS_VOL4_P2_TOC, {117: 9, 166: 99}),
    # TAS Vol. V, Part I
    ("ia:travancorearchae014361mbp", TAS_VOL5_P1_TOC + TAS_VOL5_P2_TOC + TAS_VOL5_P3_TOC, {1: 5, 4: 10}),
    ("ia:wpin_travancore-archaeological-series-vol-v-part-i-by-a-s-ramanatha-ayyar-englis", TAS_VOL5_P1_TOC, {1: 7}),
    ("ia:aBEn_travancore-archaeological-series-vol.-5-part-1-by-a.-s.-ramanataha-ayyar-1924-tr", TAS_VOL5_P1_TOC, {1: 7}),
    ("ia:in.ernet.dli.2015.277175", TAS_VOL5_P1_TOC, {1: 7}),
    ("ia:in.ernet.dli.2015.367521", TAS_VOL5_P1_TOC, {1: 7}),
    # TAS Vol. V, Part II
    ("ia:qsej_travancore-archaeological-series-vol-v-part-ii-stone-and-copper-plate-inscr", TAS_VOL5_P2_TOC, {93: 7, 95: 9}),
    ("ia:in.ernet.dli.2015.277171", TAS_VOL5_P2_TOC, {93: 7}),
    # TAS Vol. V, Part III
    ("ia:awbn_travancore-archaeological-series-volume-v-part-iii-by-a-s-ramanatha-ayyar-a", TAS_VOL5_P3_TOC, {192: 6}),
    # TAS Vol. VI, Part I
    ("ia:in.ernet.dli.2015.277149", TAS_VOL6_P1_TOC, {1: 8, 35: 45, 63: 76, 71: 85}),
    # TAS Vol. VI, Part II
    ("ia:docr_travancore-archaeological-series-volume-vi-part-ii-inscriptions-by-a-s-rama", TAS_VOL6_P2_TOC, {108: 7, 109: 11}),
    ("ia:in.ernet.dli.2015.277101", TAS_VOL6_P2_TOC, {108: 7}),
    # TAS Vol. IX
    ("ia:tdl.11181-travancore-archaeological-series-vol-ix-text-of-inscriptions-of-travan", TAS_VOL9_TOC, {1: 5, 3: 7}),
    # William Logan's Malabar Manual, Vol. II
    ("ia:malabar_manual_volume2", MALABAR_MANUAL_VOL2_TOC, None),
]


def _lis_indices(values: list[int], strict: bool) -> set[int]:
  """Returns indices of a longest increasing (or non-decreasing when strict=False) subsequence."""
  n = len(values)
  if n < 2:
    return set(range(n))
  tails: list[int] = []
  tail_idx: list[int] = []
  prev = [-1] * n
  for i, val in enumerate(values):
    lo, hi = 0, len(tails)
    while lo < hi:
      mid = (lo + hi) // 2
      if (tails[mid] < val) if strict else (tails[mid] <= val):
        lo = mid + 1
      else:
        hi = mid
    if lo > 0:
      prev[i] = tail_idx[lo - 1]
    if lo == len(tails):
      tails.append(val)
      tail_idx.append(i)
    else:
      tails[lo] = val
      tail_idx[lo] = i
  kept: set[int] = set()
  cur = tail_idx[-1]
  while cur != -1:
    kept.add(cur)
    cur = prev[cur]
  return kept


def filter_monotonic_page_map(raw_pairs: list[tuple[int, int]]) -> dict[int, int]:
  """Filters out-of-sequence scandata (printed_page, leaf) pairs into a strictly increasing map."""
  dedup: dict[int, int] = {}
  if len(raw_pairs) >= 5:
    offsets = sorted(lf - pn for pn, lf in raw_pairs)
    med_off = offsets[len(offsets) // 2]
    for pn, lf in raw_pairs:
      if abs((lf - pn) - med_off) <= 45 and pn not in dedup:
        dedup[pn] = lf
  else:
    for pn, lf in raw_pairs:
      if pn not in dedup:
        dedup[pn] = lf
  pts = sorted(dedup.items())
  keep = _lis_indices([lf for _, lf in pts], strict=True)
  return {pn: lf for i, (pn, lf) in enumerate(pts) if i in keep}


def enforce_monotonic_toc(
    entries: list[dict], label: str = "", drop_regressions: bool = False
) -> list[dict]:
  """Guards against backwards leaf jumps while permitting one front/appendix reset (p <= 10)."""
  if len(entries) < 2:
    return list(entries)
  segments: list[list[dict]] = [[]]
  last_p: int | None = None
  resets = 0
  for entry in entries:
    p_str = str(entry.get("p") or "").strip()
    p_int = int(p_str) if p_str.isdigit() else None
    if (
        p_int is not None
        and last_p is not None
        and p_int <= 10
        and last_p - p_int > 15
        and resets < 1
    ):
      resets += 1
      segments.append([])
    segments[-1].append(entry)
    if p_int is not None:
      last_p = p_int

  cleaned: list[dict] = []
  for seg in segments:
    keep = _lis_indices([int(e.get("l") or 1) for e in seg], strict=False)
    for i, entry in enumerate(seg):
      if i not in keep:
        if label:
          print(
              f"  [warn] non-monotonic TOC leaf in {label}: {entry.get('t')!r} (leaf {entry.get('l')})",
              file=sys.stderr,
          )
        if drop_regressions:
          continue
      cleaned.append(entry)
  return cleaned


def load_scandata_page_map(ia_id: str) -> tuple[dict[int, int], int]:
  """Returns ({printed_page_int: 1-based leaf}, total_leaves) from IA _scandata.xml."""
  try:
    meta = json.loads(fetch_bytes(f"https://archive.org/metadata/{ia_id}", timeout=14).decode())
    page_map, _, total_leaves = load_ia_scandata_info(ia_id, meta)
    return page_map, total_leaves
  except Exception:
    return {}, 0


def map_printed_to_leaf(
    printed_page: int,
    page_map: dict[int, int],
    anchors: dict[int, int] | None,
    total_leaves: int,
) -> int:
  """Maps a printed page number to an exact 1-based scan leaf using piecewise interpolation."""
  # Start with strictly monotonic scandata numbers, letting verified manual anchors win conflicts.
  combined: dict[int, int] = {}
  if len(page_map) >= 4:
    combined.update(page_map)
  if anchors:
    combined.update(anchors)

  if printed_page in combined:
    leaf = combined[printed_page]
  elif combined:
    pts = sorted(combined.items())
    # Piecewise linear interpolation between closest known printed->leaf anchors
    if printed_page <= pts[0][0]:
      leaf = pts[0][1] + (printed_page - pts[0][0])
    elif printed_page >= pts[-1][0]:
      leaf = pts[-1][1] + (printed_page - pts[-1][0])
    else:
      leaf = pts[0][1]
      for i in range(len(pts) - 1):
        p0, l0 = pts[i]
        p1, l1 = pts[i + 1]
        if p0 <= printed_page <= p1:
          ratio = (printed_page - p0) / max(1, (p1 - p0))
          leaf = round(l0 + ratio * (l1 - l0))
          break
  else:
    leaf = printed_page + 5

  leaf = max(1, int(leaf))
  if total_leaves > 0:
    leaf = min(total_leaves, leaf)
  return leaf


def calibrate_curated_book(spec):
  item_key, raw_entries, anchors = spec
  ia_id = item_key.split(":", 1)[1]
  page_map, total_leaves = load_scandata_page_map(ia_id)
  calibrated = []
  for row in raw_entries:
    if isinstance(row, dict):
      p_val = row["p"]
      leaf = (
          max(1, min(total_leaves, int(row["l"])) if total_leaves else int(row["l"]))
          if "l" in row
          else map_printed_to_leaf(int(p_val), page_map, anchors, total_leaves)
      )
      out_row = {"t": row["t"], "p": str(p_val), "l": leaf}
      if row.get("pe") is not None:
        out_row["pe"] = int(row["pe"])
      if row.get("ap"):
        out_row["ap"] = row["ap"]
      calibrated.append(out_row)
    elif len(row) == 3:
      title, printed_str, fixed_leaf = row
      leaf = max(1, min(total_leaves, fixed_leaf) if total_leaves else fixed_leaf)
      calibrated.append({"t": title, "p": str(printed_str), "l": leaf})
    else:
      title, printed_int = row
      leaf = map_printed_to_leaf(int(printed_int), page_map, anchors, total_leaves)
      calibrated.append({"t": title, "p": str(printed_int), "l": leaf})
  enforce_monotonic_toc(calibrated, label=item_key, drop_regressions=False)
  return item_key, calibrated, len(page_map), total_leaves


# Generic multi-format Table of Contents line matchers (series- and keyword-agnostic).
# Requires either an explicit structural heading prefix (Chapter/Part/No./Roman/Number)
# OR a leader-separated title followed by a printed page number on a confirmed Contents page.
TOC_HEADED_LINE_RE = re.compile(
    r"^\s*((?:(?:CHAPTER|CHAP\.?|BOOK|PART|SECTION|SEC\.?|APPENDIX|APP\.?|NO\.?|NOS\.?)\s+[IVXLCDM\d]+(?:[\-–—]\d+)?|[IVXLCDM]{1,6}\.|[1-9]\d{0,2}\.)\s*[^\n]{3,115}?)\s*(?:[.\s·•\-—_,]{2,}|\s+)(\d{1,4})\s*$",
    re.I,
)
TOC_LEADER_LINE_RE = re.compile(
    r"^\s*([A-Za-z][^\n]{5,110}?)\s*(?:\.{2,}|[·•]{2,}|\s{3,}|\s*[-–—]{2,}\s*)(\d{1,4})\s*$"
)
TOC_PAGE_HEADER_RE = re.compile(
    r"^\s*(?:TABLE\s+OF\s+)?(?:CONTENTS|LIST\s+OF\s+(?:INSCRIPTIONS|CHAPTERS|PLATES|APPENDICES|ILLUSTRATIONS|ARTICLES|PAPERS))\b",
    re.I | re.M,
)


def parse_toc_lines_generic(page_texts: list[str], total_leaves: int) -> list[tuple[str, int]]:
  """Parses generic TOC lines from confirmed Contents pages with monotonicity filtering."""
  raw_entries: list[tuple[str, int]] = []
  seen_titles: set[str] = set()
  max_page = max(total_leaves + 60, 1500)

  for seg in page_texts:
    for raw_line in seg.splitlines():
      line = re.sub(r"\s+", " ", raw_line).strip()
      if len(line) < 8 or len(line) > 150:
        continue
      # Skip pure running headers like "CONTENTS 12" or "PAGE"
      if re.match(r"^(?:TABLE\s+OF\s+)?CONTENTS\b|^PAGES?\b", line, re.I):
        continue
      m = TOC_HEADED_LINE_RE.match(line) or TOC_LEADER_LINE_RE.match(line)
      if not m:
        continue
      title = re.sub(r"[\s.·•\-—_,;:]+$", "", m.group(1)).strip()
      title = re.sub(r"\s{2,}", " ", title)
      # Reject noisy OCR lines (too few letters or mostly garbage symbols)
      alpha_cnt = sum(1 for ch in title if ch.isalpha())
      if len(title) < 6 or alpha_cnt < max(4, int(len(title) * 0.45)):
        continue
      try:
        pnum = int(m.group(2))
      except ValueError:
        continue
      if pnum < 1 or pnum > max_page:
        continue
      # Reject years mistakenly parsed as page numbers (e.g. "1894")
      if pnum > total_leaves + 40 and 1500 <= pnum <= 2030:
        continue
      norm_k = re.sub(r"[^a-z0-9]+", "", title.lower())
      if len(norm_k) < 4 or norm_k in seen_titles:
        continue
      seen_titles.add(norm_k)
      raw_entries.append((title, pnum))

  if len(raw_entries) < 3:
    return []

  # Filter obvious OCR page-number outliers while allowing multi-part restarts
  cleaned: list[tuple[str, int]] = []
  last_p = 0
  backtracks = 0
  for title, pnum in raw_entries:
    if pnum < last_p and last_p - pnum > 15:
      # Allow at most 1 clean part/appendix reset (e.g. Appendix restarting at p. 1)
      if pnum <= 10 and backtracks < 1:
        backtracks += 1
      else:
        continue
    cleaned.append((title, pnum))
    last_p = pnum

  return cleaned if len(cleaned) >= 3 else []


def fetch_djvu_xml_page_text(server: str, dir_path: str, djvu_xml_name: str, leaf0: int) -> str:
  """Fetches plain lines for one 0-based leaf via IA BookReaderGetTextWrapper DjVuXML."""
  xml_path = f"{dir_path}/{djvu_xml_name}"
  u = (
      f"https://{server}/BookReader/BookReaderGetTextWrapper.php"
      f"?path={urllib.parse.quote(xml_path)}&mode=djvu_xml&page={leaf0}"
  )
  raw = fetch_bytes(u, timeout=10).decode("utf-8", "replace")
  if not raw.strip():
    return ""
  root = ET.fromstring(raw)
  lines = []
  for ln in root.iter("LINE"):
    words = [(w.text or "").strip() for w in ln.iter("WORD")]
    text = " ".join(w for w in words if w)
    if text:
      lines.append(text)
  return "\n".join(lines)


def load_ia_scandata_info(
    ia_id: str, meta: dict
) -> tuple[dict[int, int], list[int], int]:
  """Returns (printed_page->leaf1 map, contents_leaf0_list, total_leaves) from _scandata.xml."""
  files = meta.get("files", [])
  scan_f = next((f["name"] for f in files if f.get("name", "").endswith("_scandata.xml")), None)
  total_leaves = int((meta.get("metadata") or {}).get("imagecount") or 0)
  if not scan_f:
    return {}, [], total_leaves
  try:
    raw = fetch_bytes(
        f"https://archive.org/download/{ia_id}/{urllib.parse.quote(scan_f)}", timeout=14
    )
    root = ET.fromstring(raw)
    raw_pairs: list[tuple[int, int]] = []
    contents_leaves: list[int] = []
    max_leaf = 0
    for pg in root.iter("page"):
      ln = pg.attrib.get("leafNum")
      if not (ln and ln.isdigit()):
        continue
      leaf0 = int(ln)
      leaf1 = leaf0 + 1
      if leaf1 > max_leaf:
        max_leaf = leaf1
      pt = (pg.findtext("pageType") or "").strip().lower()
      if pt == "contents":
        contents_leaves.append(leaf0)
      pn = (pg.findtext("pageNumber") or "").strip()
      if pn.isdigit():
        p_int = int(pn)
        if p_int > 0:
          raw_pairs.append((p_int, leaf1))

    page_map = filter_monotonic_page_map(raw_pairs)
    return page_map, sorted(contents_leaves), max(total_leaves, max_leaf)
  except Exception:
    return {}, [], total_leaves


def extract_auto_toc_for_ia(ia_id: str) -> tuple[str, list[dict]]:
  """Generically extracts calibrated TOC entries for ANY Internet Archive book.

  Works across all IA digitization pipelines:
    1. Modern hOCR books (`_hocr_pageindex.json.gz` + `_hocr_searchtext.txt.gz`),
       using codepoint-accurate slicing.
    2. Legacy DLI / IGNCA / MBP / DjVu books via a single fast 36 KB HTTP Range
       read of `_djvu.txt` (capturing the printed Table of Contents in front matter)
       or `_scandata.xml` `Contents` leaves via BookReader DjVuXML.
  """
  try:
    meta = json.loads(fetch_bytes(f"https://archive.org/metadata/{ia_id}", timeout=10).decode())
    files = meta.get("files", [])
    idx_f = next((f["name"] for f in files if f.get("name", "").endswith("_hocr_pageindex.json.gz")), None)
    txt_f = next((f["name"] for f in files if f.get("name", "").endswith("_hocr_searchtext.txt.gz")), None)
    djvu_txt_f = next((f["name"] for f in files if f.get("name", "").endswith("_djvu.txt")), None)
    djvu_xml_f = next((f["name"] for f in files if f.get("name", "").endswith("_djvu.xml")), None)
    server = meta.get("d1") or meta.get("server") or ""
    dir_path = meta.get("dir") or ""

    page_map, scandata_contents, sc_total = load_ia_scandata_info(ia_id, meta)
    toc_texts: list[str] = []
    total_leaves = sc_total

    if idx_f and txt_f:
      pidx = json.loads(
          gzip.decompress(
              fetch_bytes(f"https://archive.org/download/{ia_id}/{urllib.parse.quote(idx_f)}", timeout=10)
          )
      )
      tb = gzip.decompress(
          fetch_bytes(f"https://archive.org/download/{ia_id}/{urllib.parse.quote(txt_f)}", timeout=14)
      )
      full_text = tb.decode("utf-8", "replace")
      total_leaves = max(total_leaves, len(pidx))
      max_end = max((e[1] for e in pidx if isinstance(e, list) and len(e) >= 2), default=0)
      use_chars = abs(max_end - len(full_text)) <= abs(max_end - len(tb))

      def get_leaf_text(p0: int) -> str:
        if p0 < 0 or p0 >= len(pidx):
          return ""
        s, e = pidx[p0][0], pidx[p0][1]
        return full_text[s:e] if use_chars else tb[s:e].decode("utf-8", "replace")

      candidate_leaves = scandata_contents[:8] if scandata_contents else []
      if not candidate_leaves:
        for p in range(min(26, len(pidx))):
          seg = get_leaf_text(p)
          if TOC_PAGE_HEADER_RE.search(seg):
            candidate_leaves = list(range(p, min(p + 6, len(pidx))))
            break
      toc_texts = [get_leaf_text(p) for p in candidate_leaves]
    elif djvu_xml_f and server and dir_path and scandata_contents:
      for p in scandata_contents[:6]:
        try:
          seg = fetch_djvu_xml_page_text(server, dir_path, djvu_xml_f, p)
          if seg:
            toc_texts.append(seg)
        except Exception:
          pass
    elif djvu_txt_f:
      # Fast 36 KB Range fetch on front-matter _djvu.txt catches DLI/IGNCA/MBP TOCs
      head_txt = fetch_bytes(
          f"https://archive.org/download/{ia_id}/{urllib.parse.quote(djvu_txt_f)}",
          timeout=10,
          headers_extra={"Range": "bytes=0-36863"},
      ).decode("utf-8", "replace")
      m_hdr = TOC_PAGE_HEADER_RE.search(head_txt)
      if m_hdr:
        # Slice a bounded ~14 KB window starting at the Contents header
        toc_texts = [head_txt[m_hdr.start() : m_hdr.start() + 14000]]

    if not toc_texts:
      return f"ia:{ia_id}", []

    entries = parse_toc_lines_generic(toc_texts, total_leaves)
    if not entries:
      return f"ia:{ia_id}", []

    out = enforce_monotonic_toc(
        [
            {
                "t": t,
                "p": str(p),
                "l": map_printed_to_leaf(p, page_map, None, total_leaves),
            }
            for t, p in entries[:55]
        ],
        label=f"ia:{ia_id}",
        drop_regressions=True,
    )
    return f"ia:{ia_id}", out if len(out) >= 3 else []
  except Exception:
    return f"ia:{ia_id}", []


def extract_iiif_structures_toc(item: dict) -> tuple[str, list[dict]]:
  """Generically extracts TOC ranges from IIIF v2/v3 `manifest.structures`."""
  key = f"{item['source']}:{item['sourceId']}"
  manifest_url = item.get("manifestUrl") or ""
  if not manifest_url:
    return key, []
  try:
    m = json.loads(fetch_bytes(manifest_url, timeout=12).decode())
    structures = m.get("structures") or []
    if not structures:
      return key, []
    canvases = []
    if isinstance(m.get("items"), list):
      canvases = m["items"]
    elif isinstance(m.get("sequences"), list) and m["sequences"]:
      canvases = m["sequences"][0].get("canvases") or []
    cid_to_leaf = {}
    for idx, c in enumerate(canvases):
      cid = str(c.get("id") or c.get("@id") or "").split("#")[0]
      if cid:
        cid_to_leaf[cid] = idx + 1
    out = []
    seen = set()
    for node in structures:
      if not isinstance(node, dict):
        continue
      lbl = node.get("label")
      if isinstance(lbl, dict):
        lbl = next((v[0] if isinstance(v, list) and v else str(v) for v in lbl.values() if v), "")
      elif isinstance(lbl, list):
        lbl = str(lbl[0]) if lbl else ""
      lbl = str(lbl or "").strip()
      if not lbl or re.match(r"^(?:top|cover|table of contents|contents|root|title page)$", lbl, re.I):
        continue
      leaf = 0
      for cref in node.get("canvases") or node.get("items") or []:
        raw_id = cref if isinstance(cref, str) else str((cref or {}).get("id") or (cref or {}).get("@id") or "")
        leaf = cid_to_leaf.get(raw_id.split("#")[0], 0)
        if leaf:
          break
      if leaf > 0 and (leaf, lbl.lower()) not in seen:
        seen.add((leaf, lbl.lower()))
        out.append({"t": lbl, "p": "", "l": leaf})
    return key, out[:55] if len(out) >= 3 else []
  except Exception:
    return key, []


def main() -> None:
  curated_only = "--curated-only" in sys.argv
  with open(EXT_CATALOG_PATH, encoding="utf-8") as f:
    ext = json.load(f)
  items = ext.get("items", [])
  ext_keys = {f"{it['source']}:{it['sourceId']}" for it in items}

  books: dict[str, list[dict]] = {}
  curated_keys = {spec[0] for spec in CURATED_BOOK_SPECS}
  existing_books: dict[str, list[dict]] = {}
  if curated_only and os.path.exists(OUTPUT_PATH):
    with open(OUTPUT_PATH, encoding="utf-8") as f:
      existing_books = (json.load(f).get("books") or {})

  # 1. Calibrate verified curated fallback volumes present in our catalog
  active_curated = [spec for spec in CURATED_BOOK_SPECS if spec[0] in ext_keys]
  print(f"Calibrating {len(active_curated)} verified reference volumes...")
  with ThreadPoolExecutor(max_workers=8) as ex:
    for item_key, entries, sc_count, total_l in ex.map(calibrate_curated_book, active_curated):
      if entries:
        books[item_key] = entries
        print(f"  [curated] {item_key}: {len(entries)} entries (scandata={sc_count}, leaves={total_l})")

  if curated_only:
    for k, v in existing_books.items():
      if k in books or k in curated_keys or k in RETIRED_CURATED_KEYS or k not in ext_keys:
        continue
      cleaned = enforce_monotonic_toc(v, label=k, drop_regressions=True)
      if cleaned:
        books[k] = cleaned
  else:
    # 2. Generic catalog-wide TOC extraction across ALL multi-page IA volumes
    #    (series- and keyword-agnostic: prioritizes multi-volume works and 80-800pp
    #     reference volumes over 1000pp unrelated catalogues).
    title_prefix_counts: dict[str, int] = {}
    for it in items:
      if it.get("source") == "ia":
        stem = re.sub(r"[\s,:\-–—]+(?:vol(?:ume)?s?\.?|parts?\.?|pt\.?|no\.?)\b.*$", "", str(it.get("title") or ""), flags=re.I).strip().lower()
        if len(stem) >= 6:
          title_prefix_counts[stem] = title_prefix_counts.get(stem, 0) + 1

    def ia_priority(it: dict) -> tuple[int, int]:
      stem = re.sub(r"[\s,:\-–—]+(?:vol(?:ume)?s?\.?|parts?\.?|pt\.?|no\.?)\b.*$", "", str(it.get("title") or ""), flags=re.I).strip().lower()
      in_series = 1 if title_prefix_counts.get(stem, 0) >= 2 else 0
      pp = int(it.get("pageCount") or 220)
      in_sweet_spot = 1 if 80 <= pp <= 750 else 0
      return (-in_series, -in_sweet_spot, -min(pp, 700))

    ia_candidates = [
        it for it in items
        if it.get("source") == "ia"
        and f"ia:{it['sourceId']}" not in books
        and f"ia:{it['sourceId']}" not in RETIRED_CURATED_KEYS
        and not str(it.get("sourceId", "")).startswith("bub_gb_")
        and (it.get("pageCount") is None or int(it.get("pageCount") or 0) >= 50)
    ]
    ia_candidates.sort(key=ia_priority)
    ia_ids = [it["sourceId"] for it in ia_candidates[:260]]
    print(f"Generically scanning {len(ia_ids)} multi-page IA volumes for Tables of Contents...")
    auto_ok = 0
    with ThreadPoolExecutor(max_workers=16) as ex:
      for item_key, entries in ex.map(extract_auto_toc_for_ia, ia_ids):
        if entries:
          books[item_key] = entries
          auto_ok += 1
          print(f"  [auto-ia] {item_key}: {len(entries)} entries")
    print(f"  -> Auto-extracted TOCs from {auto_ok} IA volumes.")

    # 3. Generic IIIF `structures` range extraction across Wellcome/BSB/EAP/Tuebingen
    iiif_candidates = [
        it for it in items
        if it.get("source") in ("wc", "bsb", "tueb", "eap")
        and it.get("manifestUrl")
        and f"{it['source']}:{it['sourceId']}" not in books
    ]
    if iiif_candidates:
      print(f"Scanning {len(iiif_candidates)} IIIF manifests for native `structures` TOCs...")
      with ThreadPoolExecutor(max_workers=8) as ex:
        for item_key, entries in ex.map(extract_iiif_structures_toc, iiif_candidates):
          if entries:
            books[item_key] = entries
            print(f"  [iiif]    {item_key}: {len(entries)} entries")

  entry_count = sum(len(v) for v in books.values())
  payload = {
      "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
      "bookCount": len(books),
      "entryCount": entry_count,
      "books": books,
  }
  os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
  with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

  size_kb = os.path.getsize(OUTPUT_PATH) / 1024.0
  print(f"\nWrote {OUTPUT_PATH}: {len(books)} books, {entry_count} TOC entries ({size_kb:.1f} KB)")


if __name__ == "__main__":
  main()
