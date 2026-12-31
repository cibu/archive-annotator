/**
 * Permalink v5 & v6 (`?~<base64url>` / `?p=~<base64url>`) multi-archive codec
 * for Archive Annotator.
 *
 * Preserves 100% backward compatibility with all existing links:
 *   - Legacy Granthappura numeric `?p=...` links (v1, v2 `.`, v3 `..`, v4 `...`)
 *   - Multi-archive v5 `?p=~<base64url>` links (first 4 bits: v5Kind 0..11)
 *
 * Adds ultra-compact v6 (`?~<base64url>`, also accepted as `?p=~<base64url>`)
 * using reserved 4-bit header tags 12..14 (never emitted by v5):
 *   - Tag 12 (`1100`): Permanent append-only Catalog Short ID (`cid`, 14 bits for 1..8192)
 *   - Tag 13 (`1101`): Stateless External (16 archive ID templates, Base40, or UTF-8)
 *   - Tag 14 (`1110`): Compact Granthappura numeric itemId
 *
 * v6 packs page rotation inside the token (eliminating `&rot=90`), uses bare
 * `?~...` framing (eliminating `p=`), compresses Malayalam and English text notes
 * with frozen canonical Huffman tables, shares page/pane/color batch flags across
 * annotations, and delta-encodes coordinates losslessly on the 0..1000 grid.
 */
