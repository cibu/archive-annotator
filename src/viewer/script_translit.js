/**
 * Deterministic client-side Indic script transliteration for Archive Annotator's OCR pane.
 *
 * Converts Tamil, Devanagari, Malayalam, Kannada, and Telugu Unicode text into:
 *   - `ml`: Everyday Malayalam script (maps Tamil ந and ன to ന, converts contextual
 *     dead consonants to atomic chillus ൺ/ൻ/ർ/ൽ/ൾ, and maps word-final മ് to ം).
 *   - `iso`: ISO 15919 scholarly romanization with diacritics.
 *
 * Purely rule-based (no ML/AI output), preserving Latin text, markup, and whitespace.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveScriptTranslit = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const ANY_INDIC_RE = /[\u0904-\u0939\u0958-\u0961\u0B85-\u0BB9\u0C05-\u0C39\u0C85-\u0CB9\u0D05-\u0D3A\u0D7A-\u0D7F]/;
  const NON_ML_INDIC_RE = /[\u0904-\u0939\u0958-\u0961\u0B85-\u0BB9\u0C05-\u0C39\u0C85-\u0CB9]/;

  // Canonical offset tables anchored on each Brahmic block's base codepoint.
  // Offsets share Unicode's ISCII-aligned layout across Devanagari, Tamil, Telugu, Kannada, and Malayalam.
  const BLOCKS = [
    { id: 'deva', start: 0x0900, end: 0x097f, base: 0x0900, virama: 0x094d, digits: 0x0966 },
    { id: 'taml', start: 0x0b80, end: 0x0bff, base: 0x0b80, virama: 0x0bcd, digits: 0x0be6 },
    { id: 'telu', start: 0x0c00, end: 0x0c7f, base: 0x0c00, virama: 0x0c4d, digits: 0x0c66 },
    { id: 'knda', start: 0x0c80, end: 0x0cff, base: 0x0c80, virama: 0x0ccd, digits: 0x0ce6 },
    { id: 'mlym', start: 0x0d00, end: 0x0d7f, base: 0x0d00, virama: 0x0d4d, digits: 0x0d66 },
  ];

  // ISCII offset -> ISO 15919 string
  const OFF_VOWEL_ISO = {
    0x05: 'a', 0x06: 'ā', 0x07: 'i', 0x08: 'ī', 0x09: 'u', 0x0a: 'ū',
    0x0b: 'r̥', 0x0c: 'l̥', 0x0e: 'e', 0x0f: 'ē', 0x10: 'ai',
    0x12: 'o', 0x13: 'ō', 0x14: 'au', 0x60: 'r̥̄', 0x61: 'l̥̄',
  };
  const OFF_MATRA_ISO = {
    0x3e: 'ā', 0x3f: 'i', 0x40: 'ī', 0x41: 'u', 0x42: 'ū',
    0x43: 'r̥', 0x44: 'r̥̄', 0x46: 'e', 0x47: 'ē', 0x48: 'ai',
    0x4a: 'o', 0x4b: 'ō', 0x4c: 'au', 0x57: 'au', 0x62: 'l̥', 0x63: 'l̥̄',
  };
  const OFF_CONS_ISO = {
    0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ṅ',
    0x1a: 'c', 0x1b: 'ch', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'ñ',
    0x1f: 'ṭ', 0x20: 'ṭh', 0x21: 'ḍ', 0x22: 'ḍh', 0x23: 'ṇ',
    0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n',
    0x29: 'ṉ', 0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh',
    0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'ṟ', 0x32: 'l',
    0x33: 'ḷ', 0x34: 'ḻ', 0x35: 'v', 0x36: 'ś', 0x37: 'ṣ',
    0x38: 's', 0x39: 'h',
  };
  const OFF_SIGN_ISO = {
    0x01: 'm̐', 0x02: 'ṁ', 0x03: 'ḥ', 0x3d: "'",
  };
  const ML_CHILLU_ISO = {
    0x0d7a: 'ṇ', 0x0d7b: 'n', 0x0d7c: 'r', 0x0d7d: 'l', 0x0d7e: 'ḷ', 0x0d7f: 'k',
  };
  const DEVA_NUQTA_ISO = {
    0x0915: 'q', 0x0916: 'k͟h', 0x0917: 'ġ', 0x091c: 'z',
    0x0921: 'ṛ', 0x0922: 'ṛh', 0x092b: 'f', 0x092f: 'ẏ',
  };
  const DEVA_PRECOMP_NUQTA_ISO = {
    0x0958: 'q', 0x0959: 'k͟h', 0x095a: 'ġ', 0x095b: 'z',
    0x095c: 'ṛ', 0x095d: 'ṛh', 0x095e: 'f', 0x095f: 'ẏ',
  };
  const DEVA_PRECOMP_NUQTA_ML = {
    0x0958: 'ക', 0x0959: 'ഖ', 0x095a: 'ഗ', 0x095b: 'ജ',
    0x095c: 'ഡ', 0x095d: 'ഢ', 0x095f: 'യ', 0x095e: 'ഫ',
  };

  // ISCII offset -> Malayalam character (everyday orthography: 0x29 ன -> ന)
  const OFF_TO_ML = {};
  for (const off of [
    ...Object.keys(OFF_VOWEL_ISO),
    ...Object.keys(OFF_MATRA_ISO),
    ...Object.keys(OFF_CONS_ISO),
  ]) {
    const n = Number(off);
    OFF_TO_ML[n] = n === 0x29 ? '\u0d28' : String.fromCharCode(0x0d00 + n);
  }
  OFF_TO_ML[0x01] = '\u0d02'; // candrabindu -> anusvara
  OFF_TO_ML[0x02] = '\u0d02'; // anusvara
  OFF_TO_ML[0x03] = '\u0d03'; // visarga / aytham
  OFF_TO_ML[0x3d] = '\u0d3d'; // avagraha
  OFF_TO_ML[0x4d] = '\u0d4d'; // virama

  // Everyday Malayalam chillu conversion table paired with following consonants that
  // normally form native stacked/geminate conjuncts instead of taking a chillu.
  const CHILLU_RULES = {
    '\u0d23': { ch: '\u0d7a', blockNext: new Set(['\u0d1f', '\u0d20', '\u0d21', '\u0d22', '\u0d23']) }, // ണ് -> ൺ
    '\u0d28': { ch: '\u0d7b', blockNext: new Set(['\u0d24', '\u0d25', '\u0d26', '\u0d27', '\u0d28', '\u0d31']) }, // ന് -> ൻ
    '\u0d30': { ch: '\u0d7c', blockNext: new Set(['\u0d30']) }, // ര് -> ർ
    '\u0d32': { ch: '\u0d7d', blockNext: new Set(['\u0d32']) }, // ല് -> ൽ
    '\u0d33': { ch: '\u0d7e', blockNext: new Set(['\u0d33']) }, // ള് -> ൾ
  };
  const ML_LETTER_RE = /[\u0d05-\u0d3a\u0d3e-\u0d4c\u0d57\u0d60-\u0d63\u0d7a-\u0d7f]/;
  const ML_DEP_SIGN_RE = /[\u0d3e-\u0d4d\u0d57\u0d62\u0d63]/;
  const ML_WORD_CONT_RE = /[\u0d00-\u0d7f\-]/;

  function findBlock(cp) {
    for (let i = 0; i < BLOCKS.length; i++) {
      const b = BLOCKS[i];
      if (cp >= b.start && cp <= b.end) return b;
    }
    return null;
  }

  function hasTransliterableScript(text, target) {
    const s = String(text || '');
    if (!s) return false;
    return target === 'ml' ? NON_ML_INDIC_RE.test(s) : ANY_INDIC_RE.test(s);
  }

  function toIso15919(text) {
    const s = String(text || '').normalize('NFC');
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const cp = s.charCodeAt(i);
      if (cp === 0x200c || cp === 0x200d) continue;
      if (cp === 0x0964) { out += '.'; continue; }
      if (cp === 0x0965) { out += '..'; continue; }
      if (cp === 0x0d4e) { out += 'r'; continue; }
      if (ML_CHILLU_ISO[cp]) { out += ML_CHILLU_ISO[cp]; continue; }
      const b = findBlock(cp);
      if (!b) {
        out += s[i];
        continue;
      }
      if (cp >= b.digits && cp <= b.digits + 9) {
        out += String(cp - b.digits);
        continue;
      }
      const off = cp - b.base;
      let cons = OFF_CONS_ISO[off] || DEVA_PRECOMP_NUQTA_ISO[cp];
      if (cons) {
        if (b.id === 'deva' && i + 1 < s.length && s.charCodeAt(i + 1) === 0x093c) {
          cons = DEVA_NUQTA_ISO[cp] || cons;
          i++;
        }
        const nextCp = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        const nextOff = nextCp >= b.start && nextCp <= b.end ? nextCp - b.base : -1;
        if (nextCp === b.virama) {
          out += cons;
          i++;
        } else if (nextOff >= 0 && OFF_MATRA_ISO[nextOff]) {
          out += cons + OFF_MATRA_ISO[nextOff];
          i++;
        } else {
          out += cons + 'a';
        }
        continue;
      }
      if (OFF_VOWEL_ISO[off]) { out += OFF_VOWEL_ISO[off]; continue; }
      if (OFF_MATRA_ISO[off]) { out += OFF_MATRA_ISO[off]; continue; }
      if (OFF_SIGN_ISO[off]) { out += OFF_SIGN_ISO[off]; continue; }
      if (cp === b.virama) continue;
      out += s[i];
    }
    return out;
  }

  function applyEverydayMalayalamFinals(mlChunk) {
    let out = '';
    for (let i = 0; i < mlChunk.length; i++) {
      const ch = mlChunk[i];
      const next = i + 1 < mlChunk.length ? mlChunk[i + 1] : '';
      if (next === '\u0d4d' && i > 0 && ML_LETTER_RE.test(mlChunk[i - 1])) {
        const after = i + 2 < mlChunk.length ? mlChunk[i + 2] : '';
        if (ch === '\u0d2e' && (!after || !ML_WORD_CONT_RE.test(after))) {
          // Word-final മ് -> ം (skip trailing hyphenation breaks).
          out += '\u0d02';
          i++;
          continue;
        }
        const rule = CHILLU_RULES[ch];
        if (rule && (!after || (!ML_DEP_SIGN_RE.test(after) && !rule.blockNext.has(after)))) {
          out += rule.ch;
          i++;
          continue;
        }
      }
      out += ch;
    }
    return out;
  }

  function toMalayalam(text) {
    const s = String(text || '').normalize('NFC');
    let out = '';
    let pending = '';
    const flush = () => {
      if (!pending) return;
      out += applyEverydayMalayalamFinals(pending);
      pending = '';
    };
    for (let i = 0; i < s.length; i++) {
      const cp = s.charCodeAt(i);
      const b = findBlock(cp);
      if (!b || b.id === 'mlym') {
        if (cp === 0x200c && pending.endsWith('\u0d4d')) {
          continue;
        }
        if (pending && (cp === 0x2d || !b)) {
          // Include trailing hyphen/boundary in flush check so wrapped lines keep explicit virama.
          pending += s[i];
          flush();
          continue;
        }
        flush();
        out += s[i];
        continue;
      }
      if (cp === 0x093c) continue; // Devanagari nuqta has no separate everyday Malayalam mark
      if (cp >= b.digits && cp <= b.digits + 9) {
        pending += String(cp - b.digits);
        flush();
        continue;
      }
      if (DEVA_PRECOMP_NUQTA_ML[cp]) {
        pending += DEVA_PRECOMP_NUQTA_ML[cp];
        continue;
      }
      const mapped = OFF_TO_ML[cp - b.base];
      if (mapped) {
        pending += mapped;
      } else {
        flush();
        out += s[i];
      }
    }
    flush();
    return out;
  }

  function transliterateText(text, target) {
    if (target === 'ml') return toMalayalam(text);
    if (target === 'iso') return toIso15919(text);
    return String(text || '');
  }

  return {
    hasTransliterableScript,
    transliterateText,
  };
});
