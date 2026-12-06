/**
 * Permalink v5 (`?p=~<base64url>`) multi-archive codec for Archive Annotator.
 *
 * Preserves 100% backward compatibility with all existing Granthappura numeric
 * `?p=...` links (v1, v2 `.`, v3 `..`, v4 `...`), while adding a collision-free
 * `~` (RFC 3986 unreserved) prefix for non-Granthappura archives and ad-hoc URLs:
 *
 *   '~' + base64url(
 *     [4-bit sourceKind (0=ia, 1=ws, 2=eap, 3=wc, 4=bsb, 5=tueb, 6=iiif, 7=pdf)]
 *     [1-bit longId | 7-bit or 10-bit UTF-8 byte length]
 *     [UTF-8 bytes of canonical sourceId]
 *     [exact v4 bit-packed state: flags, page, zoom, viewport, ocrState, annotations]
 *   )
 *
 * Example:
 *   encodeMultiArchivePermalink({ itemId: 'ia:in.ernet.dli.2015.367520', page: 42, zoom: 150 })
 *     -> '~...' (~44 chars, round-trips losslessly with all annotations!)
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
    root.GpuraParser.encodeDocPermalinkAny = api.encodeDocPermalinkAny;
    root.GpuraParser.decodeDocPermalinkAny = api.decodeDocPermalinkAny;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Sources, Parser) {
  'use strict';

  const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const B64U_INV = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64U.length; i++) B64U_INV[B64U.charCodeAt(i)] = i;

  const ANNOT_TYPE_LIST = ['b', 'u', 'a', 't'];
  const ANNOT_COLOR_LIST = ['r', 's', 't', 'k'];
  const VALID_ANNOT_TYPES = new Set(ANNOT_TYPE_LIST);
  const VALID_ANNOT_COLORS = new Set(ANNOT_COLOR_LIST);
  const MAX_ANNOTATIONS = 136;
  const MAX_ANNOT_TEXT_LEN = 192;
  const MAX_SOURCE_ID_BYTES = 1023;
  const WARN_TOKEN_LEN = 1800;

  function clampNormCoord(v) {
    const n = Math.round(Number(v) || 0);
    return Math.max(0, Math.min(1000, n));
  }

  function clampCurve(v) {
    const n = Math.round(Number(v) || 0);
    return Math.max(-250, Math.min(250, n));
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

    const page = Math.max(1, Math.min(66081, Math.round(Number(opts.page) || 1)));
    const isPdf = opts.mode === 'pdf' || opts.viewMode === 'pdf';
    const fullscreen = Boolean(opts.fullscreen);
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
        const enc = encodeCompactTextSymbols(a.text);
        if (!enc) continue;
        cleanAnns.push({ page: apg, type: 't', color, isOcr1, isOcr2, x1, y1, enc, chars: Boolean(a.chars) });
      } else {
        const x2 = clampNormCoord(a.x2);
        const y2 = clampNormCoord(a.y2);
        if (!isCross && Math.hypot(x2 - x1, y2 - y1) < 5) continue;
        const curve = a.type === 'a' || a.type === 'u' ? clampCurve(a.c) : 0;
        const curveT = curve ? clampCurve(a.ct) : 0;
        cleanAnns.push({ page: apg, type: a.type, color, isOcr1, isOcr2, x1, y1, x2, y2, c: curve, ct: curveT });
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

    const hasPage = page > 1;
    const hasView = zoom !== 100 || vp !== null;
    const hasAnns = cleanAnns.length > 0;
    const hasOcrState = ocrLineIdx >= 0 || ocrSel !== null;

    const w = createBitWriter();
    // Source header: 4-bit sourceKind + compact UTF-8 length + bytes
    w.write(srcMeta.v5Kind, 4);
    if (idBytes.length <= 127) {
      w.write(0, 1);
      w.write(idBytes.length, 7);
    } else {
      w.write(1, 1);
      w.write(idBytes.length, 10);
    }
    for (let i = 0; i < idBytes.length; i++) w.write(idBytes[i], 8);

    // State payload (identical semantics to v4)
    w.write(hasPage ? 1 : 0, 1);
    w.write(hasView ? 1 : 0, 1);
    w.write(fullscreen ? 1 : 0, 1);
    w.write(isPdf ? 1 : 0, 1);
    w.write(hasAnns ? 1 : 0, 1);
    w.write(hasOcrState ? 1 : 0, 1);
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
    if (hasOcrState) {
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

  function decodeV5Permalink(token, sourcesMod) {
    const S = sourcesMod || Sources;
    if (!token || typeof token !== 'string' || !token.startsWith('~') || !S) return null;
    const r = createBitReader(token.slice(1));
    if (!r) return null;

    const kind = r.read(4);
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

  /**
   * Unified encoder: routes `gpura` numeric items to legacy v1/v3/v4 and all
   * external/ad-hoc sources to collision-free v5 `?p=~...`.
   */
  function encodeDocPermalinkAny(opts, deps) {
    const S = (deps && deps.sources) || Sources;
    const P = (deps && deps.parser) || Parser;
    if (!opts) return '';
    const parsed = opts.source && opts.sourceId
      ? { source: opts.source, sourceId: String(opts.sourceId), numericId: opts.source === 'gpura' ? Number(opts.sourceId) : 0 }
      : S && S.parseItemKey(opts.itemId);
    if (parsed && parsed.source === 'gpura' && parsed.numericId > 0) {
      return P ? P.encodeDocPermalink(Object.assign({}, opts, { itemId: parsed.numericId })) : '';
    }
    return encodeV5Permalink(opts, S);
  }

  /**
   * Unified decoder: decodes v5 (`~...`) and legacy v1–v4 tokens, normalizing
   * `itemId` to a canonical string key (`'15039'` or `'ia:...'`).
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
    encodeV5Permalink,
    decodeV5Permalink,
    encodeDocPermalinkAny,
    decodeDocPermalinkAny,
  };
});