(function (root, factory) {
  const api = factory(root.ArchiveSources, root.GpuraParser);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchivePermalinkV5 = api;
  // Attach seamlessly onto window.GpuraParser when loaded in the browser.
  if (root.GpuraParser) {
    root.GpuraParser.encodeV5Permalink = api.encodeV5Permalink;
    root.GpuraParser.decodeV5Permalink = api.decodeV5Permalink;
    root.GpuraParser.encodeV6Permalink = api.encodeV6Permalink;
    root.GpuraParser.decodeV6Permalink = api.decodeV6Permalink;
    root.GpuraParser.isV6Permalink = api.isV6Permalink;
    root.GpuraParser.registerCatalogShortIds = api.registerCatalogShortIds;
    root.GpuraParser.resolveCatalogShortId = api.resolveCatalogShortId;
    root.GpuraParser.getCatalogShortId = api.getCatalogShortId;
    root.GpuraParser.encodeDocPermalinkAny = api.encodeDocPermalinkAny;
    root.GpuraParser.decodeDocPermalinkAny = api.decodeDocPermalinkAny;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Sources, Parser) {
  'use strict';

  const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const B64U_INV = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64U.length; i++) B64U_INV[B64U.charCodeAt(i)] = i;

  const ANNOT_TYPE_LIST = ['b', 'u', 'a', 't'];
  // Indices 0..3 stay frozen for 2-bit v5/v6 links; indices 4..7 use V6_TAG_EXT (4-bit colors).
  const ANNOT_COLOR_LIST = ['r', 's', 't', 'k', 'g', 'b', 'p', 'm'];
  const VALID_ANNOT_TYPES = new Set(ANNOT_TYPE_LIST);
  const VALID_ANNOT_COLORS = new Set(ANNOT_COLOR_LIST);
  const MAX_ANNOTATIONS = 136;
  const MAX_ANNOT_TEXT_LEN = 192;
  const MAX_SOURCE_ID_BYTES = 1023;
  const WARN_TOKEN_LEN = 1800;

  // Reserved v6 4-bit header tags (v5 uses 0..11; 15 wraps a 2-bit tag 0..2 with 4-bit annotation colors).
  const V6_TAG_CATALOG = 12;
  const V6_TAG_STATELESS = 13;
  const V6_TAG_GPURA = 14;
  const V6_TAG_EXT = 15;
  // Inside V6_TAG_STATELESS (isTpl=0), kind 0..11 map to V5_KIND_TO_SOURCE; kind 15 carries "source:sourceId".
  const V6_STATELESS_PREFIX_KIND = 15;

  // 64 strictly increasing zoom stops across 50%..2000% (<=3.7% max step error).
  const ZOOM_V6_TABLE = [
    50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125,
    130, 140, 145, 155, 165, 175, 185, 195, 205, 220, 235, 245, 260, 275, 295, 310,
    330, 350, 370, 390, 415, 440, 465, 495, 525, 555, 590, 625, 660, 700, 745, 790,
    835, 885, 940, 995, 1055, 1120, 1185, 1255, 1330, 1410, 1495, 1585, 1680, 1780, 1885, 2000,
  ];

  // Frozen Base40 alphabet for unpatterned external ASCII identifiers (3 chars -> 16 bits).
  const BASE40 = 'abcdefghijklmnopqrstuvwxyz0123456789._-:';
  const BASE40_INV = new Int8Array(128).fill(-1);
  for (let i = 0; i < BASE40.length; i++) BASE40_INV[BASE40.charCodeAt(i)] = i;

  // Frozen stateless archive ID templates (4-bit templateId 0..15).
  const V6_TEMPLATES = [
    { id: 0, source: 'ia', re: /^pli\.kerala\.rare\.(\d+)$/, fmt: (a) => `pli.kerala.rare.${a[0]}`, parts: 1 },
    { id: 1, source: 'ia', re: /^in\.ernet\.dli\.2015\.(\d+)$/, fmt: (a) => `in.ernet.dli.2015.${a[0]}`, parts: 1 },
    { id: 2, source: 'ia', re: /^dli\.ernet\.(\d+)$/, fmt: (a) => `dli.ernet.${a[0]}`, parts: 1 },
    { id: 3, source: 'ia', re: /^dli\.ministry\.(\d+)$/, fmt: (a) => `dli.ministry.${a[0]}`, parts: 1 },
    { id: 4, source: 'ia', re: /^dli\.mal\.(\d+)$/, fmt: (a) => `dli.mal.${a[0]}`, parts: 1 },
    { id: 5, source: 'ia', re: /^dli\.csl\.(\d+)$/, fmt: (a) => `dli.csl.${a[0]}`, parts: 1 },
    { id: 6, source: 'ia', re: /^in\.gov\.ignca\.(\d+)$/, fmt: (a) => `in.gov.ignca.${a[0]}`, parts: 1 },
    { id: 7, source: 'ia', re: /^india\.history\.resource\.(\d+)$/, fmt: (a) => `india.history.resource.${a[0]}`, parts: 1 },
    { id: 8, source: 'ia', re: /^keralalegislativeassembly\.proceedings\.(\d+)$/, fmt: (a) => `keralalegislativeassembly.proceedings.${a[0]}`, parts: 1 },
    { id: 9, source: 'eap', re: /^EAP(\d+)-(\d+)-(\d+)$/, fmt: (a) => `EAP${a[0]}-${a[1]}-${a[2]}`, parts: 3 },
    { id: 10, source: 'eap', re: /^EAP(\d+)-(\d+)-(\d+)-(\d+)$/, fmt: (a) => `EAP${a[0]}-${a[1]}-${a[2]}-${a[3]}`, parts: 4 },
    { id: 11, source: 'bsb', re: /^bsb(\d{8})$/, fmt: (a) => `bsb${String(a[0]).padStart(8, '0')}`, parts: 1 },
    { id: 12, source: 'wc', re: /^b(\d+)$/, fmt: (a) => `b${a[0]}`, parts: 1 },
    { id: 13, source: 'wc', kind: 'base36_8' },
    { id: 14, source: 'onb', re: /^\+Z(\d+)$/, fmt: (a) => `+Z${a[0]}`, parts: 1 },
    { id: 15, source: 'erara', re: /^(\d+)$/, fmt: (a) => String(a[0]), parts: 1 },
  ];

  // Frozen canonical Huffman tables (Kraft sum = 1.0 exactly) for v6 text notes.
  // \u0000 = ESC sentinel; \u0001 in EN = SHIFT sentinel (next letter uppercase).
  const ML_HUFF_GROUPS = [
    [3, ' ്'],
    [4, 'കി'],
    [5, 'ംതനപമയരസാു'],
    [6, '\u0000ടലവർ'],
    [7, '.?ഗചജണദബറളശീൂെേോൻ'],
    [8, '\n,-അആഎങഥധഭഷഹൽൾ'],
    [9, '!()0123:ഒഞഡഫഴൃൈൊ'],
    [10, '/456789ഇഏഖഠൺ'],
    [11, 'ഉഓഘൗ൧'],
    [12, 'ഐഛൎ\u200c\u200d'],
    [13, 'ഈ൯'],
  ];

  const EN_HUFF_GROUPS = [
    [3, ' e'],
    [4, 'ainost'],
    [5, 'dhlr'],
    [6, '\u0001cfgmpuwy'],
    [7, ',.bkv'],
    [8, "\u0000'-012345:?"],
    [9, '\n!"()/6789jqxz'],
  ];

  function buildCanonicalHuffman(groups) {
    const enc = new Map();
    const dec = new Map();
    let code = 0;
    let prevLen = 0;
    let minLen = 99;
    let maxLen = 0;
    for (let i = 0; i < groups.length; i++) {
      const len = groups[i][0];
      const syms = Array.from(groups[i][1]);
      if (len < minLen) minLen = len;
      if (len > maxLen) maxLen = len;
      code <<= len - prevLen;
      prevLen = len;
      for (let j = 0; j < syms.length; j++) {
        enc.set(syms[j], { code, len });
        dec.set((len << 16) | code, syms[j]);
        code += 1;
      }
    }
    return { enc, dec, minLen, maxLen };
  }

  const ML_HUFF = buildCanonicalHuffman(ML_HUFF_GROUPS);
  const EN_HUFF = buildCanonicalHuffman(EN_HUFF_GROUPS);

  // Runtime catalog short-ID maps populated when data/external_catalog.json loads.
  const catalogCidToKey = new Map();
  const catalogKeyToCid = new Map();

  function registerCatalogShortIds(entries) {
    if (!entries) return 0;
    let count = 0;
    const addOne = (cidRaw, keyRaw) => {
      const cid = Math.round(Number(cidRaw) || 0);
      const key = String(keyRaw || '').trim();
      if (!Number.isInteger(cid) || cid < 1 || !key) return;
      catalogCidToKey.set(cid, key);
      if (!catalogKeyToCid.has(key)) catalogKeyToCid.set(key, cid);
      count += 1;
    };
    if (Array.isArray(entries)) {
      for (let i = 0; i < entries.length; i++) {
        const it = entries[i];
        if (!it) continue;
        if (typeof it === 'string') {
          addOne(i + 1, it);
        } else if (it.cid && it.source && it.sourceId) {
          addOne(it.cid, `${it.source}:${it.sourceId}`);
        } else if (it.cid && it.itemId) {
          addOne(it.cid, it.itemId);
        }
      }
    } else if (entries instanceof Map) {
      entries.forEach((key, cid) => addOne(cid, key));
    } else if (typeof entries === 'object') {
      Object.keys(entries).forEach((cid) => addOne(cid, entries[cid]));
    }
    return count;
  }

  function resolveCatalogShortId(cid) {
    const n = Math.round(Number(cid) || 0);
    return catalogCidToKey.get(n) || '';
  }

  function getCatalogShortId(itemKey) {
    if (!itemKey) return 0;
    return catalogKeyToCid.get(String(itemKey)) || 0;
  }

  function clampNormCoord(v) {
    const n = Math.round(Number(v) || 0);
    return Math.max(0, Math.min(1000, n));
  }

  function clampCurve(v) {
    const n = Math.round(Number(v) || 0);
    return Math.max(-250, Math.min(250, n));
  }

  function normalizeRotation(deg) {
    const n = Math.round(Number(deg) || 0);
    const mod = ((n % 360) + 360) % 360;
    return mod === 90 || mod === 180 || mod === 270 ? mod : 0;
  }

  function nearestZoomV6Idx(zoom) {
    let bestIdx = 0;
    let bestDiff = Math.abs(ZOOM_V6_TABLE[0] - zoom);
    for (let i = 1; i < ZOOM_V6_TABLE.length; i++) {
      const d = Math.abs(ZOOM_V6_TABLE[i] - zoom);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function createBitWriter() {
    const bits = [];
    return {
      write(val, nBits) {
        const v = val >>> 0;
        for (let i = nBits - 1; i >= 0; i--) {
          bits.push((v >>> i) & 1);
        }
      },
      writeBits(arr) {
        for (let i = 0; i < arr.length; i++) bits.push(arr[i] & 1);
      },
      bitLength() {
        return bits.length;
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
    if (!token || typeof token !== 'string' || token.length < 2 || token.length > 6000) return null;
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
      hasFailed() {
        return failed;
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

  // ---- v6 compact integer, Base40, coordinate delta, curve, and Huffman helpers ----

  // Non-negative integer up to 2,149,647,391 (for archive template ID parts).
  const MAX_COMPACT_NONNEG = 2149647391;
  function writeCompactNonNeg(w, raw) {
    const n = Math.max(0, Math.min(MAX_COMPACT_NONNEG, Math.floor(Number(raw) || 0)));
    if (n <= 31) {
      w.write(0, 2);
      w.write(n, 5);
    } else if (n <= 1055) {
      w.write(1, 2);
      w.write(n - 32, 10);
    } else if (n <= 66591) {
      w.write(2, 2);
      w.write(n - 1056, 16);
    } else if (n <= 2163743) {
      w.write(6, 3);
      w.write(n - 66592, 21);
    } else {
      w.write(7, 3);
      w.write(n - 2163744, 31);
    }
  }

  function readCompactNonNeg(r) {
    const tag = r.read(2);
    if (tag === 0) return r.read(5);
    if (tag === 1) return r.read(10) + 32;
    if (tag === 2) return r.read(16) + 1056;
    if (r.read(1) === 0) return r.read(21) + 66592;
    return r.read(31) + 2163744;
  }

  // Positive 1-based catalog short ID (`cid`): 14 bits for 1..8192.
  function writeCompactCatalogId(w, cid) {
    const n = Math.max(1, Math.min(4268032, Math.floor(Number(cid) || 1)));
    if (n <= 8192) {
      w.write(0, 1);
      w.write(n - 1, 13);
    } else if (n <= 73728) {
      w.write(2, 2);
      w.write(n - 8193, 16);
    } else {
      w.write(3, 2);
      w.write(n - 73729, 22);
    }
  }

  function readCompactCatalogId(r) {
    if (r.read(1) === 0) return r.read(13) + 1;
    if (r.read(1) === 0) return r.read(16) + 8193;
    return r.read(22) + 73729;
  }

  // Positive 1-based Granthappura numeric ID: 16 bits for 1..32768, 23 bits up to 2.13M.
  function writeCompactGpuraId(w, id) {
    const n = Math.max(1, Math.min(2147483647, Math.floor(Number(id) || 1)));
    if (n <= 32768) {
      w.write(0, 1);
      w.write(n - 1, 15);
    } else if (n <= 2129920) {
      w.write(2, 2);
      w.write(n - 32769, 21);
    } else {
      w.write(3, 2);
      w.write(n - 2129921, 31);
    }
  }

  function readCompactGpuraId(r) {
    if (r.read(1) === 0) return r.read(15) + 1;
    if (r.read(1) === 0) return r.read(21) + 32769;
    return r.read(31) + 2129921;
  }

  function isBase40String(s) {
    if (!s || s.length > MAX_SOURCE_ID_BYTES) return false;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 128 || BASE40_INV[c] < 0) return false;
    }
    return true;
  }

  function writeBase40String(w, s) {
    const len = s.length;
    if (len <= 64) {
      w.write(0, 1);
      w.write(len - 1, 6);
    } else {
      w.write(1, 1);
      w.write(len - 65, 10);
    }
    let i = 0;
    for (; i + 2 < len; i += 3) {
      const v =
        BASE40_INV[s.charCodeAt(i)] * 1600 +
        BASE40_INV[s.charCodeAt(i + 1)] * 40 +
        BASE40_INV[s.charCodeAt(i + 2)];
      w.write(v, 16);
    }
    const rem = len - i;
    if (rem === 1) {
      w.write(BASE40_INV[s.charCodeAt(i)], 6);
    } else if (rem === 2) {
      const v = BASE40_INV[s.charCodeAt(i)] * 40 + BASE40_INV[s.charCodeAt(i + 1)];
      w.write(v, 11);
    }
  }

  function readBase40String(r) {
    const len = r.read(1) === 0 ? r.read(6) + 1 : r.read(10) + 65;
    if (!len || len > MAX_SOURCE_ID_BYTES || r.hasFailed()) return '';
    let out = '';
    const full = Math.floor(len / 3);
    for (let i = 0; i < full; i++) {
      const v = r.read(16);
      if (v >= 64000 || r.hasFailed()) return '';
      const c0 = Math.floor(v / 1600);
      const rem1 = v - c0 * 1600;
      const c1 = Math.floor(rem1 / 40);
      const c2 = rem1 - c1 * 40;
      out += BASE40[c0] + BASE40[c1] + BASE40[c2];
    }
    const tail = len - full * 3;
    if (tail === 1) {
      const v = r.read(6);
      if (v >= 40 || r.hasFailed()) return '';
      out += BASE40[v];
    } else if (tail === 2) {
      const v = r.read(11);
      if (v >= 1600 || r.hasFailed()) return '';
      const c0 = Math.floor(v / 40);
      out += BASE40[c0] + BASE40[v - c0 * 40];
    }
    return out;
  }

  function matchV6Template(source, sourceId) {
    for (let i = 0; i < V6_TEMPLATES.length; i++) {
      const t = V6_TEMPLATES[i];
      if (t.source !== source) continue;
      if (t.kind === 'base36_8') {
        if (/^[a-z0-9]{8}$/.test(sourceId)) {
          return { id: t.id, kind: 'base36_8', hi: parseInt(sourceId.slice(0, 4), 36), lo: parseInt(sourceId.slice(4), 36) };
        }
        continue;
      }
      const m = sourceId.match(t.re);
      if (!m) continue;
      const nums = [];
      let ok = true;
      for (let p = 0; p < t.parts; p++) {
        const n = Number(m[p + 1]);
        if (!Number.isSafeInteger(n) || n < 0 || n > MAX_COMPACT_NONNEG) {
          ok = false;
          break;
        }
        nums.push(n);
      }
      if (ok && t.fmt(nums) === sourceId) {
        return { id: t.id, kind: 'nums', nums };
      }
    }
    return null;
  }

  // Reserved 10-bit coordinate value (valid normalized coords are 0..1000) signaling
  // that an OCR-pane endpoint or box is anchored to a UTF-16 text range within an OCR line.
  const OCR_RANGE_SENTINEL = 1001;

  function normalizeOcrRange(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const li = Math.round(Number(raw.lineIdx));
    const st = Math.round(Number(raw.start));
    const en = Math.round(Number(raw.end));
    if (!Number.isFinite(li) || li < 0 || li > 66079) return null;
    if (!Number.isFinite(st) || st < 0 || st > 65534) return null;
    if (!Number.isFinite(en) || en <= st || en - st > 65535) return null;
    return { lineIdx: li, start: st, end: en };
  }

  function writeOcrRange(w, range, defaultLineIdx) {
    const sameLine = defaultLineIdx >= 0 && range.lineIdx === defaultLineIdx;
    w.write(sameLine ? 1 : 0, 1);
    if (!sameLine) writeCompactPos(w, range.lineIdx + 1);
    writeCompactPos(w, range.start + 1);
    writeCompactPos(w, range.end - range.start);
  }

  function readOcrRange(r, defaultLineIdx) {
    const sameLine = r.read(1) === 1;
    const lineIdx = sameLine && defaultLineIdx >= 0 ? defaultLineIdx : readCompactPos(r) - 1;
    const start = readCompactPos(r) - 1;
    const len = readCompactPos(r);
    if (r.hasFailed() || lineIdx < 0 || start < 0 || len <= 0) return null;
    return { lineIdx, start, end: start + len };
  }

  function writeCoordOrSentinel(w, val, ref) {
    if (ref >= 0) {
      if (val === OCR_RANGE_SENTINEL) {
        w.write(1, 1);
        w.write(OCR_RANGE_SENTINEL, 10);
      } else {
        writeCoordDelta(w, val, ref);
      }
    } else {
      w.write(val, 10);
    }
  }

  function readCoordOrSentinel(r, ref, allowSentinel) {
    if (ref >= 0 && r.read(1) === 0) return clampNormCoord(ref + (r.read(7) - 64));
    const raw = r.read(10);
    if (allowSentinel && raw === OCR_RANGE_SENTINEL) return OCR_RANGE_SENTINEL;
    return clampNormCoord(raw);
  }

  function writeCoordDelta(w, val, ref) {
    const d = val - ref;
    if (d >= -64 && d <= 63) {
      w.write(0, 1);
      w.write(d + 64, 7);
    } else {
      w.write(1, 1);
      w.write(val, 10);
    }
  }

  function readCoordDelta(r, ref) {
    if (r.read(1) === 0) return clampNormCoord(ref + (r.read(7) - 64));
    return clampNormCoord(r.read(10));
  }

  function writeCompactCurveVal(w, v) {
    if (v >= -64 && v <= 63) {
      w.write(0, 1);
      w.write(v + 64, 7);
    } else {
      w.write(1, 1);
      w.write(v + 250, 9);
    }
  }

  function readCompactCurveVal(r) {
    if (r.read(1) === 0) return r.read(7) - 64;
    const raw = r.read(9);
    if (raw > 500) return null;
    return raw - 250;
  }

  function pushBits(arr, val, nBits) {
    const v = val >>> 0;
    for (let i = nBits - 1; i >= 0; i--) arr.push((v >>> i) & 1);
  }

  function readHuffSym(r, table) {
    let code = 0;
    for (let len = 1; len <= table.maxLen; len++) {
      const bit = r.read(1);
      if (r.hasFailed()) return null;
      code = (code << 1) | bit;
      if (len >= table.minLen) {
        const sym = table.dec.get((len << 16) | code);
        if (sym !== undefined) return sym;
      }
    }
    return null;
  }

  function encodeTextV6(str) {
    const clean = String(str || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
    if (!clean) return null;
    const chars = Array.from(clean);
    const utf8 = new TextEncoder().encode(clean);
    if (!utf8.length || utf8.length > 576) return null;

    // Candidate 2: raw UTF-8 fallback (always valid, length = byte count)
    let best = { codec: 2, len: utf8.length, bits: null, bytes: utf8, totalBits: utf8.length * 8 };

    // Candidate 0: English/ASCII canonical Huffman (for pure ASCII + newline)
    let isAscii = true;
    for (let i = 0; i < chars.length; i++) {
      const cp = chars[i].codePointAt(0);
      if (cp !== 0x0a && (cp < 0x20 || cp > 0x7e)) {
        isAscii = false;
        break;
      }
    }
    if (isAscii) {
      const b = [];
      const shiftSym = EN_HUFF.enc.get('\u0001');
      const escSym = EN_HUFF.enc.get('\u0000');
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        const cp = ch.charCodeAt(0);
        if (cp >= 0x41 && cp <= 0x5a) {
          const low = EN_HUFF.enc.get(ch.toLowerCase());
          pushBits(b, shiftSym.code, shiftSym.len);
          pushBits(b, low.code, low.len);
        } else if (ch !== '\u0000' && ch !== '\u0001' && EN_HUFF.enc.has(ch)) {
          const e = EN_HUFF.enc.get(ch);
          pushBits(b, e.code, e.len);
        } else {
          pushBits(b, escSym.code, escSym.len);
          pushBits(b, cp - 0x20, 7);
        }
      }
      if (b.length < best.totalBits) {
        best = { codec: 0, len: chars.length, bits: b, bytes: null, totalBits: b.length };
      }
    }

    // Candidate 1: Malayalam canonical Huffman (for strings containing Malayalam)
    let hasMl = false;
    for (let i = 0; i < chars.length; i++) {
      const cp = chars[i].codePointAt(0);
      if (cp >= 0x0d00 && cp <= 0x0d7f) {
        hasMl = true;
        break;
      }
    }
    if (hasMl) {
      const b = [];
      const escSym = ML_HUFF.enc.get('\u0000');
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (ch !== '\u0000' && ML_HUFF.enc.has(ch)) {
          const e = ML_HUFF.enc.get(ch);
          pushBits(b, e.code, e.len);
        } else {
          const cp = ch.codePointAt(0);
          pushBits(b, escSym.code, escSym.len);
          if (cp >= 0x20 && cp <= 0x7e) {
            pushBits(b, 0, 1);
            pushBits(b, cp - 0x20, 7);
          } else if (cp >= 0x0d00 && cp <= 0x0d7f) {
            pushBits(b, 2, 2);
            pushBits(b, cp - 0x0d00, 7);
          } else {
            pushBits(b, 3, 2);
            pushBits(b, cp, 21);
          }
        }
      }
      if (b.length < best.totalBits) {
        best = { codec: 1, len: chars.length, bits: b, bytes: null, totalBits: b.length };
      }
    }
    return best;
  }

  function decodeTextV6(r, codec, len) {
    if (!len || len > 576) return '';
    if (codec === 2) {
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = r.read(8);
      if (r.hasFailed()) return '';
      try {
        return new TextDecoder().decode(bytes).replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
      } catch (_) {
        return '';
      }
    }
    if (codec === 0) {
      let out = '';
      for (let i = 0; i < len; i++) {
        const sym = readHuffSym(r, EN_HUFF);
        if (sym === null) return '';
        if (sym === '\u0001') {
          const low = readHuffSym(r, EN_HUFF);
          if (low === null) return '';
          out += low.toUpperCase();
        } else if (sym === '\u0000') {
          const off = r.read(7);
          if (r.hasFailed() || off > 94) return '';
          out += String.fromCharCode(0x20 + off);
        } else {
          out += sym;
        }
      }
      return out.trim().slice(0, MAX_ANNOT_TEXT_LEN);
    }
    if (codec === 1) {
      let out = '';
      for (let i = 0; i < len; i++) {
        const sym = readHuffSym(r, ML_HUFF);
        if (sym === null) return '';
        if (sym === '\u0000') {
          if (r.read(1) === 0) {
            const off = r.read(7);
            if (r.hasFailed() || off > 94) return '';
            out += String.fromCharCode(0x20 + off);
          } else if (r.read(1) === 0) {
            const off = r.read(7);
            if (r.hasFailed()) return '';
            out += String.fromCharCode(0x0d00 + off);
          } else {
            const cp = r.read(21);
            if (r.hasFailed() || cp > 0x10ffff) return '';
            out += String.fromCodePoint(cp);
          }
        } else {
          out += sym;
        }
      }
      return out.trim().slice(0, MAX_ANNOT_TEXT_LEN);
    }
    return '';
  }

  // ---- v5 legacy text helpers (frozen) ----

  function encodeCompactTextSymbols(str) {
    const clean = String(str || '').replace(/\r\n/g, '\n').trim().slice(0, MAX_ANNOT_TEXT_LEN);
    if (!clean) return null;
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

  // ---- Shared annotation & state normalization ----

  function normalizePermalinkState(opts, encodeTextFn) {
    const page = Math.max(1, Math.min(66081, Math.round(Number(opts.page) || 1)));
    const isPdf = opts.mode === 'pdf' || opts.viewMode === 'pdf';
    const fullscreen = Boolean(opts.fullscreen);
    const rotation = normalizeRotation(opts.rotation);
    const zRaw = Number(opts.zoomPct !== undefined ? opts.zoomPct : opts.zoom !== undefined ? opts.zoom : 100);
    const zoom = Number.isFinite(zRaw) ? Math.max(50, Math.min(2000, Math.round(zRaw / 5) * 5)) : 100;
    const vp =
      opts.viewport &&
      Number.isFinite(Number(opts.viewport.vx)) &&
      Number.isFinite(Number(opts.viewport.vy))
        ? { vx: clampNormCoord(opts.viewport.vx), vy: clampNormCoord(opts.viewport.vy) }
        : null;

    const cleanAnns = [];
    const rawAnns = Array.isArray(opts.annotations) ? opts.annotations : [];
    for (let i = 0; i < rawAnns.length && cleanAnns.length < MAX_ANNOTATIONS; i++) {
      const a = rawAnns[i];
      if (!a || !VALID_ANNOT_TYPES.has(a.type)) continue;
      const apg = Math.max(1, Math.min(66080, Math.round(Number(a.page) || 1)));
      const x1 = clampNormCoord(a.x1);
      const y1 = clampNormCoord(a.y1);
      const color = VALID_ANNOT_COLORS.has(a.color) ? a.color : 'r';
      const isOcr1 = a.target === 'ocr';
      const isOcr2 = a.target2 === 'ocr' || a.target2 === 'scan' ? a.target2 === 'ocr' : isOcr1;
      const isCross = isOcr1 !== isOcr2;
      if (a.type === 't') {
        const enc = encodeTextFn(a.text);
        if (!enc) continue;
        const ocrRange = isOcr1 ? normalizeOcrRange(a.ocrRange) : null;
        const item = { page: apg, type: 't', color, isOcr1, isOcr2, x1, y1, enc, chars: Boolean(a.chars) };
        if (ocrRange) item.ocrRange = ocrRange;
        cleanAnns.push(item);
      } else {
        const x2 = clampNormCoord(a.x2);
        const y2 = clampNormCoord(a.y2);
        const ocrRange = isOcr1 ? normalizeOcrRange(a.ocrRange) : null;
        const ocrRange2 = isOcr2 && !(a.type === 'b' && isOcr1) ? normalizeOcrRange(a.ocrRange2) : null;
        if (!isCross && !ocrRange && !ocrRange2 && Math.hypot(x2 - x1, y2 - y1) < 5) continue;
        const curve = a.type === 'a' || a.type === 'u' ? clampCurve(a.c) : 0;
        const curveT = curve ? clampCurve(a.ct) : 0;
        const a1 = a.type === 'a' && Boolean(a.a1);
        const item = { page: apg, type: a.type, color, isOcr1, isOcr2, x1, y1, x2, y2, c: curve, ct: curveT, a1 };
        if (ocrRange) item.ocrRange = ocrRange;
        if (ocrRange2) item.ocrRange2 = ocrRange2;
        cleanAnns.push(item);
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
      if (Number.isFinite(li) && li >= 0 && li <= 66079 && Number.isFinite(st) && st >= 0 && st <= 255 && ln >= 1 && ln <= 64) {
        ocrSel = { lineIdx: li, start: st, end: st + ln };
      }
    }

    return { page, isPdf, fullscreen, rotation, zoom, vp, cleanAnns, ocrLineIdx, ocrSel };
  }

  // ---- v5 encoder & decoder (frozen for backward compatibility) ----

  function encodeV5Permalink(opts, sourcesMod) {
    const S = sourcesMod || Sources;
    if (!opts || !S) return '';
    const parsedKey = opts.source && opts.sourceId
      ? { source: opts.source, sourceId: String(opts.sourceId) }
      : S.parseItemKey(opts.itemId);
    if (!parsedKey || parsedKey.source === 'gpura') return '';

    const srcMeta = S.SOURCE_REGISTRY[parsedKey.source];
    if (!srcMeta || typeof srcMeta.v5Kind !== 'number') return '';

    const idBytes = new TextEncoder().encode(parsedKey.sourceId);
    if (!idBytes.length || idBytes.length > MAX_SOURCE_ID_BYTES) return '';

    const st = normalizePermalinkState(opts, encodeCompactTextSymbols);
    const hasPage = st.page > 1;
    const hasView = st.zoom !== 100 || st.vp !== null;
    const hasAnns = st.cleanAnns.length > 0;
    const hasOcrState = st.ocrLineIdx >= 0 || st.ocrSel !== null;

    const w = createBitWriter();
    w.write(srcMeta.v5Kind, 4);
    if (idBytes.length <= 127) {
      w.write(0, 1);
      w.write(idBytes.length, 7);
    } else {
      w.write(1, 1);
      w.write(idBytes.length, 10);
    }
    for (let i = 0; i < idBytes.length; i++) w.write(idBytes[i], 8);

    w.write(hasPage ? 1 : 0, 1);
    w.write(hasView ? 1 : 0, 1);
    w.write(st.fullscreen ? 1 : 0, 1);
    w.write(st.isPdf ? 1 : 0, 1);
    w.write(hasAnns ? 1 : 0, 1);
    w.write(hasOcrState ? 1 : 0, 1);
    if (hasPage) writeCompactPos(w, st.page - 1);
    if (hasView) {
      const hasZoom = st.zoom !== 100;
      w.write(hasZoom ? 1 : 0, 1);
      if (hasZoom) w.write(Math.round((st.zoom - 50) / 5), 9);
      w.write(st.vp ? 1 : 0, 1);
      if (st.vp) {
        w.write(st.vp.vx, 10);
        w.write(st.vp.vy, 10);
      }
    }
    if (hasOcrState) {
      w.write(st.ocrLineIdx >= 0 ? 1 : 0, 1);
      if (st.ocrLineIdx >= 0) writeCompactPos(w, st.ocrLineIdx + 1);
      w.write(st.ocrSel ? 1 : 0, 1);
      if (st.ocrSel) {
        const sameLine = st.ocrLineIdx >= 0 && st.ocrSel.lineIdx === st.ocrLineIdx;
        w.write(sameLine ? 1 : 0, 1);
        if (!sameLine) writeCompactPos(w, st.ocrSel.lineIdx + 1);
        w.write(st.ocrSel.start, 8);
        w.write(st.ocrSel.end - st.ocrSel.start - 1, 6);
      }
    }
    if (hasAnns) {
      const cnt = st.cleanAnns.length;
      if (cnt <= 8) {
        w.write(0, 1);
        w.write(cnt - 1, 3);
      } else {
        w.write(1, 1);
        w.write(cnt - 9, 7);
      }
      let prevPage = st.page;
      for (let i = 0; i < cnt; i++) {
        const a = st.cleanAnns[i];
        w.write(ANNOT_TYPE_LIST.indexOf(a.type), 2);
        const v5ColorIdx = ANNOT_COLOR_LIST.indexOf(a.color);
        w.write(v5ColorIdx >= 0 && v5ColorIdx < 4 ? v5ColorIdx : 0, 2);
        w.write(a.isOcr1 ? 1 : 0, 1);
        w.write(a.isOcr2 ? 1 : 0, 1);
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
        } else {
          w.write(a.x2, 10);
          w.write(a.y2, 10);
          if (a.type === 'a') {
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
    return `~${w.toBase64Url()}`;
  }

  function decodeV5Payload(r, kind, S) {
    const source = S.V5_KIND_TO_SOURCE[kind];
    if (!source) return null;

    const idLen = r.read(1) === 0 ? r.read(7) : r.read(10);
    if (!idLen || idLen > MAX_SOURCE_ID_BYTES) return null;
    const idBytes = new Uint8Array(idLen);
    for (let i = 0; i < idLen; i++) idBytes[i] = r.read(8);
    let sourceId = '';
    try {
      sourceId = new TextDecoder('utf-8', { fatal: true }).decode(idBytes).trim();
    } catch (_) {
      return null;
    }
    if (!sourceId) return null;

    const hasPage = r.read(1) === 1;
    const hasView = r.read(1) === 1;
    const fullscreen = r.read(1) === 1;
    const isPdf = r.read(1) === 1;
    const hasAnns = r.read(1) === 1;
    const hasOcrState = r.read(1) === 1;
    const page = hasPage ? readCompactPos(r) + 1 : 1;

    let zoom = 100;
    let viewport = null;
    if (hasView) {
      if (r.read(1) === 1) {
        zoom = Math.max(50, Math.min(2000, 50 + r.read(9) * 5));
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
        const isOcr1 = r.read(1) === 1;
        const isOcr2 = r.read(1) === 1;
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
          if (r.read(1) === 1) {
            const rawC = r.read(9);
            if (rawC > 500) return null;
            curve = rawC - 250;
            if (r.read(1) === 1) {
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
          if (type === 'a' && r.read(1) === 1) {
            const rawC = r.read(9);
            if (rawC > 500) return null;
            curve = rawC - 250;
            if (r.read(1) === 1) {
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

    if (!r.isCleanEnd()) return null;
    const out = {
      itemId: S.makeItemKey(source, sourceId),
      source,
      sourceId,
      viewMode: isPdf ? 'pdf' : 'iiif',
      page,
      zoom,
      viewport,
      fullscreen,
      annotations,
      version: 5,
    };
    if (ocrLineIdx >= 0) out.ocrLineIdx = ocrLineIdx;
    if (ocrSel) out.ocrSel = ocrSel;
    return out;
  }

  // ---- v6 compact encoder & decoder ----

  function isV6Permalink(token) {
    if (!token || typeof token !== 'string' || !token.startsWith('~') || token.length < 3) return false;
    const code = token.charCodeAt(1);
    const val = code < 128 ? B64U_INV[code] : -1;
    if (val < 0) return false;
    const tag = val >>> 2;
    return tag === V6_TAG_CATALOG || tag === V6_TAG_STATELESS || tag === V6_TAG_GPURA || tag === V6_TAG_EXT;
  }

  function encodeV6Permalink(opts, deps) {
    const S = (deps && deps.sources) || Sources;
    if (!opts || !S) return '';
    const parsedKey = opts.source && opts.sourceId
      ? { source: opts.source, sourceId: String(opts.sourceId), numericId: opts.source === 'gpura' ? Number(opts.sourceId) : 0 }
      : S.parseItemKey(opts.itemId);
    if (!parsedKey) return '';

    const st = normalizePermalinkState(opts, encodeTextV6);
    const usesExtColors = st.cleanAnns.some((a) => ANNOT_COLOR_LIST.indexOf(a.color) >= 4);
    const colorBits = usesExtColors ? 4 : 2;
    const w = createBitWriter();
    const writeV6Tag = (v6Tag) => {
      if (usesExtColors) {
        w.write(V6_TAG_EXT, 4);
        w.write(v6Tag - V6_TAG_CATALOG, 2);
      } else {
        w.write(v6Tag, 4);
      }
    };

    if (parsedKey.source === 'gpura') {
      const gid = Math.round(Number(parsedKey.numericId || parsedKey.sourceId) || 0);
      if (!Number.isFinite(gid) || gid <= 0) return '';
      writeV6Tag(V6_TAG_GPURA);
      writeCompactGpuraId(w, gid);
    } else {
      const canonicalKey = S.makeItemKey(parsedKey.source, parsedKey.sourceId);
      const explicitCid = opts.catalogId ? Math.round(Number(opts.catalogId) || 0) : 0;
      const cid = opts.stateless ? 0 : (explicitCid || getCatalogShortId(canonicalKey));
      if (cid > 0) {
        writeV6Tag(V6_TAG_CATALOG);
        writeCompactCatalogId(w, cid);
      } else {
        const srcMeta = S.SOURCE_REGISTRY[parsedKey.source];
        if (!srcMeta) return '';
        const hasV5Kind = typeof srcMeta.v5Kind === 'number';
        const sid = parsedKey.sourceId;
        const tpl = hasV5Kind ? matchV6Template(parsedKey.source, sid) : null;
        writeV6Tag(V6_TAG_STATELESS);
        if (tpl) {
          w.write(1, 1); // structured template
          w.write(tpl.id, 4);
          if (tpl.kind === 'base36_8') {
            w.write(tpl.hi, 21);
            w.write(tpl.lo, 21);
          } else {
            for (let i = 0; i < tpl.nums.length; i++) writeCompactNonNeg(w, tpl.nums[i]);
          }
        } else {
          const payloadStr = hasV5Kind ? sid : canonicalKey;
          w.write(0, 1); // general sourceId (or source:sourceId when kind === 15)
          w.write(hasV5Kind ? srcMeta.v5Kind : V6_STATELESS_PREFIX_KIND, 4);
          if (isBase40String(payloadStr)) {
            w.write(1, 1); // Base40
            writeBase40String(w, payloadStr);
          } else {
            const idBytes = new TextEncoder().encode(payloadStr);
            if (!idBytes.length || idBytes.length > MAX_SOURCE_ID_BYTES) return '';
            w.write(0, 1); // raw UTF-8
            if (idBytes.length <= 127) {
              w.write(0, 1);
              w.write(idBytes.length, 7);
            } else {
              w.write(1, 1);
              w.write(idBytes.length, 10);
            }
            for (let i = 0; i < idBytes.length; i++) w.write(idBytes[i], 8);
          }
        }
      }
    }

    const hasPage = st.page > 1;
    const hasZoom = st.zoom !== 100;
    const hasVp = st.vp !== null;
    const hasView = hasZoom || hasVp;
    const hasRot = st.rotation !== 0;
    const hasAnns = st.cleanAnns.length > 0;
    const hasOcrState = st.ocrLineIdx >= 0 || st.ocrSel !== null;
    const hasExtra = st.fullscreen || st.isPdf || hasOcrState;

    // 5 primary flags
    w.write(hasPage ? 1 : 0, 1);
    w.write(hasView ? 1 : 0, 1);
    w.write(hasRot ? 1 : 0, 1);
    w.write(hasAnns ? 1 : 0, 1);
    w.write(hasExtra ? 1 : 0, 1);

    if (hasRot) w.write(st.rotation / 90 - 1, 2);
    if (hasPage) writeCompactPos(w, st.page - 1);

    if (hasView) {
      w.write(hasZoom ? 1 : 0, 1);
      if (hasZoom) w.write(nearestZoomV6Idx(st.zoom), 6);
      w.write(hasVp ? 1 : 0, 1);
      if (hasVp) {
        w.write(Math.round((st.vp.vx * 255) / 1000), 8);
        w.write(Math.round((st.vp.vy * 255) / 1000), 8);
      }
    }

    if (hasExtra) {
      w.write(st.fullscreen ? 1 : 0, 1);
      w.write(st.isPdf ? 1 : 0, 1);
      w.write(hasOcrState ? 1 : 0, 1);
      if (hasOcrState) {
        w.write(st.ocrLineIdx >= 0 ? 1 : 0, 1);
        if (st.ocrLineIdx >= 0) writeCompactPos(w, st.ocrLineIdx + 1);
        w.write(st.ocrSel ? 1 : 0, 1);
        if (st.ocrSel) {
          const sameLine = st.ocrLineIdx >= 0 && st.ocrSel.lineIdx === st.ocrLineIdx;
          w.write(sameLine ? 1 : 0, 1);
          if (!sameLine) writeCompactPos(w, st.ocrSel.lineIdx + 1);
          w.write(st.ocrSel.start, 8);
          w.write(st.ocrSel.end - st.ocrSel.start - 1, 6);
        }
      }
    }

    if (hasAnns) {
      const cnt = st.cleanAnns.length;
      if (cnt <= 8) {
        w.write(0, 1);
        w.write(cnt - 1, 3);
      } else {
        w.write(1, 1);
        w.write(cnt - 9, 7);
      }

      const firstColor = st.cleanAnns[0].color;
      let allSamePage = true;
      let allScan = true;
      let allSameColor = true;
      for (let i = 0; i < cnt; i++) {
        const a = st.cleanAnns[i];
        if (a.page !== st.page) allSamePage = false;
        if (a.isOcr1 || a.isOcr2) allScan = false;
        if (a.color !== firstColor) allSameColor = false;
      }

      w.write(allSamePage ? 1 : 0, 1);
      w.write(allScan ? 1 : 0, 1);
      w.write(allSameColor ? 1 : 0, 1);
      if (allSameColor) w.write(ANNOT_COLOR_LIST.indexOf(firstColor), colorBits);

      let prevPage = st.page;
      const hasPrev = [false, false];
      const prevX = [0, 0];
      const prevY = [0, 0];

      for (let i = 0; i < cnt; i++) {
        const a = st.cleanAnns[i];
        w.write(ANNOT_TYPE_LIST.indexOf(a.type), 2);
        if (!allSameColor) w.write(ANNOT_COLOR_LIST.indexOf(a.color), colorBits);
        if (!allScan) {
          w.write(a.isOcr1 ? 1 : 0, 1);
          w.write(a.isOcr2 ? 1 : 0, 1);
        }
        if (!allSamePage) {
          if (a.page === prevPage) {
            w.write(1, 1);
          } else {
            w.write(0, 1);
            writeCompactPos(w, a.page);
            prevPage = a.page;
          }
        }

        const p1 = a.isOcr1 ? 1 : 0;
        const refX1 = hasPrev[p1] ? prevX[p1] : -1;
        if (a.ocrRange && a.isOcr1) {
          writeCoordOrSentinel(w, OCR_RANGE_SENTINEL, refX1);
          writeOcrRange(w, a.ocrRange, st.ocrLineIdx);
        } else {
          if (hasPrev[p1]) {
            writeCoordDelta(w, a.x1, prevX[p1]);
            writeCoordDelta(w, a.y1, prevY[p1]);
          } else {
            w.write(a.x1, 10);
            w.write(a.y1, 10);
          }
          prevX[p1] = a.x1;
          prevY[p1] = a.y1;
          hasPrev[p1] = true;
        }

        if (a.type === 't') {
          if (a.chars) w.write(3, 2);
          w.write(a.enc.codec, 2);
          const len = a.enc.len;
          if (len <= 32) {
            w.write(0, 1);
            w.write(len - 1, 5);
          } else if (len <= 160) {
            w.write(2, 2);
            w.write(len - 33, 7);
          } else {
            w.write(3, 2);
            w.write(len - 161, 9);
          }
          if (a.enc.codec === 2) {
            for (let j = 0; j < a.enc.bytes.length; j++) w.write(a.enc.bytes[j], 8);
          } else {
            w.writeBits(a.enc.bits);
          }
        } else {
          const p2 = a.isOcr2 ? 1 : 0;
          const samePane = p1 === p2;
          const isOcrRangeBox = a.type === 'b' && a.isOcr1 && a.isOcr2 && Boolean(a.ocrRange);
          if (!isOcrRangeBox) {
            const refX2 = samePane && !a.ocrRange ? a.x1 : (hasPrev[p2] ? prevX[p2] : -1);
            const refY2 = samePane && !a.ocrRange ? a.y1 : (hasPrev[p2] ? prevY[p2] : -1);
            if (a.ocrRange2 && a.isOcr2) {
              writeCoordOrSentinel(w, OCR_RANGE_SENTINEL, refX2);
              writeOcrRange(w, a.ocrRange2, st.ocrLineIdx);
            } else {
              if (refX2 >= 0) writeCoordDelta(w, a.x2, refX2);
              else w.write(a.x2, 10);

              if (a.type === 'u') {
                if (samePane && !a.ocrRange && a.y2 === a.y1) {
                  w.write(1, 1);
                } else {
                  w.write(0, 1);
                  if (refY2 >= 0) writeCoordDelta(w, a.y2, refY2);
                  else w.write(a.y2, 10);
                }
              } else {
                if (refY2 >= 0) writeCoordDelta(w, a.y2, refY2);
                else w.write(a.y2, 10);
              }

              if (!samePane || a.ocrRange) {
                prevX[p2] = a.x2;
                prevY[p2] = a.y2;
                hasPrev[p2] = true;
              }
            }
          }

          if (a.type === 'a' || a.type === 'u') {
            // Double-headed arrow escape: curve flag 1 followed by curve value 0 (never
            // emitted by single-ended lines, which only write curve flag 1 when a.c !== 0).
            if (a.type === 'a' && a.a1) {
              w.write(1, 1);
              writeCompactCurveVal(w, 0);
            }
            if (a.c) {
              w.write(1, 1);
              writeCompactCurveVal(w, a.c);
              if (a.ct) {
                w.write(1, 1);
                writeCompactCurveVal(w, a.ct);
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

    return `~${w.toBase64Url()}`;
  }

  function decodeV6Payload(r, tag, S, colorBits = 2) {
    let source = '';
    let sourceId = '';
    let itemId = '';
    let catalogId = 0;

    if (tag === V6_TAG_GPURA) {
      const gid = readCompactGpuraId(r);
      if (!gid || r.hasFailed()) return null;
      source = 'gpura';
      sourceId = String(gid);
      itemId = String(gid);
    } else if (tag === V6_TAG_CATALOG) {
      catalogId = readCompactCatalogId(r);
      if (!catalogId || r.hasFailed()) return null;
      const resolvedKey = resolveCatalogShortId(catalogId);
      if (resolvedKey) {
        const parsed = S.parseItemKey(resolvedKey);
        if (parsed) {
          source = parsed.source;
          sourceId = parsed.sourceId;
          itemId = S.makeItemKey(source, sourceId);
        }
      }
    } else if (tag === V6_TAG_STATELESS) {
      const isTpl = r.read(1) === 1;
      if (isTpl) {
        const tplId = r.read(4);
        const tpl = V6_TEMPLATES[tplId];
        if (!tpl || r.hasFailed()) return null;
        source = tpl.source;
        if (tpl.kind === 'base36_8') {
          const hi = r.read(21);
          const lo = r.read(21);
          if (r.hasFailed() || hi >= 1679616 || lo >= 1679616) return null;
          sourceId = hi.toString(36).padStart(4, '0') + lo.toString(36).padStart(4, '0');
        } else {
          const nums = [];
          for (let i = 0; i < tpl.parts; i++) nums.push(readCompactNonNeg(r));
          if (r.hasFailed()) return null;
          sourceId = tpl.fmt(nums);
        }
        itemId = S.makeItemKey(source, sourceId);
      } else {
        const kind = r.read(4);
        const isPrefixed = kind === V6_STATELESS_PREFIX_KIND;
        if (!isPrefixed) {
          source = S.V5_KIND_TO_SOURCE[kind];
          if (!source) return null;
        }
        let rawPayload = '';
        const isB40 = r.read(1) === 1;
        if (isB40) {
          rawPayload = readBase40String(r);
          if (!rawPayload) return null;
        } else {
          const idLen = r.read(1) === 0 ? r.read(7) : r.read(10);
          if (!idLen || idLen > MAX_SOURCE_ID_BYTES) return null;
          const idBytes = new Uint8Array(idLen);
          for (let i = 0; i < idLen; i++) idBytes[i] = r.read(8);
          if (r.hasFailed()) return null;
          try {
            rawPayload = new TextDecoder('utf-8', { fatal: true }).decode(idBytes).trim();
          } catch (_) {
            return null;
          }
          if (!rawPayload) return null;
        }
        if (isPrefixed) {
          const parsedPref = S.parseItemKey(rawPayload);
          if (!parsedPref || parsedPref.source === 'gpura') return null;
          source = parsedPref.source;
          sourceId = parsedPref.sourceId;
        } else {
          sourceId = rawPayload;
        }
        itemId = S.makeItemKey(source, sourceId);
      }
    } else {
      return null;
    }

    const hasPage = r.read(1) === 1;
    const hasView = r.read(1) === 1;
    const hasRot = r.read(1) === 1;
    const hasAnns = r.read(1) === 1;
    const hasExtra = r.read(1) === 1;

    let rotation = 0;
    if (hasRot) {
      const rIdx = r.read(2);
      if (rIdx > 2) return null;
      rotation = (rIdx + 1) * 90;
    }

    const page = hasPage ? readCompactPos(r) + 1 : 1;

    let zoom = 100;
    let viewport = null;
    if (hasView) {
      if (r.read(1) === 1) {
        const zIdx = r.read(6);
        zoom = ZOOM_V6_TABLE[zIdx] || 100;
      }
      if (r.read(1) === 1) {
        const qx = r.read(8);
        const qy = r.read(8);
        viewport = {
          vx: clampNormCoord(Math.round((qx * 1000) / 255)),
          vy: clampNormCoord(Math.round((qy * 1000) / 255)),
        };
      }
    }

    let fullscreen = false;
    let isPdf = false;
    let ocrLineIdx = -1;
    let ocrSel = null;
    if (hasExtra) {
      fullscreen = r.read(1) === 1;
      isPdf = r.read(1) === 1;
      const hasOcrState = r.read(1) === 1;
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
    }

    const annotations = [];
    if (hasAnns) {
      const cnt = r.read(1) === 0 ? r.read(3) + 1 : r.read(7) + 9;
      if (cnt > MAX_ANNOTATIONS) return null;

      const allSamePage = r.read(1) === 1;
      const allScan = r.read(1) === 1;
      const allSameColor = r.read(1) === 1;
      const readColor = () => ANNOT_COLOR_LIST[r.read(colorBits)] || '';
      const batchColor = allSameColor ? readColor() : 'r';
      if (allSameColor && !batchColor) return null;

      let prevPage = page;
      const hasPrev = [false, false];
      const prevX = [0, 0];
      const prevY = [0, 0];

      for (let i = 0; i < cnt; i++) {
        const type = ANNOT_TYPE_LIST[r.read(2)];
        const color = allSameColor ? batchColor : readColor();
        if (!color) return null;
        const isOcr1 = allScan ? false : r.read(1) === 1;
        const isOcr2 = allScan ? false : r.read(1) === 1;
        const isCross = isOcr1 !== isOcr2;
        const apg = allSamePage ? page : (r.read(1) === 1 ? prevPage : readCompactPos(r));
        prevPage = apg;

        const p1 = isOcr1 ? 1 : 0;
        const refX1 = hasPrev[p1] ? prevX[p1] : -1;
        const rawX1 = readCoordOrSentinel(r, refX1, isOcr1);
        let x1 = 0;
        let y1 = 0;
        let ocrRange = null;
        if (rawX1 === OCR_RANGE_SENTINEL) {
          ocrRange = readOcrRange(r, ocrLineIdx);
          if (!ocrRange) return null;
        } else {
          x1 = rawX1;
          y1 = hasPrev[p1] ? readCoordDelta(r, prevY[p1]) : clampNormCoord(r.read(10));
          prevX[p1] = x1;
          prevY[p1] = y1;
          hasPrev[p1] = true;
        }

        if (type === 't') {
          const rawCodec = r.read(2);
          const isCharCard = rawCodec === 3;
          const codec = isCharCard ? r.read(2) : rawCodec;
          if (codec > 2) return null;
          let len;
          if (r.read(1) === 0) len = r.read(5) + 1;
          else if (r.read(1) === 0) len = r.read(7) + 33;
          else len = r.read(9) + 161;
          if (len > 576) return null;
          const text = decodeTextV6(r, codec, len);
          if (r.hasFailed()) return null;
          if (text) {
            const ann = { page: apg, type: 't', x1, y1, color, text };
            if (isCharCard) ann.chars = true;
            if (ocrRange) ann.ocrRange = ocrRange;
            if (isCross) {
              ann.target = isOcr1 ? 'ocr' : 'scan';
              ann.target2 = isOcr2 ? 'ocr' : 'scan';
            } else if (isOcr1) {
              ann.target = 'ocr';
            }
            annotations.push(ann);
          }
        } else {
          const p2 = isOcr2 ? 1 : 0;
          const samePane = p1 === p2;
          const isOcrRangeBox = type === 'b' && isOcr1 && isOcr2 && Boolean(ocrRange);
          let x2 = 0;
          let y2 = 0;
          let ocrRange2 = null;
          if (!isOcrRangeBox) {
            const refX2 = samePane && !ocrRange ? x1 : (hasPrev[p2] ? prevX[p2] : -1);
            const refY2 = samePane && !ocrRange ? y1 : (hasPrev[p2] ? prevY[p2] : -1);
            const rawX2 = readCoordOrSentinel(r, refX2, isOcr2);
            if (rawX2 === OCR_RANGE_SENTINEL) {
              ocrRange2 = readOcrRange(r, ocrLineIdx);
              if (!ocrRange2) return null;
            } else {
              x2 = rawX2;
              if (type === 'u') {
                if (r.read(1) === 1) y2 = y1;
                else y2 = refY2 >= 0 ? readCoordDelta(r, refY2) : clampNormCoord(r.read(10));
              } else {
                y2 = refY2 >= 0 ? readCoordDelta(r, refY2) : clampNormCoord(r.read(10));
              }
              if (!samePane || ocrRange) {
                prevX[p2] = x2;
                prevY[p2] = y2;
                hasPrev[p2] = true;
              }
            }
          }

          let a1 = false;
          let curve = 0;
          let curveT = 0;
          if ((type === 'a' || type === 'u') && r.read(1) === 1) {
            let cVal = readCompactCurveVal(r);
            if (cVal === null) return null;
            if (type === 'a' && cVal === 0) {
              a1 = true;
              if (r.read(1) === 1) {
                cVal = readCompactCurveVal(r);
                if (cVal === null) return null;
              } else {
                cVal = 0;
              }
            }
            curve = cVal;
            if (curve && r.read(1) === 1) {
              const ctVal = readCompactCurveVal(r);
              if (ctVal === null) return null;
              curveT = ctVal;
            }
          }
          if (isCross || ocrRange || ocrRange2 || Math.hypot(x2 - x1, y2 - y1) >= 5) {
            const ann = { page: apg, type, x1, y1, x2, y2, color };
            if (a1) ann.a1 = true;
            if (ocrRange) ann.ocrRange = ocrRange;
            if (ocrRange2) ann.ocrRange2 = ocrRange2;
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

    if (!r.isCleanEnd()) return null;
    const out = {
      itemId,
      source,
      sourceId,
      viewMode: isPdf ? 'pdf' : 'iiif',
      page,
      zoom,
      viewport,
      fullscreen,
      rotation,
      annotations,
      version: 6,
    };
    if (catalogId > 0) out.catalogId = catalogId;
    if (ocrLineIdx >= 0) out.ocrLineIdx = ocrLineIdx;
    if (ocrSel) out.ocrSel = ocrSel;
    return out;
  }

  function decodeV5Permalink(token, sourcesMod) {
    const S = sourcesMod || Sources;
    if (!token || typeof token !== 'string' || !token.startsWith('~') || !S) return null;
    const r = createBitReader(token.slice(1));
    if (!r) return null;
    const tag = r.read(4);
    if (tag === V6_TAG_EXT) {
      const inner = r.read(2);
      if (r.hasFailed() || inner > 2) return null;
      return decodeV6Payload(r, V6_TAG_CATALOG + inner, S, 4);
    }
    if (tag === V6_TAG_CATALOG || tag === V6_TAG_STATELESS || tag === V6_TAG_GPURA) {
      return decodeV6Payload(r, tag, S, 2);
    }
    return decodeV5Payload(r, tag, S);
  }

  function decodeV6Permalink(token, sourcesMod) {
    if (!isV6Permalink(token)) return null;
    return decodeV5Permalink(token, sourcesMod);
  }

  /**
   * Unified encoder:
   * - External/ad-hoc sources always emit ultra-compact v6 (`~...`, using permanent
   *   catalog short IDs when available and stateless templates/Base40/UTF-8 otherwise).
   * - Granthappura numeric items emit whichever of v6 (`?~...`) vs legacy v1-v4
   *   (`?p=...[&rot=...]`) produces the shorter query string.
   */
  function encodeDocPermalinkAny(opts, deps) {
    const S = (deps && deps.sources) || Sources;
    const P = (deps && deps.parser) || Parser;
    if (!opts) return '';
    const parsed = opts.source && opts.sourceId
      ? { source: opts.source, sourceId: String(opts.sourceId), numericId: opts.source === 'gpura' ? Number(opts.sourceId) : 0 }
      : S && S.parseItemKey(opts.itemId);
    if (!parsed) return '';
    if (parsed.source === 'gpura' && parsed.numericId > 0) {
      const v6 = encodeV6Permalink(opts, { sources: S });
      const needsV6 = Array.isArray(opts.annotations) && opts.annotations.some(
        (a) => a && ((a.type === 'a' && a.a1) || a.ocrRange || a.ocrRange2 || ANNOT_COLOR_LIST.indexOf(a.color) >= 4)
      );
      if (needsV6) return v6;
      const legacy = P ? P.encodeDocPermalink(Object.assign({}, opts, { itemId: parsed.numericId })) : '';
      if (!legacy) return v6;
      if (!v6) return legacy;
      const rot = normalizeRotation(opts.rotation);
      const legacyQsLen = 2 + legacy.length + (rot ? 4 + String(rot).length : 0);
      return v6.length < legacyQsLen ? v6 : legacy;
    }
    return encodeV6Permalink(opts, { sources: S });
  }

  /**
   * Unified decoder: decodes v6 (`~...` tags 12..14), v5 (`~...` tags 0..11),
   * and legacy Granthappura v1-v4 tokens, normalizing `itemId` to a canonical string key.
   */
  function decodeDocPermalinkAny(token, deps) {
    const S = (deps && deps.sources) || Sources;
    const P = (deps && deps.parser) || Parser;
    if (!token || typeof token !== 'string') return null;
    if (token.startsWith('~')) return decodeV5Permalink(token, S);
    const legacy = P ? P.decodeDocPermalink(token) : null;
    if (!legacy) return null;
    return Object.assign({}, legacy, {
      itemId: String(legacy.itemId),
      source: 'gpura',
      sourceId: String(legacy.itemId),
    });
  }

  return {
    WARN_TOKEN_LEN,
    ZOOM_V6_TABLE,
    encodeV5Permalink,
    decodeV5Permalink,
    encodeV6Permalink,
    decodeV6Permalink,
    isV6Permalink,
    registerCatalogShortIds,
    resolveCatalogShortId,
    getCatalogShortId,
    encodeDocPermalinkAny,
    decodeDocPermalinkAny,
  };
});
