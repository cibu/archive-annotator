/**
 * Plain-English, Malayalam, and Phonetic search parser + series coalescer
 * for Granthappura.
 *
 * Capabilities:
 *   1. Deterministic `<1 ms` natural-language filter parsing (dates, spans,
 *      Kollavarsham ME/KE calendar conversion, types, languages, authors, sort).
 *   2. Cross-script phonetic matching across Malayalam, Devanagari, Tamil, and
 *      Romanized spelling variants (e.g., "pathmanabha" or "padmanabha" matches
 *      "പത്മനാഭമേനോൻ" and "പദ്മനാഭ മേനോൻ"; "panicker" matches "പണിക്കർ").
 *   3. Series & periodical coalescing so multi-issue runs (e.g., 78 issues of
 *      "മലങ്കര ഇടവക പത്രിക") collapse cleanly into expandable groups.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GpuraParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CURRENT_YEAR = new Date().getFullYear();

  const MEDIA_TYPE_LABELS = {
    book: 'Books',
    periodical: 'Periodicals',
    manuscript: 'Manuscripts',
    newspaper: 'Newspapers',
    map: 'Maps',
    audio: 'Audio',
    image: 'Images',
    video: 'Video',
    untyped: 'Uncategorized',
  };

  const LANGUAGE_LABELS = {
    ml: 'Malayalam',
    en: 'English',
    sa: 'Sanskrit',
    hi: 'Hindi',
    la: 'Latin',
    ta: 'Tamil',
    kn: 'Kannada',
    te: 'Telugu',
    tcy: 'Tulu',
    ar: 'Arabic',
    de: 'German',
    ur: 'Urdu',
    he: 'Hebrew',
    pt: 'Portuguese',
    fr: 'French',
    nl: 'Dutch',
    syr: 'Syriac',
    kok: 'Konkani',
    si: 'Sinhala',
    bn: 'Bengali',
    und: 'Unspecified',
  };

  const SCRIPT_LABELS = {
    ml: 'Malayalam script',
    lat: 'Latin script',
    ml_lat: 'Malayalam + Latin',
    deva: 'Devanagari',
    ta: 'Tamil script',
    vatt: 'Vatteluttu',
    grantha: 'Grantha',
    kole: 'Kolezhuthu',
    brahmi: 'Brahmi',
    syr: 'Syriac',
    garshuni: 'Garshuni Malayalam',
    other: 'Other',
  };

  const HIST_SCRIPT_RULES = [
    [
      'vatt',
      /\b(?:vatteluttu|vattezhuthu|vattelutu|vattezhuttu)\b|വട്ടെഴുത്ത|வட்டெழுத்த|\btravancore\s+archaeological\s+series\b|\btravancore\s+state\s+inscriptions\b|south[\s-]+indian\s+pal[aæe]+ograph/i,
    ],
    [
      'grantha',
      /\b(?:tamil[-\s]?grantha|grantha\s+(?:script|alphabet|characters?)|evolution\s+of\s+tamil\s+grantha)\b|ഗ്രന്ഥലിപി|கிரந்த|\btravancore\s+archaeological\s+series\b|\btravancore\s+state\s+inscriptions\b|south[\s-]+indian\s+pal[aæe]+ograph/i,
    ],
    ['kole', /\bkolezhuthu\b|\bkoleluttu\b|കോലെഴുത്ത/i],
    [
      'brahmi',
      /\b(?:tamil[-\s]?brahmi|brahmi\s+(?:script|inscriptions?))\b|ബ്രാഹ്മി(?=$|\s|ലിപി|[.,;!?])|south[\s-]+indian\s+pal[aæe]+ograph/i,
    ],
    [
      'garshuni',
      /\b(?:garshuni|karshoni|karshuni|karshon|suriyani\s+malayalam)\b|ഗർഷുനി|കാർഷോണി|കർഷോണി|സുറിയാനി\s+മലയാളം/i,
    ],
    [
      'syr',
      /[\u0700-\u074F]|\b(?:syriac\s+script|estrangelo|serto|east\s+syriac|garshuni|karshoni|karshuni|karshon|suriyani\s+malayalam)\b/i,
    ],
  ];

  function detectTitleScriptKey(title) {
    const t = String(title || '');
    const hasMl = /[\u0D00-\u0D7F]/.test(t);
    const hasLat = /[A-Za-z]{3,}/.test(t);
    if (hasMl && hasLat) return 'ml_lat';
    if (hasMl) return 'ml';
    if (/[\u0900-\u097F]/.test(t)) return 'deva';
    if (/[\u0B80-\u0BFF]/.test(t)) return 'ta';
    if (hasLat) return 'lat';
    return 'other';
  }

  /**
   * Returns all script keys for a catalog item: the detected title script plus
   * any curated (`docScripts`) or metadata-inferred historical scripts
   * (`vatt`, `grantha`, `kole`, `brahmi`, `syr`, `garshuni`).
   */
  function detectItemScriptKeys(item) {
    if (!item) return ['other'];
    const title = item.displayTitle || item.title || '';
    const out = [detectTitleScriptKey(title)];
    const add = (code) => {
      if (code && !out.includes(code)) out.push(code);
    };
    const explicit = Array.isArray(item.docScripts)
      ? item.docScripts
      : Array.isArray(item.scripts)
        ? item.scripts
        : null;
    if (explicit) {
      for (let i = 0; i < explicit.length; i++) add(String(explicit[i]).toLowerCase());
    }
    const itemLangs = Array.isArray(item.langs) ? item.langs : item.lang ? [item.lang] : [];
    if (item.lang === 'syr' || itemLangs.includes('syr')) add('syr');
    if (Array.isArray(item.editionCopies)) {
      for (let c = 0; c < item.editionCopies.length; c++) {
        const cp = item.editionCopies[c];
        const cpScripts = cp && (cp.docScripts || cp.scripts);
        if (Array.isArray(cpScripts)) {
          for (let j = 0; j < cpScripts.length; j++) add(String(cpScripts[j]).toLowerCase());
        }
        const cpLangs = cp && (Array.isArray(cp.langs) ? cp.langs : cp.lang ? [cp.lang] : []);
        if (cp && (cp.lang === 'syr' || (cpLangs && cpLangs.includes('syr')))) add('syr');
      }
    }
    const hay = `${item.title || ''} ${item.altTitle || ''}`;
    for (let i = 0; i < HIST_SCRIPT_RULES.length; i++) {
      const [code, rx] = HIST_SCRIPT_RULES[i];
      if (!out.includes(code) && rx.test(hay)) add(code);
    }
    return out;
  }

  const NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
    twentyfive: 25, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  };

  /**
   * Normalizes historical and modern Malayalam orthography so 19th-century
   * catalog titles match modern Malayalam queries and vice versa.
   *
   * Examples:
   *   "സഭാപ്രാൎത്ഥനാ" (dot-reph U+0D4E) -> "സഭാപ്രാർത്ഥനാ" (chillu rr U+0D7C)
   *   "യേശുക്രിസ്തുവിൻ്റെ" (chillu n + virama + rra) -> "യേശുക്രിസ്തുവിന്റെ"
   */
  function normalizeSearchText(str) {
    if (!str) return '';
    let s = String(str).normalize('NFC').toLowerCase();
    s = s.replace(/æ/g, 'ae').replace(/œ/g, 'oe');
    s = s.replace(/[\u0D66-\u0D6F]/g, (ch) => String(ch.charCodeAt(0) - 0x0D66));
    s = s
      .replace(/\u0D23\u0D4D\u200D/g, '\u0D7A') // ൺ
      .replace(/\u0D28\u0D4D\u200D/g, '\u0D7B') // ൻ
      .replace(/\u0D30\u0D4D\u200D/g, '\u0D7C') // ർ
      .replace(/\u0D32\u0D4D\u200D/g, '\u0D7D') // ൽ
      .replace(/\u0D33\u0D4D\u200D/g, '\u0D7E') // ൾ
      .replace(/\u0D15\u0D4D\u200D/g, '\u0D7F'); // ൿ
    s = s.replace(/\u0D7B\u0D4D\u0D31/g, '\u0D28\u0D4D\u0D31'); // ൻ്റ -> ന്റ
    s = s.replace(/\u0D4E/g, '\u0D7C'); // ൎ -> ർ
    s = s.replace(/([\u0D15-\u0D39])\u0D57/g, '$1\u0D46\u0D57');
    s = s.replace(/[\u200B-\u200F\uFEFF]/g, '');
    return s.replace(/\s+/g, ' ').trim();
  }

  // -------------------------------------------------------------------------
  // Phonetic Transliteration & Canonical Key Engine
  // -------------------------------------------------------------------------

  const ML_INDEP = {
    '\u0D05': 'a', '\u0D06': 'a', '\u0D07': 'i', '\u0D08': 'i',
    '\u0D09': 'u', '\u0D0A': 'u', '\u0D0B': 'ri', '\u0D60': 'ri',
    '\u0D0E': 'e', '\u0D0F': 'e', '\u0D10': 'e',
    '\u0D12': 'o', '\u0D13': 'o', '\u0D14': 'o',
  };
  const ML_MATRA = {
    '\u0D3E': 'a', '\u0D3F': 'i', '\u0D40': 'i', '\u0D41': 'u', '\u0D42': 'u',
    '\u0D43': 'ri', '\u0D44': 'ri', '\u0D46': 'e', '\u0D47': 'e', '\u0D48': 'e',
    '\u0D4A': 'o', '\u0D4B': 'o', '\u0D4C': 'o', '\u0D57': 'o',
  };
  // Note: 'ച'/'ഛ' emit 'ch' so romanToPhonetic maps them to distinct palatal 'c'
  // rather than velar 'k'.
  const ML_CONS = {
    '\u0D15': 'k', '\u0D16': 'k', '\u0D17': 'k', '\u0D18': 'k', '\u0D19': 'ng',
    '\u0D1A': 'ch', '\u0D1B': 'ch', '\u0D1C': 'j', '\u0D1D': 'j', '\u0D1E': 'nj',
    '\u0D1F': 't', '\u0D20': 't', '\u0D21': 't', '\u0D22': 't', '\u0D23': 'n',
    '\u0D24': 't', '\u0D25': 't', '\u0D26': 't', '\u0D27': 't', '\u0D28': 'n', '\u0D29': 'n',
    '\u0D2A': 'p', '\u0D2B': 'p', '\u0D2C': 'b', '\u0D2D': 'b', '\u0D2E': 'm',
    '\u0D2F': 'y', '\u0D30': 'r', '\u0D31': 'r', '\u0D32': 'l', '\u0D33': 'l',
    '\u0D34': 'l', '\u0D35': 'v', '\u0D36': 's', '\u0D37': 's', '\u0D38': 's', '\u0D39': 'h',
  };
  const ML_CHILLU = {
    '\u0D7A': 'n', '\u0D7B': 'n', '\u0D7C': 'r', '\u0D7D': 'l', '\u0D7E': 'l', '\u0D7F': 'k',
  };

  // Compact Devanagari & Tamil transliteration tables for Sanskrit/Hindi/Tamil records.
  const DEVA_INDEP = {
    '\u0905': 'a', '\u0906': 'a', '\u0907': 'i', '\u0908': 'i', '\u0909': 'u', '\u090A': 'u',
    '\u090B': 'ri', '\u090F': 'e', '\u0910': 'e', '\u0913': 'o', '\u0914': 'o',
  };
  const DEVA_MATRA = {
    '\u093E': 'a', '\u093F': 'i', '\u0940': 'i', '\u0941': 'u', '\u0942': 'u',
    '\u0943': 'ri', '\u0947': 'e', '\u0948': 'e', '\u094B': 'o', '\u094C': 'o',
  };
  const DEVA_CONS = {
    '\u0915': 'k', '\u0916': 'k', '\u0917': 'k', '\u0918': 'k', '\u0919': 'ng',
    '\u091A': 'ch', '\u091B': 'ch', '\u091C': 'j', '\u091D': 'j', '\u091E': 'nj',
    '\u091F': 't', '\u0920': 't', '\u0921': 't', '\u0922': 't', '\u0923': 'n',
    '\u0924': 't', '\u0925': 't', '\u0926': 't', '\u0927': 't', '\u0928': 'n',
    '\u092A': 'p', '\u092B': 'p', '\u092C': 'b', '\u092D': 'b', '\u092E': 'm',
    '\u092F': 'y', '\u0930': 'r', '\u0932': 'l', '\u0933': 'l', '\u0935': 'v',
    '\u0936': 's', '\u0937': 's', '\u0938': 's', '\u0939': 'h',
  };

  const TA_INDEP = {
    '\u0B85': 'a', '\u0B86': 'a', '\u0B87': 'i', '\u0B88': 'i', '\u0B89': 'u', '\u0B8A': 'u',
    '\u0B8E': 'e', '\u0B8F': 'e', '\u0B90': 'e', '\u0B92': 'o', '\u0B93': 'o', '\u0B94': 'o',
  };
  const TA_MATRA = {
    '\u0BBE': 'a', '\u0BBF': 'i', '\u0BC0': 'i', '\u0BC1': 'u', '\u0BC2': 'u',
    '\u0BC6': 'e', '\u0BC7': 'e', '\u0BC8': 'e', '\u0BCA': 'o', '\u0BCB': 'o', '\u0BCC': 'o',
  };
  const TA_CONS = {
    '\u0B95': 'k', '\u0B99': 'ng', '\u0B9A': 'ch', '\u0B9C': 'j', '\u0B9E': 'nj',
    '\u0B9F': 't', '\u0BA3': 'n', '\u0BA4': 't', '\u0BA8': 'n', '\u0BA9': 'n',
    '\u0BAA': 'p', '\u0BAE': 'm', '\u0BAF': 'y', '\u0BB0': 'r', '\u0BB1': 'r',
    '\u0BB2': 'l', '\u0BB3': 'l', '\u0BB4': 'l', '\u0BB5': 'v', '\u0BB6': 's',
    '\u0BB7': 's', '\u0BB8': 's', '\u0BB9': 'h',
  };

  const INDIC_SCRIPT_RE = /[\u0900-\u097F\u0B80-\u0BFF\u0D00-\u0D7F]/;

  /**
   * Transliterates Malayalam, Devanagari, and Tamil characters into a loose
   * phonetic Latin string, handling Malayalam chillus, dot-reph, and conjuncts.
   */
  function transliterateIndic(str) {
    let out = '';
    const n = str.length;
    for (let i = 0; i < n; i++) {
      const ch = str[i];
      const code = ch.charCodeAt(0);

      // Malayalam block (U+0D00..U+0D7F)
      if (code >= 0x0D00 && code <= 0x0D7F) {
        if (code >= 0x0D66 && code <= 0x0D6F) {
          out += String(code - 0x0D66);
          continue;
        }
        if (ch === '\u0D4E') { out += 'r'; continue; }
        if (ch === '\u0D02') { out += 'm'; continue; }
        if (ch === '\u0D03') { out += 'h'; continue; }
        if (ML_INDEP[ch]) { out += ML_INDEP[ch]; continue; }
        if (ML_CHILLU[ch]) {
          // Handle ൻ്റ (chillu n + virama + rra) -> nt
          if (ch === '\u0D7B' && str[i + 1] === '\u0D4D' && str[i + 2] === '\u0D31') {
            out += 'nt';
            i += 2;
            const after = str[i + 1];
            if (after && ML_MATRA[after]) { out += ML_MATRA[after]; i++; }
            else if (after === '\u0D4D') { i++; }
            else { out += 'a'; }
            continue;
          }
          out += ML_CHILLU[ch];
          continue;
        }
        const c = ML_CONS[ch];
        if (c) {
          const next = str[i + 1];
          if (next === '\u0D4D') {
            const next2 = str[i + 2];
            if (next2 === '\u200D') {
              out += c;
              i += 2;
              continue;
            }
            let conj = null;
            if (ch === '\u0D28' && next2 === '\u0D31') conj = 'nt';      // ന്റ
            else if (ch === '\u0D31' && next2 === '\u0D31') conj = 't';  // റ്റ
            else if (ch === '\u0D19' && next2 === '\u0D19') conj = 'ng'; // ങ്ങ
            else if (ch === '\u0D19' && next2 === '\u0D15') conj = 'nk'; // ങ്ക
            else if (ch === '\u0D1E' && next2 === '\u0D1E') conj = 'nj'; // ഞ്ഞ
            else if (ch === '\u0D1E' && next2 === '\u0D1A') conj = 'nj'; // ഞ്ച
            else if (ch === '\u0D23' && next2 === '\u0D1F') conj = 'nt'; // ണ്ട
            else if (ch === '\u0D28' && next2 === '\u0D24') conj = 'nt'; // ന്ത
            else if (ch === '\u0D2E' && next2 === '\u0D2A') conj = 'mb'; // മ്പ
            else if (ch === '\u0D15' && next2 === '\u0D37') conj = 'ks'; // ക്ഷ
            else if (ch === '\u0D1C' && next2 === '\u0D1E') conj = 'kn'; // ജ്ഞ
            if (conj) {
              out += conj;
              i += 2;
              const after = str[i + 1];
              if (after && ML_MATRA[after]) { out += ML_MATRA[after]; i++; }
              else if (after === '\u0D4D') { i++; }
              else { out += 'a'; }
              continue;
            }
            out += c;
            i++;
            continue;
          }
          out += c;
          if (next && ML_MATRA[next]) { out += ML_MATRA[next]; i++; }
          else { out += 'a'; }
          continue;
        }
        if (ML_MATRA[ch]) { out += ML_MATRA[ch]; continue; }
        continue;
      }

      // Devanagari block (U+0900..U+097F)
      if (code >= 0x0900 && code <= 0x097F) {
        if (code >= 0x0966 && code <= 0x096F) { out += String(code - 0x0966); continue; }
        if (ch === '\u0902' || ch === '\u0901') { out += 'm'; continue; }
        if (ch === '\u0903') { out += 'h'; continue; }
        if (DEVA_INDEP[ch]) { out += DEVA_INDEP[ch]; continue; }
        const c = DEVA_CONS[ch];
        if (c) {
          const next = str[i + 1];
          out += c;
          if (next && DEVA_MATRA[next]) { out += DEVA_MATRA[next]; i++; }
          else if (next === '\u094D') { i++; }
          else { out += 'a'; }
          continue;
        }
        if (DEVA_MATRA[ch]) { out += DEVA_MATRA[ch]; continue; }
        continue;
      }

      // Tamil block (U+0B80..U+0BFF)
      if (code >= 0x0B80 && code <= 0x0BFF) {
        if (TA_INDEP[ch]) { out += TA_INDEP[ch]; continue; }
        const c = TA_CONS[ch];
        if (c) {
          const next = str[i + 1];
          out += c;
          if (next && TA_MATRA[next]) { out += TA_MATRA[next]; i++; }
          else if (next === '\u0BCD') { i++; }
          else { out += 'a'; }
          continue;
        }
        if (TA_MATRA[ch]) { out += TA_MATRA[ch]; continue; }
        continue;
      }

      if (code !== 0x200C && code !== 0x200D) {
        out += ch;
      }
    }
    return out;
  }

  /**
   * Maps Romanized or transliterated text into a canonical phonetic key where
   * spelling variations (e.g. "pathmanabha" / "padmanabha" / "പത്മനാഭമേനോൻ",
   * "sreekandeswaram" / "sreekanteswaram", "mooloor" / "muloor") converge.
   */
  function romanToPhonetic(rawStr) {
    let s = String(rawStr || '').toLowerCase();
    if (/[^\x00-\x7F]/.test(s)) {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    s = s.replace(/[^a-z0-9]+/g, ' ').trim();
    if (!s) return '';

    // Protect palatal 'ch'/'chh' with uppercase placeholder 'C' before plain 'c' -> 'k'/'s'.
    s = s
      .replace(/chh?/g, 'C')
      .replace(/ck/g, 'k')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/c/g, 'k')
      .replace(/C/g, 'c')
      .replace(/zh|lh/g, 'l')
      .replace(/nh|ny/g, 'nj')
      .replace(/sh|z/g, 's')
      .replace(/ph|f/g, 'p')
      .replace(/bh/g, 'b')
      .replace(/th|dh|d/g, 't')
      .replace(/kh|gh|g/g, 'k')
      .replace(/jh/g, 'j')
      .replace(/qu/g, 'kv')
      .replace(/q/g, 'k')
      .replace(/x/g, 'ks')
      .replace(/w/g, 'v')
      // Nasal-stop & palatal assimilation (e.g. thampuran/thamburan,
      // vidyasamgraham/vidyasangraham, pancha/panja, jnana/gnana)
      .replace(/m([pb])/g, 'mb')
      .replace(/m([kt])/g, 'n$1')
      .replace(/ms/g, 'ns')
      .replace(/nc/g, 'nj')
      .replace(/jn/g, 'kn')
      // Collapse geminate digraphs (ങ്ങ -> nknk -> nk, ഞ്ഞ -> njnj -> nj)
      .replace(/(?:nk){2,}/g, 'nk')
      .replace(/(?:nj){2,}/g, 'nj')
      // Vowel length & Manglish diphthong equivalences
      .replace(/ee|ea|ei|ie/g, 'i')
      .replace(/oo/g, 'u')
      .replace(/ou|au|ow/g, 'o')
      .replace(/ai|ay|ae/g, 'e')
      .replace(/([a-z])y(?![aeiou])/g, '$1i')
      .replace(/om\b/g, 'am')
      .replace(/(.)\1+/g, '$1');
    return s;
  }

  function phoneticKey(str) {
    if (!str) return '';
    const src = String(str);
    return romanToPhonetic(INDIC_SCRIPT_RE.test(src) ? transliterateIndic(src) : src);
  }

  /**
   * Secondary relaxed phonetic key collapsing medial e/a, epenthetic iy/y
   * ("variyar" == "വാര്യർ"), Malayalam syllabic-r "kru"/"kri" ("krushi" == "കൃഷി"),
   * and trailing samvruthokaram vowels ("panicker" == "പണിക്കർ", "mannathu" == "mannath").
   */
  function phoneticLoose(key) {
    if (!key) return '';
    return key
      .replace(/\b([a-z]{3,}?)[uea]\b/g, '$1')
      .replace(/iy(?=[aeiou])/g, 'y')
      .replace(/([ktpmhvgns])ru/g, '$1ri')
      .replace(/e/g, 'a')
      .replace(/(.)\1+/g, '$1');
  }

  /**
   * Builds a compact phonetic token profile for a catalog text string.
   */
  function buildPhoneticProfile(text) {
    const pk = phoneticKey(text);
    const pl = phoneticLoose(pk);
    return {
      pkTokens: pk ? pk.split(' ') : [],
      plTokens: pl ? pl.split(' ') : [],
    };
  }

  /**
   * Checks whether a single phonetic query token matches an item's token list.
   * For long compound tokens (len >= 7, e.g. "പത്മനാഭമേനോൻ" -> "patmanabamenon"),
   * also matches across adjacent item tokens ("പദ്മനാഭ മേനോൻ" -> ["patmanaba", "menon"])
   * anchored at the start of the first token to prevent cross-word false hits.
   */
  function tokenMatchesProfile(qt, qlt, profile) {
    const pkTokens = profile.pkTokens;
    const plTokens = profile.plTokens;

    for (let i = 0; i < pkTokens.length; i++) {
      if (pkTokens[i].includes(qt)) return true;
    }
    if (qlt.length >= 3) {
      for (let i = 0; i < plTokens.length; i++) {
        if (plTokens[i].includes(qlt)) return true;
      }
    }
    // Compound query matching spaced words (e.g. "പത്മനാഭമേനോൻ" vs "Padmanabha Menon"),
    // requiring the query to actually span past word 1 into word 2.
    if (qt.length >= 7) {
      for (let i = 0; i + 1 < pkTokens.length; i++) {
        if (pkTokens[i].length < qt.length && (pkTokens[i] + pkTokens[i + 1]).startsWith(qt)) {
          return true;
        }
      }
      if (qlt.length >= 5) {
        for (let i = 0; i + 1 < plTokens.length; i++) {
          if (plTokens[i].length < qlt.length && (plTokens[i] + plTokens[i + 1]).startsWith(qlt)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Matches a normalized/phonetic query phrase against a precomputed profile.
   * Handles both spaced multi-word queries ("pathmanabha menon" -> "പത്മനാഭമേനോൻ")
   * and single compound queries ("പത്മനാഭമേനോൻ" -> "K.P. Padmanabha Menon").
   */
  function matchesPhoneticQuery(rawQuery, profile) {
    const qk = phoneticKey(rawQuery);
    if (!qk) return !String(rawQuery || '').trim();
    const qTokens = qk.split(' ');
    const qlTokens = phoneticLoose(qk).split(' ');

    let allMatched = true;
    for (let i = 0; i < qTokens.length; i++) {
      if (!tokenMatchesProfile(qTokens[i], qlTokens[i], profile)) {
        allMatched = false;
        break;
      }
    }
    if (allMatched) return true;

    // Spaced query matching a single compound Malayalam token ("pathmanabha menon" -> "പത്മനാഭമേനോൻ")
    if (qTokens.length >= 2) {
      const joinedPk = qTokens.join('');
      const joinedPl = qlTokens.join('');
      for (let i = 0; i < profile.pkTokens.length; i++) {
        if (profile.pkTokens[i].includes(joinedPk)) return true;
      }
      if (joinedPl.length >= 5) {
        for (let i = 0; i < profile.plTokens.length; i++) {
          if (profile.plTokens[i].includes(joinedPl)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Splits display text into grapheme-safe segments marked with `{ text, match }`
   * for active search terms — supporting both direct normalized matches and
   * cross-script phonetic matches (e.g. "pathmanabha" highlights "പത്മനാഭമേനോൻ",
   * and "പത്മനാഭമേനോൻ" highlights "Padmanabha" + "Menon") without ever slicing
   * inside a Malayalam or Indic grapheme cluster.
   */
  function splitForHighlight(text, rawTerms) {
    const str = String(text ?? '');
    if (!str || !Array.isArray(rawTerms) || rawTerms.length === 0) {
      return [{ text: str, match: false }];
    }

    const subTerms = [];
    const compoundPks = [];
    for (let i = 0; i < rawTerms.length; i++) {
      const raw = String(rawTerms[i] || '').trim();
      if (!raw) continue;
      const fullPk = phoneticKey(raw);
      if (fullPk && !fullPk.includes(' ') && fullPk.length >= 7) {
        compoundPks.push({ pk: fullPk, pl: phoneticLoose(fullPk) });
      }
      const words = raw.split(/\s+/);
      for (let w = 0; w < words.length; w++) {
        const wd = words[w].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        if (wd.length < 2) continue;
        const norm = normalizeSearchText(wd);
        const pk = phoneticKey(wd);
        const pl = phoneticLoose(pk);
        subTerms.push({ raw: wd, norm, pk, pl });
      }
    }
    if (subTerms.length === 0) {
      return [{ text: str, match: false }];
    }

    const parts = str.split(/(\s+)/);
    const matches = new Array(parts.length).fill(false);
    const cores = new Array(parts.length).fill(null);

    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (!seg || /^\s+$/.test(seg)) continue;
      const core = seg.replace(/^[\(\[\{"'“‘–—,:;.]+|[\)\]\}"'”’–—,:;.?!]+$/g, '');
      if (core.length < 2) continue;
      const normCore = normalizeSearchText(core);
      const prof = buildPhoneticProfile(core);
      cores[i] = { core, normCore, prof };

      for (let t = 0; t < subTerms.length; t++) {
        const st = subTerms[t];
        if (st.norm.length >= 2 && normCore.includes(st.norm)) {
          matches[i] = true;
          break;
        }
        if (st.pk.length >= 3 && tokenMatchesProfile(st.pk, st.pl, prof)) {
          matches[i] = true;
          break;
        }
      }
    }

    // Compound single-word query matching two directly adjacent spaced tokens
    // (e.g. "പത്മനാഭമേനോൻ" matching "Padmanabha" + "Menon"). Require the query
    // to genuinely span past word 1 into word 2 so an already-complete single-word
    // match (e.g. "manorama" -> "മനോരമ") never spills onto the following word.
    if (compoundPks.length > 0) {
      const wordIdxs = [];
      for (let i = 0; i < cores.length; i++) {
        if (cores[i]) wordIdxs.push(i);
      }
      for (let w = 0; w + 1 < wordIdxs.length; w++) {
        const i1 = wordIdxs[w];
        const i2 = wordIdxs[w + 1];
        if (i2 !== i1 + 2) continue;
        const pk1 = cores[i1].prof.pkTokens[0] || '';
        const pk2 = cores[i2].prof.pkTokens[0] || '';
        const pl1 = cores[i1].prof.plTokens[0] || '';
        const pl2 = cores[i2].prof.plTokens[0] || '';
        if (!pk1 || !pk2) continue;
        const pairPk = pk1 + pk2;
        const pairPl = pl1 + pl2;
        for (let c = 0; c < compoundPks.length; c++) {
          const cpk = compoundPks[c].pk;
          const cpl = compoundPks[c].pl;
          const spansPk = pk1.length < cpk.length && pairPk.startsWith(cpk);
          const spansPl = cpl.length >= 5 && pl1.length < cpl.length && pairPl.startsWith(cpl);
          if (spansPk || spansPl) {
            matches[i1] = true;
            matches[i2] = true;
            break;
          }
        }
      }
    }

    const out = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      out.push({ text: parts[i], match: matches[i] });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Series & Periodical Coalescing
  // -------------------------------------------------------------------------

  const ML_MONTHS =
    'ജനുവരി|ഫെബ്രുവരി|മാർച്ച്|മാര്‍ച്ച്|ഏപ്രിൽ|ഏപ്രില്‍|മേയ്|മെയ്|ജൂൺ|ജൂണ്‍|' +
    'ജൂലൈ|ഓഗസ്റ്റ്|ആഗസ്റ്റ്|ആഗസ്ത്|സെപ്റ്റംബർ|സെപ്തംബർ|ഒക്ടോബർ|ഒക്ടൊബർ|' +
    'നവംബർ|ഡിസംബർ|ചിങ്ങം|കന്നി|തുലാം|വൃശ്ചികം|ധനു|മകരം|കുംഭം|മീനം|മേടം|' +
    'ഇടവം|മിഥുനം|കർക്കടകം|കൎക്കടകം';
  const EN_MONTHS =
    'january|february|march|april|may|june|july|august|september|october|' +
    'november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
  const ML_ORD =
    'ഒന്നാം|രണ്ടാം|മൂന്നാം|നാലാം|അഞ്ചാം|ആറാം|ഏഴാം|എട്ടാം|ഒമ്പതാം|പത്താം|\\d+[-]?ാം';

  const LEAD_NOISE_RE = /^[\s\u00A0\u200B-\u200F\uFEFF_\-–—:,.;/|\\*•·~+]+/;
  const LEAD_YEAR_RE =
    /^[\s\u00A0\u200B-\u200F\uFEFF]*(?:1[5-9]\d{2}|20[0-2]\d)(?:[-–—/](?:1[5-9]\d{2}|20[0-2]\d|\d{2}))?(?![\d\u0D00-\u0D7F])[\s\u00A0\u200B-\u200F\uFEFF_\-–—:,.;/|]*/;
  const LEAD_MONTH_RE = new RegExp(
    `^(?:${ML_MONTHS}|${EN_MONTHS})(?:\\s*\\d{1,2})?(?:\\s*[&/,–-]\\s*(?:${ML_MONTHS}|${EN_MONTHS})(?:\\s*\\d{1,2})?)?(?:\\s*\\([^)]{2,24}\\))?[\\s\\u00A0\\u200B-\\u200F\\uFEFF_\\-–—:,]+`,
    'i'
  );

  function trimLeadingTitleNoise(str) {
    return String(str || '')
      .replace(LEAD_NOISE_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  // Inline volume/part markers followed by author/subtitle (e.g. "History Of Kerala - Volume IV - K.P. Padmanabha Menon")
  const INLINE_VOL_RE =
    /\s*[-–—:,]\s*(?:vol(?:ume)?\.?|part\.?|pt\.?|book|bk\.?|grade|standard|std\.?)\s*(?:[\dIVXLCDM]+)\s*(?=[-–—:,])/gi;
  const INLINE_ML_VOL_RE = new RegExp(
    `\\s*[-–—:,\\s]+(?:(?:${ML_ORD})\\s*)?(?:വാല്യം|ഭാഗം|പുസ്തകം|ലക്കം|ഖണ്ഡം)(?:\\s*[\\d\\u0D66-\\u0D6F]+)?\\s*(?=[-–—:,])`,
    'gi'
  );
  // Parenthesized volume/part/issue markers anywhere in the title
  // (e.g. "പഴഞ്ചൊല്ലുകൾ കൈയെഴുത്ത് (വാല്യം 1) - ഹെർമൻ ഗുണ്ടർട്ട്",
  //  "ചൈനയിൽ നിന്ന് (ഒന്നാം ഭാഗം) - അന്നാ ലൂയി സ്ട്രോങ്",
  //  "Proceedings ... Volume XII (No. I to VIII)").
  const PAREN_ML_VOL_RE = new RegExp(
    `\\s*\\(\\s*((?:(?:${ML_ORD})\\s*)?(?:പുസ്തകം|ലക്കം|വാല്യം|ഭാഗം|ഖണ്ഡം|സംപുടം|പതിപ്പ്|പതിപ്പു്|ലക്കങ്ങൾ|ബുക്ക്|നമ്പർ)(?:\\s*[-–—:.]?\\s*[\\d\\u0D66-\\u0D6Fa-zA-Z\\-–—/.,&\\s]*)?)\\s*\\)`,
    'gi'
  );
  const PAREN_EN_VOL_RE =
    /\s*\(\s*((?:\d+(?:st|nd|rd|th)\s+)?(?:vol(?:ume)?s?\.?|no\.?|nos\.?|issue|part\.?|pt\.?|book|bk\.?|num(?:ber)?|series|ser\.?|fasc(?:icle)?\.?|tome)(?:\s*[-–—:.#]?\s*(?:[\dIVXLCDM]+(?:\s*(?:[-–—/&,]|to)\s*[\dIVXLCDM]+)*|\d{4}))?)\s*\)/gi;

  // Volume/part markers followed by a trailing author/editor attribution,
  // volume subtitle (": ..."), or scan/copy parenthetical ("(DLI Copy 2)")
  // (e.g. "Travancore Archeological Series Vol. III-Part. I- K.V. Subrahmanya Aiyar",
  //  "Travancore Archaeological Series, Vol. II, Part III: Huzur Plates of Tiruvalla",
  //  "Travancore Archaeological Series Vol. 5, Part 1 By A. S. Ramanatha Ayyar").
  const VOL_WITH_TRAILING_AUTHOR_RE =
    /[\s,:(\-–—]+(?:vol(?:ume)?s?\.?|parts?\.?|pt\.?|no\.?|nos\.?)\s*[-–—:.#]?\s*[\dIVXLCDM]+(?:[\s,\-–—./&]+(?:(?:parts?\.?|pt\.?|no\.?|nos\.?)\s*[-–—:.#]?\s*)?[\dIVXLCDM]+)*(?:\s*(?:[-–—]+\s*|\s+by\s+|\s*:\s*)[A-Za-z][A-Za-z0-9.\s,'&-]{2,120}|\s*\([^()]{2,48}\))*$/i;

  // Common archival spelling/typo variants normalized strictly inside the series
  // grouping key so DLI/legacy typos coalesce with standard titles cleanly.
  const SERIES_SPELLING_NORMALIZERS = [
    [/\btrvancore\b/gi, 'travancore'],
    [/\barcheological\b/gi, 'archaeological'],
  ];

  // Tail patterns anchored strictly to word/delimiter boundaries so compound
  // words like "ആഴ്ചപ്പതിപ്പ്" are never clipped mid-word.
  const SERIES_TAIL_RES = [
    new RegExp(
      `(?:^|[\\s,:(\\-–—]+)(?:(?:${ML_ORD})\\s*)?(?:പുസ്തകം|ലക്കം|വാല്യം|ഭാഗം|ഖണ്ഡം|സംപുടം|അദ്ധ്യായം|പതിപ്പ്|പതിപ്പു്|ലക്കങ്ങൾ|വൎഷം|വർഷം|സ്റ്റാൻഡേർഡ്|ക്ലാസ്|ക്ലാസ്സ്|ഗ്രേഡ്|ബുക്ക്|നമ്പർ)(?:\\s*[-–—:.]?\\s*[\\d\\u0D66-\\u0D6Fa-zA-Z\\-–—/.,\\s]*)?\\s*\\)?$`,
      'i'
    ),
    /(?:^|[\s,:(\-–—]+)(?:\d+(?:st|nd|rd|th)\s+)?(?:vol(?:ume)?s?\.?|no\.?|nos\.?|issues?|parts?\.?|pt\.?|books?|bk\.?|num(?:ber)?|edition|ed\.?|edn\.?|grade|standard|std\.?|class|fasc(?:icle)?\.?|tome)(?:\s*[-–—:.#]?\s*(?:[\dIVXLCDM]+(?:\s*[-–—/&,]\s*[\dIVXLCDM]+)*|\d{4})?)\s*\)?$/i,
    /(?:^|[\s,:(\-–—]+)(?:\d+(?:st|nd|rd|th)\s+)?(?:series|ser\.?)\s*[-–—:.#]?\s*(?:[\dIVXLCDM]+(?:\s*[-–—/&,]\s*[\dIVXLCDM]+)*|\d{4})\s*\)?$/i,
    new RegExp(
      `(?:^|[\\s,:(\\-–—]+)(?:${ML_MONTHS}|${EN_MONTHS})(?:\\s+\\d{1,4})?(?:\\s*[-–—:,].*)?$`,
      'i'
    ),
    /(?:^|[\s,:(\-–—]+)(?:1[5-9]\d{2}|20[0-2]\d)(?:\s*(?:[-–—/]|\bto\b)\s*(?:\d{2,4}))?\s*\)?$/,
    /\s*[-–—:,#]+\s*(?:\d{1,4}|[IVX]{1,5})\s*$/,
    /\s+\d{1,3}\s*$/,
  ];

  function trimTrailingSeriesPunct(str) {
    let out = String(str || '').replace(/[\s\-–—:,.;/(\[]+$/, '').trim();
    // Only strip trailing `)` / `]` when unbalanced so genuine subtitles like
    // "വിശപ്പിൻ്റെ വിളി (സിനിമാ പാട്ടുപുസ്തകം)" stay intact.
    while (out.endsWith(')') && (out.match(/\)/g) || []).length > (out.match(/\(/g) || []).length) {
      out = out.slice(0, -1).replace(/[\s\-–—:,.;/(\[]+$/, '').trim();
    }
    while (out.endsWith(']') && (out.match(/\]/g) || []).length > (out.match(/\[/g) || []).length) {
      out = out.slice(0, -1).replace(/[\s\-–—:,.;/(\[]+$/, '').trim();
    }
    return out;
  }

  /**
   * Extracts a canonical series stem, display label, and issue/volume suffix
   * from a catalog title.
   *
   * Example:
   *   "1896 മലങ്കര ഇടവക പത്രിക പുസ്തകം 5 ലക്കം 2"
   *     -> { stem: "മലങ്കര ഇടവക പത്രിക", key: "മലങ്കരഇടവകപത്രിക", issueLabel: "പുസ്തകം 5 ലക്കം 2" }
   */
  function extractSeriesInfo(title, itemId) {
    const raw = trimLeadingTitleNoise(title);
    let s = trimLeadingTitleNoise(raw.replace(LEAD_YEAR_RE, '').replace(LEAD_MONTH_RE, ''));
    const afterLead = s;

    const strippedAuthorTail = s.replace(VOL_WITH_TRAILING_AUTHOR_RE, '').trim();
    if (strippedAuthorTail.length >= 6) {
      s = strippedAuthorTail;
    }

    const inlineIssueTokens = [];
    const collectParen = (re) => {
      s = s.replace(re, (_m, inner) => {
        const t = trimLeadingTitleNoise(inner);
        if (t) inlineIssueTokens.push(t);
        return ' ';
      });
    };
    collectParen(PAREN_ML_VOL_RE);
    collectParen(PAREN_EN_VOL_RE);

    s = s
      .replace(INLINE_VOL_RE, (m) => {
        const t = trimLeadingTitleNoise(m);
        if (t) inlineIssueTokens.push(t);
        return ' ';
      })
      .replace(INLINE_ML_VOL_RE, (m) => {
        const t = trimLeadingTitleNoise(m);
        if (t) inlineIssueTokens.push(t);
        return ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();

    for (let pass = 0; pass < 4; pass++) {
      const prev = s;
      for (let r = 0; r < SERIES_TAIL_RES.length; r++) {
        const candidate = s.replace(SERIES_TAIL_RES[r], '').trim();
        if (candidate.length >= 3) {
          s = candidate;
        }
      }
      s = trimTrailingSeriesPunct(s);
      if (s === prev) break;
    }

    const displayStem = trimLeadingTitleNoise(s);
    // Normalize spelling/orthography and optional trailing "മാസിക" for series key
    // so "കൎമ്മെല കുസുമം" and "കർമ്മെലകുസുമം മാസിക" coalesce cleanly.
    let normStem = displayStem;
    for (let i = 0; i < SERIES_SPELLING_NORMALIZERS.length; i++) {
      normStem = normStem.replace(SERIES_SPELLING_NORMALIZERS[i][0], SERIES_SPELLING_NORMALIZERS[i][1]);
    }
    let keyBase = normalizeSearchText(normStem)
      .replace(/\s+(?:മാസിക|വാരിക|ആഴ്ചപ്പതിപ്പ്|ചിത്രവാരിക|ചിത്രമാസിക)$/u, '')
      .replace(/[\s\-–—:,.;'"()\[\]/]+/g, '');

    if (keyBase.length < 4) {
      return {
        key: `single:${itemId}`,
        displayTitle: raw,
        issueLabel: raw,
      };
    }

    // Derive concise issue/volume sub-label for expanded rows inside a group.
    // Never reduce the sub-label to a bare year like "(1874)" or "1885" that
    // merely duplicates the Year column; keep the series title instead.
    const BARE_YEAR_ONLY_RE = /^\(?\s*(?:1[5-9]\d{2}|20[0-2]\d)\s*(?:CE|AD)?\s*\)?$/i;
    let issueLabel = afterLead;
    if (displayStem && afterLead.toLowerCase().startsWith(displayStem.toLowerCase())) {
      const tail = trimLeadingTitleNoise(afterLead.slice(displayStem.length));
      if (tail) {
        issueLabel = BARE_YEAR_ONLY_RE.test(tail) ? displayStem : tail;
      }
    } else if (inlineIssueTokens.length > 0) {
      issueLabel = inlineIssueTokens.join(' · ');
    }

    return {
      key: keyBase,
      displayTitle: displayStem,
      issueLabel: issueLabel || raw,
    };
  }

  const EDITION_ML_ORD_NUM = {
    'ഒന്നാം': 1,
    'രണ്ടാം': 2,
    'മൂന്നാം': 3,
    'നാലാം': 4,
    'അഞ്ചാം': 5,
    'ആറാം': 6,
    'ഏഴാം': 7,
    'എട്ടാം': 8,
    'ഒമ്പതാം': 9,
    'പത്താം': 10,
  };
  const EDITION_ROMAN_NUM = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
  const EDITION_SOURCE_PRIORITY = {
    gpura: 0,
    ws: 1,
    ia: 2,
    wc: 3,
    tueb: 4,
    bsb: 5,
    eap: 6,
    vatlib: 7,
    cudl: 8,
    srite: 9,
    onb: 10,
    hei: 11,
    erara: 12,
    rijks: 13,
    iiif: 14,
    pdf: 15,
  };

  // Archives the catalog sync found unreachable (e.g. `tueb` while UB Tübingen
  // limits OpenDigi to its campus network). Their copies stay listed in the
  // Copy Switcher but never become the default copy of an edition.
  let DEGRADED_SOURCES = new Set();

  function setDegradedSources(codes) {
    DEGRADED_SOURCES = new Set(
      (Array.isArray(codes) ? codes : []).map((c) => String(c || '').toLowerCase()).filter(Boolean)
    );
  }

  function isDegradedSource(code) {
    return DEGRADED_SOURCES.has(String(code || 'gpura').toLowerCase());
  }

  /**
   * Extracts an explicit volume/part number (1..N, or 0 if unnumbered) so two
   * distinct volumes published in the same year (e.g. Part 1 vs. Part 2) are
   * never mistakenly merged as duplicate copies of the same edition.
   */
  function extractEditionPartNum(item) {
    const info = (item && item.seriesInfo) || {};
    const stripped = `${info.issueLabel || ''} ${(item && item.title) || ''}`.replace(
      /\b(?:1[5-9]\d{2}|20[0-2]\d)\b/g,
      ' '
    );
    for (const [word, num] of Object.entries(EDITION_ML_ORD_NUM)) {
      if (new RegExp(`${word}\\s*(?:ഭാഗം|വാല്യം|ഖണ്ഡം|പുസ്തകം|ലക്കം|സംപുടം)`).test(stripped)) {
        return num;
      }
    }
    const mlNum = stripped.match(/(?:ഭാഗം|വാല്യം|ഖണ്ഡം|പുസ്തകം|ലക്കം|സംപുടം)\s*[-:.]?\s*(\d{1,3})/);
    if (mlNum) return Number(mlNum[1]);
    const mlOrd = stripped.match(/(\d{1,2})\s*-?\s*ാം\s*(?:ഭാഗം|വാല്യം|ഖണ്ഡം|പുസ്തകം)/);
    if (mlOrd) return Number(mlOrd[1]);
    const enVol = stripped.match(
      /\b(?:vol(?:ume)?\.?|part\.?|pt\.?|no\.?|book|bk\.?)\s*[-:.#]?\s*(\d{1,3}|[ivx]{1,4})\b/i
    );
    if (enVol) {
      const raw = enVol[1].toLowerCase();
      return /^\d+$/.test(raw) ? Number(raw) : EDITION_ROMAN_NUM[raw] || 0;
    }
    return 0;
  }

  function areEditionPageCountsCompatible(a, b) {
    if (!a.pageCount || !b.pageCount) return true;
    const diff = Math.abs(a.pageCount - b.pageCount);
    const tol = Math.max(12, Math.round(Math.min(a.pageCount, b.pageCount) * 0.12));
    return diff <= tol;
  }

  const ARCHIVAL_CONTINUOUS_TONE_SOURCES = new Set([
    'gpura',
    'eap',
    'wc',
    'bsb',
    'onb',
    'hei',
    'erara',
    'tueb',
    'vatlib',
    'cudl',
    'srite',
    'rijks',
  ]);

  const SCAN_QUALITY_DEFS = [
    {
      key: 'hi',
      label: 'Color / Grayscale',
      shortLabel: 'Color',
      desc: 'Continuous-tone archival color or smooth grayscale scan',
      color: 'var(--chart-1)',
    },
    {
      key: 'bw',
      label: '1-bit B&W',
      shortLabel: 'B&W',
      desc: 'Black-and-white thresholded scan (common in older DLI scans)',
      color: 'var(--chart-4)',
    },
    {
      key: 'low',
      label: 'Low-res',
      shortLabel: 'Low-res',
      desc: 'Lower-resolution scan (< 1,050 px wide)',
      color: 'var(--mute)',
    },
  ];

  const SCAN_QUALITY_LABELS = Object.fromEntries(SCAN_QUALITY_DEFS.map((d) => [d.key, d.label]));
  const SCAN_QUALITY_SHORT = Object.fromEntries(SCAN_QUALITY_DEFS.map((d) => [d.key, d.shortLabel]));
  const SCAN_QUALITY_RANK = { hi: 0, '': 1, bw: 2, low: 3 };
  const PREFERRED_SCRIBE_ID_RE =
    /(?:^|:)(?:mpl\.|bmshri\.|pli\.kerala\.rare\.|cu31924|317611|epigraphiaindica02bhan)/i;

  function getItemScanQuality(item) {
    if (!item) return '';
    const explicit = String(item.scanQuality || item.q || '').toLowerCase();
    if (explicit === 'hi' || explicit === 'bw' || explicit === 'low') return explicit;
    const src = String(item.source || 'gpura').toLowerCase();
    if (ARCHIVAL_CONTINUOUS_TONE_SOURCES.has(src)) return 'hi';
    return '';
  }

  function getScanQualityRank(item) {
    const q = getItemScanQuality(item);
    return Object.prototype.hasOwnProperty.call(SCAN_QUALITY_RANK, q) ? SCAN_QUALITY_RANK[q] : 1;
  }

  function matchesScanQualityFilter(item, selected, excluded) {
    const sel = Array.isArray(selected) ? selected : [];
    const exc = Array.isArray(excluded) ? excluded : [];
    if (!sel.length && !exc.length) return true;
    const q = getItemScanQuality(item);
    if (exc.length > 0 && q && exc.includes(q)) return false;
    if (sel.length > 0 && (!q || !sel.includes(q))) return false;
    return true;
  }

  const PAGE_BUCKET_DEFS = [
    {
      key: '1-10',
      label: '1 to 10 pp',
      desc: 'Single plates, inscriptions, and pamphlets (1 to 10 pages)',
      color: 'var(--chart-5)',
    },
    {
      key: '11-50',
      label: '11 to 50 pp',
      desc: 'Short booklets and periodical issues (11 to 50 pages)',
      color: 'var(--teal)',
    },
    {
      key: '51-150',
      label: '51 to 150 pp',
      desc: 'Short to medium books and manuscripts (51 to 150 pages)',
      color: 'var(--chart-2)',
    },
    {
      key: '151-300',
      label: '151 to 300 pp',
      desc: 'Full-length books (151 to 300 pages)',
      color: 'var(--chart-4)',
    },
    {
      key: '301-500',
      label: '301 to 500 pp',
      desc: 'Long books, dictionaries, and codices (301 to 500 pages)',
      color: 'var(--chart-6)',
    },
    {
      key: '501+',
      label: '500+ pp',
      desc: 'Large volumes and compendia (over 500 pages)',
      color: 'var(--chart-3)',
    },
    {
      key: 'unknown',
      label: 'Unknown',
      desc: 'Records without a recorded page count',
      color: 'var(--mute)',
    },
  ];

  const PAGE_BUCKET_LABELS = Object.fromEntries(PAGE_BUCKET_DEFS.map((d) => [d.key, d.label]));

  function getItemPageBucket(item) {
    const p = item && typeof item.pageCount === 'number' ? item.pageCount : null;
    if (!p || p <= 0 || !Number.isFinite(p)) return 'unknown';
    if (p <= 10) return '1-10';
    if (p <= 50) return '11-50';
    if (p <= 150) return '51-150';
    if (p <= 300) return '151-300';
    if (p <= 500) return '301-500';
    return '501+';
  }

  function matchesPageBucketFilter(item, selected, excluded) {
    const sel = Array.isArray(selected) ? selected : [];
    const exc = Array.isArray(excluded) ? excluded : [];
    if (!sel.length && !exc.length) return true;
    const b = getItemPageBucket(item);
    if (exc.length > 0 && exc.includes(b)) return false;
    if (sel.length > 0 && !sel.includes(b)) return false;
    return true;
  }

  /**
   * Links exact same-edition copies held across different archives (e.g.
   * 1874 Keralolpathi on gpura.org 120 pp and ml.wikisource.org 121 pp), as
   * well as duplicate Internet Archive scans of the exact same volume (e.g.
   * a Scribe color scan vs. a 1-bit DLI scan).
   * Attaches a quality-and-priority-ordered `item.editionCopies` array on every
   * member of a 2+ copy cluster (and `null` on singleton editions).
   */
  function linkEditionCopies(items) {
    if (!Array.isArray(items)) return [];
    const byKeyYear = new Map();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.editionCopies = null;
      if (!it || it.year === null || it.year === undefined || !it.seriesInfo) continue;
      if (it.seriesInfo.key.startsWith('single:')) continue;
      const ky = `${it.seriesInfo.key}|${it.year}`;
      let list = byKeyYear.get(ky);
      if (!list) {
        list = [];
        byKeyYear.set(ky, list);
      }
      list.push(it);
    }

    const clustersOut = [];
    byKeyYear.forEach((list) => {
      if (list.length < 2) return;
      const srcSet = new Set(list.map((x) => x.source || 'gpura'));
      if (srcSet.size < 2 && srcSet.has('gpura')) return;

      const withMeta = list.map((it) => {
        const sid = String(it.sourceId || it.id || '').toLowerCase();
        return {
          it,
          partNum: extractEditionPartNum(it),
          normFullTitle: normalizeSearchText(it.displayTitle || it.title || ''),
          idSkeleton: sid.replace(/\d+/g, ''),
          idPrefix: sid.split(/[._-]/)[0] || sid.slice(0, 6),
        };
      });
      const clusters = [];
      for (let i = 0; i < withMeta.length; i++) {
        const cur = withMeta[i];
        const curSrc = cur.it.source || 'gpura';
        let placed = false;
        for (let c = 0; c < clusters.length; c++) {
          const cl = clusters[c];
          const hasSameSrc = cl.some((x) => (x.it.source || 'gpura') === curSrc);
          if (hasSameSrc) {
            // Only link same-archive copies (never gpura) when full normalized
            // title, volume/part number, and page counts strictly match, they
            // are not sequential numbered volumes from the same upload batch
            // (identical non-digit ID skeleton like journeyfrommadra02hami vs
            // 03hami or gri_33125008243400 vs 3673), AND either scan qualities
            // differ or a preferred Scribe/camera copy upgrades another source.
            if (curSrc === 'gpura') continue;
            if (!cur.it.pageCount) continue;
            const curQ = getItemScanQuality(cur.it);
            const curScribe = PREFERRED_SCRIBE_ID_RE.test(String(cur.it.sourceId || cur.it.id || ''));
            const sameEditionOk = cl.every((x) => {
              if (!x.it.pageCount) return false;
              if (x.partNum !== cur.partNum) return false;
              if (x.normFullTitle !== cur.normFullTitle) return false;
              if (!areEditionPageCountsCompatible(x.it, cur.it)) return false;
              if ((x.it.source || 'gpura') === curSrc) {
                if (x.idSkeleton === cur.idSkeleton) return false;
                const xQ = getItemScanQuality(x.it);
                const xScribe = PREFERRED_SCRIBE_ID_RE.test(String(x.it.sourceId || x.it.id || ''));
                const diffQual = Boolean(curQ && xQ && curQ !== xQ);
                const scribeUpgrade = (curScribe || xScribe) && x.idPrefix !== cur.idPrefix;
                if (!diffQual && !scribeUpgrade) return false;
              }
              return true;
            });
            if (!sameEditionOk) continue;
            cl.push(cur);
            placed = true;
            break;
          }
          const ok = cl.every((x) => {
            if (x.partNum !== cur.partNum) {
              if (x.partNum > 0 && cur.partNum > 0) return false;
              if (!x.it.pageCount || !cur.it.pageCount || !areEditionPageCountsCompatible(x.it, cur.it)) {
                return false;
              }
            }
            return areEditionPageCountsCompatible(x.it, cur.it);
          });
          if (ok) {
            cl.push(cur);
            placed = true;
            break;
          }
        }
        if (!placed) clusters.push([cur]);
      }

      for (let c = 0; c < clusters.length; c++) {
        if (clusters[c].length < 2) continue;
        const members = clusters[c].map((x) => x.it).sort(compareEditionCopies);
        for (let m = 0; m < members.length; m++) {
          members[m].editionCopies = members;
        }
        clustersOut.push(members);
      }
    });

    // Second pass: copies of the same holding-library object are the same
    // edition by definition, whatever their catalog titles or years say (e.g.
    // UB Tübingen `MaI792-1` on archive.org as "മലയാളം-പോർത്തുഗീസ് നിഘണ്ടു" and
    // on Commons as "Malayāḷam - Portuguese - English Dictionary Vol. I"). Merge
    // them with each other and with any title-based cluster a member already has.
    const byHolding = new Map();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.tueId) continue;
      let group = byHolding.get(it.tueId);
      if (!group) {
        group = [];
        byHolding.set(it.tueId, group);
      }
      group.push(it);
    }
    byHolding.forEach((group) => {
      const merged = new Set();
      const superseded = new Set();
      for (let g = 0; g < group.length; g++) {
        const existing = group[g].editionCopies;
        if (Array.isArray(existing)) {
          superseded.add(existing);
          for (let e = 0; e < existing.length; e++) merged.add(existing[e]);
        } else {
          merged.add(group[g]);
        }
      }
      if (merged.size < 2) return;
      if (superseded.size === 1 && superseded.values().next().value.length === merged.size) return;
      const members = Array.from(merged).sort(compareEditionCopies);
      superseded.forEach((old) => {
        const idx = clustersOut.indexOf(old);
        if (idx >= 0) clustersOut.splice(idx, 1);
      });
      for (let m = 0; m < members.length; m++) {
        members[m].editionCopies = members;
      }
      clustersOut.push(members);
    });
    return clustersOut;
  }

  function hasCuratedOcr(item) {
    return Boolean(
      item && item.ocr && (item.source === 'ws' || item.source === 'gpura' || item.source === 'srite')
    );
  }

  function isOcrSuppressedForItem(item) {
    return Boolean(
      item &&
        item.type === 'manuscript' &&
        item.source !== 'ws' &&
        item.source !== 'gpura' &&
        item.source !== 'srite'
    );
  }

  function hasUsableOcr(item) {
    return Boolean(item && item.ocr && !isOcrSuppressedForItem(item));
  }

  /**
   * Orders the copies of one edition: reachable archives first, then best scan
   * quality, curated/proofread OCR, archive priority, camera-scan ids, usable
   * OCR availability, and id.
   */
  function compareEditionCopies(a, b) {
    const da = isDegradedSource(a.source) ? 1 : 0;
    const db = isDegradedSource(b.source) ? 1 : 0;
    if (da !== db) return da - db;
    const qa = getScanQualityRank(a);
    const qb = getScanQualityRank(b);
    if (qa !== qb) return qa - qb;
    const ca = hasCuratedOcr(a) ? 0 : 1;
    const cb = hasCuratedOcr(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    const pa = EDITION_SOURCE_PRIORITY[a.source || 'gpura'] ?? 99;
    const pb = EDITION_SOURCE_PRIORITY[b.source || 'gpura'] ?? 99;
    if (pa !== pb) return pa - pb;
    const sa = PREFERRED_SCRIBE_ID_RE.test(String(a.sourceId || a.id || '')) ? 0 : 1;
    const sb = PREFERRED_SCRIBE_ID_RE.test(String(b.sourceId || b.id || '')) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const oa = hasUsableOcr(a) ? 0 : 1;
    const ob = hasUsableOcr(b) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    return String(a.id).localeCompare(String(b.id));
  }

  /**
   * Collapses any items belonging to the same multi-archive `editionCopies`
   * cluster into one displayed row, picking the highest-priority copy among
   * the items present in `items`. When `opts.ocrHitsMap` matches a sibling copy,
   * that copy is promoted; when `opts.preferOcr` is set (active OCR filter), a
   * copy with usable OCR is preferred over an image-only sibling.
   */
  function coalesceEditionCopies(items, opts) {
    if (!Array.isArray(items) || items.length <= 1) return Array.isArray(items) ? items.slice() : [];
    const presentIds = new Set(items.map((it) => it && it.id));
    const ocrHitsMap = opts && opts.ocrHitsMap && opts.ocrHitsMap.size > 0 ? opts.ocrHitsMap : null;
    const preferOcr = Boolean(opts && opts.preferOcr);
    const ocrSrcSel = opts && Array.isArray(opts.ocrSources) ? opts.ocrSources : [];
    const ocrSrcExc = opts && Array.isArray(opts.excludeOcrSources) ? opts.excludeOcrSources : [];
    const hasOcrSrcPref = ocrSrcSel.length > 0 || ocrSrcExc.length > 0;
    const emittedClusters = new Set();
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const cluster = it.editionCopies;
      if (!Array.isArray(cluster) || cluster.length < 2) {
        out.push(it);
        continue;
      }
      if (emittedClusters.has(cluster)) continue;
      emittedClusters.add(cluster);
      let best = null;
      if (ocrHitsMap) {
        best = cluster.find((c) => presentIds.has(c.id) && ocrHitsMap.has(String(c.id))) || null;
      }
      if (!best && hasOcrSrcPref) {
        best =
          cluster.find(
            (c) =>
              presentIds.has(c.id) &&
              hasUsableOcr(c) &&
              matchesSingleCopyOcrSource(classifyCopyOcrSources(c), ocrSrcSel, ocrSrcExc)
          ) || null;
      }
      if (!best && preferOcr) {
        best = cluster.find((c) => presentIds.has(c.id) && hasUsableOcr(c)) || null;
      }
      if (!best) {
        best = cluster.find((c) => presentIds.has(c.id)) || it;
      }
      out.push(best);
    }
    return out;
  }

  /**
   * Strips redundant leading punctuation/underscores/dashes/invisible format
   * characters and any leading publication-year prefix that duplicates the Year
   * column (e.g. "1940 – ഭാഷാപോഷിണി" -> "ഭാഷാപോഷിണി",
   * "1959_ഭരതനാട്യം_ബാലസരസ്വതി" -> "ഭരതനാട്യം_ബാലസരസ്വതി",
   * "1935 \u200C- ലക്ഷ്മീഭായി മാസിക" -> "ലക്ഷ്മീഭായി മാസിക"), while preserving
   * multi-year spans ("1796-1804 Tellicherry Records"), inflected years
   * ("2000ാമാണ്ടോടെ..."), and titles starting with a different number/year
   * ("1961 - 24 വടക്കൻ പാട്ടുകൾ" -> "24 വടക്കൻ പാട്ടുകൾ").
   */
  function stripLeadingYearPrefix(title, year) {
    const raw = trimLeadingTitleNoise(title);
    if (!raw || year === null || year === undefined) return raw;
    const yStr = String(year);
    const re = new RegExp(`^${yStr}(?![\\d\\u0D00-\\u0D7F])`);
    if (!re.test(raw)) return raw;

    const afterYear = raw.replace(re, '');
    // Preserve tightly joined ascending multi-year spans (e.g. "1796-1804 ...", "1900/1901 - ...")
    const spanMatch = afterYear.match(/^[-–—/](1[5-9]\d{2}|20[0-2]\d)(?!\d)/);
    if (spanMatch && parseInt(spanMatch[1], 10) > Number(year)) {
      return raw;
    }

    // Strip ISO-style month qualifier only when explicitly bracketed by dashes (e.g. "1937-06 - സഞ്ജയൻ")
    const monthMatch = afterYear.match(/^\s*[-–—]\s*(0[1-9]|1[0-2])\s*[-–—]\s*(.+)$/);
    if (monthMatch && monthMatch[2].trim().length >= 2) {
      return trimLeadingTitleNoise(monthMatch[2]);
    }

    const cleaned = trimLeadingTitleNoise(afterYear);
    return cleaned.length >= 2 ? cleaned : raw;
  }

  /**
   * Groups similarly named periodicals, multi-volume books, and serial runs
   * while preserving the primary sort position of the first matching item in
   * each series.
   */
  function groupSimilarItems(items) {
    const groupMap = new Map();
    const ordered = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const info = it.seriesInfo || extractSeriesInfo(it.title, it.id);
      let g = groupMap.get(info.key);
      if (!g) {
        g = {
          key: info.key,
          title: info.displayTitle || it.title,
          items: [],
          minYear: null,
          maxYear: null,
          types: new Set(),
          langs: new Set(),
          authors: new Set(),
        };
        groupMap.set(info.key, g);
        ordered.push(g);
      }
      g.items.push(it);
      if (it.year !== null) {
        if (g.minYear === null || it.year < g.minYear) g.minYear = it.year;
        if (g.maxYear === null || it.year > g.maxYear) g.maxYear = it.year;
      }
      g.types.add(it.type);
      g.langs.add(it.lang);
      for (let a = 0; a < it.authors.length; a++) {
        g.authors.add(it.authors[a]);
      }
    }

    return ordered;
  }

  // -------------------------------------------------------------------------
  // Natural-Language Bibliographic Grammar Parser
  // -------------------------------------------------------------------------

  function parseSpanNumber(raw) {
    if (!raw) return null;
    const clean = raw.toLowerCase().replace(/[-–\s]+/g, '').trim();
    if (/^\d+$/.test(clean)) return parseInt(clean, 10);
    if (clean === 'a' || clean === 'an') return 1;
    if (clean === 'decade' || clean === 'adecade' || clean === 'onedecade') return 10;
    if (clean === 'twodecades') return 20;
    if (clean === 'threedecades') return 30;
    if (clean === 'quartercentury' || clean === 'aquartercentury') return 25;
    if (clean === 'halfcentury' || clean === 'ahalfcentury' || clean === 'halfacentury') return 50;
    if (clean === 'century' || clean === 'acentury' || clean === 'onecentury') return 100;
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, clean)) {
      return NUMBER_WORDS[clean];
    }
    return null;
  }

  function emptyFilter() {
    return {
      types: [],
      excludeTypes: [],
      includeUntyped: false,
      languages: [],
      excludeLanguages: [],
      multilingual: false,
      collections: [],
      excludeCollections: [],
      sources: [],
      excludeSources: [],
      ocr: [],
      excludeOcr: [],
      ocrSources: [],
      excludeOcrSources: [],
      quality: [],
      excludeQuality: [],
      pageBuckets: [],
      excludePageBuckets: [],
      pagesMin: null,
      pagesMax: null,
      yearMin: null,
      yearMax: null,
      yearSpanAltMax: null,
      kollavarshamNote: null,
      authorQuery: '',
      excludeAuthors: [],
      script: '',
      scripts: [],
      excludeScripts: [],
      seriesMode: '',
      seriesKey: '',
      seriesLabel: '',
      keywords: [],
      literalKeywords: [],
      unknownColonTokens: [],
      sortBy: 'year',
      sortOrder: 'asc',
      sortExplicit: false,
      limit: null,
      parserSource: 'grammar',
    };
  }

  function consumePattern(state, regex, handler) {
    state.text = state.text.replace(regex, function (...args) {
      const consumed = handler(...args);
      return consumed === false ? args[0] : ' '.repeat(args[0].length);
    });
  }

  function parseWithGrammar(rawQuery) {
    const result = emptyFilter();
    if (!rawQuery || !String(rawQuery).trim()) {
      return result;
    }

    let working = String(rawQuery)
      .replace(/[\u0D66-\u0D6F]/g, (ch) => String(ch.charCodeAt(0) - 0x0D66))
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'");

    const quotedPhrases = [];
    working = working.replace(/"([^"]+)"/g, (_, phrase) => {
      if (phrase.trim()) quotedPhrases.push(phrase.trim());
      return ' ';
    });
    result.literalKeywords = quotedPhrases.slice();

    // Isolate token-start `seq:...` and `:...` spans before grammar rules and
    // stopwords run so `:tamil` or `seq: KA A I` never trigger filters.
    const seqSpanMatch = /(?:^|(?<=\s))(seq:[\s\S]*)$/i.exec(working);
    const rawSeqSpan = seqSpanMatch ? seqSpanMatch[1].trim() : '';
    if (seqSpanMatch) {
      working = working.slice(0, seqSpanMatch.index) + ' ';
    }
    const colonTokens = [];
    working = working.replace(/(?:^|(?<=\s))(:[^\s]*)/g, (tok) => {
      colonTokens.push(tok);
      return ' ';
    });

    const state = { text: working };

    // Kollavarsham / Malayalam Era conversion (ME + 825 = CE)
    const kvNotes = [];
    state.text = state.text.replace(
      /\b(?:kollavarsham|malayalam\s+era|kollam\s+era|കൊല്ലവർഷം|കൊല്ലവൎഷം|m\.?e\.?|k\.?e\.?)\s*(\d{3,4})\b/gi,
      (full, yrStr) => {
        const meYear = parseInt(yrStr, 10);
        if (meYear >= 500 && meYear <= 1300) {
          const ceYear = meYear + 825;
          kvNotes.push(`ME ${meYear} = CE ${ceYear}`);
          return String(ceYear);
        }
        return full;
      }
    );
    if (kvNotes.length) {
      result.kollavarshamNote = kvNotes.join(', ');
    }

    // Sort order phrases
    const sortAscPatterns = [
      /\b(?:sorted\s+)?(?:in\s+)?(?:the\s+)?(?:increasing|ascending|asc|chronological|forward)\s+(?:time\s+|chronological\s+|publication\s+|year\s+)?(?:order(?:\s+of\s+(?:time|year|publication|date))?|sequence)?\b/gi,
      /\b(?:sorted\s+)?chronologically\b/gi,
      /\b(?:from\s+)?(?:oldest|earliest)\s+(?:to\s+(?:newest|latest|most\s+recent)|first|ones?\s+first)\b/gi,
      /\b(?:by\s+)?(?:year|date|time)\s+(?:ascending|asc|increasing)\b/gi,
      /(?:^|\s)കാലക്രമത്തിൽ(?=$|\s)/g,
    ];
    for (const pat of sortAscPatterns) {
      consumePattern(state, pat, () => {
        result.sortBy = 'year';
        result.sortOrder = 'asc';
        result.sortExplicit = true;
      });
    }

    const sortDescPatterns = [
      /\b(?:sorted\s+)?(?:in\s+)?(?:the\s+)?(?:decreasing|descending|desc|reverse[\s-]+chronological)\s+(?:time\s+|chronological\s+|publication\s+|year\s+)?(?:order(?:\s+of\s+(?:time|year|publication|date))?|sequence)?\b/gi,
      /\b(?:from\s+)?(?:newest|latest|most\s+recent)\s+(?:to\s+(?:oldest|earliest)|first|ones?\s+first)\b/gi,
      /\b(?:by\s+)?(?:year|date|time)\s+(?:descending|desc|decreasing)\b/gi,
    ];
    for (const pat of sortDescPatterns) {
      consumePattern(state, pat, () => {
        result.sortBy = 'year';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      });
    }

    consumePattern(
      state,
      /\b(?:sorted\s+)?(?:in\s+)?(?:alphabetical\s+order|alphabetically|by\s+title(?:\s+a\s*(?:to|-)\s*z)?|title\s+a\s*(?:to|-)\s*z)\b/gi,
      () => {
        result.sortBy = 'title';
        result.sortOrder = 'asc';
        result.sortExplicit = true;
      }
    );
    consumePattern(
      state,
      /\b(?:by\s+title\s+(?:descending|desc|z\s*(?:to|-)\s*a)|title\s+z\s*(?:to|-)\s*a|reverse\s+alphabetical(?:\s+order)?)\b/gi,
      () => {
        result.sortBy = 'title';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      }
    );
    consumePattern(
      state,
      /\b(?:sorted\s+)?(?:by\s+relevance|most\s+relevant(?:\s+first)?|best\s+match(?:es)?(?:\s+first)?)\b/gi,
      () => {
        result.sortBy = 'relevance';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      }
    );

    // 3b. Recency ("recently added", "latest additions", "newest 15 additions")
    const countToken = `(?:\\d{1,3}|${Object.keys(NUMBER_WORDS).join('|')})`;
    consumePattern(
      state,
      new RegExp(
        `\\b(?:the\\s+)?(?:(?:newest|latest|last|most\\s+recent|recently|newly)\\s+(${countToken})\\s+(?:added|additions?|uploads?|digitized)|(?:${countToken})\\s+(?:most\\s+)?(?:recently|newly)\\s+(?:added|digitized))\\b`,
        'gi'
      ),
      (full, numRaw) => {
        const m = numRaw || (full.match(/\b(\d{1,3})\b/) || [])[1];
        const n = parseSpanNumber(m);
        if (n && n > 0 && n <= 999) result.limit = n;
        result.sortBy = 'added';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      }
    );
    consumePattern(
      state,
      /\b(?:most\s+)?(?:recently\s+added|newly\s+added|recently\s+uploaded|recently\s+digitized|latest\s+additions?|newest\s+additions?|added\s+recently|by\s+date\s+added)\b/gi,
      () => {
        result.sortBy = 'added';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      }
    );

    // 3c. Page-count bounds & length superlatives
    // Ranges: "100 to 250 pages", "between 50 and 150 pages", "100-300 pp"
    consumePattern(
      state,
      /\b(?:with\s+|having\s+)?(?:between\s+)?(\d{1,4})\s*(?:to|and|[-–—])\s*(\d{1,4})\s*(?:pages?|pp\.?)\b/gi,
      (_, p1Str, p2Str) => {
        const p1 = parseInt(p1Str, 10);
        const p2 = parseInt(p2Str, 10);
        if (Number.isNaN(p1) || Number.isNaN(p2)) return false;
        result.pagesMin = Math.min(p1, p2);
        result.pagesMax = Math.max(p1, p2);
      }
    );
    // Lower bounds: "over 300 pages", "more than 200 pages", "at least 100 pages", "300+ pages", ">= 200 pages"
    consumePattern(
      state,
      /(?:\b(?:with\s+|having\s+)?(?:over|more\s+than|greater\s+than|above|exceeding)\s+(\d{1,4})\s*(?:pages?|pp\.?)\b|\b(?:with\s+|having\s+)?(?:at\s+least|minimum\s+(?:of\s+)?|min\.?\s*)(\d{1,4})\s*(?:pages?|pp\.?)\b|\b(\d{1,4})\s*\+\s*(?:pages?|pp\.?)\b|(?:>=|≥)\s*(\d{1,4})\s*(?:pages?|pp\.?)\b|(?<!=)>\s*(\d{1,4})\s*(?:pages?|pp\.?)\b)/gi,
      (_, strict1, inc1, inc2, inc3, strict2) => {
        const strict = strict1 || strict2;
        const inc = inc1 || inc2 || inc3;
        if (strict) {
          const n = parseInt(strict, 10);
          if (!Number.isNaN(n)) result.pagesMin = n + 1;
        } else if (inc) {
          const n = parseInt(inc, 10);
          if (!Number.isNaN(n)) result.pagesMin = n;
        }
      }
    );
    // Upper bounds: "under 50 pages", "less than 100 pages", "at most 40 pages", "up to 50 pages", "< 30 pages"
    consumePattern(
      state,
      /(?:\b(?:with\s+|having\s+)?(?:under|less\s+than|fewer\s+than|below)\s+(\d{1,4})\s*(?:pages?|pp\.?)\b|\b(?:with\s+|having\s+)?(?:at\s+most|up\s+to|maximum\s+(?:of\s+)?|max\.?\s*|no\s+more\s+than)\s*(\d{1,4})\s*(?:pages?|pp\.?)\b|(?:<=|≤)\s*(\d{1,4})\s*(?:pages?|pp\.?)\b|(?<!=)<\s*(\d{1,4})\s*(?:pages?|pp\.?)\b)/gi,
      (_, strict1, inc1, inc2, strict2) => {
        const strict = strict1 || strict2;
        const inc = inc1 || inc2;
        if (strict) {
          const n = parseInt(strict, 10);
          if (!Number.isNaN(n)) result.pagesMax = Math.max(1, n - 1);
        } else if (inc) {
          const n = parseInt(inc, 10);
          if (!Number.isNaN(n)) result.pagesMax = n;
        }
      }
    );
    // Explicit page sorting: "by pages", "by page count", "most pages", "fewest pages"
    consumePattern(
      state,
      /\b(?:sorted\s+)?(?:by\s+)?(?:most\s+pages|pages?\s+(?:descending|desc|high\s+to\s+low)|page\s+count(?:\s+(?:descending|desc))?)\b/gi,
      () => {
        result.sortBy = 'pages';
        result.sortOrder = 'desc';
        result.sortExplicit = true;
      }
    );
    consumePattern(
      state,
      /\b(?:sorted\s+)?(?:by\s+)?(?:fewest\s+pages|least\s+pages|pages?\s+(?:ascending|asc|low\s+to\s+high)|page\s+count\s+(?:ascending|asc))\b/gi,
      () => {
        result.sortBy = 'pages';
        result.sortOrder = 'asc';
        result.sortExplicit = true;
      }
    );

    // Counted page-length superlatives: "longest 10 books", "shortest 5 periodicals"
    consumePattern(
      state,
      new RegExp(
        `\\b(?:the\\s+)?(longest|thickest|largest|biggest|shortest|thinnest|slimmest)\\s+(${countToken})\\b`,
        'gi'
      ),
      (_, kind, numRaw) => {
        const n = parseSpanNumber(numRaw);
        if (!n || n <= 0 || n > 999) return false;
        result.limit = n;
        const k = kind.toLowerCase();
        result.sortBy = 'pages';
        result.sortOrder =
          k === 'shortest' || k === 'thinnest' || k === 'slimmest' ? 'asc' : 'desc';
        result.sortExplicit = true;
      }
    );

    // 4a. Counted limits: "oldest 15", "first five", "latest 3", "last ten", "top 20"
    consumePattern(
      state,
      new RegExp(
        `\\b(?:the\\s+)?(oldest|earliest|newest|latest|most\\s+recent|first|last|top)\\s+(${countToken})\\b`,
        'gi'
      ),
      (_, kind, numRaw) => {
        const n = parseSpanNumber(numRaw);
        if (!n || n <= 0 || n > 999) return false;
        result.limit = n;
        const k = kind.toLowerCase();
        if (k === 'oldest' || k === 'earliest' || k === 'first') {
          result.sortBy = 'year';
          result.sortOrder = 'asc';
          result.sortExplicit = true;
        } else if (k === 'newest' || k === 'latest' || k === 'last' || k.startsWith('most')) {
          result.sortBy = 'year';
          result.sortOrder = 'desc';
          result.sortExplicit = true;
        }
      }
    );

    // 4b. Singular chronological & page-length superlatives (no explicit count -> limit = 1):
    // e.g. "first book written by gundert", "longest Malayalam book", "shortest periodical"
    const preAdj =
      '(?:(?:malayalam|english|sanskrit|hindi|tamil|kannada|latin|arabic|german|portuguese|urdu|hebrew|bilingual|multilingual|non[-\\s]+\\w+|featured|rare|printed|published|recorded|known|surviving|digitized|available|extant)\\s+){0,2}';
    const singularNoun =
      '(?:book|textbook|volume|periodical|magazine|journal|manuscript|palm[-\\s]?leaf|newspaper|daily|map|atlas|audio|recording|image|photo|photograph|video|film|work|document|item|publication|edition|issue|record|entry|novel|dictionary|poem|play|pamphlet|biography|songbook|reader|text|translation|one)';
    const pluralNoun =
      '(?:books|textbooks|volumes|periodicals|magazines|journals|manuscripts|newspapers|dailies|maps|atlases|audios|recordings|images|photos|photographs|videos|films|works|documents|items|publications|editions|issues|records|entries|novels|dictionaries|poems|plays|pamphlets|biographies|songbooks|readers|texts|translations|ones)';

    if (result.limit === null) {
      consumePattern(
        state,
        new RegExp(
          `\\b(?:the\\s+)?(longest|thickest|shortest|thinnest|slimmest)\\b(?=\\s+${preAdj}${singularNoun}\\b)`,
          'gi'
        ),
        (_, kind) => {
          const k = kind.toLowerCase();
          result.limit = 1;
          result.sortBy = 'pages';
          result.sortOrder =
            k === 'shortest' || k === 'thinnest' || k === 'slimmest' ? 'asc' : 'desc';
          result.sortExplicit = true;
        }
      );
    }
    consumePattern(
      state,
      new RegExp(
        `\\b(?:the\\s+)?(longest|thickest|shortest|thinnest|slimmest)\\b(?=\\s+${preAdj}${pluralNoun}\\b)`,
        'gi'
      ),
      (_, kind) => {
        const k = kind.toLowerCase();
        result.sortBy = 'pages';
        result.sortOrder =
          k === 'shortest' || k === 'thinnest' || k === 'slimmest' ? 'asc' : 'desc';
        result.sortExplicit = true;
      }
    );

    if (result.limit === null) {
      consumePattern(
        state,
        new RegExp(
          `\\b(?:the\\s+)?(oldest|earliest|first|newest|latest|last|most\\s+recent)\\b(?=\\s+${preAdj}${singularNoun}\\b)`,
          'gi'
        ),
        (_, kind) => {
          const k = kind.toLowerCase();
          result.limit = 1;
          result.sortBy = 'year';
          result.sortOrder =
            k === 'oldest' || k === 'earliest' || k === 'first' ? 'asc' : 'desc';
          result.sortExplicit = true;
        }
      );
    }

    // 4c. Plural chronological superlative (sorts all matches without limiting to 1):
    // e.g. "oldest books by gundert", "latest periodicals"
    consumePattern(
      state,
      new RegExp(
        `\\b(?:the\\s+)?(oldest|earliest|newest|latest|most\\s+recent)\\b(?=\\s+${preAdj}${pluralNoun}\\b)`,
        'gi'
      ),
      (_, kind) => {
        const k = kind.toLowerCase();
        result.sortBy = 'year';
        result.sortOrder = k === 'oldest' || k === 'earliest' ? 'asc' : 'desc';
        result.sortExplicit = true;
      }
    );

    // Temporal spans, ranges, centuries, decades, and bounds
    const spanToken = `(?:\\d{1,3}|a\\s+decade|one\\s+decade|two\\s+decades|three\\s+decades|(?:a\\s+)?quarter\\s+century|(?:a\\s+|half\\s+a\\s+)?half[-\\s]+century|(?:a\\s+|one\\s+)?century|${Object.keys(NUMBER_WORDS).join('|')})`;

    consumePattern(
      state,
      new RegExp(
        `\\b(?:from|starting(?:\\s+in|\\s+from)?|beginning(?:\\s+in|\\s+from)?|since|in)?\\s*(1[4-9]\\d{2}|20[0-2]\\d)\\s*(?:onwards?|onward|and\\s+onwards?)?\\s*(?:for|over|spanning|across|covering|during\\s+the\\s+next)\\s+(?:the\\s+next\\s+|a\\s+period\\s+of\\s+)?(${spanToken})(?:[-\\s]+(?:years?|yrs?))?\\b`,
        'gi'
      ),
      (_, startStr, durRaw) => {
        const startYear = parseInt(startStr, 10);
        const span = parseSpanNumber(durRaw);
        if (!span || span <= 0) return false;
        result.yearMin = startYear;
        result.yearMax = startYear + span - 1;
        result.yearSpanAltMax = startYear + span;
      }
    );

    if (result.yearMin === null) {
      consumePattern(
        state,
        new RegExp(
          `\\b(?:for\\s+|over\\s+|spanning\\s+)?(${spanToken})(?:[-\\s]+(?:years?|yrs?))?\\s+(?:from|starting(?:\\s+in|\\s+from)?|beginning(?:\\s+in|\\s+from)?|after|following)\\s+(1[4-9]\\d{2}|20[0-2]\\d)(?:\\s+onwards?|\\s+onward)?\\b`,
          'gi'
        ),
        (full, durRaw, startStr) => {
          const startYear = parseInt(startStr, 10);
          const span = parseSpanNumber(durRaw);
          if (!span || span <= 0) return false;
          const isStrictAfter = /\b(?:after|following)\b/i.test(full);
          result.yearMin = startYear;
          result.yearMax = isStrictAfter ? startYear + span : startYear + span - 1;
          result.yearSpanAltMax = isStrictAfter ? startYear + span - 1 : startYear + span;
        }
      );
    }

    if (result.yearMin === null) {
      consumePattern(
        state,
        new RegExp(
          `\\b(?:for\\s+|in\\s+the\\s+|within\\s+)?(${spanToken})(?:[-\\s]+(?:years?|yrs?))?\\s+(?:before|prior\\s+to|leading\\s+up\\s+to|preceding)\\s+(1[4-9]\\d{2}|20[0-2]\\d)\\b`,
          'gi'
        ),
        (_, durRaw, endStr) => {
          const endYear = parseInt(endStr, 10);
          const span = parseSpanNumber(durRaw);
          if (!span || span <= 0) return false;
          result.yearMin = endYear - span;
          result.yearMax = endYear - 1;
          result.yearSpanAltMax = endYear;
        }
      );
    }

    if (result.yearMin === null && result.yearMax === null) {
      consumePattern(
        state,
        /\b(?:between|from|during|in)?\s*(1[4-9]\d{2}|20[0-2]\d)\s*(?:to|and|through|thru|until|till|up\s+to|[-–—])\s*(1[4-9]\d{2}|20[0-2]\d)\b/gi,
        (_, y1Str, y2Str) => {
          const y1 = parseInt(y1Str, 10);
          const y2 = parseInt(y2Str, 10);
          result.yearMin = Math.min(y1, y2);
          result.yearMax = Math.max(y1, y2);
        }
      );
    }

    // Centuries in "1800s"/"1900s" form (XX00s for 1500..1900 -> 100-year span)
    // and decades ("1890s", "1920s", "2000s" -> 10-year span).
    if (result.yearMin === null && result.yearMax === null) {
      consumePattern(
        state,
        /\b(?:(?:in|from|during|of)\s+(?:the\s+)?)?(?:(early|mid|middle|late)[-\s]+)?(1[5-9]\d0|20[0-2]0)'?s\b/gi,
        (_, part, decStr) => {
          const dec = parseInt(decStr, 10);
          const p = (part || '').toLowerCase();
          const isCenturyForm = dec % 100 === 0 && dec < 2000;
          if (isCenturyForm) {
            if (p === 'early') {
              result.yearMin = dec;
              result.yearMax = dec + 33;
            } else if (p === 'mid' || p === 'middle') {
              result.yearMin = dec + 34;
              result.yearMax = dec + 66;
            } else if (p === 'late') {
              result.yearMin = dec + 67;
              result.yearMax = dec + 99;
            } else {
              result.yearMin = dec;
              result.yearMax = dec + 99;
              result.yearSpanAltMax = dec + 9;
            }
          } else if (p === 'early') {
            result.yearMin = dec;
            result.yearMax = dec + 3;
          } else if (p === 'mid' || p === 'middle') {
            result.yearMin = dec + 4;
            result.yearMax = dec + 6;
          } else if (p === 'late') {
            result.yearMin = dec + 7;
            result.yearMax = dec + 9;
          } else {
            result.yearMin = dec;
            result.yearMax = dec + 9;
          }
        }
      );
    }

    if (result.yearMin === null && result.yearMax === null) {
      consumePattern(
        state,
        /\b(?:in\s+the\s+|from\s+the\s+|of\s+the\s+)?(?:(early|mid|middle|late)[-\s]+)?(1[5-9]|20|21)(?:st|nd|rd|th)[-\s]+century\b/gi,
        (_, part, centStr) => {
          const c = parseInt(centStr, 10);
          const base = (c - 1) * 100;
          const p = (part || '').toLowerCase();
          if (p === 'early') {
            result.yearMin = base + 1;
            result.yearMax = base + 33;
          } else if (p === 'mid' || p === 'middle') {
            result.yearMin = base + 34;
            result.yearMax = base + 66;
          } else if (p === 'late') {
            result.yearMin = base + 67;
            result.yearMax = Math.min(base + 100, CURRENT_YEAR);
          } else {
            result.yearMin = base + 1;
            result.yearMax = Math.min(base + 100, CURRENT_YEAR);
          }
        }
      );
    }

    consumePattern(state, /\b(?:pre[-\s]?independence|before\s+independence)\b/gi, () => {
      if (result.yearMax === null) result.yearMax = 1947;
    });
    consumePattern(state, /\b(?:post[-\s]?independence|after\s+independence)\b/gi, () => {
      if (result.yearMin === null) result.yearMin = 1947;
    });

    if (result.yearMin === null && result.yearMax === null) {
      consumePattern(
        state,
        /\b(?:around|circa|ca\.?|c\.)\s*(1[4-9]\d{2}|20[0-2]\d)\b/gi,
        (_, yStr) => {
          const y = parseInt(yStr, 10);
          result.yearMin = y - 2;
          result.yearMax = y + 2;
        }
      );
    }

    consumePattern(
      state,
      /(?:>=|≥|\b(?:from|since|starting(?:\s+in|\s+from)?)\s+(1[4-9]\d{2}|20[0-2]\d)\s+(?:onwards?|onward|and\s+later|or\s+later)|\b(1[4-9]\d{2}|20[0-2]\d)\s+(?:onwards?|onward|and\s+later|or\s+later|\+)|\b(?:since)\s+(1[4-9]\d{2}|20[0-2]\d)\b|(?:>=|≥)\s*(1[4-9]\d{2}|20[0-2]\d)\b)/gi,
      (_, y1, y2, y3, y4) => {
        const y = parseInt(y1 || y2 || y3 || y4, 10);
        if (!Number.isNaN(y)) result.yearMin = y;
      }
    );

    consumePattern(
      state,
      /(?:\b(?:after|later\s+than|newer\s+than|post[-\s]?)\s*(1[4-9]\d{2}|20[0-2]\d)\b|(?<!=)>\s*(1[4-9]\d{2}|20[0-2]\d)\b)/gi,
      (_, y1, y2) => {
        const y = parseInt(y1 || y2, 10);
        if (!Number.isNaN(y)) result.yearMin = y + 1;
      }
    );

    consumePattern(
      state,
      /(?:\b(?:before|prior\s+to|earlier\s+than|older\s+than|pre[-\s]?)\s*(1[4-9]\d{2}|20[0-2]\d)\b|(?<!=)<\s*(1[4-9]\d{2}|20[0-2]\d)\b)/gi,
      (_, y1, y2) => {
        const y = parseInt(y1 || y2, 10);
        if (!Number.isNaN(y)) result.yearMax = y - 1;
      }
    );

    consumePattern(
      state,
      /(?:\b(?:up\s+to|until|till|through|on\s+or\s+before|no\s+later\s+than)\s+(1[4-9]\d{2}|20[0-2]\d)\b|(?:<=|≤)\s*(1[4-9]\d{2}|20[0-2]\d)\b)/gi,
      (_, y1, y2) => {
        const y = parseInt(y1 || y2, 10);
        if (!Number.isNaN(y)) result.yearMax = y;
      }
    );

    if (result.yearMin === null && result.yearMax === null) {
      consumePattern(
        state,
        /\b(?:(?:published|printed|released|written|issued)?\s*(?:in|from|of|year)\s+)?(1[4-9]\d{2}|20[0-2]\d)\b/i,
        (_, yStr) => {
          const y = parseInt(yStr, 10);
          result.yearMin = y;
          result.yearMax = y;
        }
      );
    }

    // Bilingual / multilingual works (records carrying 2+ languages)
    consumePattern(
      state,
      /\b(?:bilingual|multilingual|multi[-\s]?lingual|dual[-\s]?language|polyglot)\b/gi,
      () => {
        result.multilingual = true;
      }
    );

    // Script filters (run before language matchers so "Tamil script", "Vatteluttu",
    // "Kolezhuthu", "Grantha script", etc. map to scripts rather than languages/keywords)
    const scriptMatchers = [
      { code: 'vatt', pat: /(?:vatteluttu|vattezhuthu|vattelutu|vattezhuttu|വട്ടെഴുത്ത്|വട്ടെഴുത്തു|வட்டெழுத்து)(?:\s+script)?/gi },
      { code: 'kole', pat: /(?:kolezhuthu|koleluttu|കോലെഴുത്ത്|കോലെഴുത്തു)(?:\s+script)?/gi },
      { code: 'grantha', pat: /(?:tamil[-\s]?grantha(?:\s+script)?|grantha\s+script|ഗ്രന്ഥലിപി|கிரந்த(?:\s+எழுத்து)?)/gi },
      { code: 'brahmi', pat: /(?:tamil[-\s]?brahmi(?:\s+script)?|brahmi\s+script|ബ്രാഹ്മി(?:\s+ലിപി)?(?=$|\s|[.,;!?]))/gi },
      { code: 'garshuni', pat: /(?:garshuni(?:\s+malayalam)?|karshoni(?:\s+malayalam)?|karshuni(?:\s+malayalam)?|gharsoni(?:\s+malayalam)?|suriyani\s+malayalam|ഗർഷുനി(?:\s+മലയാളം)?|കാർഷോണി(?:\s+മലയാളം)?|കർഷോണി(?:\s+മലയാളം)?|സുറിയാനി\s+മലയാളം)(?:\s+script)?/gi },
      { code: 'syr', pat: /(?:syriac\s+script|suriyani\s+script|estrangelo(?:\s+script)?|serto(?:\s+script)?|east\s+syriac(?:\s+script)?|സുറിയാനി\s+ലിപി)/gi },
      { code: 'deva', pat: /(?:devanagari|ദേവനാഗരി)(?:\s+script)?/gi },
      { code: 'ml', pat: /(?:malayalam\s+script|മലയാളം?\s+ലിപി)/gi },
      { code: 'ta', pat: /(?:tamil\s+script|തമിഴ്\s+ലിപി)/gi },
      { code: 'lat', pat: /(?:latin\s+script|roman\s+script)/gi },
    ];
    for (const { code, pat } of scriptMatchers) {
      const negScriptPat = new RegExp(
        `(?:(?<=^|\\s)(?:non[-\\s]+|(?:not|except|excluding|without|other\\s+than)(?:\\s+in)?)\\s*${pat.source}(?=$|\\s|[.,;!?]))`,
        'gi'
      );
      consumePattern(state, negScriptPat, () => {
        if (!result.excludeScripts.includes(code)) {
          result.excludeScripts.push(code);
        }
      });
    }
    consumePattern(state, /\b(?:not|except|excluding|without)\s+in\s+grantha\b/gi, () => {
      if (!result.excludeScripts.includes('grantha')) result.excludeScripts.push('grantha');
    });
    for (const { code, pat } of scriptMatchers) {
      const posScriptPat = new RegExp(
        `(?:(?<=^|\\s)(?:in\\s+)?${pat.source}(?=$|\\s|[.,;!?]))`,
        'gi'
      );
      consumePattern(state, posScriptPat, () => {
        if (!result.scripts.includes(code)) {
          result.scripts.push(code);
        }
      });
    }
    consumePattern(state, /\bin\s+grantha\b/gi, () => {
      if (!result.scripts.includes('grantha')) result.scripts.push('grantha');
    });
    if (result.scripts.length === 1) {
      result.script = result.scripts[0];
    }

    // Scan quality filters (color/grayscale vs. 1-bit B&W vs. low-res)
    const qualityMatchers = [
      {
        code: 'bw',
        pat: /(?:1[-\s]?bit(?:\s+(?:b\s*&\s*w|bw|black\s+and\s+white))?|bitonal|b\s*&\s*w\s+(?:scans?|copies|volumes?|books?)|black\s+and\s+white\s+(?:scans?|copies|volumes?|books?))/gi,
      },
      {
        code: 'low',
        pat: /(?:low[-\s]?res(?:olution)?(?:\s+(?:scans?|copies|volumes?|books?))?|low[-\s]?quality\s+(?:scans?|copies|volumes?|books?))/gi,
      },
      {
        code: 'hi',
        pat: /(?:(?:colou?r|gray\s*scale|grey\s*scale|continuous[-\s]?tone|high[-\s]?res(?:olution)?|high[-\s]?quality)\s+(?:scans?|copies|volumes?|books?)|high[-\s]?res(?:olution)?)/gi,
      },
    ];
    for (const { code, pat } of qualityMatchers) {
      const negQPat = new RegExp(
        `(?:(?<=^|\\s)(?:non[-\\s]+|(?:no|not|except|excluding|without)\\s+)${pat.source}(?=$|\\s|[.,;!?]))`,
        'gi'
      );
      consumePattern(state, negQPat, () => {
        if (!result.excludeQuality.includes(code)) result.excludeQuality.push(code);
      });
    }
    for (const { code, pat } of qualityMatchers) {
      const posQPat = new RegExp(`(?:(?<=^|\\s)${pat.source}(?=$|\\s|[.,;!?]))`, 'gi');
      consumePattern(state, posQPat, () => {
        if (!result.quality.includes(code)) result.quality.push(code);
      });
    }

    // OCR source & engine filters (explicit `ocr:`/`ocrsrc:` tokens and unambiguous phrases)
    const ocrSrcPrefixAliases = {
      'gpura-corpus': 'gpura-corpus',
      gpuracorpus: 'gpura-corpus',
      corpus: 'gpura-corpus',
      'ia-auto': 'ia-auto',
      ia: 'ia-auto',
      archive: 'ia-auto',
      'archive.org': 'ia-auto',
      'auto-ocr': 'ia-auto',
      auto: 'ia-auto',
      ws: 'ws',
      wikisource: 'ws',
      proofread: 'ws',
      bsb: 'bsb',
      hocr: 'bsb',
      tesseract: 'tesseract',
      tess: 'tesseract',
      abbyy: 'abbyy',
      finereader: 'abbyy',
      gpura: 'gpura',
      granthappura: 'gpura',
      sarvam: 'sarvam',
      ai: 'ai',
      llm: 'ai',
      reviewed: 'reviewed',
      gcv: 'gcv',
      google: 'gcv',
    };
    consumePattern(
      state,
      /(?:(?<=^|\s)(-)?(?:ocrsrc|ocr):([a-z0-9._-]+)(?=$|\s|[.,;!?]))/gi,
      (_full, neg, rawVal) => {
        const mapped = ocrSrcPrefixAliases[String(rawVal || '').toLowerCase()];
        if (!mapped) return false;
        const target = neg ? result.excludeOcrSources : result.ocrSources;
        if (!target.includes(mapped)) target.push(mapped);
      }
    );

    const ocrSourceMatchers = [
      { code: 'sarvam', pat: /(?:sarvam(?:\s+ai)?\s+(?:vision(?:\s+ocr)?|ocr))/gi },
      { code: 'tesseract', pat: /(?:tesseract(?:\s+ocr)?)/gi },
      { code: 'abbyy', pat: /(?:abbyy(?:\s+finereader)?(?:\s+ocr)?|finereader(?:\s+ocr)?)/gi },
      { code: 'gcv', pat: /(?:google\s+cloud\s+vision(?:\s+ocr)?)/gi },
      { code: 'gpura-corpus', pat: /(?:gpura\s+corpus(?:\s+ocr)?)/gi },
      { code: 'gpura', pat: /(?:granthappura\s+ocr|gpura(?:'s)?\s+(?:own\s+)?ocr)/gi },
      { code: 'ia-auto', pat: /(?:(?:archive\.org|internet\s+archive|ia)\s+(?:auto[-\s]?ocr|ocr)|auto[-\s]?ocr)/gi },
      { code: 'ws', pat: /(?:wikisource\s+(?:proofread\s+)?ocr|proofread\s+ocr)/gi },
      { code: 'bsb', pat: /(?:bsb(?:\s+munich)?\s+(?:hocr|ocr)|mdz\s+hocr)/gi },
      { code: 'srite', pat: /(?:srite(?:\s+(?:edition|transcription|ocr))?)/gi },
      { code: 'ai', pat: /(?:vision\s+llm(?:\s+(?:fallback|ocr))?)/gi },
      { code: 'reviewed', pat: /(?:ai[-\s]?reviewed(?:\s+ocr)?)/gi },
    ];
    for (const { code, pat } of ocrSourceMatchers) {
      const negOcrSrcPat = new RegExp(
        `(?:(?<=^|\\s)(?:non[-\\s]+|(?:no|not|except|excluding|without)\\s+)${pat.source}(?=$|\\s|[.,;!?]))`,
        'gi'
      );
      consumePattern(state, negOcrSrcPat, () => {
        if (!result.excludeOcrSources.includes(code)) result.excludeOcrSources.push(code);
      });
    }
    for (const { code, pat } of ocrSourceMatchers) {
      const posOcrSrcPat = new RegExp(`(?:(?<=^|\\s)${pat.source}(?=$|\\s|[.,;!?]))`, 'gi');
      consumePattern(state, posOcrSrcPat, () => {
        if (!result.ocrSources.includes(code)) result.ocrSources.push(code);
      });
    }

    // Language negations (run before curated collections so "non-Malayalam ..." is preserved)
    const langMatchers = [
      { code: 'ml', pat: /\b(?:malayalam|malayala|മലയാളം|മലയാള)\b/gi },
      { code: 'en', pat: /\b(?:english|ഇംഗ്ലീഷ്)\b/gi },
      { code: 'sa', pat: /\b(?:sanskrit|samskritam|സംസ്കൃതം)\b/gi },
      { code: 'hi', pat: /\b(?:hindi|ഹിന്ദി)\b/gi },
      { code: 'ta', pat: /\b(?:tamil|തമിഴ്)\b/gi },
      { code: 'kn', pat: /\b(?:kannada|കന്നഡ)\b/gi },
      { code: 'te', pat: /\b(?:telugu|തെലുങ്ക്|തെലുഗു)\b/gi },
      { code: 'la', pat: /\b(?:latin|ലാറ്റിൻ)\b/gi },
      { code: 'ar', pat: /\b(?:arabic|അറബി|അറബിക്)\b/gi },
      { code: 'de', pat: /\b(?:german|ജർമ്മൻ)\b/gi },
      { code: 'pt', pat: /\b(?:portuguese|പോർച്ചുഗീസ്)\b/gi },
      { code: 'ur', pat: /\b(?:urdu|ഉർദു)\b/gi },
      { code: 'he', pat: /(?:(?<=^|[\s-])(?:hebrew|ഹീബ്രു)(?=$|\s|[.,;!?]))/gi },
      { code: 'fr', pat: /\b(?:french|ഫ്രഞ്ച്)\b/gi },
      { code: 'nl', pat: /(?:(?<=^|[\s-])(?:dutch|ഡച്ച്)(?=$|\s|[.,;!?]))/gi },
      { code: 'syr', pat: /(?:(?<=^|[\s-])(?:syriac|suriyani|സുറിയാനി)(?=$|\s|[.,;!?]))/gi },
      { code: 'kok', pat: /\b(?:konkani|കൊങ്കണി)\b/gi },
      { code: 'si', pat: /\b(?:sinhala|sinhalese|സിംഹള)\b/gi },
      { code: 'bn', pat: /\b(?:bengali|ബംഗാളി)\b/gi },
    ];

    for (const { code, pat } of langMatchers) {
      const negPat = new RegExp(
        `\\b(?:non[-\\s]+|(?:not|except|excluding|other\\s+than)(?:\\s+in)?)\\s*${pat.source}`,
        'gi'
      );
      consumePattern(state, negPat, () => {
        if (!result.excludeLanguages.includes(code)) {
          result.excludeLanguages.push(code);
        }
      });
    }

    // Curated archive collections (multi-word specific collections first; single-word
    // genre collections guarded against "about/on <topic>" so keyword queries stay intact)
    const collectionMatchers = [
      {
        cid: '901',
        pat: /(?:(?<=^|\s)(?:featured\s+(?:documents?|items?|works?|records?|shelf)|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)featured(?=\s+(?:books?|volumes?|periodicals?|manuscripts?|malayalam|english|sanskrit|in|from|before|after|oldest|newest|$))|തിരഞ്ഞെടുത്ത\s+രേഖകൾ)(?=$|\s|[.,;!?]))/gi,
      },
      {
        cid: '902',
        pat: /(?:(?<=^|\s)(?:rare\s+(?:documents?|items?|works?|records?|shelf)|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)rare(?=\s+(?:books?|volumes?|periodicals?|manuscripts?|malayalam|english|sanskrit|in|from|before|after|oldest|newest|$))|അപൂർവ്വ\s+രേഖകൾ)(?=$|\s|[.,;!?]))/gi,
      },
      { cid: '81', pat: /\b(?:kerala\s+)?sunday\s+school\s+textbooks?\b/gi },
      { cid: '63', pat: /(?:(?<=^|\s)(?:gundert\s+legacy(?:\s+project)?|ഗുണ്ടർട്ട്\s+പൈതൃക\s+പദ്ധതി)(?=$|\s|[.,;!?]))/gi },
      { cid: '72', pat: /(?:(?<=^|\s)(?:travancore\s+government\s+records?|തിരുവിതാംകൂർ\s+സർക്കാർ\s+രേഖകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '70', pat: /(?:(?<=^|\s)(?:kerala\s+government\s+records?|കേരള\s+സർക്കാർ\s+രേഖകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '68', pat: /(?:(?<=^|\s)(?:kerala\s+election\s+(?:documents?|records?)|കേരള\s+തിരഞ്ഞെടുപ്പ്\s+രേഖകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '55', pat: /\bdharmaram(?:\s+college)?\s+library\b/gi },
      { cid: '83', pat: /\b(?:university\s+of\s+madras|madras\s+university)(?:\s+collection)?\b/gi },
      { cid: '90', pat: /\bkottayam\s+public\s+library\b/gi },
      { cid: '77', pat: /\bsyro[-\s]?malabar\s+church(?:\s+(?:documents?|records?))?\b/gi },
      { cid: '78', pat: /\b(?:malankara\s+)?mar\s*thoma(?:\s+syrian)?\s+church(?:\s+(?:documents?|records?))?\b/gi },
      { cid: '66', pat: /\bmount\s+carmel\s+college(?:\s+(?:documents?|records?))?\b/gi },
      { cid: '96', pat: /\bulloor\s+memorial\b/gi },
      { cid: '58', pat: /(?:(?<=^|\s)(?:film\s+songbooks?|സിനിമാ\s+പാട്ടുപുസ്തകങ്ങൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '69', pat: /(?:(?<=^|\s)(?:school\s+readers?|സ്കൂൾ\s+വായനാപാഠാവലികൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '64', pat: /(?:(?<=^|\s)(?:malayalam\s+linguistics|മലയാള\s+ഭാഷാശാസ്ത്രം)(?=$|\s|[.,;!?]))/gi },
      { cid: '62', pat: /(?:(?<=^|\s)(?:(?:kerala\s+)?commemorative\s+volumes?|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)souvenirs|കേരള\s+സ്മരണികകൾ|സ്മരണികകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '84', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)short\s+stories|ചെറുകഥകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '87', pat: /(?:(?<=^|\s)(?:critical\s+studies|നിരൂപണങ്ങൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '94', pat: /(?:(?<=^|\s)(?:essays\s+and\s+articles|പ്രബന്ധങ്ങളും\s+ലേഖനങ്ങളും)(?=$|\s|[.,;!?]))/gi },
      { cid: '86', pat: /(?:(?<=^|\s)(?:malayalam\s+novels?|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)novels|മലയാള\s+നോവലുകൾ|നോവലുകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '75', pat: /(?:(?<=^|\s)(?:malayalam\s+poetry|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)(?:poetry|poems)|മലയാള\s+കവിതകൾ|കവിതകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '76', pat: /(?:(?<=^|\s)(?:biographies\s+in\s+malayalam|malayalam\s+biographies|(?<!\b(?:about|on|regarding|containing|titled|called)\s+)biographies|മലയാള\s+ജീവചരിത്രങ്ങൾ|ജീവചരിത്രങ്ങൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '85', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)(?:plays|dramas)|നാടകങ്ങൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '80', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)pamphlets?|ലഘുലേഖകൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '88', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)rationalism|യുക്തിവാദം)(?=$|\s|[.,;!?]))/gi },
      { cid: '52', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)textbooks?|പാഠപുസ്തകങ്ങൾ)(?=$|\s|[.,;!?]))/gi },
      { cid: '82', pat: /(?:(?<=^|\s)(?:(?<!\b(?:about|on|regarding|containing|titled|called)\s+)dictionaries|നിഘണ്ടുക്കൾ)(?=$|\s|[.,;!?]))/gi },
    ];

    for (const { cid, pat } of collectionMatchers) {
      consumePattern(state, pat, () => {
        if (!result.collections.includes(cid)) {
          result.collections.push(cid);
        }
      });
    }

    for (const { code, pat } of langMatchers) {
      const posPat = new RegExp(`(?:\\bin\\s+)?${pat.source}(?:\\s+language)?`, 'gi');
      consumePattern(state, posPat, () => {
        if (!result.languages.includes(code)) {
          result.languages.push(code);
        }
      });
    }

    // Media type filters
    const typeMatchers = [
      { type: 'book', pat: /(?:(?<=^|\s)(?:books?|volumes?|പുസ്തകങ്ങൾ|പുസ്തകം|ഗ്രന്ഥങ്ങൾ|ഗ്രന്ഥം)(?=$|\s|[.,;!?]))/gi },
      { type: 'periodical', pat: /(?:(?<=^|\s)(?:periodicals?|magazines?|journals?|മാസികകൾ|മാസിക|ആനുകാലികങ്ങൾ|ആനുകാലികം)(?=$|\s|[.,;!?]))/gi },
      { type: 'manuscript', pat: /(?:(?<=^|\s)(?:manuscripts?|palm[-\s]?leaf(?:\s+manuscripts?)?|താളിയോലകൾ|താളിയോല|കൈയെഴുത്തുപ്രതികൾ|കൈയെഴുത്തുപ്രതി)(?=$|\s|[.,;!?]))/gi },
      { type: 'newspaper', pat: /(?:(?<=^|\s)(?:newspapers?|dailies|പത്രങ്ങൾ|പത്രം|വർത്തമാനപ്പത്രം)(?=$|\s|[.,;!?]))/gi },
      { type: 'map', pat: /(?:(?<=^|\s)(?:maps?|atlases|ഭൂപടങ്ങൾ|ഭൂപടം)(?=$|\s|[.,;!?]))/gi },
      { type: 'audio', pat: /(?:(?<=^|\s)(?:audios?|audio\s+recordings?|recordings?|ശബ്ദരേഖകൾ|ശബ്ദം)(?=$|\s|[.,;!?]))/gi },
      { type: 'image', pat: /(?:(?<=^|\s)(?:images?|photographs?|photos?|pictures?|ചിത്രങ്ങൾ|ചിത്രം)(?=$|\s|[.,;!?]))/gi },
      { type: 'video', pat: /(?:(?<=^|\s)(?:videos?|films?|വീഡിയോ)(?=$|\s|[.,;!?]))/gi },
    ];

    for (const { type, pat } of typeMatchers) {
      consumePattern(state, pat, () => {
        if (!result.types.includes(type)) {
          result.types.push(type);
        }
      });
    }

    consumePattern(
      state,
      /\b(?:items?|documents?|works?|publications?|records?|entries|scans?|collections?)\b/gi,
      () => {}
    );

    // Author phrase extraction
    consumePattern(
      state,
      /\b(?:written\s+by|authored\s+by|translated\s+by|edited\s+by|compiled\s+by|by)\s+([A-Za-z\u0D00-\u0D7F][A-Za-z\u0D00-\u0D7F.\s'-]{1,45}?)(?=\s+(?:about|on|regarding|containing|titled|called|with|in|from|during|between|before|after|since|up|until|published|printed|released|written|sorted|ordered|oldest|newest|latest|earliest|chronologically|alphabetically|and\s+(?:published|printed))|$|[.,;!?])/i,
      (_, authorRaw) => {
        const cleaned = authorRaw.trim().replace(/[.,;!?]+$/, '');
        if (!cleaned) return false;
        result.authorQuery = cleaned;
      }
    );

    let remainder = state.text
      .replace(/[.,;!?()[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const STOPWORDS = new Set([
      'a', 'an', 'all', 'and', 'any', 'are', 'archive', 'as', 'at',
      'about', 'authored', 'available', 'be', 'been', 'can', 'called',
      'compiled', 'containing', 'created', 'dated', 'did', 'display', 'do',
      'does', 'during', 'edited', 'ever', 'every', 'fetch', 'filter', 'find',
      'for', 'from', 'get', 'give', 'gpura', 'granthappura', 'granthapura',
      'has', 'have', 'how', 'i', 'in', 'into', 'is', 'it', 'its', 'list',
      'looking', 'made', 'many', 'me', 'much', 'my', 'named', 'of', 'on',
      'only', 'or', 'order', 'ordered', 'please', 'printed', 'produced',
      'published', 'related', 'released', 'results', 'search', 'show',
      'showing', 'since', 'sort', 'sorted', 'tell', 'that', 'the', 'their',
      'there', 'these', 'those', 'time', 'titled', 'to', 'translated',
      'want', 'was', 'were', 'what', 'which', 'who', 'with', 'written',
      'wrote', 'year', 'years', 'you',
    ]);

    const residualTokens = [];
    for (const tok of remainder.split(' ')) {
      const cleanTok = tok.replace(/^['-]+|['-]+$/g, '').replace(/'s$/i, '');
      if (!cleanTok) continue;
      if (STOPWORDS.has(cleanTok.toLowerCase())) continue;
      residualTokens.push(cleanTok);
    }

    const resolvedColonKeywords = [];
    for (const tok of colonTokens) {
      if (matchOcrCharSpec(tok)) {
        resolvedColonKeywords.push(tok);
      } else if (tok.length > 1) {
        result.unknownColonTokens.push(tok);
      }
    }

    result.keywords = [...quotedPhrases, ...residualTokens, ...resolvedColonKeywords];
    if (rawSeqSpan) {
      result.keywords.push(rawSeqSpan);
    }
    // Keyword queries rank by match relevance unless the user explicitly requested
    // chronological, alphabetical, page-length, or date-added ordering.
    if (!result.sortExplicit && result.keywords.length > 0) {
      result.sortBy = 'relevance';
      result.sortOrder = 'desc';
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Search Relevance Scoring (Title / AltTitle > Author > TOC > OCR Full Text)
  // -------------------------------------------------------------------------

  function escapeRegexLiteral(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function hasWordMatch(haystack, needle) {
    if (!haystack || !needle) return false;
    const isAscii = /^[a-z0-9\s]+$/.test(needle);
    const esc = escapeRegexLiteral(needle);
    if (isAscii) {
      return new RegExp(`(?:^|[^a-z0-9])${esc}(?=$|[^a-z0-9])`).test(haystack);
    }
    // Indic/non-Latin scripts are agglutinative (e.g. "ന്യൂട്ടൻ" -> "ന്യൂട്ടന്റെ"),
    // so matching at a word start boundary captures exact and inflected forms.
    return new RegExp(`(?:^|[\\s\\-–—.,;:/()'"|])${esc}`).test(haystack);
  }

  function extractCoreTitleSegment(normTitleStr) {
    const clean = String(normTitleStr || '').trim();
    if (!clean) return '';
    // Strip trailing " - Author Name" segment often appended on gpura titles
    const parts = clean.split(/\s+[-–—]\s+/);
    return (parts[0] && parts[0].length >= 2 ? parts[0] : clean).trim();
  }

  /**
   * Computes a deterministic relevance score for a catalog item against the
   * active keyword query, combining title/altTitle topicality, author match,
   * TOC section hits, and Pagefind OCR full-text hit density.
   *
   * Example:
   *   Query "newton":
   *     - "സർ ഐസക്ക് ന്യൂട്ടൻ" (altTitle "Sir Isaac Newton", 8 OCR pages) -> ~1250
   *     - 1787 travelogue with 1 passing OCR mention of "Newton"          -> ~76
   */
  function computeSearchRelevance(item, opts) {
    if (!item || !opts) return 0;
    const rawKeywords = Array.isArray(opts.rawKeywords) ? opts.rawKeywords.filter(Boolean) : [];
    const normKeywords = Array.isArray(opts.normKeywords)
      ? opts.normKeywords.filter(Boolean)
      : rawKeywords.map((k) => normalizeSearchText(k)).filter(Boolean);
    if (!normKeywords.length) return 0;

    let score = 0;

    // Direct exact item ID lookup always wins
    if (normKeywords.length === 1 && String(item.id).toLowerCase() === normKeywords[0]) {
      return 2500;
    }

    const pTitle = normalizeSearchText(item.displayTitle || item.title || '');
    const aTitle = normalizeSearchText(item.altTitle || '');
    const pCore = extractCoreTitleSegment(pTitle);
    const aCore = extractCoreTitleSegment(aTitle);
    const normAuthors =
      typeof item.normAuthors === 'string'
        ? item.normAuthors
        : normalizeSearchText((item.authors || []).join(' '));
    const phrase = normKeywords.join(' ').trim();

    // 1. Whole-phrase match in title or alternate/English title
    if (phrase) {
      if (pCore === phrase || pTitle === phrase || (aCore && (aCore === phrase || aTitle === phrase))) {
        score += 1000;
      } else if (hasWordMatch(pCore, phrase)) {
        score += 600;
      } else if (hasWordMatch(pTitle, phrase)) {
        score += 560;
      } else if (aCore && hasWordMatch(aCore, phrase)) {
        score += 540;
      } else if (aTitle && hasWordMatch(aTitle, phrase)) {
        score += 500;
      } else if (pTitle.includes(phrase)) {
        score += 400;
      } else if (aTitle && aTitle.includes(phrase)) {
        score += 360;
      }
    }

    // 2. Per-keyword title, altTitle, phonetic title, and author matches
    let titleHitCount = 0;
    let matchedTitleChars = 0;
    let bestCoreLen = 0;
    let authorHitCount = 0;
    let titlePhonetic = null;
    const getTitlePhonetic = () => {
      if (titlePhonetic === null) {
        if (!item._phoneticTitle) {
          item._phoneticTitle = buildPhoneticProfile(
            (item.displayTitle || item.title || '') + (item.altTitle ? ' ' + item.altTitle : '')
          );
        }
        titlePhonetic = item._phoneticTitle;
      }
      return titlePhonetic;
    };

    for (let i = 0; i < normKeywords.length; i++) {
      const kw = normKeywords[i];
      const rawKw = rawKeywords[i] || kw;
      let tScore = 0;
      let hitCoreLen = 0;

      if (hasWordMatch(pCore, kw)) {
        tScore = 190;
        hitCoreLen = pCore.length;
      } else if (hasWordMatch(pTitle, kw)) {
        tScore = 175;
        hitCoreLen = pTitle.length;
      } else if (aCore && hasWordMatch(aCore, kw)) {
        tScore = 175;
        hitCoreLen = aCore.length;
      } else if (aTitle && hasWordMatch(aTitle, kw)) {
        tScore = 160;
        hitCoreLen = aTitle.length;
      } else if (pTitle.includes(kw)) {
        tScore = 125;
        hitCoreLen = pCore.length || pTitle.length;
      } else if (aTitle && aTitle.includes(kw)) {
        tScore = 115;
        hitCoreLen = aCore.length || aTitle.length;
      } else if (
        item.phoneticProfile &&
        matchesPhoneticQuery(rawKw, item.phoneticProfile) &&
        matchesPhoneticQuery(rawKw, getTitlePhonetic())
      ) {
        tScore = 155;
        hitCoreLen = (pCore || aCore || pTitle || aTitle).length;
      }

      if (tScore > 0) {
        score += tScore;
        titleHitCount++;
        matchedTitleChars += kw.length;
        if (hitCoreLen > 0 && (bestCoreLen === 0 || hitCoreLen < bestCoreLen)) {
          bestCoreLen = hitCoreLen;
        }
      }

      // Author scoring
      if (normAuthors) {
        if (hasWordMatch(normAuthors, kw)) {
          score += 135;
          authorHitCount++;
        } else if (normAuthors.includes(kw)) {
          score += 90;
          authorHitCount++;
        } else if (item.authors && item.authors.length > 0 && item.phoneticAuthors && matchesPhoneticQuery(rawKw, item.phoneticAuthors)) {
          score += 105;
          authorHitCount++;
        }
      }
    }

    // Topical focus & completeness bonuses
    if (titleHitCount === normKeywords.length) {
      score += 220;
      if (bestCoreLen > 0) {
        const focusRatio = Math.min(1, matchedTitleChars / Math.max(4, bestCoreLen));
        score += Math.round(focusRatio * 160);
      }
    } else if (titleHitCount > 0) {
      score += Math.round((titleHitCount / normKeywords.length) * 110);
    }

    if (authorHitCount === normKeywords.length && authorHitCount > 0) {
      score += 120;
    }

    // 3. Table of Contents section title matches
    const tocHits = opts.tocHits;
    if (Array.isArray(tocHits) && tocHits.length > 0) {
      score += 110 + Math.round(Math.min(70, Math.log2(1 + tocHits.length) * 28));
    }

    // 4. OCR full-text hit density (scales smoothly by distinct matching pages + total hits)
    const ocrHit = opts.ocrHit;
    if (ocrHit) {
      const pages = Math.max(
        0,
        Number(ocrHit.pageCountHits || (Array.isArray(ocrHit.hits) ? ocrHit.hits.length : 0)) || 0
      );
      const totalHits = Math.max(pages, Number(ocrHit.totalHits) || 0);
      if (pages > 0 || totalHits > 0) {
        score +=
          20 +
          Math.round(Math.min(160, Math.log2(1 + pages) * 38)) +
          Math.round(Math.min(80, Math.log2(1 + totalHits) * 18));
      }
    }

    // Gentle tie-breaking boost toward continuous-tone archival scans over 1-bit B&W / low-res
    if (score > 0) {
      const q = getItemScanQuality(item);
      if (q === 'hi') score += 4;
      else if (q === 'bw') score -= 4;
      else if (q === 'low') score -= 8;
    }

    return score;
  }

  // -------------------------------------------------------------------------
  // OCR Coverage & Script Classification
  // -------------------------------------------------------------------------

  const OCR_NATIVE_LANGS = new Set([
    'ml', 'sa', 'ta', 'kn', 'hi', 'te', 'bn', 'ar', 'ur', 'mr', 'gu', 'or', 'pa', 'si', 'syr', 'he', 'kok',
  ]);
  const OCR_EUROPEAN_LANGS = new Set([
    'de', 'fr', 'la', 'pt', 'nl', 'it', 'es', 'el', 'ru',
  ]);
  const OCR_COVERAGE_KEYS = new Set(['lot', 'some', 'none']);
  const OCR_SCRIPT_KEYS = new Set(['native', 'english', 'european']);

  const OCR_BUCKET_DEFS = [
    {
      key: 'lot',
      label: 'Lot of OCR',
      desc: '50+ OCR pages or full-volume OCR',
      color: 'var(--chart-1)',
    },
    {
      key: 'some',
      label: 'Some OCR',
      desc: '1 to 49 OCR pages or partial specimen OCR',
      color: 'var(--chart-4)',
    },
    {
      key: 'native',
      label: 'OCR in native text',
      desc: 'Malayalam, Sanskrit, Tamil, Kannada, Arabic, or other native scripts',
      color: 'var(--chart-3)',
    },
    {
      key: 'english',
      label: 'OCR in English',
      desc: 'English-language OCR text',
      color: 'var(--chart-2)',
    },
    {
      key: 'european',
      label: 'OCR in other European',
      desc: 'German, French, Latin, Portuguese, or Dutch OCR text',
      color: 'var(--chart-5)',
    },
    {
      key: 'none',
      label: 'No OCR',
      desc: 'Image-only scans without OCR text',
      color: 'var(--mute)',
    },
  ];

  const OCR_BUCKET_LABELS = Object.fromEntries(OCR_BUCKET_DEFS.map((b) => [b.key, b.label]));

  function isLotOfOcr(ocrObj, itemPageCount) {
    if (!ocrObj) return false;
    const p = Number(ocrObj.p) || 0;
    const t = Number(ocrObj.t) || Number(itemPageCount) || p;
    if (p >= 50) return true;
    if (p === 0 && Boolean(ocrObj.f)) return true;
    if (t >= 25 && p >= 25 && p / t >= 0.75) return true;
    return false;
  }

  /**
   * Classifies a catalog item (including any folded edition copies) into OCR
   * coverage and script/language buckets:
   *   Coverage axis (mutually exclusive): 'lot' | 'some' | 'none'
   *   Script axis (composable): 'native', 'english', 'european'
   */
  function classifyItemOcrBuckets(item) {
    if (!item) return ['none'];
    const sources = [];
    if (hasUsableOcr(item)) sources.push({ ocr: item.ocr, pageCount: item.pageCount });
    const copyList = Array.isArray(item.editionCopies)
      ? item.editionCopies
      : Array.isArray(item.copies)
        ? item.copies
        : null;
    if (copyList) {
      for (let i = 0; i < copyList.length; i++) {
        const cp = copyList[i];
        if (cp && cp !== item && hasUsableOcr(cp)) {
          sources.push({ ocr: cp.ocr, pageCount: cp.pageCount });
        }
      }
    }
    if (!sources.length) return ['none'];

    let hasLot = false;
    let hasNative = false;
    let hasEnglish = false;
    let hasEuropean = false;

    for (let i = 0; i < sources.length; i++) {
      const { ocr, pageCount } = sources[i];
      if (isLotOfOcr(ocr, pageCount)) hasLot = true;
      const langs = Array.isArray(ocr.s) ? ocr.s : [];
      for (let j = 0; j < langs.length; j++) {
        const lc = String(langs[j] || '').toLowerCase();
        if (lc === 'en') hasEnglish = true;
        else if (OCR_NATIVE_LANGS.has(lc)) hasNative = true;
        else if (OCR_EUROPEAN_LANGS.has(lc)) hasEuropean = true;
      }
    }

    const out = [hasLot ? 'lot' : 'some'];
    if (hasNative) out.push('native');
    if (hasEnglish) out.push('english');
    if (hasEuropean) out.push('european');
    return out;
  }

  /**
   * Evaluates 3-state OCR bucket filtering:
   *   - Exclusions block any matching bucket.
   *   - Selections use OR within the same axis (coverage or script) and AND
   *     across axes, so "Lot of OCR" + "OCR in native text" intersects cleanly.
   */
  function matchesOcrFilter(item, selected, excluded) {
    const sel = Array.isArray(selected) ? selected : [];
    const exc = Array.isArray(excluded) ? excluded : [];
    if (!sel.length && !exc.length) return true;
    const tags = classifyItemOcrBuckets(item);
    if (exc.length > 0 && tags.some((t) => exc.includes(t))) {
      return false;
    }
    if (sel.length > 0) {
      const covSel = sel.filter((k) => OCR_COVERAGE_KEYS.has(k));
      const scriptSel = sel.filter((k) => OCR_SCRIPT_KEYS.has(k));
      if (covSel.length > 0 && !tags.some((t) => covSel.includes(t))) {
        return false;
      }
      if (scriptSel.length > 0 && !tags.some((t) => scriptSel.includes(t))) {
        return false;
      }
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // OCR Source & Technology Classification (2-axis: Origin x Technology)
  // -------------------------------------------------------------------------

  const OCR_SOURCE_ORIGIN_KEYS = new Set(['gpura-corpus', 'ia-auto', 'ws', 'bsb', 'srite']);
  const OCR_SOURCE_TECH_KEYS = new Set(['tesseract', 'abbyy', 'gpura', 'sarvam', 'ai', 'reviewed', 'gcv']);

  const OCR_SOURCE_DEFS = [
    {
      key: 'gpura-corpus',
      label: 'Gpura Corpus',
      desc: 'Line-aligned OCR from Granthappura / Gpura Corpus',
      color: 'var(--chart-1)',
      group: 'origin',
      groupLabel: 'By source',
    },
    {
      key: 'ia-auto',
      label: 'archive.org auto-OCR',
      desc: 'Automatic OCR generated by Internet Archive',
      color: 'var(--chart-2)',
      group: 'origin',
      groupLabel: 'By source',
    },
    {
      key: 'ws',
      label: 'Wikisource (proofread)',
      desc: 'Human-proofread text from Wikisource',
      color: 'var(--chart-4)',
      group: 'origin',
      groupLabel: 'By source',
    },
    {
      key: 'bsb',
      label: 'BSB Munich hOCR',
      desc: 'Bavarian State Library per-page hOCR',
      color: 'var(--chart-6)',
      group: 'origin',
      groupLabel: 'By source',
    },
    {
      key: 'srite',
      label: 'SRITE Edition',
      desc: 'Scholarly transcription & translation from SRITE (CEU / FWF)',
      color: 'var(--teal-d)',
      group: 'origin',
      groupLabel: 'By source',
    },
    {
      key: 'tesseract',
      label: 'Tesseract',
      desc: 'Tesseract OCR on archive.org and Gpura Corpus',
      color: 'var(--chart-3)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'abbyy',
      label: 'ABBYY FineReader',
      desc: 'ABBYY FineReader OCR on archive.org',
      color: 'var(--chart-5)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'gpura',
      label: 'Granthappura OCR',
      desc: "Granthappura's own machine OCR in Gpura Corpus",
      color: 'var(--chart-1)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'sarvam',
      label: 'Sarvam Vision',
      desc: 'Sarvam AI Vision OCR in Gpura Corpus',
      color: 'var(--saff)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'ai',
      label: 'Vision LLM',
      desc: 'Vision LLM line-crop fallback in Gpura Corpus',
      color: 'var(--chart-6)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'reviewed',
      label: 'AI-reviewed',
      desc: 'Line-by-line AI-checked text in Gpura Corpus',
      color: 'var(--teal)',
      group: 'tech',
      groupLabel: 'By technology',
    },
    {
      key: 'gcv',
      label: 'Google Cloud Vision',
      desc: 'Google Cloud Vision OCR on archive.org',
      color: 'var(--chart-4)',
      group: 'tech',
      groupLabel: 'By technology',
    },
  ];

  const OCR_SOURCE_LABELS = Object.fromEntries(OCR_SOURCE_DEFS.map((d) => [d.key, d.label]));
  const OCR_ENGINE_LABELS = {
    tesseract: 'Tesseract',
    abbyy: 'ABBYY FineReader',
    gpura: 'Granthappura OCR',
    sarvam: 'Sarvam Vision',
    ai: 'Vision LLM',
    reviewed: 'AI-reviewed',
    gcv: 'Google Cloud Vision',
  };

  /**
   * Returns OCR source and technology tags for a single catalog copy (ignoring siblings).
   * Example: an IA Tesseract book -> ['ia-auto', 'tesseract'];
   *          a Gpura Corpus book with Sarvam + Tesseract lines -> ['gpura-corpus', 'sarvam', 'tesseract'].
   */
  function classifyCopyOcrSources(copy) {
    if (!hasUsableOcr(copy)) return [];
    const out = [];
    const add = (k) => {
      if (k && !out.includes(k)) out.push(k);
    };
    const src = String(copy.source || 'gpura').toLowerCase();
    if (src === 'gpura') add('gpura-corpus');
    else if (src === 'ia') add('ia-auto');
    else if (src === 'ws') add('ws');
    else if (src === 'bsb') add('bsb');
    else if (src === 'srite') add('srite');

    const engs = copy.ocr && Array.isArray(copy.ocr.e) ? copy.ocr.e : [];
    for (let i = 0; i < engs.length; i++) {
      const ek = String(engs[i] || '').trim().toLowerCase();
      if (ek) add(ek);
    }
    return out;
  }

  /**
   * Returns effective OCR source tags for an item: its own tags if it has usable
   * OCR, otherwise the union of tags from its usable-OCR edition siblings.
   */
  function classifyItemOcrSources(item) {
    if (!item) return [];
    if (hasUsableOcr(item)) return classifyCopyOcrSources(item);
    const copyList = Array.isArray(item.editionCopies)
      ? item.editionCopies
      : Array.isArray(item.copies)
        ? item.copies
        : null;
    if (!copyList) return [];
    const out = [];
    for (let i = 0; i < copyList.length; i++) {
      const cp = copyList[i];
      if (!cp || cp === item || !hasUsableOcr(cp)) continue;
      const tags = classifyCopyOcrSources(cp);
      for (let ti = 0; ti < tags.length; ti++) {
        if (!out.includes(tags[ti])) out.push(tags[ti]);
      }
    }
    return out;
  }

  /**
   * Evaluates 3-state OCR Source filter against one copy's tags:
   * OR within Origin, OR within Technology, AND across Origin and Technology.
   */
  function matchesSingleCopyOcrSource(tags, sel, exc) {
    if (!Array.isArray(tags) || !tags.length) return !sel.length;
    if (exc.length > 0 && tags.some((t) => exc.includes(t))) {
      return false;
    }
    if (sel.length > 0) {
      const origSel = sel.filter((k) => OCR_SOURCE_ORIGIN_KEYS.has(k));
      const techSel = sel.filter((k) => OCR_SOURCE_TECH_KEYS.has(k));
      const otherSel = sel.filter(
        (k) => !OCR_SOURCE_ORIGIN_KEYS.has(k) && !OCR_SOURCE_TECH_KEYS.has(k)
      );
      if (origSel.length > 0 && !tags.some((t) => origSel.includes(t))) {
        return false;
      }
      if (techSel.length > 0 && !tags.some((t) => techSel.includes(t))) {
        return false;
      }
      if (otherSel.length > 0 && !tags.some((t) => otherSel.includes(t))) {
        return false;
      }
    }
    return true;
  }

  /**
   * Evaluates 3-state OCR Source filtering per copy so cross-axis selections
   * (e.g. `archive.org auto-OCR` + `Tesseract`) must co-occur on the same copy
   * rather than falsely combining unrelated sibling copies.
   */
  function matchesOcrSourceFilter(item, selected, excluded) {
    const sel = Array.isArray(selected) ? selected : [];
    const exc = Array.isArray(excluded) ? excluded : [];
    if (!sel.length && !exc.length) return true;
    if (!item) return false;

    if (hasUsableOcr(item)) {
      return matchesSingleCopyOcrSource(classifyCopyOcrSources(item), sel, exc);
    }

    const copyList = Array.isArray(item.editionCopies)
      ? item.editionCopies
      : Array.isArray(item.copies)
        ? item.copies
        : null;
    const usableSibs = copyList
      ? copyList.filter((cp) => cp && cp !== item && hasUsableOcr(cp))
      : [];
    if (!usableSibs.length) {
      return sel.length === 0;
    }
    return usableSibs.some((cp) =>
      matchesSingleCopyOcrSource(classifyCopyOcrSources(cp), sel, exc)
    );
  }

  // -------------------------------------------------------------------------
  // Human-Readable Retrieval Error Diagnostics
  // -------------------------------------------------------------------------

  const HTTP_REASON_PHRASES = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    408: 'Request Timeout',
    410: 'Gone',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
    502: 'Bad Gateway',
    503: 'Service Unavailable',
    504: 'Gateway Timeout',
  };

  function friendlyHostName(rawUrl) {
    let host = '';
    try {
      host = new URL(String(rawUrl || '')).hostname.toLowerCase();
    } catch (_) {
      return { host: '', label: 'the remote archive server' };
    }
    if (!host) return { host: '', label: 'the remote archive server' };
    if (host.includes('wikimedia.org')) return { host, label: 'Wikimedia Commons' };
    if (host.includes('wikisource.org')) return { host, label: 'Wikisource' };
    if (host.includes('archive.org')) return { host, label: 'Internet Archive' };
    if (host.includes('gpura.org') || host.includes('kerala-digital-archive')) {
      return { host, label: 'Granthappura' };
    }
    if (host.includes('beniza.github.io')) return { host, label: 'Gpura OCR Corpus' };
    if (host.includes('eap.bl.uk') || host.includes('bl.uk')) {
      return { host, label: 'British Library EAP' };
    }
    if (host.includes('wellcomecollection.org')) return { host, label: 'Wellcome Collection' };
    if (host.includes('digitale-sammlungen.de') || host.includes('bsb-muenchen.de')) {
      return { host, label: 'Bavarian State Library (BSB)' };
    }
    if (host.includes('onb.ac.at')) return { host, label: 'Austrian National Library (ÖNB)' };
    if (host.includes('uni-heidelberg.de')) return { host, label: 'Heidelberg University Library' };
    if (host.includes('e-rara.ch') || host.includes('e-manuscripta.ch')) return { host, label: 'e-rara' };
    if (host.includes('uni-tuebingen.de')) return { host, label: 'Tübingen OpenDigi' };
    if (host.includes('vatlib.it')) return { host, label: 'Vatican Apostolic Library' };
    if (host.includes('cudl.lib.cam.ac.uk') || host.includes('lib.cam.ac.uk')) return { host, label: 'Cambridge Digital Library' };
    if (host.includes('srite.at')) return { host, label: 'SRITE Archive' };
    if (host.includes('rijksmuseum.nl') || host.includes('googleusercontent.com') || host.includes('ggpht.com')) {
      return { host, label: 'Rijksmuseum' };
    }
    return { host, label: host };
  }

  /**
   * Translates a low-level retrieval error (HTTP status, CORS/network failure,
   * timeout, decode error) into a plain-English explanation of what went wrong,
   * what part of the reading experience is affected, and structured technical
   * details (status code, host, raw message, URL).
   */
  function describeRetrievalError(info) {
    const src = String((info && info.source) || '').trim();
    const rawMsg = String((info && info.message) || '').trim();
    const url = String((info && info.url) || '').trim();
    const pageNum = Number(info && info.page) || 0;
    const isResUpgrade = Boolean(info && info.isResUpgrade);
    const hasVisibleScan = Boolean(info && info.hasVisibleScan) || isResUpgrade;
    const { host, label: hostLabel } = friendlyHostName(url);

    // Infer affected subsystem
    let kind = String((info && info.kind) || '').toLowerCase();
    if (!kind) {
      const sLow = src.toLowerCase();
      if (sLow.includes('ocr')) kind = 'ocr';
      else if (sLow.includes('pdf')) kind = 'pdf';
      else if (sLow.includes('cover') || sLow.includes('thumb')) kind = 'cover';
      else if (sLow.includes('iiif') || sLow.includes('page') || pageNum > 0) kind = 'page';
      else if (sLow.includes('catalog') || sLow.includes('sync')) kind = 'catalog';
      else kind = 'metadata';
    }

    // Extract HTTP status code & standard reason phrase
    const httpMatch = rawMsg.match(/\bHTTP\s+(\d{3})(?:\s+([A-Za-z][A-Za-z\s-]{1,32}))?/i);
    const httpCode = httpMatch ? parseInt(httpMatch[1], 10) : 0;
    const reason =
      (httpMatch && httpMatch[2] && httpMatch[2].trim()) ||
      (httpCode && HTTP_REASON_PHRASES[httpCode]) ||
      '';
    const codeLabel = httpCode
      ? `HTTP ${httpCode}${reason ? ' ' + reason : ''}`
      : /timed?\s*out|aborted/i.test(rawMsg)
        ? 'Request Timeout'
        : /network|cors|failed to fetch|load failed/i.test(rawMsg)
          ? 'Network / CORS Error'
          : /decode failed/i.test(rawMsg)
            ? 'Image Decode Error'
            : /checking status/i.test(rawMsg)
              ? 'Checking status…'
              : 'Retrieval Error';

    // 1. Plain-English title & compact minimized pill label
    const pageTag = pageNum > 0 ? `Page ${pageNum}` : 'this page';
    let title = '';
    let pillLabel = '';
    if (kind === 'page' && isResUpgrade) {
      title = `High-resolution zoom unavailable on ${pageTag}`;
      pillLabel = `${pageTag} high-zoom failed (${httpCode ? 'HTTP ' + httpCode : codeLabel})`;
    } else if (kind === 'page') {
      title = `Could not load ${pageTag} scan`;
      pillLabel = `${pageTag} scan failed (${httpCode ? 'HTTP ' + httpCode : codeLabel})`;
    } else if (kind === 'ocr') {
      title = pageNum > 0 ? `OCR text unavailable for ${pageTag}` : 'OCR text unavailable';
      pillLabel = `${pageNum > 0 ? pageTag + ' ' : ''}OCR unavailable (${httpCode ? 'HTTP ' + httpCode : codeLabel})`;
    } else if (kind === 'pdf') {
      title = 'Embedded PDF preview unavailable';
      pillLabel = `PDF preview unavailable (${httpCode ? 'HTTP ' + httpCode : codeLabel})`;
    } else if (kind === 'cover') {
      title = 'Cover thumbnail could not load';
      pillLabel = `Cover thumbnail failed`;
    } else if (kind === 'catalog') {
      title = 'Catalog refresh failed';
      pillLabel = `Catalog sync error`;
    } else {
      title = 'Could not load archive details';
      pillLabel = `Archive details error (${httpCode ? 'HTTP ' + httpCode : codeLabel})`;
    }

    // 2. Plain-English explanation of what went wrong
    let whatHappened = '';
    if (/checking status/i.test(rawMsg)) {
      whatHappened = `The browser could not load this file from ${hostLabel}. Checking the server response code now…`;
    } else if (httpCode === 400) {
      if (host.includes('wikimedia.org') || /w\.wiki\/GHai/i.test(rawMsg)) {
        whatHappened = `${hostLabel} rejected the requested image size (${codeLabel}) because Wikimedia only serves specific standard thumbnail widths.`;
      } else {
        whatHappened = `${hostLabel} rejected the request (${codeLabel}), usually because the requested image size or URL parameters are not supported by that server.`;
      }
    } else if (httpCode === 401 || httpCode === 403) {
      whatHappened = `${hostLabel} refused access to this file (${codeLabel}), typically due to temporary server access rules, hotlink blocking, or bot protection.`;
    } else if (httpCode === 404 || httpCode === 410) {
      whatHappened = `${hostLabel} reported that this file or page does not exist (${codeLabel}). It may have been moved, renamed, or omitted in the source scan.`;
    } else if (httpCode === 429) {
      whatHappened = `${hostLabel} temporarily rate-limited requests from your browser (${codeLabel}). Waiting a few seconds and clicking Retry usually resolves it.`;
    } else if (httpCode >= 500 && httpCode <= 599) {
      whatHappened = `${hostLabel} encountered a temporary server error (${codeLabel}). This is an issue on the remote archive server, not on your device.`;
    } else if (/timed?\s*out|aborted/i.test(rawMsg)) {
      whatHappened = `The request to ${hostLabel} timed out before the server responded. The remote archive may be slow or congested right now.`;
    } else if (/network|cors|failed to fetch|load failed/i.test(rawMsg)) {
      whatHappened = `Your browser could not reach ${hostLabel} due to a network drop, offline connection, or cross-origin (CORS) restriction on the remote server.`;
    } else if (/decode failed/i.test(rawMsg)) {
      whatHappened = `The file returned by ${hostLabel} could not be decoded as a valid image (the remote image may be corrupted or not an image).`;
    } else {
      whatHappened = rawMsg
        ? `${hostLabel} returned an unexpected error: ${rawMsg}`
        : `Could not retrieve this resource from ${hostLabel}.`;
    }
    // Known archive-side outage recorded by the catalog sync (e.g. UB Tübingen
    // limiting OpenDigi to its campus network): say so plainly instead of
    // leaving the reader with a generic timeout.
    const sourceNotice = String((info && info.sourceNotice) || '').trim();
    if (sourceNotice && !(httpCode >= 400 && httpCode < 500)) {
      whatHappened = `${sourceNotice} (${codeLabel})`;
    }

    // 3. Plain-English statement of where this affects the user (and what still works)
    let impact = '';
    if (kind === 'page' && hasVisibleScan) {
      impact = `Only extra-sharp zoom detail on ${pageTag} is affected. The standard scan already shown on screen, page navigation, and OCR text still work normally.`;
    } else if (kind === 'page') {
      impact = `${pageTag} scan image cannot be displayed right now. Other pages in this document, thumbnails, and any available OCR text are unaffected.`;
    } else if (kind === 'ocr') {
      impact = `Machine-read OCR text for ${pageNum > 0 ? pageTag : 'this document'} could not be loaded. The page scan images and annotations remain usable.`;
    } else if (kind === 'pdf') {
      impact = `In-page PDF rendering is unavailable here. You can still read individual page scans or open the original PDF directly on ${hostLabel}.`;
    } else if (kind === 'cover') {
      impact = `Only the cover preview thumbnail failed to load. Opening the document and reading its pages are unaffected.`;
    } else if (kind === 'catalog') {
      impact = `Live background catalog updates from ${hostLabel} did not finish. Records already loaded in the browser remain fully searchable.`;
    } else {
      impact = `Some metadata or page list details from ${hostLabel} could not be fetched. Basic catalog info remains available, or you can open the record directly at the source archive.`;
    }

    const copyLines = [
      title,
      `What happened: ${whatHappened}`,
      `Affected: ${impact}`,
      `Error code: ${codeLabel}${rawMsg && rawMsg !== codeLabel ? ` (${rawMsg})` : ''}`,
      url ? `URL: ${url}` : '',
    ].filter(Boolean);

    return {
      kind,
      title,
      pillLabel,
      whatHappened,
      impact,
      code: codeLabel,
      httpCode,
      host,
      hostLabel,
      rawMessage: rawMsg,
      url,
      copyText: copyLines.join('\n'),
    };
  }

  // -------------------------------------------------------------------------
  // Page / PDF Annotation & Viewport Permalink Codec (normalized 0..1000)
  // -------------------------------------------------------------------------

  const VALID_ANNOT_TYPES = new Set(['b', 'u', 'a', 't']);
  const VALID_ANNOT_COLORS = new Set(['r', 's', 't', 'k', 'g', 'b', 'p', 'm']);
  const MAX_ANNOTATIONS = 80;
  const MAX_ANNOT_TEXT_LEN = 160;

  function clampNormCoord(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1000, n));
  }

  function clampCurve(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(-250, Math.min(250, n));
  }

  function encodeAnnotText(str) {
    const clean = String(str || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
    if (!clean) return '';
    const bytes = new TextEncoder().encode(clean);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '.').replace(/=+$/, '');
  }

  function decodeAnnotText(enc) {
    if (!enc || typeof enc !== 'string' || !/^[A-Za-z0-9.-]+$/.test(enc)) return '';
    try {
      const std = enc.replace(/-/g, '+').replace(/\./g, '/');
      const pad = std.length % 4 ? '='.repeat(4 - (std.length % 4)) : '';
      const bin = atob(std + pad);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes).replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
    } catch (_) {
      return '';
    }
  }

  /**
   * Serializes document page annotations into a compact URL-safe string using
   * strictly RFC 3986 unreserved characters so URLSearchParams never percent-encodes it.
   * Scan mark:       "<page>-<b|u|a>.<x1>.<y1>.<x2>.<y2>.<color>"
   * OCR mark:        "<page>-o<b|u|a>.<x1>.<y1>.<x2>.<y2>.<color>"
   * Cross-pane mark: "<page>-<so|os><b|u|a>.<x1>.<y1>.<x2>.<y2>.<color>"
   * Text mark:       "<page>-[o|so|os]t.<x1>.<y1>.<color>.<base64dot(utf8_text)>"
   * Joined by "_".
   */
  function serializeAnnotations(list) {
    if (!Array.isArray(list) || !list.length) return '';
    const parts = [];
    for (let i = 0; i < list.length && parts.length < MAX_ANNOTATIONS; i++) {
      const a = list[i];
      if (!a || !VALID_ANNOT_TYPES.has(a.type)) continue;
      const page = Math.max(1, Math.min(99999, Math.round(Number(a.page) || 1)));
      const x1 = clampNormCoord(a.x1);
      const y1 = clampNormCoord(a.y1);
      const color = VALID_ANNOT_COLORS.has(a.color) ? a.color : 'r';
      const t1 = a.target === 'ocr' ? 'ocr' : 'scan';
      const t2 = a.target2 === 'ocr' || a.target2 === 'scan' ? a.target2 : t1;
      const pfx =
        t1 !== t2 ? (t1 === 'scan' ? 'so' : 'os') : t1 === 'ocr' ? 'o' : '';
      if (a.type === 't') {
        const enc = encodeAnnotText(a.text);
        if (!enc) continue;
        const tKind = a.chars ? 'ct' : 't';
        parts.push(`${page}-${pfx}${tKind}.${x1}.${y1}.${color}.${enc}`);
        continue;
      }
      const x2 = clampNormCoord(a.x2);
      const y2 = clampNormCoord(a.y2);
      if (t1 === t2 && Math.hypot(x2 - x1, y2 - y1) < 5) continue;
      const curve = a.type === 'a' || a.type === 'u' ? clampCurve(a.c) : 0;
      const curveT = curve ? clampCurve(a.ct) : 0;
      const curveSuffix = curve ? (curveT ? `.c${curve}.${curveT}` : `.c${curve}`) : '';
      parts.push(`${page}-${pfx}${a.type}.${x1}.${y1}.${x2}.${y2}.${color}${curveSuffix}`);
    }
    return parts.join('_');
  }

  /**
   * Parses and sanitizes the "ann" permalink parameter back into normalized
   * annotation objects (accepts both "-"/"_" and legacy ":"/"~" separators,
   * "o" prefix for OCR pane marks, "so"/"os" prefixes for cross-pane marks,
   * "ct" for Unicode character-card marks, and ".c<int>[.<int>]" for curved arrows/lines).
   */
  function parseAnnotations(raw) {
    if (!raw || typeof raw !== 'string') return [];
    const out = [];
    const tokens = raw.split(/[_~]/);
    for (let i = 0; i < tokens.length && out.length < MAX_ANNOTATIONS; i++) {
      const tok = tokens[i].trim();
      const tm = tok.match(/^(\d{1,5})[-:](so|os|o?)(c?)t\.(\d{1,4})\.(\d{1,4})\.([rstkgbpm])\.([A-Za-z0-9.-]+)$/);
      if (tm) {
        const text = decodeAnnotText(tm[7]);
        if (!text) continue;
        const pfx = tm[2];
        const ann = {
          page: Math.max(1, parseInt(tm[1], 10)),
          type: 't',
          x1: clampNormCoord(tm[4]),
          y1: clampNormCoord(tm[5]),
          color: VALID_ANNOT_COLORS.has(tm[6]) ? tm[6] : 'r',
          text,
        };
        if (tm[3] === 'c') ann.chars = true;
        if (pfx === 'o') {
          ann.target = 'ocr';
        } else if (pfx === 'so' || pfx === 'os') {
          ann.target = pfx === 'so' ? 'scan' : 'ocr';
          ann.target2 = pfx === 'so' ? 'ocr' : 'scan';
        }
        out.push(ann);
        continue;
      }
      const m = tok.match(
        /^(\d{1,5})[-:](so|os|o?)([bua])\.(\d{1,4})\.(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:\.([rstkgbpm]))?(?:\.c(-?\d{1,3})(?:\.(-?\d{1,3}))?)?$/
      );
      if (!m) continue;
      const page = Math.max(1, parseInt(m[1], 10));
      const pfx = m[2];
      const type = m[3];
      const x1 = clampNormCoord(m[4]);
      const y1 = clampNormCoord(m[5]);
      const x2 = clampNormCoord(m[6]);
      const y2 = clampNormCoord(m[7]);
      const cross = pfx === 'so' || pfx === 'os';
      if (!cross && Math.hypot(x2 - x1, y2 - y1) < 5) continue;
      const color = m[8] && VALID_ANNOT_COLORS.has(m[8]) ? m[8] : 'r';
      const ann = { page, type, x1, y1, x2, y2, color };
      if ((type === 'a' || type === 'u') && m[9] !== undefined) {
        const curve = clampCurve(m[9]);
        if (curve) {
          ann.c = curve;
          const curveT = m[10] !== undefined ? clampCurve(m[10]) : 0;
          if (curveT) ann.ct = curveT;
        }
      }
      if (pfx === 'o') {
        ann.target = 'ocr';
      } else if (cross) {
        ann.target = pfx === 'so' ? 'scan' : 'ocr';
        ann.target2 = pfx === 'so' ? 'ocr' : 'scan';
      }
      out.push(ann);
    }
    return out;
  }

  function serializeViewportParam(vp) {
    if (!vp || typeof vp !== 'object') return '';
    if (!Number.isFinite(Number(vp.vx)) || !Number.isFinite(Number(vp.vy))) return '';
    return `${clampNormCoord(vp.vx)}.${clampNormCoord(vp.vy)}`;
  }

  function parseViewportParam(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const m = raw.trim().match(/^(\d{1,4})\.(\d{1,4})$/);
    if (!m) return null;
    return { vx: clampNormCoord(m[1]), vy: clampNormCoord(m[2]) };
  }

  // Ultra-compact bit-packed document permalink codec (?p=<base64url>):
  // Packs itemId, page, mode, fullscreen, zoom, viewport center, and all
  // annotations (with 7-bit ASCII and 8-bit Malayalam+ASCII text codecs)
  // directly into RFC 3986 unreserved base64url characters (zero percent-encoding).
  const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const B64U_INV = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64U.length; i++) B64U_INV[B64U.charCodeAt(i)] = i;
  const ANNOT_TYPE_LIST = ['b', 'u', 'a', 't'];
  const ANNOT_COLOR_LIST = ['r', 's', 't', 'k'];

  function createBitWriter() {
    const bits = [];
    return {
      write(val, nBits) {
        const v = val >>> 0;
        for (let i = nBits - 1; i >= 0; i--) {
          bits.push((v >>> i) & 1);
        }
      },
      toBase64Url() {
        let out = '';
        for (let i = 0; i < bits.length; i += 6) {
          let chunk = 0;
          for (let j = 0; j < 6; j++) {
            chunk = (chunk << 1) | (i + j < bits.length ? bits[i + j] : 0);
          }
          out += B64U[chunk];
        }
        return out;
      },
    };
  }

  function createBitReader(token) {
    if (!token || typeof token !== 'string' || token.length < 2 || token.length > 4000) return null;
    const bits = new Uint8Array(token.length * 6);
    for (let i = 0; i < token.length; i++) {
      const code = token.charCodeAt(i);
      const val = code < 128 ? B64U_INV[code] : -1;
      if (val < 0) return null;
      const base = i * 6;
      bits[base] = (val >>> 5) & 1;
      bits[base + 1] = (val >>> 4) & 1;
      bits[base + 2] = (val >>> 3) & 1;
      bits[base + 3] = (val >>> 2) & 1;
      bits[base + 4] = (val >>> 1) & 1;
      bits[base + 5] = val & 1;
    }
    let pos = 0;
    let failed = false;
    return {
      read(nBits) {
        if (failed || pos + nBits > bits.length) {
          failed = true;
          return 0;
        }
        let v = 0;
        for (let i = 0; i < nBits; i++) v = v * 2 + bits[pos++];
        return v;
      },
      isCleanEnd() {
        if (failed) return false;
        const rem = bits.length - pos;
        if (rem < 0 || rem >= 6) return false;
        for (let i = pos; i < bits.length; i++) {
          if (bits[i] !== 0) return false;
        }
        return true;
      },
    };
  }

  function writeCompactPos(w, v) {
    const n = Math.max(1, Math.min(66080, Math.round(Number(v) || 1)));
    if (n <= 32) {
      w.write(0, 1);
      w.write(n - 1, 5);
    } else if (n <= 544) {
      w.write(2, 2);
      w.write(n - 33, 9);
    } else {
      w.write(3, 2);
      w.write(n - 545, 16);
    }
  }

  function readCompactPos(r) {
    if (r.read(1) === 0) return r.read(5) + 1;
    if (r.read(1) === 0) return r.read(9) + 33;
    return r.read(16) + 545;
  }

  function writeCompactItemId(w, itemId) {
    if (itemId >= 1 && itemId <= 1024) {
      w.write(0, 2);
      w.write(itemId - 1, 10);
    } else if (itemId >= 1025 && itemId <= 33792) {
      w.write(1, 2);
      w.write(itemId - 1025, 15);
    } else if (itemId >= 1000000 && itemId <= 1065535) {
      w.write(2, 2);
      w.write(itemId - 1000000, 16);
    } else {
      w.write(3, 2);
      w.write(Math.max(0, Math.min(16777215, itemId - 1)), 24);
    }
  }

  function readCompactItemId(r) {
    const tag = r.read(2);
    if (tag === 0) return r.read(10) + 1;
    if (tag === 1) return r.read(15) + 1025;
    if (tag === 2) return r.read(16) + 1000000;
    return r.read(24) + 1;
  }

  function encodeCompactTextSymbols(str) {
    const clean = String(str || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
    if (!clean) return null;
    // Try 7-bit printable ASCII + newline first (0 -> \n, 1..95 -> 0x20..0x7E)
    const ascii = [];
    let isAscii = true;
    for (let i = 0; i < clean.length; i++) {
      const c = clean.charCodeAt(i);
      if (c === 0x0a) ascii.push(0);
      else if (c >= 0x20 && c <= 0x7e) ascii.push(c - 0x1f);
      else {
        isAscii = false;
        break;
      }
    }
    if (isAscii) return { codec: 0, width: 7, vals: ascii };

    // Try 8-bit Malayalam + ASCII + ZWNJ/ZWJ (3x smaller than UTF-8 for Malayalam!)
    const ml = [];
    let isMl = true;
    for (let i = 0; i < clean.length; i++) {
      const c = clean.charCodeAt(i);
      if (c === 0x0a || (c >= 0x20 && c <= 0x7e)) ml.push(c);
      else if (c === 0x200c) ml.push(1);
      else if (c === 0x200d) ml.push(2);
      else if (c >= 0x0d00 && c <= 0x0d7f) ml.push(0x80 + (c - 0x0d00));
      else {
        isMl = false;
        break;
      }
    }
    if (isMl) return { codec: 1, width: 8, vals: ml };

    // General lossless UTF-8 fallback for all other Unicode scripts
    const bytes = new TextEncoder().encode(clean);
    if (!bytes.length || bytes.length > 576) return null;
    return { codec: 2, width: 8, vals: Array.from(bytes) };
  }

  function decodeCompactTextSymbols(codec, vals) {
    if (!vals || !vals.length) return '';
    if (codec === 0) {
      let s = '';
      for (let i = 0; i < vals.length; i++) {
        const v = vals[i];
        if (v === 0) s += '\n';
        else if (v >= 1 && v <= 95) s += String.fromCharCode(v + 0x1f);
      }
      return s.trim().slice(0, MAX_ANNOT_TEXT_LEN);
    }
    if (codec === 1) {
      let s = '';
      for (let i = 0; i < vals.length; i++) {
        const b = vals[i];
        if (b === 1) s += '\u200c';
        else if (b === 2) s += '\u200d';
        else if (b >= 0x80) s += String.fromCharCode(0x0d00 + (b - 0x80));
        else if (b === 0x0a || (b >= 0x20 && b <= 0x7e)) s += String.fromCharCode(b);
      }
      return s.trim().slice(0, MAX_ANNOT_TEXT_LEN);
    }
    if (codec === 2) {
      try {
        return new TextDecoder().decode(new Uint8Array(vals)).replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
      } catch (_) {
        return '';
      }
    }
    return '';
  }

  function encodeDocPermalink(opts) {
    if (!opts) return '';
    const itemId = Math.round(Number(opts.itemId) || 0);
    if (!Number.isFinite(itemId) || itemId <= 0) return '';
    const page = Math.max(1, Math.min(66081, Math.round(Number(opts.page) || 1)));
    const isPdf = opts.mode === 'pdf' || opts.viewMode === 'pdf';
    const fullscreen = Boolean(opts.fullscreen);
    const zRaw = Number(opts.zoomPct ?? opts.zoom ?? 100);
    const zoom = Number.isFinite(zRaw)
      ? Math.max(50, Math.min(2000, Math.round(zRaw / 5) * 5))
      : 100;
    const vp =
      opts.viewport &&
      Number.isFinite(Number(opts.viewport.vx)) &&
      Number.isFinite(Number(opts.viewport.vy))
        ? { vx: clampNormCoord(opts.viewport.vx), vy: clampNormCoord(opts.viewport.vy) }
        : null;

    const cleanAnns = [];
    let hasOcrAnns = false;
    let hasCrossAnns = false;
    let hasCrossNonArrow = false;
    let hasCurvedAnns = false;
    const rawAnns = Array.isArray(opts.annotations) ? opts.annotations : [];
    for (let i = 0; i < rawAnns.length && cleanAnns.length < MAX_ANNOTATIONS; i++) {
      const a = rawAnns[i];
      if (!a || !VALID_ANNOT_TYPES.has(a.type)) continue;
      const apg = Math.max(1, Math.min(66080, Math.round(Number(a.page) || 1)));
      const x1 = clampNormCoord(a.x1);
      const y1 = clampNormCoord(a.y1);
      // Legacy v4 binary stores 2-bit color indices (r, s, t, k); extended colors use v6.
      const color = ANNOT_COLOR_LIST.includes(a.color) ? a.color : 'r';
      const isOcr1 = a.target === 'ocr';
      const isOcr2 =
        a.target2 === 'ocr' || a.target2 === 'scan' ? a.target2 === 'ocr' : isOcr1;
      const isCross = isOcr1 !== isOcr2;
      if (a.type === 't') {
        const enc = encodeCompactTextSymbols(a.text);
        if (!enc) continue;
        if (isOcr1 || isOcr2) hasOcrAnns = true;
        if (isCross) {
          hasCrossAnns = true;
          hasCrossNonArrow = true;
        }
        cleanAnns.push({
          page: apg,
          type: 't',
          color,
          isOcr1,
          isOcr2,
          x1,
          y1,
          enc,
          chars: Boolean(a.chars),
        });
      } else {
        const x2 = clampNormCoord(a.x2);
        const y2 = clampNormCoord(a.y2);
        if (!isCross && Math.hypot(x2 - x1, y2 - y1) < 5) continue;
        if (isOcr1 || isOcr2) hasOcrAnns = true;
        if (isCross) {
          hasCrossAnns = true;
          if (a.type !== 'a') hasCrossNonArrow = true;
        }
        const curve = a.type === 'a' || a.type === 'u' ? clampCurve(a.c) : 0;
        const curveT = curve ? clampCurve(a.ct) : 0;
        if (curve) hasCurvedAnns = true;
        cleanAnns.push({
          page: apg,
          type: a.type,
          color,
          isOcr1,
          isOcr2,
          x1,
          y1,
          x2,
          y2,
          c: curve,
          ct: curveT,
        });
      }
    }

    const ocrLineRaw =
      opts.ocrLineIdx !== null && opts.ocrLineIdx !== undefined ? Math.round(Number(opts.ocrLineIdx)) : -1;
    const ocrLineIdx = Number.isFinite(ocrLineRaw) && ocrLineRaw >= 0 && ocrLineRaw <= 66079 ? ocrLineRaw : -1;

    let ocrSel = null;
    if (opts.ocrSel && typeof opts.ocrSel === 'object') {
      const li = Math.round(Number(opts.ocrSel.lineIdx));
      const st = Math.round(Number(opts.ocrSel.start));
      const en = Math.round(Number(opts.ocrSel.end));
      const ln = en - st;
      if (
        Number.isFinite(li) &&
        li >= 0 &&
        li <= 66079 &&
        Number.isFinite(st) &&
        st >= 0 &&
        st <= 255 &&
        Number.isFinite(ln) &&
        ln >= 1 &&
        ln <= 64
      ) {
        ocrSel = { lineIdx: li, start: st, end: st + ln };
      }
    }

    const hasOcrState = ocrLineIdx >= 0 || ocrSel !== null;
    const useV4 = hasCrossNonArrow || hasCurvedAnns;
    const useV3 = !useV4 && (hasOcrAnns || hasCrossAnns || hasOcrState);
    const hasExtendedHeader = useV3 || useV4;

    const hasPage = page > 1;
    const hasView = zoom !== 100 || vp !== null;
    const hasAnns = cleanAnns.length > 0;

    const w = createBitWriter();
    w.write(hasPage ? 1 : 0, 1);
    w.write(hasView ? 1 : 0, 1);
    w.write(fullscreen ? 1 : 0, 1);
    w.write(isPdf ? 1 : 0, 1);
    w.write(hasAnns ? 1 : 0, 1);
    if (hasExtendedHeader) w.write(hasOcrState ? 1 : 0, 1);
    writeCompactItemId(w, itemId);
    if (hasPage) writeCompactPos(w, page - 1);
    if (hasView) {
      const hasZoom = zoom !== 100;
      w.write(hasZoom ? 1 : 0, 1);
      if (hasZoom) w.write(Math.round((zoom - 50) / 5), 9);
      w.write(vp ? 1 : 0, 1);
      if (vp) {
        w.write(vp.vx, 10);
        w.write(vp.vy, 10);
      }
    }
    if (hasExtendedHeader && hasOcrState) {
      w.write(ocrLineIdx >= 0 ? 1 : 0, 1);
      if (ocrLineIdx >= 0) writeCompactPos(w, ocrLineIdx + 1);
      w.write(ocrSel ? 1 : 0, 1);
      if (ocrSel) {
        const sameLine = ocrLineIdx >= 0 && ocrSel.lineIdx === ocrLineIdx;
        w.write(sameLine ? 1 : 0, 1);
        if (!sameLine) writeCompactPos(w, ocrSel.lineIdx + 1);
        w.write(ocrSel.start, 8);
        w.write(ocrSel.end - ocrSel.start - 1, 6);
      }
    }
    if (hasAnns) {
      const cnt = cleanAnns.length;
      if (cnt <= 8) {
        w.write(0, 1);
        w.write(cnt - 1, 3);
      } else {
        w.write(1, 1);
        w.write(cnt - 9, 7);
      }
      let prevPage = page;
      for (let i = 0; i < cnt; i++) {
        const a = cleanAnns[i];
        w.write(ANNOT_TYPE_LIST.indexOf(a.type), 2);
        w.write(ANNOT_COLOR_LIST.indexOf(a.color), 2);
        if (useV4) {
          w.write(a.isOcr1 ? 1 : 0, 1);
          w.write(a.isOcr2 ? 1 : 0, 1);
        } else if (useV3) {
          w.write(a.isOcr1 ? 1 : 0, 1);
          if (a.type === 'a') w.write(a.isOcr2 ? 1 : 0, 1);
        }
        if (a.page === prevPage) {
          w.write(1, 1);
        } else {
          w.write(0, 1);
          writeCompactPos(w, a.page);
          prevPage = a.page;
        }
        w.write(a.x1, 10);
        w.write(a.y1, 10);
        if (a.type === 't') {
          if (a.chars) w.write(3, 2);
          w.write(a.enc.codec, 2);
          const len = a.enc.vals.length;
          if (len <= 64) {
            w.write(0, 1);
            w.write(len - 1, 6);
          } else {
            w.write(1, 1);
            w.write(len - 65, 9);
          }
          for (let j = 0; j < len; j++) w.write(a.enc.vals[j], a.enc.width);
        } else if (a.type === 'u') {
          w.write(a.x2, 10);
          if (a.y2 === a.y1) {
            w.write(1, 1);
          } else {
            w.write(0, 1);
            w.write(a.y2, 10);
          }
          if (useV4) {
            if (a.c) {
              w.write(1, 1);
              w.write(a.c + 250, 9);
              if (a.ct) {
                w.write(1, 1);
                w.write(a.ct + 250, 9);
              } else {
                w.write(0, 1);
              }
            } else {
              w.write(0, 1);
            }
          }
        } else {
          w.write(a.x2, 10);
          w.write(a.y2, 10);
          if (useV4 && a.type === 'a') {
            if (a.c) {
              w.write(1, 1);
              w.write(a.c + 250, 9);
              if (a.ct) {
                w.write(1, 1);
                w.write(a.ct + 250, 9);
              } else {
                w.write(0, 1);
              }
            } else {
              w.write(0, 1);
            }
          }
        }
      }
    }
    const b64 = w.toBase64Url();
    return useV4 ? `...${b64}` : useV3 ? `..${b64}` : b64;
  }

  function decodeDocPermalinkWithMode(token, isV4, isV3, isV2, v4CurveMode) {
    const r = createBitReader(
      isV4 ? token.slice(3) : isV3 ? token.slice(2) : isV2 ? token.slice(1) : token
    );
    if (!r) return null;
    const hasPage = r.read(1) === 1;
    const hasView = r.read(1) === 1;
    const fullscreen = r.read(1) === 1;
    const isPdf = r.read(1) === 1;
    const hasAnns = r.read(1) === 1;
    const hasOcrState = isV3 || isV4 ? r.read(1) === 1 : false;
    const itemId = readCompactItemId(r);
    const page = hasPage ? readCompactPos(r) + 1 : 1;
    let zoom = 100;
    let viewport = null;
    if (hasView) {
      if (r.read(1) === 1) {
        const zIdx = r.read(9);
        zoom = Math.max(50, Math.min(2000, 50 + zIdx * 5));
      }
      if (r.read(1) === 1) {
        viewport = { vx: clampNormCoord(r.read(10)), vy: clampNormCoord(r.read(10)) };
      }
    }
    let ocrLineIdx = -1;
    let ocrSel = null;
    if (hasOcrState) {
      if (r.read(1) === 1) ocrLineIdx = readCompactPos(r) - 1;
      if (r.read(1) === 1) {
        const sameLine = r.read(1) === 1;
        const lineIdx = sameLine && ocrLineIdx >= 0 ? ocrLineIdx : readCompactPos(r) - 1;
        const start = r.read(8);
        const len = r.read(6) + 1;
        if (lineIdx >= 0) ocrSel = { lineIdx, start, end: start + len };
      }
    }
    const annotations = [];
    if (hasAnns) {
      const cnt = r.read(1) === 0 ? r.read(3) + 1 : r.read(7) + 9;
      if (cnt > MAX_ANNOTATIONS) return null;
      let prevPage = page;
      for (let i = 0; i < cnt; i++) {
        const type = ANNOT_TYPE_LIST[r.read(2)];
        const color = ANNOT_COLOR_LIST[r.read(2)];
        const isOcr1 = isV2 || isV3 || isV4 ? r.read(1) === 1 : false;
        const isOcr2 = isV4 || (isV3 && type === 'a') ? r.read(1) === 1 : isOcr1;
        const isCross = isOcr1 !== isOcr2;
        const apg = r.read(1) === 1 ? prevPage : readCompactPos(r);
        prevPage = apg;
        const x1 = clampNormCoord(r.read(10));
        const y1 = clampNormCoord(r.read(10));
        if (type === 't') {
          const rawCodec = r.read(2);
          const isCharCard = rawCodec === 3;
          const codec = isCharCard ? r.read(2) : rawCodec;
          if (codec > 2) return null;
          const len = r.read(1) === 0 ? r.read(6) + 1 : r.read(9) + 65;
          if (len > 576) return null;
          const width = codec === 0 ? 7 : 8;
          const vals = new Array(len);
          for (let j = 0; j < len; j++) vals[j] = r.read(width);
          const text = decodeCompactTextSymbols(codec, vals);
          if (text) {
            const ann = { page: apg, type: 't', x1, y1, color, text };
            if (isCharCard) ann.chars = true;
            if (isCross) {
              ann.target = isOcr1 ? 'ocr' : 'scan';
              ann.target2 = isOcr2 ? 'ocr' : 'scan';
            } else if (isOcr1) {
              ann.target = 'ocr';
            }
            annotations.push(ann);
          }
        } else if (type === 'u') {
          const x2 = clampNormCoord(r.read(10));
          const y2 = r.read(1) === 1 ? y1 : clampNormCoord(r.read(10));
          let curve = 0;
          let curveT = 0;
          if (isV4 && v4CurveMode > 0 && r.read(1) === 1) {
            const rawC = r.read(9);
            if (rawC > 500) return null;
            curve = rawC - 250;
            if (v4CurveMode >= 2 && r.read(1) === 1) {
              const rawCt = r.read(9);
              if (rawCt > 500) return null;
              curveT = rawCt - 250;
            }
          }
          if (isCross || Math.hypot(x2 - x1, y2 - y1) >= 5) {
            const ann = { page: apg, type: 'u', x1, y1, x2, y2, color };
            if (curve) {
              ann.c = curve;
              if (curveT) ann.ct = curveT;
            }
            if (isCross) {
              ann.target = isOcr1 ? 'ocr' : 'scan';
              ann.target2 = isOcr2 ? 'ocr' : 'scan';
            } else if (isOcr1) {
              ann.target = 'ocr';
            }
            annotations.push(ann);
          }
        } else {
          const x2 = clampNormCoord(r.read(10));
          const y2 = clampNormCoord(r.read(10));
          let curve = 0;
          let curveT = 0;
          if (isV4 && v4CurveMode > 0 && type === 'a' && r.read(1) === 1) {
            const rawC = r.read(9);
            if (rawC > 500) return null;
            curve = rawC - 250;
            if (v4CurveMode >= 2 && r.read(1) === 1) {
              const rawCt = r.read(9);
              if (rawCt > 500) return null;
              curveT = rawCt - 250;
            }
          }
          if (isCross || Math.hypot(x2 - x1, y2 - y1) >= 5) {
            const ann = { page: apg, type, x1, y1, x2, y2, color };
            if (curve) {
              ann.c = curve;
              if (curveT) ann.ct = curveT;
            }
            if (isCross) {
              ann.target = isOcr1 ? 'ocr' : 'scan';
              ann.target2 = isOcr2 ? 'ocr' : 'scan';
            } else if (isOcr1) {
              ann.target = 'ocr';
            }
            annotations.push(ann);
          }
        }
      }
    }
    if (!r.isCleanEnd() || itemId <= 0) return null;
    const out = {
      itemId,
      viewMode: isPdf ? 'pdf' : 'iiif',
      page,
      zoom,
      viewport,
      fullscreen,
      annotations,
    };
    if (ocrLineIdx >= 0) out.ocrLineIdx = ocrLineIdx;
    if (ocrSel) out.ocrSel = ocrSel;
    return out;
  }

  function decodeDocPermalink(token) {
    if (!token || typeof token !== 'string') return null;
    const isV4 = token.startsWith('...');
    const isV3 = !isV4 && token.startsWith('..');
    const isV2 = !isV4 && !isV3 && token.charCodeAt(0) === 46;
    const res = decodeDocPermalinkWithMode(token, isV4, isV3, isV2, isV4 ? 2 : 0);
    if (res || !isV4) return res;
    return (
      decodeDocPermalinkWithMode(token, true, false, false, 1) ||
      decodeDocPermalinkWithMode(token, true, false, false, 0)
    );
  }

  // -------------------------------------------------------------------------
  // OCR Text Layer Helpers (Gpura Corpus JSON -> render-ready page text)
  // -------------------------------------------------------------------------

  // Line sources whose reading the corpus itself treats as uncertain
  const OCR_UNCERTAIN_SOURCES = ['tesseract', 'ai'];

  /**
   * Indexes a Gpura Corpus `book.json` by IIIF canvas number (1-based scan
   * order). Many corpus books encode only some of their pages, so callers need
   * to know which canvases carry text.
   *
   * Example: pages `p001` (12 lines), `p002` (0 lines) and `p006` (30 lines) give
   *   pagesByCanvas = Map { 1 => {id: 'p001', lines: 12}, 2 => {id: 'p002', lines: 0}, 6 => {id: 'p006', lines: 30} }
   *   textCanvases  = [1, 6]
   */
  function indexOcrBookPages(rawBook) {
    const pagesByCanvas = new Map();
    const textCanvases = [];
    const pages = Array.isArray(rawBook && rawBook.pages) ? rawBook.pages : [];
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i] || {};
      const id = String(pg.id || '').trim();
      // The page id carries the canvas number ("p011" -> 11) when `canvas` is absent
      const canvas = Number(pg.canvas) || parseInt(id.replace(/^\D+/, ''), 10) || 0;
      if (!id || canvas <= 0 || pagesByCanvas.has(canvas)) continue;
      const lines = Math.max(0, Number(pg.lines) || 0);
      pagesByCanvas.set(canvas, { id, lines });
      if (lines > 0) textCanvases.push(canvas);
    }
    textCanvases.sort((a, b) => a - b);
    return { pagesByCanvas, textCanvases };
  }

  /**
   * Normalizes one Gpura Corpus page file (e.g. `data/p011.json`) into
   * render-ready regions plus a flat line list:
   *   - lines without text are dropped (and regions left empty by that),
   *   - `[x, y, w, h]` boxes (in scan pixels) are kept only when well formed,
   *   - a line is `uncertain` when the corpus marks it `unclear` or when its
   *     text comes from a Tesseract-only or AI reading.
   *
   * Example line: `{id: 'p011_r03_l001', bbox: [651, 935, 338, 65], text: 'ബാല്യകാലം', src: 'sarvam'}`
   *   -> `{id: 'p011_r03_l001', text: 'ബാല്യകാലം', bbox: [651, 935, 338, 65], src: 'sarvam', uncertain: false}`
   */
  function normalizeOcrPage(raw) {
    const regions = [];
    const lines = [];
    const sourceCounts = {};
    let uncertainCount = 0;
    const rawRegions = Array.isArray(raw && raw.regions) ? raw.regions : [];
    for (let r = 0; r < rawRegions.length; r++) {
      const reg = rawRegions[r] || {};
      const rawLines = Array.isArray(reg.lines) ? reg.lines : [];
      const regionLines = [];
      for (let l = 0; l < rawLines.length; l++) {
        const ln = rawLines[l] || {};
        const text = String(ln.text === null || ln.text === undefined ? '' : ln.text).trim();
        if (!text) continue;
        let bbox = null;
        if (Array.isArray(ln.bbox) && ln.bbox.length === 4) {
          const nums = ln.bbox.map(Number);
          if (nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) bbox = nums;
        }
        const src = String(ln.src || '').trim();
        const uncertain = Boolean(ln.unclear) || OCR_UNCERTAIN_SOURCES.includes(src);
        const line = { id: String(ln.id || `r${r + 1}_l${l + 1}`), text, bbox, src, uncertain };
        regionLines.push(line);
        lines.push(line);
        if (src) sourceCounts[src] = (sourceCounts[src] || 0) + 1;
        if (uncertain) uncertainCount++;
      }
      if (regionLines.length > 0) {
        regions.push({
          type: String(reg.type || 'paragraph'),
          handwritten: reg.production === 'handwritten',
          lines: regionLines,
        });
      }
    }
    return {
      width: Number(raw && raw.width) || 0,
      height: Number(raw && raw.height) || 0,
      regions,
      lines,
      sourceCounts,
      uncertainCount,
      unplaced: Math.max(0, Number(raw && raw.unplaced) || 0),
    };
  }

  /**
   * Finds the text line under a point given in scan pixels. When line boxes
   * overlap (e.g. a drop cap inside its paragraph line), the smallest box wins.
   * Returns `null` when the point is on no line.
   */
  function findOcrLineAt(page, px, py) {
    const lines = (page && page.lines) || [];
    let best = null;
    let bestArea = Infinity;
    for (let i = 0; i < lines.length; i++) {
      const bbox = lines[i].bbox;
      if (!bbox) continue;
      const inside =
        px >= bbox[0] && px <= bbox[0] + bbox[2] && py >= bbox[1] && py <= bbox[1] + bbox[3];
      if (inside && bbox[2] * bbox[3] < bestArea) {
        best = lines[i];
        bestArea = bbox[2] * bbox[3];
      }
    }
    return best;
  }

  /**
   * Estimates OCR pane font size (px) and line-height ratio so printed OCR text
   * visually matches the rendered scan text size and vertical line rhythm.
   * Uses the median body-line bbox height (ignoring tiny fragments and oversized
   * titles) scaled by `renderedHeight / page.height`.
   *
   * Example: Newton p. 11 (`1751x2643`, median body bbox height `79.5px`,
   * median line step `94.8px`) rendered at `440x664`:
   *   `renderedBoxH ≈ 20px` -> `{ fontSize: 13, lineHeight: 1.83 }`.
   */
  function estimateOcrTypography(page, renderedWidth, renderedHeight, opts) {
    const minFontPx = (opts && opts.minFontPx) || 11;
    const maxFontPx = (opts && opts.maxFontPx) || 34;
    const fallbackFontPx = (opts && opts.fallbackFontPx) || 14.5;
    const fallbackLineHeight = (opts && opts.fallbackLineHeight) || 1.7;
    if (!page || !page.height || !page.width) {
      return { fontSize: fallbackFontPx, lineHeight: fallbackLineHeight };
    }
    const scale =
      renderedHeight > 0
        ? renderedHeight / page.height
        : renderedWidth > 0
          ? renderedWidth / page.width
          : 0;
    if (!Number.isFinite(scale) || scale <= 0) {
      return { fontSize: fallbackFontPx, lineHeight: fallbackLineHeight };
    }

    const median = (nums) => {
      if (!nums.length) return 0;
      const sorted = nums.slice().sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };

    const BODY_TYPES = { paragraph: 1, list: 1, verse: 1, table: 1, footnote: 1 };
    const bodyRegions = [];
    const regions = Array.isArray(page.regions) ? page.regions : [];
    for (let r = 0; r < regions.length; r++) {
      if (BODY_TYPES[regions[r].type]) bodyRegions.push(regions[r]);
    }
    const sampleRegions = bodyRegions.length ? bodyRegions : regions;

    const longHeights = [];
    const allHeights = [];
    for (let r = 0; r < sampleRegions.length; r++) {
      const rLines = sampleRegions[r].lines || [];
      for (let l = 0; l < rLines.length; l++) {
        const ln = rLines[l];
        if (!ln.bbox) continue;
        allHeights.push(ln.bbox[3]);
        if (ln.text && ln.text.length >= 3) longHeights.push(ln.bbox[3]);
      }
    }
    const heights = longHeights.length >= 2 ? longHeights : allHeights;
    const medianBoxH = median(heights);
    if (!medianBoxH) {
      return { fontSize: fallbackFontPx, lineHeight: fallbackLineHeight };
    }

    // Collect vertical center-to-center pitches between consecutive lines inside
    // each region (skipping column jumps or large gaps).
    const steps = [];
    for (let r = 0; r < sampleRegions.length; r++) {
      const rLines = sampleRegions[r].lines || [];
      let prevCy = null;
      for (let l = 0; l < rLines.length; l++) {
        const bbox = rLines[l].bbox;
        if (!bbox) {
          prevCy = null;
          continue;
        }
        const cy = bbox[1] + bbox[3] / 2;
        if (prevCy !== null) {
          const dy = cy - prevCy;
          if (dy >= medianBoxH * 0.6 && dy <= medianBoxH * 2.5) steps.push(dy);
        }
        prevCy = cy;
      }
    }
    const medianStep = median(steps);

    // Line bboxes include ascenders, descenders, and slight detector margin, so
    // ~0.65 of the rendered bbox height matches visual Noto Serif Malayalam / Georgia size.
    const renderedBoxH = medianBoxH * scale;
    const rawFont = renderedBoxH * 0.65;
    const clampedFont = Math.max(minFontPx, Math.min(maxFontPx, rawFont));
    const fontSize = Math.round(clampedFont * 2) / 2;

    let lineHeight = 1.65;
    if (medianStep > 0) {
      const renderedStepH = medianStep * scale;
      const clampedLh = Math.max(1.5, Math.min(2.05, renderedStepH / fontSize));
      lineHeight = Math.round(clampedLh * 100) / 100;
    }
    return { fontSize, lineHeight };
  }

  // -------------------------------------------------------------------------
  // Unicode Character & Short-Name Inspector (100% offline, Indic + Latin)
  // -------------------------------------------------------------------------

  // Short character names derived from the Unicode Character Database (UCD),
  // Copyright Unicode, Inc., used under the Unicode License v3.
  const UNICODE_INDIC_BLOCKS = [
    {
      code: 'mlym',
      label: 'Malayalam',
      lang: 'ml',
      start: 0x0d00,
      end: 0x0d7f,
      names:
        '00:ANUSVARA ABOVE|01:CANDRABINDU|02:ANUSVARA|03:VISARGA|04:VEDIC ANUSVARA|05:A|06:AA|07:I|08:II|09:U|0A:UU|0B:VOCALIC R|0C:VOCALIC L|0E:E|0F:EE|10:AI|12:O|13:OO|14:AU|15:KA|16:KHA|17:GA|18:GHA|19:NGA|1A:CA|1B:CHA|1C:JA|1D:JHA|1E:NYA|1F:TTA|20:TTHA|21:DDA|22:DDHA|23:NNA|24:TA|25:THA|26:DA|27:DHA|28:NA|29:NNNA|2A:PA|2B:PHA|2C:BA|2D:BHA|2E:MA|2F:YA|30:RA|31:RRA|32:LA|33:LLA|34:LLLA|35:VA|36:SHA|37:SSA|38:SA|39:HA|3A:TTTA|3B:VERT VIRAMA|3C:CIRC VIRAMA|3D:AVAGRAHA|3E:SIGN AA|3F:SIGN I|40:SIGN II|41:SIGN U|42:SIGN UU|43:SIGN VOCALIC R|44:SIGN VOCALIC RR|46:SIGN E|47:SIGN EE|48:SIGN AI|4A:SIGN O|4B:SIGN OO|4C:SIGN AU|4D:VIRAMA|4E:DOT REPH|4F:PARA|54:CHILLU M|55:CHILLU Y|56:CHILLU LLL|57:AU LENGTH MARK|58:FRAC 1/160|59:FRAC 1/40|5A:FRAC 3/80|5B:FRAC 1/20|5C:FRAC 1/10|5D:FRAC 3/20|5E:FRAC 1/5|5F:ARCHAIC II|60:VOCALIC RR|61:VOCALIC LL|62:SIGN VOCALIC L|63:SIGN VOCALIC LL|66:DIGIT 0|67:DIGIT 1|68:DIGIT 2|69:DIGIT 3|6A:DIGIT 4|6B:DIGIT 5|6C:DIGIT 6|6D:DIGIT 7|6E:DIGIT 8|6F:DIGIT 9|70:TEN|71:ONE HUNDRED|72:ONE THOUSAND|73:FRAC 1/4|74:FRAC 1/2|75:FRAC 3/4|76:FRAC 1/16|77:FRAC 1/8|78:FRAC 3/16|79:DATE MARK|7A:CHILLU NN|7B:CHILLU N|7C:CHILLU RR|7D:CHILLU L|7E:CHILLU LL|7F:CHILLU K',
      comb: '00,01,02,03,3B,3C,3E,3F,40,41,42,43,44,46,47,48,4A,4B,4C,4D,57,62,63',
    },
    {
      code: 'deva',
      label: 'Devanagari',
      lang: 'sa',
      start: 0x0900,
      end: 0x097f,
      names:
        '00:INVERTED CANDRABINDU|01:CANDRABINDU|02:ANUSVARA|03:VISARGA|04:SHORT A|05:A|06:AA|07:I|08:II|09:U|0A:UU|0B:VOCALIC R|0C:VOCALIC L|0D:CANDRA E|0E:SHORT E|0F:E|10:AI|11:CANDRA O|12:SHORT O|13:O|14:AU|15:KA|16:KHA|17:GA|18:GHA|19:NGA|1A:CA|1B:CHA|1C:JA|1D:JHA|1E:NYA|1F:TTA|20:TTHA|21:DDA|22:DDHA|23:NNA|24:TA|25:THA|26:DA|27:DHA|28:NA|29:NNNA|2A:PA|2B:PHA|2C:BA|2D:BHA|2E:MA|2F:YA|30:RA|31:RRA|32:LA|33:LLA|34:LLLA|35:VA|36:SHA|37:SSA|38:SA|39:HA|3A:SIGN OE|3B:SIGN OOE|3C:NUKTA|3D:AVAGRAHA|3E:SIGN AA|3F:SIGN I|40:SIGN II|41:SIGN U|42:SIGN UU|43:SIGN VOCALIC R|44:SIGN VOCALIC RR|45:SIGN CANDRA E|46:SIGN SHORT E|47:SIGN E|48:SIGN AI|49:SIGN CANDRA O|4A:SIGN SHORT O|4B:SIGN O|4C:SIGN AU|4D:VIRAMA|4E:SIGN PRISHTHAMATRA E|4F:SIGN AW|50:OM|51:UDATTA|52:ANUDATTA|53:GRAVE|54:ACUTE|55:SIGN CANDRA LONG E|56:SIGN UE|57:SIGN UUE|58:QA|59:KHHA|5A:GHHA|5B:ZA|5C:DDDHA|5D:RHA|5E:FA|5F:YYA|60:VOCALIC RR|61:VOCALIC LL|62:SIGN VOCALIC L|63:SIGN VOCALIC LL|64:DANDA|65:DOUBLE DANDA|66:DIGIT 0|67:DIGIT 1|68:DIGIT 2|69:DIGIT 3|6A:DIGIT 4|6B:DIGIT 5|6C:DIGIT 6|6D:DIGIT 7|6E:DIGIT 8|6F:DIGIT 9|70:ABBREV SIGN|71:HIGH DOT|72:CANDRA A|73:OE|74:OOE|75:AW|76:UE|77:UUE|78:MARWARI DDA|79:ZHA|7A:HEAVY YA|7B:GGA|7C:JJA|7D:GLOTTAL STOP|7E:DDDA|7F:BBA',
      comb: '00,01,02,03,3A,3B,3C,3E,3F,40,41,42,43,44,45,46,47,48,49,4A,4B,4C,4D,4E,4F,51,52,53,54,55,56,57,62,63',
    },
    {
      code: 'taml',
      label: 'Tamil',
      lang: 'ta',
      start: 0x0b80,
      end: 0x0bff,
      names:
        '02:ANUSVARA|03:VISARGA|05:A|06:AA|07:I|08:II|09:U|0A:UU|0E:E|0F:EE|10:AI|12:O|13:OO|14:AU|15:KA|19:NGA|1A:CA|1C:JA|1E:NYA|1F:TTA|23:NNA|24:TA|28:NA|29:NNNA|2A:PA|2E:MA|2F:YA|30:RA|31:RRA|32:LA|33:LLA|34:LLLA|35:VA|36:SHA|37:SSA|38:SA|39:HA|3E:SIGN AA|3F:SIGN I|40:SIGN II|41:SIGN U|42:SIGN UU|46:SIGN E|47:SIGN EE|48:SIGN AI|4A:SIGN O|4B:SIGN OO|4C:SIGN AU|4D:VIRAMA|50:OM|57:AU LENGTH MARK|66:DIGIT 0|67:DIGIT 1|68:DIGIT 2|69:DIGIT 3|6A:DIGIT 4|6B:DIGIT 5|6C:DIGIT 6|6D:DIGIT 7|6E:DIGIT 8|6F:DIGIT 9|70:TEN|71:ONE HUNDRED|72:ONE THOUSAND|73:DAY SIGN|74:MONTH SIGN|75:YEAR SIGN|76:DEBIT SIGN|77:CREDIT SIGN|78:AS ABOVE|79:RUPEE SIGN|7A:NUMBER SIGN',
      comb: '02,3E,3F,40,41,42,46,47,48,4A,4B,4C,4D,57',
    },
  ];
  const SEQ_SCRIPTS = Object.freeze(
    UNICODE_INDIC_BLOCKS.map((b) => Object.freeze({ code: b.code, label: b.label, lang: b.lang }))
  );

  let unicodeNameMapCache = null;
  let unicodeCombSetCache = null;

  function ensureUnicodeTables() {
    if (unicodeNameMapCache) return;
    unicodeNameMapCache = new Map();
    unicodeCombSetCache = new Set();
    for (let i = 0; i < UNICODE_INDIC_BLOCKS.length; i++) {
      const blk = UNICODE_INDIC_BLOCKS[i];
      const parts = blk.names.split('|');
      for (let j = 0; j < parts.length; j++) {
        const sep = parts[j].indexOf(':');
        if (sep < 0) continue;
        const cp = blk.start + parseInt(parts[j].slice(0, sep), 16);
        unicodeNameMapCache.set(cp, parts[j].slice(sep + 1));
      }
      const combs = blk.comb.split(',');
      for (let j = 0; j < combs.length; j++) {
        if (combs[j]) unicodeCombSetCache.add(blk.start + parseInt(combs[j], 16));
      }
    }
  }

  const UNICODE_FORMAT_CHARS = {
    0x0009: { badge: 'TAB', name: 'TAB' },
    0x000a: { badge: 'LF', name: 'LINE FEED' },
    0x000d: { badge: 'CR', name: 'CARRIAGE RETURN' },
    0x0020: { badge: 'SP', name: 'SPACE' },
    0x00a0: { badge: 'NBSP', name: 'NO-BREAK SPACE' },
    0x00ad: { badge: 'SHY', name: 'SOFT HYPHEN' },
    0x200b: { badge: 'ZWSP', name: 'ZERO WIDTH SPACE' },
    0x200c: { badge: 'ZWNJ', name: 'ZWNJ' },
    0x200d: { badge: 'ZWJ', name: 'ZWJ' },
    0x200e: { badge: 'LRM', name: 'LEFT-TO-RIGHT MARK' },
    0x200f: { badge: 'RLM', name: 'RIGHT-TO-LEFT MARK' },
    0x202f: { badge: 'NNBSP', name: 'NARROW NBSP' },
    0xfeff: { badge: 'BOM', name: 'BYTE ORDER MARK' },
  };

  const UNICODE_COMMON_NAMES = {
    0x0021: 'EXCLAMATION',
    0x0022: 'QUOTE',
    0x0023: 'HASH',
    0x0024: 'DOLLAR',
    0x0025: 'PERCENT',
    0x0026: 'AMPERSAND',
    0x0027: 'APOSTROPHE',
    0x0028: 'LPAREN',
    0x0029: 'RPAREN',
    0x002a: 'ASTERISK',
    0x002b: 'PLUS',
    0x002c: 'COMMA',
    0x002d: 'HYPHEN',
    0x002e: 'PERIOD',
    0x002f: 'SLASH',
    0x003a: 'COLON',
    0x003b: 'SEMICOLON',
    0x003c: 'LESS THAN',
    0x003d: 'EQUALS',
    0x003e: 'GREATER THAN',
    0x003f: 'QUESTION',
    0x0040: 'AT SIGN',
    0x005b: 'LBRACKET',
    0x005c: 'BACKSLASH',
    0x005d: 'RBRACKET',
    0x005f: 'UNDERSCORE',
    0x007c: 'PIPE',
    0x007e: 'TILDE',
    0x00b7: 'MIDDLE DOT',
    0x0100: 'LATIN A MACRON',
    0x0101: 'latin a macron',
    0x012a: 'LATIN I MACRON',
    0x012b: 'latin i macron',
    0x016a: 'LATIN U MACRON',
    0x016b: 'latin u macron',
    0x015a: 'LATIN S ACUTE',
    0x015b: 'latin s acute',
    0x00d1: 'LATIN N TILDE',
    0x00f1: 'latin n tilde',
    0x1e0c: 'LATIN D DOT',
    0x1e0d: 'latin d dot',
    0x1e24: 'LATIN H DOT',
    0x1e25: 'latin h dot',
    0x1e36: 'LATIN L DOT',
    0x1e37: 'latin l dot',
    0x1e3a: 'LATIN L BELOW',
    0x1e3b: 'latin l below',
    0x1e42: 'LATIN M DOT',
    0x1e43: 'latin m dot',
    0x1e44: 'LATIN N DOT ABOVE',
    0x1e45: 'latin n dot above',
    0x1e46: 'LATIN N DOT',
    0x1e47: 'latin n dot',
    0x1e48: 'LATIN N BELOW',
    0x1e49: 'latin n below',
    0x1e5a: 'LATIN R DOT',
    0x1e5b: 'latin r dot',
    0x1e5c: 'LATIN R DOT MACRON',
    0x1e5d: 'latin r dot macron',
    0x1e5e: 'LATIN R BELOW',
    0x1e5f: 'latin r below',
    0x1e62: 'LATIN S DOT',
    0x1e63: 'latin s dot',
    0x1e6c: 'LATIN T DOT',
    0x1e6d: 'latin t dot',
    0x1e6e: 'LATIN T BELOW',
    0x1e6f: 'latin t below',
    0x2010: 'HYPHEN',
    0x2013: 'EN DASH',
    0x2014: 'EM DASH',
    0x2018: 'L SINGLE QUOTE',
    0x2019: 'R SINGLE QUOTE',
    0x201c: 'L DOUBLE QUOTE',
    0x201d: 'R DOUBLE QUOTE',
    0x2022: 'BULLET',
    0x2026: 'ELLIPSIS',
    0x25cc: 'DOTTED CIRCLE',
  };

  const UNICODE_SCRIPT_RANGES = [
    [0x0d00, 0x0d7f, 'Malayalam'],
    [0x0b80, 0x0bff, 'Tamil'],
    [0x0900, 0x097f, 'Devanagari'],
    [0x0980, 0x09ff, 'Bengali'],
    [0x0a00, 0x0a7f, 'Gurmukhi'],
    [0x0a80, 0x0aff, 'Gujarati'],
    [0x0b00, 0x0b7f, 'Oriya'],
    [0x0c00, 0x0c7f, 'Telugu'],
    [0x0c80, 0x0cff, 'Kannada'],
    [0x0d80, 0x0dff, 'Sinhala'],
    [0x11300, 0x1137f, 'Grantha'],
    [0x0700, 0x074f, 'Syriac'],
    [0x0600, 0x06ff, 'Arabic'],
    [0x0750, 0x077f, 'Arabic'],
    [0x0590, 0x05ff, 'Hebrew'],
    [0x0370, 0x03ff, 'Greek'],
  ];

  function unicodeScriptName(cp) {
    for (let i = 0; i < UNICODE_SCRIPT_RANGES.length; i++) {
      const [lo, hi, label] = UNICODE_SCRIPT_RANGES[i];
      if (cp >= lo && cp <= hi) return label;
    }
    if (
      (cp >= 0x0041 && cp <= 0x005a) ||
      (cp >= 0x0061 && cp <= 0x007a) ||
      (cp >= 0x00c0 && cp <= 0x024f && cp !== 0x00d7 && cp !== 0x00f7) ||
      (cp >= 0x1e00 && cp <= 0x1eff)
    ) {
      return 'Latin';
    }
    return '';
  }

  function summarizeUnicodeScripts(items) {
    if (!Array.isArray(items) || !items.length) return '';
    const seen = [];
    let hasAsciiDigit = false;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const sc = it.script || (Number.isInteger(it.cp) ? unicodeScriptName(it.cp) : '');
      if (sc && !seen.includes(sc)) seen.push(sc);
      if (it.cp >= 0x30 && it.cp <= 0x39) hasAsciiDigit = true;
    }
    if (seen.length) return seen.join(' + ');
    return hasAsciiDigit ? 'ASCII' : '';
  }

  /**
   * Breaks a Unicode string into codepoint descriptors with rendered glyph
   * (prefixed with dotted circle `◌` for combining marks, badge pill for
   * invisible joiners/spaces), concise short names, and Unicode script label.
   *
   * Example: `describeUnicodeChars('ൻ്റെ')` ->
   *   `ൻ [0D7B] CHILLU N`, `◌് [0D4D] VIRAMA`, `റ [0D31] RRA`, `◌െ [0D46] SIGN E`
   */
  function describeUnicodeChars(text) {
    if (!text || typeof text !== 'string') return [];
    ensureUnicodeTables();
    const chars = Array.from(text);
    const out = [];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const cp = ch.codePointAt(0);
      const hex = cp.toString(16).toUpperCase().padStart(4, '0');
      const fmt = UNICODE_FORMAT_CHARS[cp];
      if (fmt) {
        out.push({
          cp,
          hex,
          char: ch,
          display: '',
          badge: fmt.badge,
          name: fmt.name,
          script: '',
          isCombining: false,
          isFormat: true,
        });
        continue;
      }
      if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
        out.push({
          cp,
          hex,
          char: ch,
          display: '',
          badge: `C${hex.slice(-2)}`,
          name: `CONTROL ${hex}`,
          script: '',
          isCombining: false,
          isFormat: true,
        });
        continue;
      }
      const isCombining =
        unicodeCombSetCache.has(cp) ||
        (cp >= 0x0300 && cp <= 0x036f) ||
        (cp >= 0x1ab0 && cp <= 0x1aff) ||
        (cp >= 0xfe20 && cp <= 0xfe2f);
      let name = unicodeNameMapCache.get(cp) || UNICODE_COMMON_NAMES[cp] || '';
      if (!name) {
        if (cp >= 0x41 && cp <= 0x5a) name = `LATIN ${ch}`;
        else if (cp >= 0x61 && cp <= 0x7a) name = `latin ${ch}`;
        else if (cp >= 0x30 && cp <= 0x39) name = `DIGIT ${ch}`;
        else if (cp >= 0x0300 && cp <= 0x036f) name = `COMBINING ${hex}`;
        else if (cp >= 0x0c66 && cp <= 0x0c6f) name = `DIGIT ${cp - 0x0c66}`;
        else if (cp >= 0x0c00 && cp <= 0x0c7f) name = `TELUGU ${hex}`;
        else if (cp >= 0x0ce6 && cp <= 0x0cef) name = `DIGIT ${cp - 0x0ce6}`;
        else if (cp >= 0x0c80 && cp <= 0x0cff) name = `KANNADA ${hex}`;
        else if (cp >= 0x0600 && cp <= 0x06ff) name = `ARABIC ${hex}`;
        else name = `U+${hex}`;
      }
      out.push({
        cp,
        hex,
        char: ch,
        display: isCombining ? `\u25CC${ch}` : ch,
        badge: '',
        name,
        script: unicodeScriptName(cp),
        isCombining,
        isFormat: false,
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Whole-Document OCR Text Search (TEI XML parser + line-wrap matcher)
  // -------------------------------------------------------------------------

  const XML_NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  };

  function decodeXmlEntities(str) {
    if (!str || str.indexOf('&') < 0) return String(str || '');
    return str.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (m, hex, dec, named) => {
      if (named) return XML_NAMED_ENTITIES[named];
      const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return m;
      try {
        return String.fromCodePoint(cp);
      } catch (_) {
        return m;
      }
    });
  }

  /**
   * Parses a Gpura Corpus TEI XML document (`tei-source.txt`) into per-canvas
   * searchable page records matching the rendered `data/pNNN.json` OCR text.
   *
   * Key invariants:
   *   - Restricts parsing to `<body>...</body>` (ignoring `<teiHeader>`).
   *   - Drops pipeline/caption metadata (`<note type="unplaced|holding">`, `<figDesc>`).
   *   - Keeps `<orig>` and drops `<reg>` inside `<choice>` so Malayalam orthographic
   *     searches (e.g. `പാർലമെൻറുമമ്പർ` vs `പാർലമെന്റുമമ്പർ`) match the rendered OCR verbatim.
   *   - Joins `<lb break="no"/>` lines without space so words broken across printed
   *     line wraps (e.g. `പരി<lb break="no"/>ജ്ഞാനം` -> `പരിജ്ഞാനം`) are found.
   */
  function parseOcrTeiPages(teiXml, pagesByCanvas) {
    if (!teiXml || typeof teiXml !== 'string') return [];
    const bodyMatch = teiXml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    let body = bodyMatch ? bodyMatch[1] : teiXml;
    body = body
      .replace(/<note\b[^>]*type=["'](?:unplaced|holding)["'][^>]*>[\s\S]*?<\/note>/gi, '')
      .replace(/<figDesc\b[^>]*>[\s\S]*?<\/figDesc>/gi, '')
      .replace(/<reg\b[^>]*>[\s\S]*?<\/reg>/gi, '');

    const idToCanvas = new Map();
    if (pagesByCanvas && typeof pagesByCanvas.forEach === 'function') {
      pagesByCanvas.forEach((info, canvas) => {
        if (info && info.id) idToCanvas.set(String(info.id), Number(canvas));
      });
    }

    const pbRe = /<pb\b([^>]*)\/?>/gi;
    const markers = [];
    let match;
    while ((match = pbRe.exec(body)) !== null) {
      markers.push({
        attrs: match[1] || '',
        contentStart: match.index + match[0].length,
        tagStart: match.index,
      });
    }
    if (!markers.length) return [];

    const byCanvas = new Map();
    for (let i = 0; i < markers.length; i++) {
      const mk = markers[i];
      const nextStart = i + 1 < markers.length ? markers[i + 1].tagStart : body.length;
      const facsMatch = mk.attrs.match(/\bfacs=["']#?([^"'\s]+)["']/i);
      const pageId = facsMatch ? facsMatch[1] : '';
      let canvas = pageId && idToCanvas.has(pageId) ? idToCanvas.get(pageId) : 0;
      if (!canvas && pageId) {
        const digits = pageId.match(/(\d+)/);
        if (digits) canvas = parseInt(digits[1], 10);
      }
      if (!canvas) canvas = i + 1;

      const chunk = body.slice(mk.contentStart, nextStart);
      const lbRe = /<lb\b([^>]*)\/?>/gi;
      const rawLines = [];
      let prevEnd = 0;
      let prevBreakNo = false;
      let lbMatch;
      const pushSegment = (rawSeg, breakNo) => {
        const cleaned = decodeXmlEntities(
          rawSeg
            .replace(/<\/(?:p|head|fw|item|note|div|label)>/gi, ' ')
            .replace(/<[^>]+>/g, '')
        )
          .replace(/[ \t\r\n]+/g, ' ')
          .trim();
        if (cleaned) rawLines.push({ text: cleaned, breakNo });
      };
      while ((lbMatch = lbRe.exec(chunk)) !== null) {
        pushSegment(chunk.slice(prevEnd, lbMatch.index), prevBreakNo);
        prevBreakNo = /\bbreak=["']no["']/i.test(lbMatch[1] || '');
        prevEnd = lbMatch.index + lbMatch[0].length;
      }
      pushSegment(chunk.slice(prevEnd), prevBreakNo);

      let joined = '';
      for (let l = 0; l < rawLines.length; l++) {
        const seg = rawLines[l];
        if (!joined) joined = seg.text;
        else joined += (seg.breakNo ? '' : ' ') + seg.text;
      }
      const existing = byCanvas.get(canvas);
      if (existing) {
        if (joined) {
          existing.text = existing.text ? `${existing.text} ${joined}` : joined;
          existing.lower = existing.text.toLowerCase();
          existing.lines = existing.lines.concat(rawLines);
        }
      } else {
        byCanvas.set(canvas, {
          pageId: pageId || `p${String(canvas).padStart(3, '0')}`,
          canvas,
          text: joined,
          lower: joined.toLowerCase(),
          lines: rawLines,
        });
      }
    }
    return [...byCanvas.values()].sort((a, b) => a.canvas - b.canvas);
  }

  /**
   * Builds the same searchable page records from normalized `data/pNNN.json`
   * pages when a book does not provide a combined TEI file.
   */
  function buildOcrSearchPagesFromJson(entries) {
    const out = [];
    if (!Array.isArray(entries)) return out;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry || !entry.canvas) continue;
      const lines = ((entry.pageData && entry.pageData.lines) || [])
        .map((ln) => ({ text: String((ln && ln.text) || '').trim(), breakNo: false }))
        .filter((ln) => ln.text);
      const text = lines.map((ln) => ln.text).join(' ');
      out.push({
        pageId: String(entry.pageId || `p${String(entry.canvas).padStart(3, '0')}`),
        canvas: Number(entry.canvas),
        text,
        lower: text.toLowerCase(),
        lines,
      });
    }
    out.sort((a, b) => a.canvas - b.canvas);
    return out;
  }

  /**
   * Lowercases and strips Latin combining diacritics (U+0300..U+036F) while
   * keeping an exact character-index map back to the original UTF-16 string.
   * Preserves Indic vowel signs and virama untouched so Malayalam/Tamil
   * codepoint matching stays exact.
   *
   * Example:
   *   foldLatinDiacriticsWithMap('Tiruvallā')
   *     -> { folded: 'tiruvalla', startMap: [0..8], endMap: [1..9] }
   */
  function foldLatinDiacriticsWithMap(str) {
    const raw = String(str || '');
    let folded = '';
    const startMap = [];
    const endMap = [];
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      const code = ch.charCodeAt(0);
      if (code >= 0x0300 && code <= 0x036f) {
        if (endMap.length > 0) endMap[endMap.length - 1] = i + 1;
        continue;
      }
      const decomp =
        code > 127 && code < 0x0900 ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : ch;
      const low = decomp.toLowerCase();
      for (let k = 0; k < low.length; k++) {
        folded += low[k];
        startMap.push(i);
        endMap.push(i + 1);
      }
    }
    return { folded, startMap, endMap };
  }

  function foldLatinDiacritics(str) {
    return foldLatinDiacriticsWithMap(str).folded;
  }

  // Pre-normalization Unicode patterns tracked in `data/ocr_chars.json` (mirrors
  // `scripts/build_pagefind_shards.py:OCR_CHAR_PATTERNS`).
  const LEGACY_CHILLU_NEEDLES = Object.freeze([
    '\u0d23\u0d4d\u200d',
    '\u0d28\u0d4d\u200d',
    '\u0d30\u0d4d\u200d',
    '\u0d32\u0d4d\u200d',
    '\u0d33\u0d4d\u200d',
    '\u0d15\u0d4d\u200d',
  ]);
  const OCR_CHAR_SPECS = Object.freeze([
    Object.freeze({
      key: 'zwnj',
      slug: 'zwnj',
      title: 'Zero-width non-joiner',
      seqText: 'ZWNJ',
      codesText: 'U+200C',
      swatch: '',
      swatchBadge: 'ZWNJ',
      exactFixed: true,
      label: 'ZWNJ [U+200C]',
      shortTag: 'ZWNJ',
      needle: '\u200c',
      aliases: ['\u200c', 'zwnj', ':zwnj', 'u+200c', '\\u200c'],
    }),
    Object.freeze({
      key: 'zwj',
      slug: 'zwj',
      title: 'Zero-width joiner',
      seqText: 'ZWJ',
      codesText: 'U+200D',
      swatch: '',
      swatchBadge: 'ZWJ',
      exactFixed: true,
      label: 'ZWJ [U+200D]',
      shortTag: 'ZWJ',
      needle: '\u200d',
      aliases: ['\u200d', 'zwj', ':zwj', 'u+200d', '\\u200d'],
    }),
    Object.freeze({
      key: 'legacyChillu',
      slug: 'ml-zwj-chillu',
      title: 'Malayalam legacy ZWJ chillu',
      seqText: 'NNA/NA/RA/LA/LLA/KA VIRAMA ZWJ',
      codesText: 'U+0D4D U+200D (6 bases)',
      swatch: '\u25cc\u0d4d',
      swatchBadge: 'ZWJ',
      exactFixed: false,
      label: 'Legacy chillu (◌് + ZWJ [U+0D4D U+200D])',
      shortTag: 'ZWJ chillu',
      needle: '\u0d4d\u200d',
      needles: LEGACY_CHILLU_NEEDLES,
      aliases: ['\u0d4d\u200d', 'legacy-chillu', 'zwj-chillu', 'ml-zwj-chillu', ':ml-zwj-chillu', ':legacy-chillu', ':zwj-chillu'],
    }),
    Object.freeze({
      key: 'dotReph',
      slug: 'ml-dot-reph',
      title: 'Malayalam dot reph',
      seqText: 'DOT_REPH',
      codesText: 'U+0D4E',
      swatch: '\u0d4e',
      swatchBadge: '',
      exactFixed: true,
      label: 'Dot reph ൎ [U+0D4E]',
      shortTag: 'ൎ',
      needle: '\u0d4e',
      aliases: ['\u0d4e', 'ml-dot-reph', ':ml-dot-reph', 'u+0d4e', '\\u0d4e'],
    }),
    Object.freeze({
      key: 'ntaChillu',
      slug: 'ml-nta-chillu',
      title: 'Malayalam nta (chillu n)',
      seqText: 'CHILLU_N VIRAMA RRA',
      codesText: 'U+0D7B U+0D4D U+0D31',
      swatch: '\u0d7b\u0d4d\u0d31',
      swatchBadge: '',
      exactFixed: true,
      label: 'ൻ്റ [0D7B 0D4D 0D31]',
      shortTag: 'ൻ്റ',
      needle: '\u0d7b\u0d4d\u0d31',
      aliases: ['\u0d7b\u0d4d\u0d31', 'ml-nta-chillu', ':ml-nta-chillu'],
    }),
    Object.freeze({
      key: 'ntaNa',
      slug: 'ml-nta-na',
      title: 'Malayalam nta (letter na)',
      seqText: 'NA VIRAMA RRA',
      codesText: 'U+0D28 U+0D4D U+0D31',
      swatch: '\u0d28\u0d4d\u0d31',
      swatchBadge: '',
      exactFixed: true,
      label: 'ന്റ [0D28 0D4D 0D31]',
      shortTag: 'ന്റ',
      needle: '\u0d28\u0d4d\u0d31',
      aliases: ['\u0d28\u0d4d\u0d31', 'ml-nta-na', ':ml-nta-na'],
    }),
    Object.freeze({
      key: 'nteVisual',
      slug: 'ml-nte-visual',
      title: 'Malayalam nte (visual sign e)',
      seqText: 'CHILLU_N SIGN_E RRA',
      codesText: 'U+0D7B U+0D46 U+0D31',
      swatch: '\u0d7b\u0d46\u0d31',
      swatchBadge: '',
      exactFixed: true,
      label: 'ൻെറ [0D7B 0D46 0D31]',
      shortTag: 'ൻെറ',
      needle: '\u0d7b\u0d46\u0d31',
      aliases: ['\u0d7b\u0d46\u0d31', 'ml-nte-visual', ':ml-nte-visual'],
    }),
  ]);
  const LEGACY_CHILLU_SINGLE_RE = /^[\u0d23\u0d28\u0d30\u0d32\u0d33\u0d15]\u0d4d\u200d$/;
  const FORMAT_CHAR_NAMES = {
    0x200b: 'ZWSP',
    0x200c: 'ZWNJ',
    0x200d: 'ZWJ',
    0x200e: 'LRM',
    0x200f: 'RLM',
    0xfeff: 'BOM',
  };

  let seqScriptTablesCache = null;
  let seqFormatByTokenCache = null;
  let seqFormatListCache = null;

  function ensureSeqTables() {
    if (seqScriptTablesCache) return;
    ensureUnicodeTables();
    seqScriptTablesCache = new Map();
    for (let i = 0; i < UNICODE_INDIC_BLOCKS.length; i++) {
      const blk = UNICODE_INDIC_BLOCKS[i];
      const byToken = new Map();
      const list = [];
      const parts = blk.names.split('|');
      for (let j = 0; j < parts.length; j++) {
        const sep = parts[j].indexOf(':');
        if (sep < 0) continue;
        const cp = blk.start + parseInt(parts[j].slice(0, sep), 16);
        const rawName = parts[j].slice(sep + 1);
        const token = rawName.replace(/\s+/g, '_').toUpperCase();
        const hex = cp.toString(16).toUpperCase().padStart(4, '0');
        const ch = String.fromCodePoint(cp);
        const isCombining = unicodeCombSetCache.has(cp);
        const entry = {
          token,
          cp,
          hex,
          char: ch,
          display: isCombining ? `\u25cc${ch}` : ch,
          badge: '',
          name: rawName,
          isCombining,
          isFormat: false,
          isScript: true,
        };
        byToken.set(token, entry);
        list.push(entry);
      }
      seqScriptTablesCache.set(blk.code, {
        code: blk.code,
        label: blk.label,
        lang: blk.lang,
        byToken,
        list,
      });
    }
    seqFormatByTokenCache = new Map();
    seqFormatListCache = [];
    const fmtKeys = Object.keys(UNICODE_FORMAT_CHARS);
    for (let i = 0; i < fmtKeys.length; i++) {
      const cp = Number(fmtKeys[i]);
      const fmt = UNICODE_FORMAT_CHARS[cp];
      const hex = cp.toString(16).toUpperCase().padStart(4, '0');
      const entry = {
        token: fmt.badge,
        cp,
        hex,
        char: String.fromCodePoint(cp),
        display: '',
        badge: fmt.badge,
        name: fmt.name,
        isCombining: false,
        isFormat: true,
        isScript: false,
      };
      seqFormatByTokenCache.set(entry.token, entry);
      seqFormatListCache.push(entry);
    }
  }

  /**
   * Parses a `seq:` expression defaulting to Malayalam (`mlym`), with optional
   * explicit script tag (`seq:deva:`, `seq:taml:`, `seq:mlym:`).
   *
   * Examples:
   *   parseSeqExpression('seq: KA VIRAMA RA').text        -> 'ക്ര'
   *   parseSeqExpression('seq:deva: KA VIRAMA RA').text   -> 'क्र'
   *   parseSeqExpression('seq: CHILLU_N VIRAMA RRA').matchedSpec.key -> 'ntaChillu'
   */
  function parseSeqExpression(raw) {
    const trimmed = String(raw || '').trim();
    const m = /^seq:(?:([a-z]{2,8}):)?([\s\S]*)$/i.exec(trimmed);
    if (!m) return null;
    ensureSeqTables();
    const scriptRaw = m[1] ? m[1].toLowerCase() : '';
    const scriptCode = scriptRaw || 'mlym';
    const table = seqScriptTablesCache.get(scriptCode) || null;
    const body = m[2] || '';
    if (!table) {
      return {
        raw: trimmed,
        script: scriptCode,
        scriptLabel: scriptCode,
        scriptLang: '',
        hasExplicitScript: Boolean(scriptRaw),
        unknownScript: scriptCode,
        tokens: [],
        unknown: [],
        text: '',
        isEmpty: !body.trim(),
        ok: false,
        matchedSpec: null,
      };
    }
    const rawTokens = body.trim() ? body.trim().split(/\s+/) : [];
    const tokens = [];
    const unknown = [];
    let text = '';
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      const up = tok.toUpperCase();
      const found = table.byToken.get(up) || seqFormatByTokenCache.get(up) || null;
      if (found) {
        tokens.push({ ...found, raw: tok, unknown: false });
        text += found.char;
      } else {
        tokens.push({ raw: tok, token: up, unknown: true });
        unknown.push(tok);
      }
    }
    const isEmpty = rawTokens.length === 0;
    const ok = !isEmpty && unknown.length === 0;
    const matchedSpec = ok ? OCR_CHAR_SPECS.find((sp) => sp.exactFixed && sp.needle === text) || null : null;
    return {
      raw: trimmed,
      script: table.code,
      scriptLabel: table.label,
      scriptLang: table.lang,
      hasExplicitScript: Boolean(scriptRaw),
      unknownScript: '',
      tokens,
      unknown,
      text,
      isEmpty,
      ok,
      matchedSpec,
    };
  }

  function formatUnicodeSequenceText(text, { includeCodes = true } = {}) {
    const infos = describeUnicodeChars(text);
    if (!infos.length) return '';
    const segments = [];
    let visibleBuf = '';
    let prevWasVisible = false;
    for (let i = 0; i < infos.length; i++) {
      const info = infos[i];
      if (info.isFormat) {
        if (visibleBuf) {
          segments.push(visibleBuf);
          visibleBuf = '';
        }
        segments.push(info.badge);
        prevWasVisible = false;
      } else {
        visibleBuf += info.isCombining && !prevWasVisible ? info.display : info.char;
        prevWasVisible = true;
      }
    }
    if (visibleBuf) segments.push(visibleBuf);
    const rendered = segments.join(' ');
    if (!includeCodes) return rendered;
    const codes = infos.map((info) => `U+${info.hex}`).join(' ');
    return `${rendered} [${codes}]`;
  }

  function findUnquotedTokenSeqStart(beforeCaret) {
    let inQuote = false;
    for (let i = 0; i < beforeCaret.length; i++) {
      const ch = beforeCaret[i];
      if (ch === '"' || ch === '\u201c' || ch === '\u201d') {
        inQuote = !inQuote;
        continue;
      }
      if (inQuote) continue;
      if ((i === 0 || /\s/.test(beforeCaret[i - 1])) && /^seq:/i.test(beforeCaret.slice(i))) {
        return { inQuote: false, seqStart: i };
      }
    }
    return { inQuote, seqStart: -1 };
  }

  function getSeqAutocompleteContext(value, caret) {
    const src = String(value || '');
    const pos = Math.max(0, Math.min(typeof caret === 'number' ? caret : src.length, src.length));
    const before = src.slice(0, pos);
    const scan = findUnquotedTokenSeqStart(before);
    if (scan.inQuote) return null;
    if (scan.seqStart >= 0) {
      const sliceBefore = src.slice(scan.seqStart, pos);
      const parsed = parseSeqExpression(sliceBefore);
      if (!parsed) return null;
      const fullParsed = parseSeqExpression(src.slice(scan.seqStart));
      const headMatch = /^seq:(?:[a-z]{2,8}:)?([\s\S]*)$/i.exec(sliceBefore);
      const bodyBefore = headMatch ? headMatch[1] : '';
      const prefMatch = /([A-Za-z0-9_]*)$/.exec(bodyBefore);
      const pref = prefMatch ? prefMatch[1] : '';
      let replaceEnd = pos;
      while (replaceEnd < src.length && /[A-Za-z0-9_]/.test(src[replaceEnd])) replaceEnd++;
      return {
        mode: 'seq',
        seqStart: scan.seqStart,
        script: parsed.script,
        scriptLabel: parsed.scriptLabel,
        scriptLang: parsed.scriptLang,
        hasExplicitScript: parsed.hasExplicitScript,
        unknownScript: parsed.unknownScript,
        atSeqStart: !parsed.hasExplicitScript && bodyBefore === pref,
        pref,
        replaceStart: pos - pref.length,
        replaceEnd,
        parsed,
        fullParsed: fullParsed || parsed,
      };
    }
    const colonMatch = /(?:^|(?<=\s))(:([^\s]*))$/.exec(before);
    if (!colonMatch) return null;
    let replaceEnd = pos;
    while (replaceEnd < src.length && !/\s/.test(src[replaceEnd])) replaceEnd++;
    return {
      mode: 'preset',
      query: colonMatch[2],
      replaceStart: pos - colonMatch[1].length,
      replaceEnd,
    };
  }

  function getSeqSuggestions(ctx, limit = 10) {
    if (!ctx) return [];
    if (ctx.mode === 'preset') {
      const q = String(ctx.query || '').trim().toLowerCase();
      const scored = [];
      for (let i = 0; i < OCR_CHAR_SPECS.length; i++) {
        const spec = OCR_CHAR_SPECS[i];
        const slug = spec.slug.toLowerCase();
        if (!q) {
          scored.push({ spec, rank: 0, idx: i });
          continue;
        }
        let rank = -1;
        if (slug.startsWith(q)) rank = 0;
        else if (slug.includes(q)) rank = 1;
        else if (
          spec.aliases.some((a) => /^:?[a-z0-9-]+$/i.test(a) && a.replace(/^:/, '').toLowerCase().includes(q))
        ) {
          rank = 2;
        } else if (
          spec.title.toLowerCase().includes(q) ||
          spec.seqText.toLowerCase().includes(q) ||
          spec.codesText.toLowerCase().includes(q)
        ) {
          rank = 3;
        }
        if (rank >= 0) scored.push({ spec, rank, idx: i });
      }
      scored.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
      return scored.slice(0, limit).map(({ spec }) => ({
        kind: 'preset',
        spec,
        insert: `:${spec.slug}`,
      }));
    }
    if (ctx.mode !== 'seq' || ctx.unknownScript) return [];
    ensureSeqTables();
    const pref = String(ctx.pref || '');
    const loPref = pref.toLowerCase();
    const upPref = pref.toUpperCase();
    const scriptItems = [];
    if (ctx.atSeqStart && loPref) {
      for (let i = 0; i < SEQ_SCRIPTS.length; i++) {
        const s = SEQ_SCRIPTS[i];
        if (s.code.startsWith(loPref) || s.label.toLowerCase().startsWith(loPref)) {
          scriptItems.push({ kind: 'script', script: s.code, label: s.label, insert: `${s.code}: ` });
        }
      }
    }
    if (!pref) return scriptItems.slice(0, limit);
    const table = seqScriptTablesCache.get(ctx.script);
    const pool = table ? table.list.concat(seqFormatListCache) : seqFormatListCache;
    const matched = [];
    for (let i = 0; i < pool.length; i++) {
      const entry = pool[i];
      if (entry.token === upPref) continue;
      let rank = -1;
      if (entry.token.startsWith(pref)) rank = 0;
      else if (entry.token.startsWith(upPref)) rank = 1;
      else if (upPref.length >= 2 && entry.token.includes(`_${upPref}`)) rank = 2;
      else if (upPref.length >= 3 && entry.token.includes(upPref)) rank = 3;
      if (rank >= 0) matched.push({ entry, rank });
    }
    matched.sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.entry.isScript === b.entry.isScript ? 0 : a.entry.isScript ? -1 : 1) ||
        a.entry.token.length - b.entry.token.length ||
        a.entry.cp - b.entry.cp
    );
    const charItems = matched.map(({ entry }) => ({
      kind: 'char',
      entry,
      scriptLang: entry.isScript ? ctx.scriptLang : '',
      insert: entry.token,
    }));
    return scriptItems.concat(charItems).slice(0, limit);
  }

  function parseUnicodeEscapeToken(raw) {
    const m = /^(?:u\+|\\u)([0-9a-f]{4,6})$/i.exec(String(raw || '').trim());
    if (!m) return null;
    const cp = parseInt(m[1], 16);
    if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    const hex = cp.toString(16).toUpperCase().padStart(4, '0');
    return { cp, char: String.fromCodePoint(cp), hex };
  }

  function matchOcrCharSpec(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const low = s.toLowerCase();
    for (let i = 0; i < OCR_CHAR_SPECS.length; i++) {
      const spec = OCR_CHAR_SPECS[i];
      if (spec.aliases.includes(low) || spec.aliases.includes(s)) return spec;
    }
    if (LEGACY_CHILLU_SINGLE_RE.test(s)) {
      return OCR_CHAR_SPECS.find((sp) => sp.key === 'legacyChillu') || null;
    }
    if (/^seq:/i.test(s)) {
      const parsed = parseSeqExpression(s);
      return parsed && parsed.ok ? parsed.matchedSpec : null;
    }
    return null;
  }

  /**
   * Returns true when `text` passes through both `normalizeSearchText` and the
   * Pagefind OCR index builder (`clean_text_for_index`) unchanged, so an
   * unindexed `seq:` query in the main catalog bar can safely run as a normal
   * title/author/Pagefind search instead of failing closed.
   */
  function isSeqPreservedByIndex(text) {
    const s = String(text || '');
    if (!s.trim()) return false;
    if (s !== s.replace(/[ \t\r\n]+/g, ' ').trim()) return false;
    if (/[\u0000-\u001F\u007F-\u009F\u00A0\u00AD\u200B-\u200F\u202F\uFEFF]/.test(s)) return false;
    if (s.includes('\u0d7b\u0d46\u0d31')) return false;
    return normalizeSearchText(s) === s;
  }

  function isExactSeqQuery(raw) {
    const s = String(raw || '').trim();
    if (!s || /^"[\s\S]+"$/.test(s)) return false;
    return (
      /^seq:/i.test(s) ||
      s.startsWith(':') ||
      Boolean(matchOcrCharSpec(s)) ||
      Boolean(parseUnicodeEscapeToken(s))
    );
  }

  function resolveRawSearchNeedle(raw) {
    const s = String(raw || '').trim();
    if (/^seq:/i.test(s)) {
      const parsed = parseSeqExpression(s);
      return parsed && parsed.ok ? parsed.text : '';
    }
    const spec = matchOcrCharSpec(s);
    if (spec) return LEGACY_CHILLU_SINGLE_RE.test(s) ? s : spec.needle;
    const esc = parseUnicodeEscapeToken(s);
    if (esc) return esc.char;
    return s;
  }

  function formatInvisibleCharLabel(ch) {
    const cp = ch.codePointAt(0);
    const hex = cp.toString(16).toUpperCase().padStart(4, '0');
    const name = FORMAT_CHAR_NAMES[cp];
    return name ? `${name} [U+${hex}]` : `U+${hex}`;
  }

  function formatKeywordChipLabel(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^seq:/i.test(s)) {
      const parsed = parseSeqExpression(s);
      return parsed && parsed.ok ? `${parsed.scriptLabel}: ${formatUnicodeSequenceText(parsed.text)}` : s;
    }
    const spec = matchOcrCharSpec(s);
    if (spec) return spec.label;
    const esc = parseUnicodeEscapeToken(s);
    if (esc) {
      const name = FORMAT_CHAR_NAMES[esc.cp];
      if (name || esc.cp < 0x20 || (esc.cp >= 0x7f && esc.cp <= 0x9f)) {
        return name ? `${name} [U+${esc.hex}]` : `U+${esc.hex}`;
      }
      ensureUnicodeTables();
      const disp = unicodeCombSetCache.has(esc.cp) ? `\u25cc${esc.char}` : esc.char;
      return `${disp} [U+${esc.hex}]`;
    }
    if (/^[\u200B-\u200F\uFEFF]+$/.test(s)) {
      return Array.from(s).map(formatInvisibleCharLabel).join(' + ');
    }
    return s;
  }

  function expandOcrSearchTerms(rawQuery) {
    const baseList = Array.isArray(rawQuery)
      ? rawQuery.map((q) => String(q || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
      : [String(rawQuery || '').replace(/\s+/g, ' ').trim()].filter(Boolean);
    const out = [];
    const seen = new Set();
    const push = (t, isFallback) => {
      const f = foldLatinDiacritics(t).replace(/\s+/g, ' ').trim();
      if (!f || seen.has(f)) return;
      seen.add(f);
      out.push({ raw: t, folded: f, isFallback: Boolean(isFallback) });
    };
    const pushExact = (t) => {
      const f = foldLatinDiacritics(t);
      if (!f.length || seen.has(f)) return;
      seen.add(f);
      out.push({ raw: t, folded: f, isFallback: false });
    };
    for (let i = 0; i < baseList.length; i++) {
      let q = baseList[i];
      const quoted = /^"([\s\S]+)"$/.exec(q);
      if (quoted && quoted[1].trim()) {
        q = quoted[1].trim();
      } else if (/^seq:/i.test(q)) {
        const parsed = parseSeqExpression(q);
        if (parsed && parsed.ok && parsed.text) pushExact(parsed.text);
        continue;
      } else {
        const spec = matchOcrCharSpec(q);
        if (spec) {
          if (spec.needles && !LEGACY_CHILLU_SINGLE_RE.test(q)) {
            for (let n = 0; n < spec.needles.length; n++) pushExact(spec.needles[n]);
          } else {
            pushExact(LEGACY_CHILLU_SINGLE_RE.test(q) ? q : spec.needle);
          }
          continue;
        }
        if (q.startsWith(':')) continue;
        const esc = parseUnicodeEscapeToken(q);
        if (esc) {
          pushExact(esc.char);
          continue;
        }
      }
      push(q, false);
      if (/[a-z]/i.test(q)) {
        const low = foldLatinDiacritics(q);
        const deAsp = low
          .replace(/\bth/g, 't')
          .replace(/th(?=[aeiou])/g, 't')
          .replace(/dh(?=[aeiou])/g, 'd')
          .replace(/bh(?=[aeiou])/g, 'b')
          .replace(/kh(?=[aeiou])/g, 'k')
          .replace(/gh(?=[aeiou])/g, 'g')
          .replace(/oo/g, 'u')
          .replace(/ee/g, 'i');
        if (deAsp !== low && deAsp.length >= 3) push(deAsp, true);
        if (!low.includes(' ') && low.length >= 6 && low.endsWith('s') && !low.endsWith('ss')) {
          push(low.slice(0, -1), true);
        }
      }
    }
    return out;
  }

  /**
   * Searches parsed whole-book OCR pages for `rawQuery` (exact Unicode codepoints
   * for Indic scripts, case- & diacritic-insensitive for Latin, with generic
   * transliteration fallback when literal search returns 0 matches).
   * Returns `{ query, matches: [{ canvas, pageId, hits, snippet }], totalHits, pageMap }`.
   */
  function searchOcrBookPages(pages, rawQuery) {
    const query = Array.isArray(rawQuery)
      ? rawQuery.map((q) => String(q || '').trim()).filter(Boolean).join(' ')
      : String(rawQuery || '')
          .replace(/\s+/g, ' ')
          .trim();
    const pageMap = new Map();
    if (!query || !Array.isArray(pages) || !pages.length) {
      return { query, matches: [], totalHits: 0, pageMap };
    }

    const terms = expandOcrSearchTerms(rawQuery);
    const primaryTerms = terms.filter((t) => !t.isFallback);
    const fallbackTerms = terms.filter((t) => t.isFallback);

    const runWithTerms = (termList) => {
      const matches = [];
      const pMap = new Map();
      let totalHits = 0;
      for (let i = 0; i < pages.length; i++) {
        const pg = pages[i];
        if (!pg || (!pg.lower && !pg.text)) continue;
        if (pg.folded === undefined) {
          pg.folded = foldLatinDiacritics(pg.text || pg.lower);
        }
        const hay = pg.folded;
        let hits = 0;
        let firstIdx = -1;
        let firstLen = 0;
        for (let t = 0; t < termList.length; t++) {
          const needle = termList[t].folded;
          const nLen = needle.length;
          if (!nLen) continue;
          let pos = 0;
          while ((pos = hay.indexOf(needle, pos)) !== -1) {
            if (firstIdx < 0 || pos < firstIdx) {
              firstIdx = pos;
              firstLen = nLen;
            }
            hits++;
            pos += nLen;
          }
        }
        if (hits > 0) {
          const rawTxt = pg.text || '';
          const start = Math.max(0, firstIdx - 24);
          const end = Math.min(rawTxt.length, firstIdx + firstLen + 36);
          const snippet =
            (start > 0 ? '…' : '') + rawTxt.slice(start, end).trim() + (end < rawTxt.length ? '…' : '');
          const rec = {
            canvas: pg.canvas,
            pageId: pg.pageId,
            hits,
            snippet,
          };
          matches.push(rec);
          pMap.set(pg.canvas, rec);
          totalHits += hits;
        }
      }
      return { query, matches, totalHits, pageMap: pMap };
    };

    const res = runWithTerms(primaryTerms);
    if (res.matches.length > 0 || !fallbackTerms.length) return res;
    return runWithTerms([...primaryTerms, ...fallbackTerms]);
  }

  /**
   * Locates exact character highlight intervals `[start, end]` on each rendered
   * OCR line for `rawQuery` (string or array of terms), covering:
   *   1. Direct intra-line & cross-line exact + Latin diacritic-folded matches
   *      (e.g. `Tiruvalla` highlights `Tiruvallā` cleanly on exact character spans).
   *   2. Generic transliteration/spelling fallbacks (`Thiruvalla` -> `Tiruvallā`)
   *      and cross-script phonetic token matching (`തിരുവല്ല` -> `Tiruvallā`) when
   *      literal matching finds no hits on the page.
   */
  function findOcrLineMatchRanges(lines, rawQuery) {
    const byLineId = new Map();
    const terms = expandOcrSearchTerms(rawQuery);
    if (!terms.length || !Array.isArray(lines) || !lines.length) {
      return { byLineId, firstLineId: '', hitCount: 0 };
    }
    const addRange = (lineId, start, end) => {
      if (!(end > start)) return;
      let arr = byLineId.get(lineId);
      if (!arr) {
        arr = [];
        byLineId.set(lineId, arr);
      }
      arr.push([start, end]);
    };

    let hitCount = 0;
    let firstLineId = '';
    const recordHit = (lineId) => {
      hitCount++;
      if (!firstLineId) firstLineId = lineId;
    };

    const foldedLines = lines.map((ln) =>
      ln && ln.text ? foldLatinDiacriticsWithMap(ln.text) : { folded: '', startMap: [], endMap: [] }
    );

    const matchSingleNeedle = (needle) => {
      const qLen = needle.length;
      if (!qLen) return 0;
      let found = 0;

      // Pass 1: direct intra-line matches (diacritic-folded with exact original indices)
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        const fl = foldedLines[i];
        if (!ln || !fl.folded) continue;
        let pos = 0;
        while ((pos = fl.folded.indexOf(needle, pos)) !== -1) {
          const origStart = fl.startMap[pos];
          const origEnd = fl.endMap[pos + qLen - 1];
          addRange(ln.id, origStart, origEnd);
          recordHit(ln.id);
          found++;
          pos += qLen;
        }
      }

      // Pass 2: cross-line boundary matches (no-space word wrap and single-space phrase wrap)
      for (let i = 0; i + 1 < lines.length; i++) {
        const a = lines[i];
        const b = lines[i + 1];
        const fa = foldedLines[i];
        const fb = foldedLines[i + 1];
        if (!a || !b || !fa.folded || !fb.folded) continue;
        const aLen = fa.folded.length;

        const noGap = fa.folded + fb.folded;
        let pos = Math.max(0, aLen - qLen + 1);
        while ((pos = noGap.indexOf(needle, pos)) !== -1 && pos < aLen) {
          const end = pos + qLen;
          if (end > aLen) {
            const bEndIdx = Math.min(fb.endMap.length - 1, end - aLen - 1);
            addRange(a.id, fa.startMap[pos], a.text.length);
            if (bEndIdx >= 0) addRange(b.id, 0, fb.endMap[bEndIdx]);
            recordHit(a.id);
            found++;
            pos = end;
          } else {
            pos += 1;
          }
        }

        if (needle.indexOf(' ') >= 0) {
          const spJoin = `${fa.folded} ${fb.folded}`;
          let spPos = Math.max(0, aLen - qLen + 1);
          while ((spPos = spJoin.indexOf(needle, spPos)) !== -1 && spPos < aLen) {
            const end = spPos + qLen;
            if (end > aLen + 1) {
              const bEndIdx = Math.min(fb.endMap.length - 1, end - aLen - 2);
              addRange(a.id, fa.startMap[spPos], a.text.length);
              if (bEndIdx >= 0) addRange(b.id, 0, fb.endMap[bEndIdx]);
              recordHit(a.id);
              found++;
              spPos = end;
            } else {
              spPos += 1;
            }
          }
        }
      }
      return found;
    };

    const baseList = Array.isArray(rawQuery)
      ? rawQuery.map((q) => String(q || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
      : [String(rawQuery || '').replace(/\s+/g, ' ').trim()].filter(Boolean);

    for (let b = 0; b < baseList.length; b++) {
      const termGroup = expandOcrSearchTerms(baseList[b]);
      const primary = termGroup.filter((t) => !t.isFallback);
      const fallback = termGroup.filter((t) => t.isFallback);
      let termFound = 0;
      for (let i = 0; i < primary.length; i++) {
        termFound += matchSingleNeedle(primary[i].folded);
      }
      if (termFound === 0) {
        for (let i = 0; i < fallback.length; i++) {
          termFound += matchSingleNeedle(fallback[i].folded);
        }
      }
      // Pass 3: Cross-script phonetic token fallback per term when literal/spelling passes found 0 hits
      if (termFound === 0 && !isExactSeqQuery(baseList[b])) {
        const words = baseList[b].split(/\s+/).filter((w) => w.length >= 3);
        const targetKeys = [];
        for (let w = 0; w < words.length; w++) {
          const pk = phoneticKey(words[w]);
          if (pk && pk.length >= 4) targetKeys.push(pk);
        }
        if (targetKeys.length > 0) {
          const tokenRe = /[\p{L}\u0D00-\u0D7F\u0B80-\u0BFF\u0900-\u097F]+/gu;
          for (let i = 0; i < lines.length; i++) {
            const ln = lines[i];
            if (!ln || !ln.text) continue;
            tokenRe.lastIndex = 0;
            let m;
            while ((m = tokenRe.exec(ln.text)) !== null) {
              const tok = m[0];
              if (tok.length < 4) continue;
              const tokPk = phoneticKey(tok);
              if (!tokPk || tokPk.length < 4) continue;
              if (targetKeys.some((tk) => tokPk === tk || tokPk.startsWith(tk) || tk.startsWith(tokPk))) {
                addRange(ln.id, m.index, m.index + tok.length);
                recordHit(ln.id);
              }
            }
          }
        }
      }
    }

    // Sort and merge overlapping ranges per line
    byLineId.forEach((ranges, lineId) => {
      ranges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      const merged = [ranges[0]];
      for (let j = 1; j < ranges.length; j++) {
        const prev = merged[merged.length - 1];
        const cur = ranges[j];
        if (cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
        else merged.push(cur);
      }
      byLineId.set(lineId, merged);
    });

    return { byLineId, firstLineId, hitCount };
  }

  function bLenSafe(s) {
    return typeof s === 'string' ? s.length : 0;
  }

  /**
   * Computes a prioritized, deduplicated list of 0-based page indices to
   * prefetch asynchronously in the background while the user reads `activeIdx`.
   *
   * Strategy:
   * - Honors `saveData` (returns empty plan) and throttles on slow connections.
   * - Prioritizes next/previous OCR search hit pages when document search is active.
   * - Follows browsing momentum (`direction`: +1 forward -> [+1, +2, -1, +3, +4, -2];
   *   -1 backward -> [-1, -2, +1, -3, -4, +2]).
   * - Adds nearest OCR-bearing neighbors for partial-OCR books if budget remains.
   *
   * Example:
   *   computePrefetchPlan({ activeIdx: 5, totalPages: 50, direction: 1 })
   *   -> { indices: [6, 7, 4, 8, 9, 3], maxConcurrency: 2 }
   */
  function computePrefetchPlan(opts) {
    const o = opts || {};
    const total = Number(o.totalPages) || 0;
    const active = Number(o.activeIdx);
    if (total <= 1 || !Number.isFinite(active) || active < 0 || active >= total) {
      return { indices: [], maxConcurrency: 0 };
    }
    if (o.saveData) {
      return { indices: [], maxConcurrency: 0 };
    }
    const eff = String(o.effectiveType || '').toLowerCase();
    const isSlow = eff === 'slow-2g' || eff === '2g';
    const isMedium = eff === '3g';
    const maxPages = Number.isFinite(o.maxPages)
      ? Math.max(0, Math.floor(o.maxPages))
      : isSlow
        ? 1
        : isMedium
          ? 3
          : 6;
    const maxConcurrency = isSlow ? 1 : 2;
    const dir = o.direction === -1 ? -1 : 1;

    const out = [];
    const seen = new Set([active]);
    const pushIdx = (idx) => {
      if (out.length >= maxPages) return;
      if (!Number.isFinite(idx)) return;
      const n = Math.floor(idx);
      if (n < 0 || n >= total || seen.has(n)) return;
      seen.add(n);
      out.push(n);
    };

    // 1. Next and previous OCR search match pages when a search filter is active
    const searchHits = Array.isArray(o.searchMatchIndices) ? o.searchMatchIndices : [];
    if (searchHits.length > 0) {
      let nextHit = -1;
      let prevHit = -1;
      for (let i = 0; i < searchHits.length; i++) {
        const h = searchHits[i];
        if (h > active && (nextHit < 0 || h < nextHit)) nextHit = h;
        if (h < active && (prevHit < 0 || h > prevHit)) prevHit = h;
      }
      if (dir === 1) {
        if (nextHit >= 0) pushIdx(nextHit);
        if (prevHit >= 0) pushIdx(prevHit);
      } else {
        if (prevHit >= 0) pushIdx(prevHit);
        if (nextHit >= 0) pushIdx(nextHit);
      }
    }

    // 2. Directional lookahead + immediate backstep
    const offsets = [dir, dir * 2, -dir, dir * 3, dir * 4, -dir * 2];
    for (let i = 0; i < offsets.length; i++) {
      pushIdx(active + offsets[i]);
    }

    // 3. Nearest OCR-bearing pages in partial-OCR books
    const ocrNeighbors = Array.isArray(o.ocrNeighborIndices) ? o.ocrNeighborIndices : [];
    for (let i = 0; i < ocrNeighbors.length; i++) {
      pushIdx(ocrNeighbors[i]);
    }

    return { indices: out, maxConcurrency };
  }

  /**
   * Removes a single dismissed keyword token from a raw search input string while
   * preserving surrounding words, Malayalam/Unicode tokens, and structured filters.
   *
   * Examples:
   *   removeKeywordFromQuery('Royal Asiatic Society', 'Asiatic') -> 'Royal Society'
   *   removeKeywordFromQuery('before 1900 Royal Asiatic Society', 'Society') -> 'before 1900 Royal Asiatic'
   *   removeKeywordFromQuery('ഹെർമൻ ഗുണ്ടർട്ട്', 'ഗുണ്ടർട്ട്') -> 'ഹെർമൻ'
   *   removeKeywordFromQuery('"Royal Asiatic Society"', 'Asiatic') -> '"Royal Society"'
   */
  function removeKeywordFromQuery(rawQuery, keyword) {
    const src = String(rawQuery || '');
    const kw = String(keyword || '').trim();
    if (!src.trim() || !kw) return src.replace(/\s+/g, ' ').trim();

    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Match whole token across ASCII and Indic/Unicode scripts without splitting inside longer words
    const re = new RegExp(`(^|[\\s"'()[\\],;:/])(${escaped})(?=$|[\\s"'()[\\],;:/])`, 'gi');
    let next = src.replace(re, '$1');
    // Clean up empty quotes left after removing the only quoted term (e.g. `"Royal"` -> ``)
    next = next
      .replace(/"\s*"/g, '')
      .replace(/'\s*'/g, '')
      .replace(/"\s+/g, '"')
      .replace(/\s+"/g, '"')
      .replace(/\s+/g, ' ')
      .trim();
    return next;
  }

  /**
   * Computes the next scan zoom percentage for a wheel or trackpad pinch gesture.
   *
   * Chrome/Firefox emit trackpad pinch gestures as `wheel` events with
   * `ctrlKey === true` and small fractional `deltaY` values (sometimes `0` at
   * gesture boundaries). A floating-point accumulator (`curZoomFloat`) lets
   * sub-step deltas accumulate smoothly before snapping to 5% increments, while
   * discrete mouse wheel notches (`|dy| >= 45` or non-pixel `deltaMode`) step by
   * a crisp 1.16x factor.
   *
   * Examples:
   *   computePinchWheelZoom(100, 100, 0, 0)       -> { nextFloat: 100, nextPct: 100, changed: false }
   *   computePinchWheelZoom(100, 100, -4, 0)      -> { nextFloat: ~104.9, nextPct: 105, changed: true }
   *   computePinchWheelZoom(575, 575, 100, 0)     -> { nextFloat: 500, nextPct: 500, changed: true }
   */
  function computePinchWheelZoom(
    curZoomFloat,
    curZoomPct,
    deltaY,
    deltaMode = 0,
    minZoom = 50,
    maxZoom = 2000
  ) {
    const basePct = Number.isFinite(curZoomPct) ? curZoomPct : 100;
    const baseFloat = Number.isFinite(curZoomFloat) ? curZoomFloat : basePct;
    const rawDy = Number(deltaY) || 0;
    if (rawDy === 0) {
      return { nextFloat: baseFloat, nextPct: basePct, changed: false };
    }
    const dy = deltaMode === 1 ? rawDy * 16 : deltaMode === 2 ? rawDy * 100 : rawDy;
    const isDiscreteWheel = deltaMode !== 0 || Math.abs(dy) >= 45;

    let nextFloat;
    let nextPct;
    if (isDiscreteWheel) {
      const dir = dy < 0 ? 1 : -1;
      const raw = dir > 0 ? basePct * 1.16 : basePct / 1.16;
      const step = raw > 1000 ? 50 : raw > 400 ? 25 : raw > 200 ? 10 : 5;
      nextPct = Math.max(minZoom, Math.min(maxZoom, Math.round(raw / step) * step));
      if (nextPct === basePct) {
        const minBump = basePct >= 1000 ? 50 : basePct >= 400 ? 25 : basePct >= 200 ? 10 : 5;
        nextPct = Math.max(minZoom, Math.min(maxZoom, basePct + (dir > 0 ? minBump : -minBump)));
      }
      nextFloat = nextPct;
    } else {
      const clampedDy = Math.max(-120, Math.min(120, dy));
      nextFloat = Math.max(minZoom, Math.min(maxZoom, baseFloat * Math.exp(-clampedDy * 0.012)));
      nextPct = Math.max(minZoom, Math.min(maxZoom, Math.round(nextFloat / 5) * 5));
    }
    return { nextFloat, nextPct, changed: nextPct !== basePct };
  }

  // -------------------------------------------------------------------------
  // Auto-OCR Garbled-Text Cleaner (hides unreadable symbol/script-salad noise
  // produced when an English-only OCR engine scans non-Latin metal type, while
  // preserving valid English/European/IAST, Indic, Arabic, Greek, CJK, and
  // genuine Cyrillic text untouched)
  // -------------------------------------------------------------------------

  const OCR_LATIN_LETTER_G = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g;
  const OCR_LATIN_VOWEL_RE =
    /[aeiouAEIOU\u00C0-\u00C6\u00C8-\u00CF\u00D2-\u00D6\u00D8-\u00DC\u00E0-\u00E6\u00E8-\u00EF\u00F2-\u00F6\u00F8-\u00FC\u0100-\u0105\u0112-\u011B\u0128-\u0131\u014C-\u0153\u0168-\u0173]/;
  const OCR_LATIN_VOWEL_Y_RE =
    /[aeiouyAEIOUY\u00C0-\u00C6\u00C8-\u00CF\u00D2-\u00D6\u00D8-\u00DD\u00E0-\u00E6\u00E8-\u00EF\u00F2-\u00F6\u00F8-\u00FD\u00FF\u0100-\u0105\u0112-\u011B\u0128-\u0131\u014C-\u0153\u0168-\u0173\u0178]/;
  const OCR_CYRILLIC_G = /[\u0400-\u04FF]/g;
  // Genuine Indic letters (excluding standalone Indic digits like Devanagari 0966-096F)
  const OCR_INDIC_LETTER_G =
    /[\u0904-\u0939\u0958-\u0961\u0985-\u09B9\u0A05-\u0A39\u0A85-\u0AB9\u0B05-\u0B39\u0B85-\u0BB9\u0C05-\u0C39\u0C85-\u0CB9\u0D05-\u0D3A\u0D7A-\u0D7F\u0D85-\u0DC6]/g;
  const OCR_INDIC_DIGIT_G =
    /[\u0966-\u096F\u09E6-\u09EF\u0BE6-\u0BF2\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g;
  const OCR_PUNCT_INDIC_NUM_RE =
    /^[\u0966-\u096F\u09E6-\u09EF\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]{1,3}[.)\],:]$/;
  const OCR_INDIC_MARK_G =
    /[\u093E-\u094D\u09BE-\u09CD\u0A3E-\u0A4D\u0ABE-\u0ACD\u0B3E-\u0B4D\u0BBE-\u0BCD\u0C3E-\u0C4D\u0CBE-\u0CCD\u0D3E-\u0D4D\u0D57]/g;
  const OCR_INDIC_LEADING_MARK_RE =
    /^[\u093E-\u094D\u09BE-\u09CD\u0A3E-\u0A4D\u0ABE-\u0ACD\u0B3E-\u0B4D\u0BBE-\u0BCD\u0C3E-\u0C4D\u0CBE-\u0CCD\u0D3E-\u0D4D\u0D57]/;
  // Consecutive or conflicting dependent vowel signs (e.g. ലൂിി) and virama + vowel sign.
  // Allows decomposed Malayalam two-part vowels (◌െ+◌ാ, ◌േ+◌ാ, ◌െ+◌ൗ) and samvruthokaram (◌ു+◌്).
  const OCR_INDIC_DUP_MATRA_RE =
    /(?:[\u0D3E-\u0D44\u0D48\u0D4A-\u0D4C\u0D57][\u0D3E-\u0D4C\u0D57]|[\u0D46\u0D47][\u0D3F-\u0D4C]|\u0D4D[\u0D3E-\u0D4C\u0D57]|([\u093E-\u094C\u0BBE-\u0BCC\u0C3E-\u0C4C\u0CBE-\u0CCC])\1|[\u094D\u0BCD\u0C4D\u0CCD][\u093E-\u094C\u0BBE-\u0BCC\u0C3E-\u0C4C\u0CBE-\u0CCC])/;
  const OCR_INDIC_MEDIAL_INDEP_VOWEL_RE =
    /[\u0905-\u0939\u093E-\u094D\u0B85-\u0BB9\u0BBE-\u0BCD\u0C05-\u0C39\u0C3E-\u0C4D\u0C85-\u0CB9\u0CBE-\u0CCD\u0D05-\u0D3A\u0D3E-\u0D4D][\u0905-\u0914\u0B85-\u0B94\u0C05-\u0C14\u0C85-\u0C94\u0D05-\u0D14]/;
  const OCR_INDIC_EDITORIAL_BRACKET_G = /\[[\u0900-\u0DFF\u200C\u200D]{1,4}\]/g;
  const hasUnmatchedBracket = (s) => {
    const pairs = [['[', ']'], ['(', ')'], ['{', '}']];
    for (let i = 0; i < pairs.length; i++) {
      let depth = 0;
      for (let j = 0; j < s.length; j++) {
        if (s[j] === pairs[i][0]) depth++;
        else if (s[j] === pairs[i][1]) depth--;
        if (depth < 0) return true;
      }
      if (depth !== 0) return true;
    }
    return false;
  };
  const OCR_OTHER_SCRIPT_G =
    /[\u0370-\u03FF\u0590-\u05FF\u0600-\u06FF\u1F00-\u1FFF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g;
  const OCR_HARD_NOISE_SYM_G = /[\^~\\|<>_{}@#$£¥¤©®§¶■□♦◆▲▼•«»±×÷¬µ€™]/g;
  const OCR_NORMAL_EDGE_PUNCT_RE = /^[(\[{"'‘’“”`.,;:!?—–\-]+|[)\]}"'‘’“”`.,;:!?—–\-]+$/g;
  const OCR_PURE_PUNCT_RE = /^[.,;:!?'"‘’“”`()\[\]{}<>\-–—\/\\|^~_*•♦■#&$£¥©®§¶«»=+°%™]+$/;
  const OCR_PURE_NUM_RE = /^[(\[{"'‘’“”«.]*\d{1,5}(?:[.,:/\-–—]\d{1,5})*[)\]}"'‘’“”».,;:!?n]*$/i;
  const OCR_CURRENCY_PCT_RE = /^[(\[]*(?:[£$€¥]\d[\d,.]*|\d[\d,.]*%)[.,;:!?)}\]]*$/;
  const OCR_ROMAN_RE =
    /^[(\[{"']*(?:M{0,3})(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})[)\]}"'.,;:]*$/i;
  const OCR_COMMON_SHORT_WORDS = new Set([
    'a', 'i', 'o', 'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it',
    'me', 'my', 'no', 'of', 'oh', 'on', 'or', 'ox', 'so', 'to', 'up', 'us', 'we',
    'de', 'la', 'le', 'du', 'et', 'en', 'un', 'au', 'ou', 'el', 'al', 'di', 'da', 'il', 'si',
    'se', 'te', 'su', 'st', 'dr', 'mr', 'ms', 'pp', 'vi', 'cf', 'id', 'vs', 'ad', 'bc', 's', 'n', 'p', 'm',
  ]);
  const OCR_COMMON_ABBREV_RE =
    /^(?:Mr|Mrs|Ms|Dr|Drs|St|Rev|Hon|Gen|Col|Capt|Lt|Prof|Vol|Vols|No|Nos|Ch|Pt|Pp|P|S|Fig|Pl|Art|Sec|App|Cf|Sq|Tr|Ed|Trans|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec|vi|te|di|m|n|s|a|e|i)\.?$/i;
  const OCR_ABBYY_SHORT_NOISE_RE =
    /^(?:osr|ovf|ovr|ovt|ojrr|orr|owr|oyr|awr|cwr|twr|nwr|jrr|trr|mrr|wvr|crv|ftt|lju|ljo|loo|ujlo|ljdodd)$/i;

  function analyzeOcrPageScripts(lineTexts) {
    let latin = 0;
    let cyrillic = 0;
    let indic = 0;
    let other = 0;
    const list = Array.isArray(lineTexts) ? lineTexts : [];
    for (let i = 0; i < list.length; i++) {
      const s = String(list[i] || '');
      const lm = s.match(OCR_LATIN_LETTER_G);
      const cm = s.match(OCR_CYRILLIC_G);
      const im = s.match(OCR_INDIC_LETTER_G);
      const om = s.match(OCR_OTHER_SCRIPT_G);
      if (lm) latin += lm.length;
      if (cm) cyrillic += cm.length;
      if (im) indic += im.length;
      if (om) other += om.length;
    }
    const total = latin + cyrillic + indic + other || 1;
    return {
      latin,
      cyrillic,
      indic,
      other,
      pageIsCyrillic: cyrillic >= 30 && cyrillic / total >= 0.25,
      pageIsIndic: indic >= 15 && indic / total >= 0.06,
    };
  }

  function classifyOcrToken(tok, ctx) {
    if (!tok) return { kind: 'weak', score: 1, hardSyms: 0 };
    if (OCR_PURE_PUNCT_RE.test(tok)) {
      const hard = (tok.match(OCR_HARD_NOISE_SYM_G) || []).length;
      const star = (tok.match(/[*?\/\\]/g) || []).length;
      if (hard > 0 || star > 0) return { kind: 'sym-noise', score: 2, hardSyms: hard + star };
      return { kind: 'punct', score: 0, hardSyms: 0 };
    }
    if (OCR_PURE_NUM_RE.test(tok) || OCR_CURRENCY_PCT_RE.test(tok) || OCR_PUNCT_INDIC_NUM_RE.test(tok)) {
      return { kind: 'num', score: 0, hardSyms: 0 };
    }

    const core = tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '');
    if (!core) return { kind: 'punct', score: 0, hardSyms: 0 };

    const indicLetters = (tok.match(OCR_INDIC_LETTER_G) || []).length;
    const indicMarks = (core.match(OCR_INDIC_MARK_G) || []).length;
    const indicDigits = (tok.match(OCR_INDIC_DIGIT_G) || []).length;
    const cyrLetters = (tok.match(OCR_CYRILLIC_G) || []).length;
    const latLetters = (tok.match(OCR_LATIN_LETTER_G) || []).length;
    const otherLetters = (tok.match(OCR_OTHER_SCRIPT_G) || []).length;
    const hardSyms = (tok.match(OCR_HARD_NOISE_SYM_G) || []).length;
    if (indicLetters === 0 && indicMarks > 0 && latLetters === 0) {
      return { kind: 'garble', score: 2, hardSyms };
    }
    const digits = (core.match(/\d/g) || []).length;
    const innerJunkRe = /[()\[\]{}<>\/\\|^~_*•♦■#&$£¥©®§¶«»=+?!:;,%@™]/g;
    // Allow short scholarly bracketed insertions inside Indic words (e.g. இலை[ஞ], செல்லுப்பு[லை]யரும்).
    const indicCore = indicLetters > 0 ? core.replace(OCR_INDIC_EDITORIAL_BRACKET_G, '') : core;
    const innerJunk = (indicCore.match(innerJunkRe) || []).length;
    const indicBadShape =
      indicLetters > 0 &&
      (OCR_INDIC_LEADING_MARK_RE.test(core) ||
        OCR_INDIC_MEDIAL_INDEP_VOWEL_RE.test(indicCore) ||
        OCR_INDIC_DUP_MATRA_RE.test(indicCore) ||
        hasUnmatchedBracket(tok));

    // Protect clean Indic / Arabic / Greek / CJK words; let digit-fused or symbol-corrupted
    // wrong-script tokens (e.g. English read by Tamil Tesseract) flow into garble scoring.
    if (
      indicLetters >= 2 &&
      hardSyms === 0 &&
      cyrLetters === 0 &&
      latLetters === 0 &&
      digits === 0 &&
      indicDigits === 0 &&
      innerJunk === 0 &&
      !indicBadShape
    ) {
      return { kind: 'strong', score: 0, hardSyms: 0 };
    }
    if (
      otherLetters >= 2 &&
      hardSyms === 0 &&
      cyrLetters === 0 &&
      latLetters === 0 &&
      digits === 0 &&
      innerJunk === 0
    ) {
      return { kind: 'strong', score: 0, hardSyms: 0 };
    }
    if (ctx && ctx.pageIsCyrillic && cyrLetters >= 2 && hardSyms === 0) {
      return { kind: 'strong', score: 0, hardSyms: 0 };
    }

    // Benign page/section numbers & Roman numerals with minor OCR I/l glitches ("No-—9.", "XXll", "I27n.")
    if (/^(?:No[-—–]+\d+|I\d{1,4}n|[A-Za-z]{1,3}-\d{1,3}|[IVXLCDM]{2,}l{1,3})$/i.test(core)) {
      return { kind: 'num', score: 0, hardSyms: 0 };
    }

    let score = 0;

    if (!(ctx && ctx.pageIsCyrillic) && cyrLetters > 0) score += cyrLetters >= 2 ? 3 : 2;
    if (!(ctx && ctx.pageIsIndic) && indicDigits > 0) score += 2;
    const scriptsPresent =
      (latLetters > 0 ? 1 : 0) + (cyrLetters > 0 ? 1 : 0) + (indicLetters + indicDigits > 0 ? 1 : 0);
    if (scriptsPresent >= 2) score += 3;

    const pureLat = core.replace(/[^A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g, '');
    if (indicLetters > 0 && digits + indicDigits > 0) {
      score += digits + indicDigits >= 2 || indicLetters <= 2 ? 3 : 2;
    }
    if (digits > 0 && (indicDigits > 0 || OCR_INDIC_LEADING_MARK_RE.test(core.replace(/\d/g, '')))) {
      score += 3;
    }
    if (indicBadShape) score += 2;

    // Evaluate internal case flips before symbol reprieve so tokens like "LJff^hfiDOJ" stay flagged.
    let badCase = 0;
    if (latLetters >= 3) {
      if (/^[a-z]{1,2}['’][A-Z]{2,}$/.test(core)) badCase += 3;
      const segs = core.split(/[-'’]/);
      for (let s = 0; s < segs.length; s++) {
        const letters = segs[s].replace(/[^A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g, '');
        if (letters.length < 3) continue;
        if (/[a-z\u00E0-\u00FF][A-Z\u00C0-\u00DF]{2,}/.test(letters)) badCase += 3;
        let flips = 0;
        for (let i = 1; i < letters.length - 1; i++) {
          const curU = letters[i] !== letters[i].toLowerCase();
          const nxtU = letters[i + 1] !== letters[i + 1].toLowerCase();
          if (curU !== nxtU) flips++;
        }
        const loToHi = (letters.match(/[a-z\u00E0-\u00FF][A-Z\u00C0-\u00DF]/g) || []).length;
        if (flips >= 2 || loToHi >= 2) {
          // Single accidental uppercase letter inside a long clean lowercase word ("daSami", "TirukkalukkuQram", "TiruttopdT§vara")
          if (
            !(
              loToHi === 1 &&
              letters.length >= 5 &&
              digits === 0 &&
              hardSyms <= 1 &&
              innerJunk <= 1 &&
              (hardSyms === 0 || letters.length >= 8)
            )
          ) {
            badCase += 3;
          }
        } else if (loToHi === 1 && letters.length <= 4) {
          badCase += 2;
        }
      }
      score += badCase;
    }

    if (hardSyms >= 2) {
      score += 4;
    } else if (hardSyms === 1) {
      // Long readable IAST/transliteration word with 1 diacritic-to-symbol OCR typo ("TiruttopdT§vara", "Tiruva^ja")
      if (
        latLetters >= 6 &&
        digits === 0 &&
        badCase === 0 &&
        innerJunk <= 1 &&
        !/[<>|{}\\_@#$£¥©®■♦•]/.test(core)
      ) {
        return { kind: 'strong', score: 0, hardSyms: 0 };
      }
      score += 3;
    }

    if (innerJunk >= 2) {
      score += 4;
    } else if (innerJunk === 1) {
      if (latLetters < 5) score += 2;
      else if (/[\\|^~_*•♦■#&$£¥©®§¶«»=+?!:;@<>]/.test(core)) score += 3;
    }

    if (digits > 0 && latLetters > 0) {
      const benignNumWord = /^(?:\d{1,4}(?:st|nd|rd|th|n|a|b|c|d)|[A-Za-z]{1,3}[-—–]?\d{1,4})$/i.test(core);
      if (!benignNumWord) score += 2;
    }

    if (pureLat.length >= 3 && !OCR_ROMAN_RE.test(core) && !OCR_COMMON_ABBREV_RE.test(core)) {
      const hasStrictVowel = OCR_LATIN_VOWEL_RE.test(pureLat);
      const hasY = /[yY]/.test(pureLat);
      if (!hasStrictVowel && !hasY) {
        if (!tok.endsWith('.') || pureLat.length >= 4) score += 2;
      } else if (!hasStrictVowel && hasY && /(.)\1/.test(pureLat)) {
        score += 2;
      }
      if (/([A-Za-z])\1\1/i.test(pureLat) && !/^I{3}$/i.test(pureLat)) score += 2;
      if (pureLat.length >= 5 && pureLat === pureLat.toUpperCase() && !OCR_ROMAN_RE.test(pureLat)) {
        if (/[BCDFGHJKLMNPQRSTVWXZ]{5,}/.test(pureLat)) score += 2;
      }
    }

    if (
      /^[(\[{][A-Z]{2,3}$/.test(tok) ||
      /^[A-Z]{1,2}[)\]}]$/.test(tok) ||
      /^\[[a-z]{1,2}\]$/.test(tok)
    ) {
      score += 2;
    }

    if (score === 0 && pureLat.length <= 2 && digits === 0 && !OCR_COMMON_ABBREV_RE.test(core)) {
      // Dotted initials and degree abbreviations (e.g. "M.", "D.", "Dd.", "St.") are clean
      if (/^[A-Z\u00C0-\u00DF][a-z\u00E0-\u00FF]?\.$/.test(tok)) {
        return { kind: 'clean', score: 0, hardSyms: 0 };
      }
      const low = pureLat.toLowerCase();
      if (pureLat.length === 2 && /[a-z][A-Z]/.test(pureLat)) {
        return { kind: 'garble', score: 2, hardSyms };
      }
      if (!OCR_COMMON_SHORT_WORDS.has(low) && !OCR_ROMAN_RE.test(core)) {
        return { kind: 'weak', score: 1, hardSyms };
      }
    }

    if (score >= 2) return { kind: 'garble', score, hardSyms };
    if (score === 1) return { kind: 'weak', score: 1, hardSyms };
    if (OCR_ABBYY_SHORT_NOISE_RE.test(pureLat)) return { kind: 'weak', score: 1, hardSyms: 0 };

    const isStrongWord = pureLat.length >= 3 && OCR_LATIN_VOWEL_Y_RE.test(pureLat);
    return { kind: isStrongWord ? 'strong' : 'clean', score: 0, hardSyms: 0 };
  }

  /**
   * Filters garbled auto-OCR noise from a single line, either dropping a wholly
   * unreadable line or trimming garbled non-Latin-as-ASCII tails/heads on
   * bilingual dictionary lines.
   *
   * Examples:
   *   cleanGarbledOcrLine('Sieve , if £?|jj CK> £$£>L_» *')           -> { keep: true, text: 'Sieve', trimmed: true }
   *   cleanGarbledOcrLine('To Sift, if oo.oS uj LjQ- ft $ .40 Qj $')  -> { keep: true, text: 'To Sift', trimmed: true }
   *   cleanGarbledOcrLine('<w/, .^/rFrajeg^^^^croGs^j ovf ojrr')      -> { keep: false, text: '', trimmed: false }
   *   cleanGarbledOcrLine('Tiruvalla or Tiruvallavā, vi., 31, 165.')  -> { keep: true, text: 'Tiruvalla or Tiruvallavā, vi., 31, 165.', trimmed: false }
   */
  function cleanGarbledOcrLine(rawLine, ctx) {
    const trimmedRaw = String(rawLine || '').trim();
    const tokens = trimmedRaw.split(/\s+/).filter(Boolean);
    if (!tokens.length) return { keep: false, text: '', trimmed: false };

    const info = tokens.map((t) => ({ tok: t, ...classifyOcrToken(t, ctx) }));
    const n = info.length;
    const isGarble = (x) => x.kind === 'garble' || x.kind === 'sym-noise';

    let garbleCount = 0;
    let strongCount = 0;
    let weakCount = 0;
    let numCount = 0;
    let nonPunctCount = 0;
    let firstGarble = null;
    for (let i = 0; i < n; i++) {
      if (isGarble(info[i])) {
        garbleCount++;
        if (!firstGarble) firstGarble = info[i];
      }
      if (info[i].kind === 'strong') strongCount++;
      if (info[i].kind === 'weak') weakCount++;
      if (info[i].kind === 'num') numCount++;
      if (info[i].kind !== 'punct') nonPunctCount++;
    }
    if (!nonPunctCount) nonPunctCount = 1;

    // Drop Indic-only lines heavily shattered into single-letter fragments (typical of
    // print-trained OCR run on palm leaves or speckles, e.g. "ന യി പിവി എ; നു").
    const lineIndic = (trimmedRaw.match(OCR_INDIC_LETTER_G) || []).length;
    const lineLat = (trimmedRaw.match(OCR_LATIN_LETTER_G) || []).length;
    if (lineIndic >= 3 && lineLat === 0 && nonPunctCount >= 4) {
      let indicToks = 0;
      let singleToks = 0;
      let hasLongClean = false;
      for (let i = 0; i < n; i++) {
        const t = info[i].tok;
        const il = (t.match(OCR_INDIC_LETTER_G) || []).length;
        const im = (t.match(OCR_INDIC_MARK_G) || []).length;
        if (il === 0 && im === 0) continue;
        indicToks++;
        if (il <= 1) singleToks++;
        if (info[i].kind === 'strong' && il >= 4) hasLongClean = true;
      }
      if (indicToks >= 4) {
        const avgIndic = lineIndic / indicToks;
        const singleFrac = singleToks / indicToks;
        const severeFrag = singleFrac >= 0.7 && indicToks >= 5;
        const frag = singleFrac >= 0.55 && avgIndic < 1.9;
        const noisyFrag = garbleCount >= 1 && singleFrac >= 0.45 && avgIndic < 2.2;
        if (severeFrag || noisyFrag || (frag && !hasLongClean)) {
          return { keep: false, text: '', trimmed: false };
        }
      }
    }

    // Fast path: 0 garbled tokens
    if (garbleCount === 0) {
      if (strongCount === 0) {
        const onlyPageRef = info.every(
          (x) =>
            x.kind === 'num' ||
            x.kind === 'punct' ||
            /^(?:n|p|pp|ch|no|vol|ii|iii|iv|v|vi|vii|viii|ix|x)\.?$/i.test(
              x.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '')
            )
        );
        if (onlyPageRef && numCount >= 1) return { keep: true, text: trimmedRaw, trimmed: false };
        if (weakCount >= 1) return { keep: false, text: '', trimmed: false };
        const hasMultiLetterWord = info.some(
          (x) => (x.tok.match(OCR_LATIN_LETTER_G) || []).length >= 2
        );
        if (!hasMultiLetterWord && n >= 2) return { keep: false, text: '', trimmed: false };
      }
      return { keep: true, text: trimmedRaw, trimmed: false };
    }

    // Indic-only lines: drop wrong-script digit/garble soup (classic signature of an Indic
    // Tesseract model reading Latin prose), while keeping clean numeric tables (garbleCount === 0)
    // and genuine inscription/prose lines intact despite 1 or 2 minor OCR digit slips.
    if (garbleCount >= 1) {
      const lineIndic = (trimmedRaw.match(OCR_INDIC_LETTER_G) || []).length;
      const lineLat = (trimmedRaw.match(OCR_LATIN_LETTER_G) || []).length;
      if (lineIndic >= 2 && lineLat === 0) {
        const startIdx =
          info[0].kind === 'num' || /^\d{1,3}[)\].:,]+$/.test(info[0].tok) ? 1 : 0;
        let bodyDigits = 0;
        let bodyIndic = 0;
        for (let i = startIdx; i < n; i++) {
          const t = info[i].tok;
          bodyIndic += (t.match(OCR_INDIC_LETTER_G) || []).length;
          bodyDigits += (t.match(/\d/g) || []).length + (t.match(OCR_INDIC_DIGIT_G) || []).length;
        }
        const digitRatio = bodyDigits / Math.max(1, bodyIndic + bodyDigits);
        if ((bodyDigits >= 3 && digitRatio >= 0.2) || garbleCount / nonPunctCount >= 0.3) {
          return { keep: false, text: '', trimmed: false };
        }
        if (strongCount >= 4 && garbleCount <= 2 && digitRatio < 0.12 && garbleCount / nonPunctCount <= 0.25) {
          return { keep: true, text: trimmedRaw, trimmed: false };
        }
      }
    }

    // Protective fast paths for clean index number lists and clean prose with 1 minor OCR typo
    if (
      numCount >= 3 &&
      garbleCount <= 1 &&
      weakCount <= 1 &&
      firstGarble &&
      firstGarble.kind !== 'sym-noise'
    ) {
      return { keep: true, text: trimmedRaw, trimmed: false };
    }
    if (strongCount >= 4 && garbleCount / nonPunctCount <= 0.22 && weakCount <= 2) {
      let s = 0;
      let e = n;
      while (s < e && info[s].kind === 'sym-noise') s++;
      while (e > s && info[e - 1].kind === 'sym-noise') e--;
      const out = info
        .slice(s, e)
        .map((x) => x.tok)
        .join(' ')
        .trim();
      return { keep: true, text: out, trimmed: s > 0 || e < n };
    }
    // Single isolated Cyrillic-for-Latin typo in short clean prose (e.g. "be removed бо.”")
    if (
      garbleCount === 1 &&
      strongCount >= 1 &&
      weakCount === 0 &&
      firstGarble &&
      firstGarble.kind !== 'sym-noise' &&
      firstGarble.hardSyms === 0 &&
      firstGarble.score <= 3
    ) {
      return { keep: true, text: trimmedRaw, trimmed: false };
    }

    // Build garble mask and bridge tiny gaps between garbled tokens
    const badMask = info.map(isGarble);
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 1; i < n - 1; i++) {
        if (!badMask[i] && badMask[i - 1] && badMask[i + 1]) {
          const coreLen = info[i].tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
          if (info[i].kind !== 'strong' || coreLen <= 3) {
            badMask[i] = true;
          }
        }
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < n; i++) {
        if (badMask[i]) continue;
        const prevBad = i > 0 && badMask[i - 1];
        const nextBad = i + 1 < n && badMask[i + 1];
        if (!prevBad && !nextBad) continue;
        const k = info[i].kind;
        const coreLen = info[i].tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
        if (k === 'weak' || k === 'punct') {
          badMask[i] = true;
        } else if ((k === 'num' || (k === 'clean' && coreLen <= 1)) && prevBad && numCount < 3) {
          badMask[i] = true;
        }
      }
    }

    let end = n;
    while (end > 0 && badMask[end - 1]) end--;
    const tailTrimmed = end < n;
    let tailGarbleCount = 0;
    let tailHasRealGarble = false;
    for (let i = end; i < n; i++) {
      if (isGarble(info[i])) tailGarbleCount++;
      if (info[i].kind === 'garble') tailHasRealGarble = true;
    }
    // Absorb a stray 1-2 char token or noise number right after a dictionary headword delimiter
    // (e.g. "Sieve , if £?|jj...", "To Sift, if oo.oS...", "Sign , 145 SM_...", "Sigh,. 0 ^")
    // without eating index page numbers like "no, 114. '■".
    if (tailTrimmed && tailGarbleCount >= 1 && end >= 2) {
      const prev = info[end - 1];
      const beforePrev = info[end - 2];
      const prevCoreLen = prev.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
      const afterDelim =
        beforePrev.tok.endsWith(',') ||
        beforePrev.tok.endsWith(';') ||
        beforePrev.tok.endsWith(',.') ||
        beforePrev.kind === 'punct';
      const isStrayZero = prev.kind === 'num' && prev.tok === '0';
      if (
        afterDelim &&
        ((prev.kind === 'num' && numCount <= 2 && (tailHasRealGarble || isStrayZero)) ||
          (tailGarbleCount >= 2 && prev.kind === 'clean' && prevCoreLen <= 2))
      ) {
        end--;
        while (end > 0 && info[end - 1].kind === 'punct') end--;
      }
    }

    let start = 0;
    while (start < end && badMask[start]) start++;
    const headTrimmed = start > 0;

    let kept = info.slice(start, end);
    let internalBadCount = 0;
    for (let i = start; i < end; i++) {
      if (badMask[i]) internalBadCount++;
    }
    let carvedIsland = false;
    if (internalBadCount >= 2) {
      let bestSpan = [];
      let bestScore = -1;
      let cur = [];
      let curStart = start;
      let bestStart = start;
      const flush = () => {
        const st = cur.filter((x) => x.kind === 'strong').length;
        const normChars = cur
          .filter((x) => x.kind === 'strong')
          .reduce(
            (sum, x) =>
              sum +
              x.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length *
                (x.tok === x.tok.toUpperCase() ? 0.5 : 1),
            0
          );
        const spanScore = st * 10 + normChars;
        if (st >= 1 && spanScore > bestScore) {
          bestScore = spanScore;
          bestSpan = cur;
          bestStart = curStart;
        }
        cur = [];
      };
      for (let i = start; i < end; i++) {
        if (badMask[i]) {
          flush();
          curStart = i + 1;
        } else {
          if (!cur.length) curStart = i;
          cur.push(info[i]);
        }
      }
      flush();
      if (bestSpan.length) {
        kept = bestSpan;
        carvedIsland = bestStart > 0;
      } else {
        return { keep: false, text: '', trimmed: false };
      }
    }

    if (!kept.length) return { keep: false, text: '', trimmed: false };

    const keptStrong = kept.filter((x) => x.kind === 'strong').length;
    const keptGarble = kept.filter(isGarble).length;
    const keptWeak = kept.filter((x) => x.kind === 'weak').length;
    const keptNums = kept.filter((x) => x.kind === 'num').length;
    const keptNonPunct = kept.filter((x) => x.kind !== 'punct').length || 1;

    // Preserve clean index number lists ("45, 46, 50, 52." / "no, 114.") after trimming trailing bullets
    if (keptNums >= 1 && keptGarble === 0 && keptWeak === 0 && keptNonPunct >= 2) {
      const onlyCleanAndNums = kept.every(
        (x) => x.kind === 'num' || x.kind === 'clean' || x.kind === 'strong' || x.kind === 'punct'
      );
      if (onlyCleanAndNums && (keptNums >= 2 || garbleCount === 1)) {
        const outText = kept
          .map((x) => x.tok)
          .join(' ')
          .replace(/[\s•■♦^]+$/, '')
          .trim();
        return { keep: Boolean(outText), text: outText, trimmed: outText !== trimmedRaw };
      }
    }

    if (keptGarble > 0 && (keptGarble + keptWeak) / keptNonPunct >= 0.35) {
      return { keep: false, text: '', trimmed: false };
    }
    if (keptStrong === 0) {
      return { keep: false, text: '', trimmed: false };
    }

    const keptWords = kept.filter((x) => x.kind !== 'punct');
    const keptTotalLetters = keptWords.reduce(
      (sum, x) =>
        sum +
        (x.tok.match(OCR_LATIN_LETTER_G) || []).length +
        (x.tok.match(OCR_INDIC_LETTER_G) || []).length +
        (x.tok.match(OCR_OTHER_SCRIPT_G) || []).length,
      0
    );
    // Drop tiny isolated islands carved from the middle of dense garble (e.g., "ber", "see Har", "AOS")
    if (carvedIsland && garbleCount >= 3 && keptWords.length <= 2 && keptTotalLetters <= 7) {
      return { keep: false, text: '', trimmed: false };
    }
    // Drop a lone <=4-letter non-headword fragment ahead of dense garble ("Err pi- я", "ummy ga -४०१...")
    if (garbleCount >= 2 && keptWords.length === 1 && keptTotalLetters <= 4) {
      const origEndTok = end > 0 ? info[end - 1].tok : '';
      const hasHeadwordDelim =
        origEndTok.endsWith(',') ||
        origEndTok.endsWith(';') ||
        origEndTok.endsWith(',.') ||
        (end < n && info[end].kind === 'punct');
      if (!hasHeadwordDelim) return { keep: false, text: '', trimmed: false };
    }

    const nonFuncShort = keptWords.filter((x) => {
      const c = x.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '');
      return c.length <= 2 && !OCR_COMMON_SHORT_WORDS.has(c.toLowerCase());
    }).length;
    const anyShort = keptWords.filter(
      (x) => x.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length <= 2
    ).length;
    const avgWordLen =
      keptWords.reduce((sum, x) => sum + x.tok.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length, 0) /
      (keptWords.length || 1);
    const allKeptClean = keptGarble === 0 && keptWeak === 0;
    const isCleanPhrase =
      allKeptClean &&
      nonFuncShort === 0 &&
      keptStrong >= 1 &&
      (keptWords.length <= 6 || avgWordLen >= 3.2);

    if (garbleCount >= 2 && !isCleanPhrase) {
      if (anyShort / (keptWords.length || 1) >= 0.4 || avgWordLen < 3.4 || (keptWeak >= 2 && keptStrong <= 3)) {
        return { keep: false, text: '', trimmed: false };
      }
    }
    if (garbleCount >= 2 && keptWords.length <= 2 && headTrimmed && tailTrimmed) {
      if (keptTotalLetters < 8 || keptStrong < 2) {
        const looksHeadword = /^[A-Z][a-z]{3,}/.test(keptWords[0].tok);
        if (!looksHeadword) return { keep: false, text: '', trimmed: false };
      }
    }

    let outText = kept.map((x) => x.tok).join(' ');
    if (tailTrimmed || internalBadCount >= 2) {
      outText = outText.replace(/[\s,;:\-–—>»|*^•■♦'‘’`]+$/, '').trim();
    }
    if (headTrimmed || internalBadCount >= 2) {
      outText = outText.replace(/^[\s,;:\-–—<«|*^•■♦!'‘’`]+/, '').trim();
    }
    outText = outText.replace(/,\.$/, '.').trim();
    if (!outText) return { keep: false, text: '', trimmed: false };

    return { keep: true, text: outText, trimmed: outText !== trimmedRaw };
  }

  /**
   * Returns a cleaned shallow copy of a normalized OCR page with unreadable
   * garbled auto-OCR lines hidden and garbled non-Latin-as-ASCII tails trimmed.
   * Preserves original line `id` and `bbox` on all surviving lines so scan-to-OCR
   * alignment and Find highlighting remain intact.
   */
  function cleanGarbledOcrPage(page) {
    if (!page || !Array.isArray(page.regions) || !Array.isArray(page.lines)) {
      return { page, hiddenLines: 0, trimmedLines: 0, totalRawLines: 0 };
    }
    const ctx = analyzeOcrPageScripts(page.lines.map((l) => l.text));
    const regions = [];
    const lines = [];
    const sourceCounts = {};
    let uncertainCount = 0;
    let hiddenLines = 0;
    let trimmedLines = 0;

    for (let r = 0; r < page.regions.length; r++) {
      const reg = page.regions[r];
      const regLines = [];
      for (let i = 0; i < (reg.lines || []).length; i++) {
        const ln = reg.lines[i];
        const res = cleanGarbledOcrLine(ln.text, ctx);
        if (!res.keep) {
          hiddenLines++;
          continue;
        }
        if (res.trimmed) trimmedLines++;
        const nextLn = res.trimmed ? { ...ln, text: res.text, cleaned: true } : ln;
        regLines.push(nextLn);
        lines.push(nextLn);
        const srcKey = nextLn.src || 'ocr';
        sourceCounts[srcKey] = (sourceCounts[srcKey] || 0) + 1;
        if (nextLn.uncertain) uncertainCount++;
      }
      if (regLines.length) {
        regions.push({ ...reg, lines: regLines });
      }
    }

    const rawNonNumLines = page.lines.filter(
      (ln) => !OCR_PURE_NUM_RE.test(String(ln.text || '').trim())
    ).length;
    const keptNonNumLines = lines.filter(
      (ln) => !OCR_PURE_NUM_RE.test(String(ln.text || '').trim())
    ).length;
    const maxKeptWordLetters = lines.reduce((mx, ln) => {
      const toks = String(ln.text || '').trim().split(/\s+/);
      for (let i = 0; i < toks.length; i++) {
        const cnt =
          (toks[i].match(OCR_LATIN_LETTER_G) || []).length +
          (toks[i].match(OCR_INDIC_LETTER_G) || []).length +
          (toks[i].match(OCR_OTHER_SCRIPT_G) || []).length;
        if (cnt > mx) mx = cnt;
      }
      return mx;
    }, 0);
    if (
      (rawNonNumLines >= 8 && keptNonNumLines <= 1 && hiddenLines / rawNonNumLines >= 0.85) ||
      (rawNonNumLines >= 3 &&
        keptNonNumLines <= 1 &&
        (hiddenLines + trimmedLines) / rawNonNumLines >= 0.75 &&
        maxKeptWordLetters <= 3)
    ) {
      hiddenLines += lines.length;
      regions.length = 0;
      lines.length = 0;
      for (const k of Object.keys(sourceCounts)) delete sourceCounts[k];
      uncertainCount = 0;
    }

    const cleanedPage = {
      width: page.width,
      height: page.height,
      regions,
      lines,
      sourceCounts,
      uncertainCount,
      unplaced: page.unplaced || 0,
    };
    return {
      page: cleanedPage,
      hiddenLines,
      trimmedLines,
      totalRawLines: page.lines.length,
    };
  }

  function escapeSnippetHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Cleans garbled auto-OCR symbol/script-salad noise from a single-line HTML
   * search snippet (e.g. Pagefind excerpt or IA `inside.php` snippet) while
   * preserving `<mark>...</mark>` highlights and escaping all non-mark HTML.
   *
   * Examples:
   *   cleanGarbledOcrSnippet(':mk W I Siclcral, &lt;jo%a*.(2*$£ Siege, <mark>royal</mark> liege,\' (TT S : Ttf d’JTLO . Sieve , if £?|jj CK&gt; £$£&gt;L_» *')
   *     -> 'Siclcral · Siege, <mark>royal</mark> liege · Sieve'
   *   cleanGarbledOcrSnippet('&gt;. ig - | s- = BY FRANCIS BUCHANAN, M. Dd. = FELLOW OF THE <mark>ROYAL</mark> SOCIETY')
   *     -> 'BY FRANCIS BUCHANAN, M. Dd. FELLOW OF THE <mark>ROYAL</mark> SOCIETY'
   */
  function cleanGarbledOcrSnippet(rawHtml) {
    const src = String(rawHtml || '').trim();
    if (!src) return '';

    // 1. Parse sanitized `<mark>...</mark>` runs and decode HTML entities so
    //    `&lt;`, `&gt;`, `&amp;` are scored accurately as their real characters.
    const runs = [];
    const markRe = /<mark\b[^>]*>([\s\S]*?)<\/mark>/gi;
    let lastIdx = 0;
    let m;
    const stripTagsDecode = (s) => decodeXmlEntities(String(s || '').replace(/<[^>]+>/g, ' '));
    while ((m = markRe.exec(src)) !== null) {
      if (m.index > lastIdx) {
        runs.push({ text: stripTagsDecode(src.slice(lastIdx, m.index)), marked: false });
      }
      runs.push({ text: stripTagsDecode(m[1]), marked: true });
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < src.length) {
      runs.push({ text: stripTagsDecode(src.slice(lastIdx)), marked: false });
    }

    // 2. Split runs into whitespace-separated tokens while keeping inline
    //    punctuation glued to `<mark>` spans (e.g. `<mark>Fort-Royal</mark>,`).
    const tokens = [];
    let curParts = [];
    const flushToken = () => {
      if (!curParts.length) return;
      let plain = '';
      let hasMark = false;
      for (let i = 0; i < curParts.length; i++) {
        plain += curParts[i].text;
        if (curParts[i].marked) hasMark = true;
      }
      if (plain) tokens.push({ plain, hasMark, parts: curParts });
      curParts = [];
    };
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const pieces = run.text.split(/(\s+)/);
      for (let p = 0; p < pieces.length; p++) {
        const piece = pieces[p];
        if (!piece) continue;
        if (/^\s+$/.test(piece)) {
          flushToken();
        } else {
          curParts.push({ text: piece, marked: run.marked });
        }
      }
    }
    flushToken();

    if (!tokens.length) return '';

    const ctx = analyzeOcrPageScripts([tokens.map((t) => t.plain).join(' ')]);
    const info = tokens.map((t) => {
      if (t.hasMark) {
        return { ...t, kind: 'strong', score: 0, hardSyms: 0 };
      }
      return { ...t, ...classifyOcrToken(t.plain, ctx) };
    });

    const n = info.length;
    const isGarble = (x) => !x.hasMark && (x.kind === 'garble' || x.kind === 'sym-noise');

    // 3. Build badMask over garbled tokens, absorb adjacent weak/punct tokens,
    //    and bridge tiny non-strong/<=3-char islands caught inside garbled runs.
    const badMask = info.map(isGarble);
    // Standalone '=' (outside equations with numbers) is classic ABBYY rule/ornament noise
    for (let i = 0; i < n; i++) {
      if (!info[i].hasMark && info[i].plain === '=') {
        const prevNum = i > 0 && info[i - 1].kind === 'num';
        const nextNum = i + 1 < n && info[i + 1].kind === 'num';
        if (!prevNum && !nextNum) {
          info[i].kind = 'sym-noise';
          info[i].score = 2;
          badMask[i] = true;
        }
      }
    }
    for (let round = 0; round < 3; round++) {
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 1; i < n - 1; i++) {
          if (info[i].hasMark || badMask[i]) continue;
          if (badMask[i - 1] && badMask[i + 1]) {
            const coreLen = info[i].plain.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
            if (info[i].kind !== 'strong' || coreLen <= 3) {
              badMask[i] = true;
            }
          }
        }
      }
      for (let i = 0; i < n; i++) {
        if (info[i].hasMark || badMask[i]) continue;
        const prevBad = i > 0 && badMask[i - 1];
        const nextBad = i + 1 < n && badMask[i + 1];
        if (!prevBad && !nextBad) continue;
        const k = info[i].kind;
        const coreLen = info[i].plain.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
        if (k === 'weak' || k === 'punct') {
          badMask[i] = true;
        } else if ((k === 'num' || (k === 'clean' && coreLen <= 1)) && prevBad) {
          badMask[i] = true;
        }
      }
    }

    // 4. Absorb a single 1-2 char clean bridge word (e.g. "if" in "Sieve , if £?|jj CK>")
    //    right after a delimiter ahead of a multi-garble span, and trim leading weak debris
    //    (e.g. ":mk W I" before "Siclcral,").
    for (let i = 1; i < n - 1; i++) {
      if (info[i].hasMark || badMask[i] || !badMask[i + 1]) continue;
      const coreLen = info[i].plain.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
      const prevTok = info[i - 1];
      const afterDelim =
        prevTok.plain.endsWith(',') ||
        prevTok.plain.endsWith(';') ||
        prevTok.plain.endsWith(',.') ||
        prevTok.kind === 'punct';
      if (afterDelim && (info[i].kind === 'clean' || info[i].kind === 'num') && coreLen <= 2) {
        let gCount = 0;
        for (let k = i + 1; k < n && badMask[k]; k++) {
          if (isGarble(info[k])) gCount++;
        }
        if (gCount >= 2) {
          badMask[i] = true;
          if (prevTok.kind === 'punct' && !prevTok.hasMark) badMask[i - 1] = true;
        }
      }
    }

    // Leading weak-only margin/fragment debris before the first real word (":mk W I")
    let leadEnd = 0;
    let leadHasWeak = false;
    while (leadEnd < n && !info[leadEnd].hasMark && info[leadEnd].kind !== 'strong') {
      const k = info[leadEnd].kind;
      const coreLen = info[leadEnd].plain.replace(OCR_NORMAL_EDGE_PUNCT_RE, '').length;
      if (k === 'weak' || k === 'garble' || k === 'sym-noise') leadHasWeak = true;
      else if (k === 'clean' && coreLen > 1) break;
      else if (k === 'num') break;
      leadEnd++;
    }
    if (leadHasWeak && leadEnd > 0 && leadEnd < n) {
      for (let i = 0; i < leadEnd; i++) badMask[i] = true;
    }

    // 5. Inspect every contiguous badMask span: keep lone minor internal prose typos
    //    (e.g. "re~" in "from his hearers re~ muneration"), strip real garble runs
    //    and stray symbol debris (`=`, `|`, `■`, `^`).
    const spanKind = new Array(n).fill(0); // 0=keep, 1=drop-space (lone sym), 2=drop-sep (garbled block)
    let idx = 0;
    while (idx < n) {
      if (!badMask[idx]) {
        idx++;
        continue;
      }
      const s = idx;
      while (idx < n && badMask[idx]) idx++;
      const e = idx;
      const isEdge = s === 0 || e === n;
      let garbleToks = 0;
      let symToks = 0;
      let maxScore = 0;
      for (let k = s; k < e; k++) {
        if (info[k].kind === 'garble') garbleToks++;
        if (info[k].kind === 'sym-noise') symToks++;
        if (info[k].score > maxScore) maxScore = info[k].score;
      }
      // Protect lone minor internal prose OCR typo like "re~" / "re¬" (hyphenation mark) or "Зов"
      const isLineBreakTilde = e - s === 1 && /^[A-Za-z\u00C0-\u024F]{2,}[~¬]$/.test(info[s].plain);
      if (
        !isEdge &&
        e - s === 1 &&
        ((garbleToks === 1 && symToks === 0 && maxScore <= 3) || isLineBreakTilde)
      ) {
        continue;
      }
      const mode = !isEdge && e - s === 1 && symToks === 1 && garbleToks === 0 ? 1 : 2;
      for (let k = s; k < e; k++) spanKind[k] = mode;
    }

    // 6. Reassemble kept segments with clean punctuation & ` · ` dividers where
    //    internal garbled spans were removed.
    const renderTokHtml = (tok, trimLeadPunct, trimTrailPunct) => {
      const parts = tok.parts.map((p) => ({ ...p }));
      if (trimLeadPunct) {
        while (parts.length && !parts[0].marked) {
          parts[0].text = parts[0].text.replace(/^[\s,;:\-–—<«|*^•■♦'‘’`]+/, '');
          if (parts[0].text) break;
          parts.shift();
        }
      }
      if (trimTrailPunct) {
        while (parts.length && !parts[parts.length - 1].marked) {
          const last = parts[parts.length - 1];
          last.text = last.text.replace(/[\s,;:\-–—>»|*^•■♦'‘’`]+$/, '');
          if (last.text) break;
          parts.pop();
        }
      }
      let html = '';
      for (let i = 0; i < parts.length; i++) {
        const esc = escapeSnippetHtml(parts[i].text);
        if (!esc) continue;
        html += parts[i].marked ? `<mark>${esc}</mark>` : esc;
      }
      return html;
    };

    const chunks = [];
    let i = 0;
    while (i < n) {
      if (spanKind[i] !== 0) {
        let maxDropMode = 0;
        while (i < n && spanKind[i] !== 0) {
          if (spanKind[i] > maxDropMode) maxDropMode = spanKind[i];
          i++;
        }
        if (chunks.length > 0 && i < n) {
          chunks.push({ sep: maxDropMode === 2 ? ' · ' : ' ' });
        }
        continue;
      }
      const segStart = i;
      while (i < n && spanKind[i] === 0) i++;
      const segEnd = i;
      const hadDropBefore = segStart > 0 && spanKind[segStart - 1] === 2;
      const hadDropAfter = segEnd < n && spanKind[segEnd] === 2;
      const rendered = [];
      for (let k = segStart; k < segEnd; k++) {
        const html = renderTokHtml(
          info[k],
          hadDropBefore && k === segStart,
          hadDropAfter && k === segEnd - 1
        );
        if (html) rendered.push(html);
      }
      if (rendered.length) {
        chunks.push({ html: rendered.join(' ') });
      }
    }

    // Collapse any adjacent or trailing separators cleanly
    let out = '';
    let pendingSep = '';
    for (let c = 0; c < chunks.length; c++) {
      if (chunks[c].sep) {
        if (out) pendingSep = pendingSep === ' · ' ? ' · ' : chunks[c].sep;
      } else if (chunks[c].html) {
        out += (out ? pendingSep || ' ' : '') + chunks[c].html;
        pendingSep = '';
      }
    }

    return out.trim() || src;
  }

  return {
    indexOcrBookPages,
    normalizeOcrPage,
    findOcrLineAt,
    estimateOcrTypography,
    computePinchWheelZoom,
    analyzeOcrPageScripts,
    cleanGarbledOcrLine,
    cleanGarbledOcrPage,
    cleanGarbledOcrSnippet,
    describeUnicodeChars,
    computePrefetchPlan,
    parseOcrTeiPages,
    buildOcrSearchPagesFromJson,
    searchOcrBookPages,
    findOcrLineMatchRanges,
    MEDIA_TYPE_LABELS,
    LANGUAGE_LABELS,
    SCRIPT_LABELS,
    detectTitleScriptKey,
    detectItemScriptKeys,
    OCR_BUCKET_DEFS,
    OCR_BUCKET_LABELS,
    classifyItemOcrBuckets,
    matchesOcrFilter,
    OCR_SOURCE_DEFS,
    OCR_SOURCE_LABELS,
    OCR_ENGINE_LABELS,
    classifyCopyOcrSources,
    classifyItemOcrSources,
    matchesOcrSourceFilter,
    hasCuratedOcr,
    isOcrSuppressedForItem,
    hasUsableOcr,
    OCR_CHAR_SPECS,
    SEQ_SCRIPTS,
    parseSeqExpression,
    isSeqPreservedByIndex,
    isExactSeqQuery,
    formatUnicodeSequenceText,
    getSeqAutocompleteContext,
    getSeqSuggestions,
    parseUnicodeEscapeToken,
    matchOcrCharSpec,
    resolveRawSearchNeedle,
    formatInvisibleCharLabel,
    formatKeywordChipLabel,
    SCAN_QUALITY_DEFS,
    SCAN_QUALITY_LABELS,
    SCAN_QUALITY_SHORT,
    getItemScanQuality,
    getScanQualityRank,
    matchesScanQualityFilter,
    PAGE_BUCKET_DEFS,
    PAGE_BUCKET_LABELS,
    getItemPageBucket,
    matchesPageBucketFilter,
    describeRetrievalError,
    summarizeUnicodeScripts,
    normalizeSearchText,
    phoneticKey,
    phoneticLoose,
    buildPhoneticProfile,
    matchesPhoneticQuery,
    splitForHighlight,
    extractSeriesInfo,
    extractEditionPartNum,
    linkEditionCopies,
    coalesceEditionCopies,
    setDegradedSources,
    isDegradedSource,
    stripLeadingYearPrefix,
    groupSimilarItems,
    emptyFilter,
    parseWithGrammar,
    computeSearchRelevance,
    removeKeywordFromQuery,
    serializeAnnotations,
    parseAnnotations,
    serializeViewportParam,
    parseViewportParam,
    encodeDocPermalink,
    decodeDocPermalink,
  };
});
