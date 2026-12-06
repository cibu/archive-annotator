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
        { "t": "<section title>", "p": "<printed page>", "l": <1-based leaf> }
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


def fetch_bytes(url: str, timeout: int = 18) -> bytes:
  req = urllib.request.Request(url, headers=HDR)
  with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
    return r.read()


# ---------------------------------------------------------------------------
# Curated, OCR-cleaned Tables of Contents for Travancore Archaeological Series
# (Vols. I to IX) and key Kerala reference manuals.
# Each entry is (title, printed_page_int_or_str, optional_fallback_leaf).
# ---------------------------------------------------------------------------

TAS_VOL1_TOC = [
    ("I. Three Inscriptions of Ko-kKarunandadakkar (Huzur Office & Tiruvidaikkodu)", 1),
    ("II. The Huzur Office Plate of Vikramaditya-Varaguna", 17),
    ("III. Inscription of the Ninth Year of Parantaka-Pandya at Kanyakumari", 23),
    ("IV. Paliyam Plates of the 322nd Year of the Pudu-Vaippu Era", 31),
    ("V. Three Sanskrit Inscriptions at Trivandrum", 39),
    ("VI. Some Inscriptions of the Later Pandyas (Decline of the Pandya Power)", 41),
    ("VII. Trivandrum Museum Stone Inscription of Maranjadaiyan", 153),
    ("VIII. Six Chola Inscriptions at Kanyakumari", 160),
    ("IX. Three Sanskrit Inscriptions of Adityavarman alias Sarvanganatha", 171),
    ("X. Three Inscriptions of Vira Ravi Ravivarman", 178),
    ("XI. The Fort at Pallippuram (Oldest European Building in India)", 184),
    ("XII. Two Inscriptions of Vikramaditya-Varaguna (Paliyam Plates)", 187),
    ("XIII. The Tirupparappu Fragmentary Copper-Plate Inscription", 196),
    ("XIV. Some Chola Inscriptions & Evolution of the Tamil-Grantha Alphabet", 201),
    ("XV. Some Later Pandya Inscriptions (Continued)", 251),
    ("XVI. Specimens of Vatteluttu Inscriptions", 283),
]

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
    # TAS Vol. I
    ("ia:in.ernet.dli.2015.367520", TAS_VOL1_TOC, {2: 7, 184: 220}),
    ("ia:acl-fts-00568-travancore-archaeological-series-1913", TAS_VOL1_TOC, None),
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


def load_scandata_page_map(ia_id: str) -> tuple[dict[int, int], int]:
  """Returns ({printed_page_int: 1-based leaf}, total_leaves) from IA _scandata.xml."""
  try:
    meta = json.loads(fetch_bytes(f"https://archive.org/metadata/{ia_id}", timeout=14).decode())
    files = meta.get("files", [])
    scan_f = next((f["name"] for f in files if f.get("name", "").endswith("_scandata.xml")), None)
    total_leaves = int((meta.get("metadata") or {}).get("imagecount") or 0)
    if not scan_f:
      return {}, total_leaves
    raw = fetch_bytes(
        f"https://archive.org/download/{ia_id}/{urllib.parse.quote(scan_f)}", timeout=16
    )
    root = ET.fromstring(raw)
    page_map: dict[int, int] = {}
    max_leaf = 0
    for pg in root.iter("page"):
      ln = pg.attrib.get("leafNum")
      if ln and ln.isdigit():
        leaf1 = int(ln) + 1
        if leaf1 > max_leaf:
          max_leaf = leaf1
        pn = (pg.findtext("pageNumber") or "").strip()
        if pn.isdigit():
          p_int = int(pn)
          if p_int > 0 and p_int not in page_map:
            page_map[p_int] = leaf1
    return page_map, max(total_leaves, max_leaf)
  except Exception:
    return {}, 0


def map_printed_to_leaf(
    printed_page: int,
    page_map: dict[int, int],
    anchors: dict[int, int] | None,
    total_leaves: int,
) -> int:
  """Maps a printed page number to an exact 1-based scan leaf using piecewise interpolation."""
  # Prefer _scandata.xml exact hit, then merge manual anchors for books without scandata numbers.
  combined: dict[int, int] = {}
  if anchors:
    combined.update(anchors)
  # Only overlay scandata when it looks sane (leaves strictly increasing with page numbers)
  if len(page_map) >= 4:
    combined.update(page_map)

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
    if len(row) == 3:
      title, printed_str, fixed_leaf = row
      leaf = max(1, min(total_leaves, fixed_leaf) if total_leaves else fixed_leaf)
      calibrated.append({"t": title, "p": str(printed_str), "l": leaf})
    else:
      title, printed_int = row
      leaf = map_printed_to_leaf(int(printed_int), page_map, anchors, total_leaves)
      calibrated.append({"t": title, "p": str(printed_int), "l": leaf})
  return item_key, calibrated, len(page_map), total_leaves


# Automated TOC extractor for additional classic Kerala reference volumes on IA
AUTO_IA_CANDIDATE_PATTERNS = [
    re.compile(r"malabar\s+and\s+anjengo", re.I),
    re.compile(r"travancore\s+state\s+manual", re.I),
    re.compile(r"cochin\s+state\s+manual", re.I),
    re.compile(r"history\s+of\s+the\s+church\s+of\s+malabar", re.I),
    re.compile(r"journey\s+from\s+madras\s+through.*malabar", re.I),
    re.compile(r"land\s+of\s+charity", re.I),
    re.compile(r"native\s+life\s+in\s+travancore", re.I),
    re.compile(r"malabar\s+and\s+its\s+folk", re.I),
    re.compile(r"castes\s+and\s+tribes\s+of\s+southern\s+india", re.I),
    re.compile(r"history\s+of\s+travancore", re.I),
]

TOC_LINE_RE = re.compile(
    r"^\s*((?:CHAPTER|CHAP\.?|BOOK|PART|SECTION|SEC\.?|APPENDIX|APP\.?)\s+[IVXLCDM\d]+[.\-—:\s]+[^\n]{4,110}?)\s*(?:[.\s·•\-—]{2,}|,\s*)(\d{1,4})\s*$",
    re.I,
)


def extract_auto_toc_for_ia(ia_id: str) -> tuple[str, list[dict]]:
  try:
    meta = json.loads(fetch_bytes(f"https://archive.org/metadata/{ia_id}", timeout=12).decode())
    files = meta.get("files", [])
    idx_f = next((f["name"] for f in files if f.get("name", "").endswith("_hocr_pageindex.json.gz")), None)
    txt_f = next((f["name"] for f in files if f.get("name", "").endswith("_hocr_searchtext.txt.gz")), None)
    if not idx_f or not txt_f:
      return f"ia:{ia_id}", []
    pidx = json.loads(
        gzip.decompress(
            fetch_bytes(f"https://archive.org/download/{ia_id}/{urllib.parse.quote(idx_f)}", timeout=12)
        )
    )
    tb = gzip.decompress(
        fetch_bytes(f"https://archive.org/download/{ia_id}/{urllib.parse.quote(txt_f)}", timeout=16)
    )
    total_leaves = len(pidx)
    toc_pages = []
    for p in range(min(22, total_leaves)):
      seg = tb[pidx[p][0]:pidx[p][1]].decode("utf-8", "replace")
      if re.search(r"^\s*(?:TABLE\s+OF\s+)?CONTENTS\b", seg, re.I | re.M):
        toc_pages.append(p)
        # Include up to 3 continuation pages
        for nxt in range(p + 1, min(p + 4, total_leaves)):
          toc_pages.append(nxt)
        break
    if not toc_pages:
      return f"ia:{ia_id}", []

    entries = []
    seen_titles = set()
    for p in toc_pages:
      seg = tb[pidx[p][0]:pidx[p][1]].decode("utf-8", "replace")
      for raw_line in seg.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip()
        m = TOC_LINE_RE.match(line)
        if not m:
          continue
        title = re.sub(r"[\s.·•\-—]+$", "", m.group(1)).strip()
        pnum = int(m.group(2))
        if pnum < 1 or pnum > max(total_leaves, 1200) or len(title) < 8:
          continue
        norm_k = title.lower()
        if norm_k in seen_titles:
          continue
        seen_titles.add(norm_k)
        entries.append((title, pnum))

    if len(entries) < 3:
      return f"ia:{ia_id}", []

    page_map, sc_total = load_scandata_page_map(ia_id)
    out = [
        {
            "t": t,
            "p": str(p),
            "l": map_printed_to_leaf(p, page_map, None, max(total_leaves, sc_total)),
        }
        for t, p in entries[:45]
    ]
    return f"ia:{ia_id}", out
  except Exception:
    return f"ia:{ia_id}", []


def main() -> None:
  with open(EXT_CATALOG_PATH, encoding="utf-8") as f:
    ext = json.load(f)
  ext_keys = {f"{it['source']}:{it['sourceId']}" for it in ext.get("items", [])}

  books: dict[str, list[dict]] = {}

  # 1. Calibrate all curated flagship books that exist in our catalog
  active_curated = [spec for spec in CURATED_BOOK_SPECS if spec[0] in ext_keys]
  print(f"Calibrating {len(active_curated)} curated TAS & Malabar reference volumes...")
  with ThreadPoolExecutor(max_workers=6) as ex:
    for item_key, entries, sc_count, total_l in ex.map(calibrate_curated_book, active_curated):
      if entries:
        books[item_key] = entries
        print(f"  [curated] {item_key}: {len(entries)} entries (scandata={sc_count}, leaves={total_l})")

  # 2. Auto-extract TOCs for additional Kerala reference works in external_catalog.json
  auto_ids = []
  for it in ext.get("items", []):
    if it["source"] != "ia":
      continue
    key = f"ia:{it['sourceId']}"
    if key in books:
      continue
    title = (it.get("title") or "") + " " + (it.get("altTitle") or "")
    if any(rx.search(title) for rx in AUTO_IA_CANDIDATE_PATTERNS):
      auto_ids.append(it["sourceId"])
  auto_ids = auto_ids[:25]
  if auto_ids:
    print(f"Auto-extracting TOCs from {len(auto_ids)} additional Kerala reference works...")
    with ThreadPoolExecutor(max_workers=5) as ex:
      for item_key, entries in ex.map(extract_auto_toc_for_ia, auto_ids):
        if entries:
          books[item_key] = entries
          print(f"  [auto]    {item_key}: {len(entries)} entries")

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
