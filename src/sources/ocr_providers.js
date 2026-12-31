/**
 * Multi-source OCR providers for Archive Annotator.
 *
 * Every provider adapts its upstream format into the uniform `normalizeOcrPage`
 * shape (`{ width, height, regions, lines, sourceCounts, uncertainCount, unplaced }`)
 * so side-by-side reading, whole-document OCR Find, cross-pane annotations, and
 * Unicode character breakdown work transparently across repositories:
 *   - `ia`: Internet Archive `*_hocr_pageindex.json.gz` + `*_hocr_searchtext.txt.gz`
 *           (sliced on raw UTF-8 `Uint8Array` bytes BEFORE TextDecoder!) with
 *           `*_djvu.txt` form-feed fallback.
 *   - `ws`: Malayalam / multilingual Wikisource human-proofread `താൾ:<file>/<N>`.
 *   - `hocr`: Bavarian State Library (BSB) & IIIF per-canvas `text/vnd.hocr+html`
 *           with exact `[x, y, w, h]` scan bounding boxes!
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveOcr = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const bookCache = new Map();
  const pageCache = new Map();
  const PAGE_CACHE_MAX = 120;

  function makeSearchableOcrPage(canvas, rawLines) {
    const cleanLines = (Array.isArray(rawLines) ? rawLines : [])
      .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const text = cleanLines.join(' ');
    return {
      pageId: `p${String(canvas).padStart(3, '0')}`,
      canvas: Number(canvas),
      text,
      lower: text.toLowerCase(),
      lines: cleanLines.map((t) => ({ text: t, breakNo: false })),
    };
  }

  function cachePage(key, promise) {
    pageCache.set(key, promise);
    if (pageCache.size > PAGE_CACHE_MAX) {
      pageCache.delete(pageCache.keys().next().value);
    }
  }

  /**
   * Decompresses a gzipped `ArrayBuffer` / `Uint8Array` into a raw `Uint8Array`
   * using the native browser `DecompressionStream('gzip')` API.
   */
  async function gunzipToBytes(rawBuf) {
    const bytes = rawBuf instanceof Uint8Array ? rawBuf : new Uint8Array(rawBuf);
    // If server already transparently decoded gzip (missing 0x1F 0x8B magic), return as-is.
    if (bytes.length >= 2 && !(bytes[0] === 0x1f && bytes[1] === 0x8b)) {
      return bytes;
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser lacks DecompressionStream("gzip") needed for Internet Archive OCR.');
    }
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const outBuf = await new Response(stream).arrayBuffer();
    return new Uint8Array(outBuf);
  }

  /**
   * Converts plain multi-line page text (bbox-less OCR from IA or Wikisource)
   * into the normalized `{ width: 0, height: 0, regions, lines, ... }` format.
   */
  function plainTextToOcrPage(text, pageTag, srcTag, isUncertain) {
    const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!normalized) {
      return { width: 0, height: 0, regions: [], lines: [], sourceCounts: {}, uncertainCount: 0, unplaced: 0 };
    }
    const rawParas = normalized.split(/\n{2,}/);
    const regions = [];
    const lines = [];
    let lineSeq = 0;

    for (let p = 0; p < rawParas.length; p++) {
      const rawLines = rawParas[p]
        .split('\n')
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (!rawLines.length) continue;
      const regLines = [];
      for (let i = 0; i < rawLines.length; i++) {
        lineSeq++;
        const ln = {
          id: `${pageTag}_l${lineSeq}`,
          text: rawLines[i],
          bbox: null,
          src: srcTag,
          uncertain: Boolean(isUncertain),
        };
        regLines.push(ln);
        lines.push(ln);
      }
      regions.push({ type: 'paragraph', handwritten: false, lines: regLines });
    }

    return {
      width: 0,
      height: 0,
      regions,
      lines,
      sourceCounts: lines.length ? { [srcTag]: lines.length } : {},
      uncertainCount: isUncertain ? lines.length : 0,
      unplaced: 0,
    };
  }

  /**
   * Extracts `[x, y, w, h]` from an hOCR `title="bbox x0 y0 x1 y1; ..."` string.
   *
   * Example:
   *   parseHocrBbox('bbox 120 300 840 352; x_wconf 91') -> [120, 300, 720, 52]
   */
  function parseHocrBbox(titleAttr) {
    const m = String(titleAttr || '').match(/\bbbox\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/i);
    if (!m) return null;
    const x0 = Number(m[1]);
    const y0 = Number(m[2]);
    const x1 = Number(m[3]);
    const y1 = Number(m[4]);
    if (x1 <= x0 || y1 <= y0) return null;
    return [x0, y0, x1 - x0, y1 - y0];
  }

  /**
   * Parses a standard hOCR HTML/XHTML page (e.g., BSB MDZ `text/vnd.hocr+html`)
   * into normalized regions and lines with scan-pixel bounding boxes.
   * Works in both browser (`DOMParser`) and Node tests (regex fallback).
   */
  function parseHocrHtml(html, pageTag) {
    const raw = String(html || '');
    if (!raw.trim()) {
      return { width: 0, height: 0, regions: [], lines: [], sourceCounts: {}, uncertainCount: 0, unplaced: 0 };
    }

    let pageW = 0;
    let pageH = 0;
    const regions = [];
    const lines = [];
    let lineSeq = 0;

    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(raw, 'text/html');
      const pageEl = doc.querySelector('.ocr_page');
      if (pageEl) {
        const pb = parseHocrBbox(pageEl.getAttribute('title'));
        if (pb) {
          pageW = pb[0] + pb[2];
          pageH = pb[1] + pb[3];
        }
      }
      const paraEls = doc.querySelectorAll('.ocr_par');
      const containers = paraEls.length ? Array.from(paraEls) : [doc.body];
      for (let c = 0; c < containers.length; c++) {
        const lineEls = containers[c].querySelectorAll('.ocr_line, .ocr_header, .ocr_caption');
        const regLines = [];
        for (let i = 0; i < lineEls.length; i++) {
          const el = lineEls[i];
          const text = String(el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          lineSeq++;
          const bbox = parseHocrBbox(el.getAttribute('title'));
          const ln = {
            id: `${pageTag}_l${lineSeq}`,
            text,
            bbox,
            src: 'hocr',
            uncertain: false,
          };
          regLines.push(ln);
          lines.push(ln);
        }
        if (regLines.length) {
          regions.push({ type: 'paragraph', handwritten: false, lines: regLines });
        }
      }
    } else {
      // Lightweight fallback for Node unit tests
      const pageMatch = raw.match(/class=["'][^"']*ocr_page[^"']*["'][^>]*title=["']([^"']+)["']/i);
      if (pageMatch) {
        const pb = parseHocrBbox(pageMatch[1]);
        if (pb) {
          pageW = pb[0] + pb[2];
          pageH = pb[1] + pb[3];
        }
      }
      const lineRe = /<span[^>]*class=["'][^"']*ocr_(?:line|header|caption)[^"']*["'][^>]*title=["']([^"']*)["'][^>]*>([\s\S]*?)<\/span>(?=\s*(?:<span[^>]*class=["'][^"']*ocr_(?:line|header|caption)|<\/p>|<\/div>|$))/gi;
      const regLines = [];
      let m;
      while ((m = lineRe.exec(raw)) !== null) {
        const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        lineSeq++;
        const ln = {
          id: `${pageTag}_l${lineSeq}`,
          text,
          bbox: parseHocrBbox(m[1]),
          src: 'hocr',
          uncertain: false,
        };
        regLines.push(ln);
        lines.push(ln);
      }
      if (regLines.length) regions.push({ type: 'paragraph', handwritten: false, lines: regLines });
    }

    return {
      width: pageW,
      height: pageH,
      regions,
      lines,
      sourceCounts: lines.length ? { hocr: lines.length } : {},
      uncertainCount: 0,
      unplaced: 0,
    };
  }

  /**
   * Slices Internet Archive `*_hocr_searchtext.txt.gz` using `*_hocr_pageindex.json.gz`
   * `[textStart, textEnd, ...]` entries.
   *
   * IA's Python hOCR builder emits Unicode codepoint offsets (not UTF-8 byte offsets),
   * so slicing raw bytes drifts progressively after any multi-byte diacritic or Indic
   * script characters. We auto-detect whether `maxEnd` matches decoded string length,
   * Unicode codepoint count (when non-BMP surrogate pairs exist), or raw UTF-8 bytes
   * so every IA archive aligns to the exact page with zero drift.
   */
  function sliceIaPageTexts(pageIndexArr, searchTextBytes) {
    const decoder = new TextDecoder('utf-8');
    const out = new Map();
    const arr = Array.isArray(pageIndexArr) ? pageIndexArr : [];
    if (!arr.length || !searchTextBytes || !searchTextBytes.length) return out;

    const fullText = decoder.decode(searchTextBytes);
    let maxEnd = 0;
    for (let i = 0; i < arr.length; i++) {
      const entry = arr[i];
      if (Array.isArray(entry) && entry.length >= 2) {
        const end = Number(entry[1]) || 0;
        if (end > maxEnd) maxEnd = end;
      }
    }

    const byteDist = Math.abs(maxEnd - searchTextBytes.length);
    const utf16Dist = Math.abs(maxEnd - fullText.length);

    // Prefer decoded Unicode offsets whenever they fit as well as or better than byte length.
    if (utf16Dist <= byteDist) {
      // Check for astral (non-BMP) surrogate pairs only if needed
      let codePoints = null;
      if (/[\uD800-\uDBFF]/.test(fullText)) {
        const cps = Array.from(fullText);
        if (Math.abs(maxEnd - cps.length) < utf16Dist) {
          codePoints = cps;
        }
      }
      for (let i = 0; i < arr.length; i++) {
        const entry = arr[i];
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const start = Math.max(0, Number(entry[0]) || 0);
        const end = Math.min(codePoints ? codePoints.length : fullText.length, Number(entry[1]) || 0);
        if (end <= start) continue;
        const text = (codePoints ? codePoints.slice(start, end).join('') : fullText.slice(start, end)).trim();
        if (text) out.set(i + 1, text);
      }
      return out;
    }

    // Legacy byte-indexed fallback
    for (let i = 0; i < arr.length; i++) {
      const entry = arr[i];
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const start = Math.max(0, Number(entry[0]) || 0);
      const end = Math.min(searchTextBytes.length, Number(entry[1]) || 0);
      if (end <= start) continue;
      const text = decoder.decode(searchTextBytes.subarray(start, end)).trim();
      if (text) out.set(i + 1, text);
    }
    return out;
  }

  /**
   * Parses a single-page Internet Archive DjVu XML document (from
   * `BookReaderGetTextWrapper.php?...&mode=djvu_xml&page=<0-based>`) into
   * normalized `{ width, height, regions, lines }` with exact `[x, y, w, h]`
   * scan bounding boxes computed from `<WORD coords="x0,y1,x1,y0[,baseline]">`.
   */
  function parseDjvuXml(xmlText, pageTag) {
    const raw = String(xmlText || '');
    if (!raw.trim()) {
      return { width: 0, height: 0, regions: [], lines: [], sourceCounts: {}, uncertainCount: 0, unplaced: 0 };
    }

    let pageW = 0;
    let pageH = 0;
    const regions = [];
    const lines = [];
    let lineSeq = 0;

    const parseCoords = (attr) => {
      const parts = String(attr || '')
        .split(',')
        .map((n) => Number(n));
      if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) return null;
      const x0 = Math.min(parts[0], parts[2]);
      const x1 = Math.max(parts[0], parts[2]);
      const y0 = Math.min(parts[1], parts[3]);
      const y1 = Math.max(parts[1], parts[3]);
      if (x1 <= x0 || y1 <= y0) return null;
      return [x0, y0, x1, y1];
    };

    const decodeEntities = (s) =>
      String(s || '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&amp;/g, '&');

    if (typeof DOMParser !== 'undefined') {
      let doc = new DOMParser().parseFromString(raw, 'text/xml');
      if (doc.querySelector('parsererror')) {
        doc = new DOMParser().parseFromString(raw, 'text/html');
      }
      const objEl = doc.querySelector('OBJECT, object');
      if (objEl) {
        pageW = Number(objEl.getAttribute('width')) || 0;
        pageH = Number(objEl.getAttribute('height')) || 0;
      }
      const paraEls = doc.querySelectorAll('PARAGRAPH, paragraph');
      const containers = paraEls.length ? Array.from(paraEls) : [doc];
      for (let c = 0; c < containers.length; c++) {
        const lineEls = containers[c].querySelectorAll('LINE, line');
        const regLines = [];
        for (let i = 0; i < lineEls.length; i++) {
          const wordEls = lineEls[i].querySelectorAll('WORD, word');
          const tokens = [];
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (let w = 0; w < wordEls.length; w++) {
            const t = String(wordEls[w].textContent || '').replace(/\s+/g, ' ').trim();
            if (!t) continue;
            tokens.push(t);
            const b = parseCoords(wordEls[w].getAttribute('coords'));
            if (b) {
              if (b[0] < minX) minX = b[0];
              if (b[1] < minY) minY = b[1];
              if (b[2] > maxX) maxX = b[2];
              if (b[3] > maxY) maxY = b[3];
            }
          }
          const text = tokens.join(' ').trim();
          if (!text) continue;
          lineSeq++;
          const bbox =
            Number.isFinite(minX) && maxX > minX && maxY > minY
              ? [minX, minY, maxX - minX, maxY - minY]
              : null;
          const ln = {
            id: `${pageTag}_l${lineSeq}`,
            text,
            bbox,
            src: 'ia-ocr',
            uncertain: false,
          };
          regLines.push(ln);
          lines.push(ln);
        }
        if (regLines.length) {
          regions.push({ type: 'paragraph', handwritten: false, lines: regLines });
        }
      }
    } else {
      // Lightweight fallback for Node unit tests
      const objM = raw.match(/<OBJECT\b[^>]*>/i);
      if (objM) {
        const wm = objM[0].match(/\bwidth=["'](\d+)["']/i);
        const hm = objM[0].match(/\bheight=["'](\d+)["']/i);
        if (wm) pageW = Number(wm[1]) || 0;
        if (hm) pageH = Number(hm[1]) || 0;
      }
      const paraBlocks = raw.match(/<PARAGRAPH\b[^>]*>[\s\S]*?<\/PARAGRAPH>/gi) || [raw];
      for (let p = 0; p < paraBlocks.length; p++) {
        const lineBlocks = paraBlocks[p].match(/<LINE\b[^>]*>[\s\S]*?<\/LINE>/gi) || [];
        const regLines = [];
        for (let i = 0; i < lineBlocks.length; i++) {
          const wordRe = /<WORD\b[^>]*\bcoords=["']([^"']+)["'][^>]*>([\s\S]*?)<\/WORD>/gi;
          const tokens = [];
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          let wm;
          while ((wm = wordRe.exec(lineBlocks[i])) !== null) {
            const t = decodeEntities(wm[2]).replace(/\s+/g, ' ').trim();
            if (!t) continue;
            tokens.push(t);
            const b = parseCoords(wm[1]);
            if (b) {
              if (b[0] < minX) minX = b[0];
              if (b[1] < minY) minY = b[1];
              if (b[2] > maxX) maxX = b[2];
              if (b[3] > maxY) maxY = b[3];
            }
          }
          const text = tokens.join(' ').trim();
          if (!text) continue;
          lineSeq++;
          const bbox =
            Number.isFinite(minX) && maxX > minX && maxY > minY
              ? [minX, minY, maxX - minX, maxY - minY]
              : null;
          const ln = {
            id: `${pageTag}_l${lineSeq}`,
            text,
            bbox,
            src: 'ia-ocr',
            uncertain: false,
          };
          regLines.push(ln);
          lines.push(ln);
        }
        if (regLines.length) {
          regions.push({ type: 'paragraph', handwritten: false, lines: regLines });
        }
      }
    }

    return {
      width: pageW,
      height: pageH,
      regions,
      lines,
      sourceCounts: lines.length ? { 'ia-ocr': lines.length } : {},
      uncertainCount: 0,
      unplaced: 0,
    };
  }

  /**
   * Extracts clean proofread text lines from Wikisource `action=parse` HTML.
   */
  function extractWikisourcePageText(html) {
    const raw = String(html || '');
    if (!raw.trim()) return '';
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(raw, 'text/html');
      doc.querySelectorAll('.prp-page-qualityheader, .prp-page-header, .prp-page-footer, style, script, .mw-editsection').forEach((n) => n.remove());
      const content =
        doc.querySelector('.pagetext') ||
        doc.querySelector('.prp-page-content') ||
        doc.querySelector('.mw-parser-output') ||
        doc.body;
      // Preserve paragraph boundaries from <p>, <br>, <div>, <li>
      content.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
      const blocks = [];
      content.querySelectorAll('p, h1, h2, h3, h4, li, blockquote, pre').forEach((el) => {
        const t = String(el.textContent || '').trim();
        if (t) blocks.push(t);
      });
      if (blocks.length) return blocks.join('\n\n');
      return String(content.textContent || '').trim();
    }
    return raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|h\d|li)>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Creates an OcrProvider instance for a non-Granthappura document.
   * Returned contract matches what `renderDocumentViewer` needs:
   *   - `id`, `sourceLabel`, `trustTier` (`'proofread'|'ocr'|'auto'`), `defaultExpanded`
   *   - `loadBook()` -> `{ pagesByCanvas, textCanvases, textCanvasSet, sourceLabel, trustTier }`
   *   - `loadPage(canvas)` -> normalized OCR page object
   *   - `loadFullText(book)` -> `[{ canvas, lines }]` for whole-book Find
   */
  function createExternalOcrProvider(ocrMeta) {
    if (!ocrMeta || !ocrMeta.kind) return null;

    // 1. Internet Archive OCR:
    //    - Primary per-page renderer: BookReaderGetTextWrapper DjVuXML (`ACAO: *`),
    //      which delivers exact page alignment AND scan-pixel line bounding boxes
    //      for both modern HOCR and legacy DLI/ABBYY books!
    //    - Fallback per-page & instant local whole-book Find: codepoint-sliced
    //      `*_hocr_pageindex.json.gz` + `*_hocr_searchtext.txt.gz`.
    //    - Whole-book Find fallback for DjVu/ABBYY books without hOCR index:
    //      live IA `inside.php` (`ACAO: *`).
    if (ocrMeta.kind === 'ia') {
      const cacheKey = `ia:${ocrMeta.id}`;
      const hasHocrIndex = Boolean(ocrMeta.pageIndexUrl && ocrMeta.searchTextUrl);
      const hasDjvuXml = Boolean(ocrMeta.server && ocrMeta.dir && ocrMeta.djvuXmlName);
      let pageTextMapPromise = null;

      const ensureIaTexts = () => {
        if (pageTextMapPromise) return pageTextMapPromise;
        pageTextMapPromise = (async () => {
          if (hasHocrIndex) {
            const [idxResp, txtResp] = await Promise.all([
              fetch(ocrMeta.pageIndexUrl),
              fetch(ocrMeta.searchTextUrl),
            ]);
            if (idxResp.ok && txtResp.ok) {
              const [idxBytes, txtBytes] = await Promise.all([
                gunzipToBytes(await idxResp.arrayBuffer()),
                gunzipToBytes(await txtResp.arrayBuffer()),
              ]);
              const idxJson = JSON.parse(new TextDecoder('utf-8').decode(idxBytes));
              return sliceIaPageTexts(idxJson, txtBytes);
            }
          }
          if (ocrMeta.djvuTxtUrl) {
            const resp = await fetch(ocrMeta.djvuTxtUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status} loading OCR text`);
            const full = await resp.text();
            const chunks = full.split('\f');
            const out = new Map();
            // Only treat _djvu.txt as page-indexed when it actually contains form-feed breaks
            // (or the book is a 1-page document); otherwise never dump all pages onto page 1.
            if (chunks.length > 1 || (ocrMeta.totalPages && ocrMeta.totalPages <= 1)) {
              for (let i = 0; i < chunks.length; i++) {
                const t = chunks[i].trim();
                if (t) out.set(i + 1, t);
              }
            }
            return out;
          }
          return new Map();
        })();
        pageTextMapPromise.catch(() => {
          pageTextMapPromise = null;
        });
        return pageTextMapPromise;
      };

      const fetchDjvuXmlPage = (canvas) => {
        const pKey = `${cacheKey}/djvu/${canvas}`;
        if (pageCache.has(pKey)) return pageCache.get(pKey);
        const xmlPath = `${ocrMeta.dir}/${ocrMeta.djvuXmlName}`;
        const url =
          `https://${ocrMeta.server}/BookReader/BookReaderGetTextWrapper.php` +
          `?path=${encodeURIComponent(xmlPath)}&mode=djvu_xml&page=${Math.max(0, canvas - 1)}`;
        const p = fetch(url)
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.text();
          })
          .then((xml) => parseDjvuXml(xml, `ia_p${canvas}`));
        p.catch(() => pageCache.delete(pKey));
        cachePage(pKey, p);
        return p;
      };

      const formatIaSourceLabel = () => {
        const raw = String(ocrMeta.ocrEngine || '').toLowerCase();
        const engs = Array.isArray(ocrMeta.ocrEngines) ? ocrMeta.ocrEngines : [];
        if (raw && !raw.includes('not currently ocrable')) {
          if (raw.includes('google') && raw.includes('vision')) {
            return 'Internet Archive auto-OCR (Google Cloud Vision)';
          }
          if (raw.includes('tesseract')) return 'Internet Archive auto-OCR (Tesseract)';
          if (raw.includes('abbyy') || raw.includes('finereader')) {
            return 'Internet Archive auto-OCR (ABBYY FineReader)';
          }
        }
        if (engs.includes('gcv')) return 'Internet Archive auto-OCR (Google Cloud Vision)';
        if (engs.includes('tesseract')) return 'Internet Archive auto-OCR (Tesseract)';
        if (engs.includes('abbyy')) return 'Internet Archive auto-OCR (ABBYY FineReader)';
        return 'Internet Archive (auto-OCR)';
      };
      const iaSourceLabel = formatIaSourceLabel();

      return {
        id: cacheKey,
        sourceLabel: iaSourceLabel,
        trustTier: 'auto',
        defaultExpanded: false,
        supportsExactSeq: Boolean(hasHocrIndex),
        async loadBook() {
          if (bookCache.has(cacheKey)) return bookCache.get(cacheKey);
          const p = (async () => {
            const pagesByCanvas = new Map();
            const textCanvases = [];
            if (hasHocrIndex) {
              try {
                const textMap = await ensureIaTexts();
                textMap.forEach((txt, canvas) => {
                  const lineCount = txt.split('\n').filter((s) => s.trim()).length;
                  pagesByCanvas.set(canvas, { id: `p${canvas}`, lines: lineCount });
                  if (lineCount > 0) textCanvases.push(canvas);
                });
                textCanvases.sort((a, b) => a - b);
              } catch (_) {}
            }
            if (!textCanvases.length && hasDjvuXml && ocrMeta.totalPages > 0) {
              for (let c = 1; c <= ocrMeta.totalPages; c++) {
                pagesByCanvas.set(c, { id: `p${c}`, lines: 1 });
                textCanvases.push(c);
              }
            }
            return {
              pagesByCanvas,
              textCanvases,
              textCanvasSet: new Set(textCanvases),
              sourceLabel: iaSourceLabel,
              trustTier: 'auto',
            };
          })();
          p.catch(() => bookCache.delete(cacheKey));
          bookCache.set(cacheKey, p);
          return p;
        },
        async loadPage(canvas) {
          if (hasDjvuXml) {
            try {
              const parsed = await fetchDjvuXmlPage(canvas);
              if (parsed && parsed.lines.length > 0) return parsed;
            } catch (_) {}
          }
          if (hasHocrIndex || ocrMeta.djvuTxtUrl) {
            const textMap = await ensureIaTexts();
            return plainTextToOcrPage(textMap.get(canvas) || '', `ia_p${canvas}`, 'ia-ocr', false);
          }
          return plainTextToOcrPage('', `ia_p${canvas}`, 'ia-ocr', false);
        },
        async loadFullText() {
          if (!hasHocrIndex) return [];
          const textMap = await ensureIaTexts();
          const out = [];
          textMap.forEach((txt, canvas) => {
            const lines = txt.split('\n');
            const rec = makeSearchableOcrPage(canvas, lines);
            if (rec.text) out.push(rec);
          });
          out.sort((a, b) => a.canvas - b.canvas);
          return out;
        },
        // Live whole-book search fallback via IA `inside.php` when hOCR bulk text is absent
        searchBook:
          !hasHocrIndex && ocrMeta.server && ocrMeta.dir && ocrMeta.insideDocStem
            ? async (rawQuery) => {
                const CS = typeof ArchiveContentSearch !== 'undefined' ? ArchiveContentSearch : null;
                const variants = CS ? CS.expandQueryVariants(rawQuery) : [String(rawQuery || '').trim()];
                const pageMap = new Map();
                for (let v = 0; v < variants.length; v++) {
                  const q = variants[v];
                  if (!q) continue;
                  const u =
                    `https://${ocrMeta.server}/fulltext/inside.php` +
                    `?item_id=${encodeURIComponent(ocrMeta.id)}` +
                    `&doc=${encodeURIComponent(ocrMeta.insideDocStem)}` +
                    `&path=${encodeURIComponent(ocrMeta.dir)}` +
                    `&q=${encodeURIComponent(q)}`;
                  const resp = await fetch(u);
                  if (!resp.ok) continue;
                  const data = await resp.json();
                  const rawMatches = Array.isArray(data && data.matches) ? data.matches : [];
                  for (let i = 0; i < rawMatches.length; i++) {
                    const m = rawMatches[i];
                    const par = Array.isArray(m.par) && m.par[0] ? m.par[0] : null;
                    const rawPage = par && par.page !== undefined ? Number(par.page) : NaN;
                    if (!Number.isFinite(rawPage) || rawPage < 0) continue;
                    const canvas = Math.round(rawPage) + 1;
                    const prev = pageMap.get(canvas);
                    const snip = String(m.text || '')
                      .replace(/<\/?IA_FTS_MATCH>|\{\{\{?|\}\}\}?/gi, '')
                      .replace(/\s+/g, ' ')
                      .trim()
                      .slice(0, 90);
                    if (prev) {
                      prev.hits += 1;
                    } else {
                      pageMap.set(canvas, { canvas, pageId: `p${canvas}`, hits: 1, snippet: snip });
                    }
                  }
                  if (pageMap.size > 0) break;
                }
                const matches = [...pageMap.values()].sort((a, b) => a.canvas - b.canvas);
                const totalHits = matches.reduce((sum, m) => sum + m.hits, 0);
                return { query: rawQuery, matches, totalHits, pageMap };
              }
            : null,
      };
    }

    // 2. Malayalam / Multilingual Wikisource proofread `Page:` pages
    if (ocrMeta.kind === 'ws') {
      const cacheKey = `ws:${ocrMeta.wikiHost}:${ocrMeta.file}`;
      const apiBase = `https://${ocrMeta.wikiHost}/w/api.php`;

      return {
        id: cacheKey,
        sourceLabel: 'Wikisource (proofread)',
        trustTier: 'proofread',
        defaultExpanded: true,
        supportsExactSeq: true,
        async loadBook() {
          if (bookCache.has(cacheKey)) return bookCache.get(cacheKey);
          const p = (async () => {
            // Enumerate existing proofread Page:<file>/<N> subpages (namespace 106 on ml.wikisource)
            const pagesByCanvas = new Map();
            const textCanvases = [];
            let apcontinue = '';
            for (let step = 0; step < 6; step++) {
              const params = new URLSearchParams({
                action: 'query',
                list: 'allpages',
                apnamespace: '106',
                apprefix: `${ocrMeta.file}/`,
                aplimit: '500',
                format: 'json',
                origin: '*',
              });
              if (apcontinue) params.set('apcontinue', apcontinue);
              const resp = await fetch(`${apiBase}?${params.toString()}`);
              if (!resp.ok) break;
              const data = await resp.json();
              const list = (data && data.query && data.query.allpages) || [];
              for (let i = 0; i < list.length; i++) {
                const m = String(list[i].title || '').match(/\/(\d+)$/);
                if (!m) continue;
                const canvas = Number(m[1]);
                if (canvas >= 1 && !pagesByCanvas.has(canvas)) {
                  pagesByCanvas.set(canvas, { id: list[i].title, lines: 1 });
                  textCanvases.push(canvas);
                }
              }
              apcontinue = (data && data.continue && data.continue.apcontinue) || '';
              if (!apcontinue) break;
            }
            textCanvases.sort((a, b) => a - b);
            return {
              pagesByCanvas,
              textCanvases,
              textCanvasSet: new Set(textCanvases),
              sourceLabel: 'Wikisource (proofread)',
              trustTier: 'proofread',
            };
          })();
          p.catch(() => bookCache.delete(cacheKey));
          bookCache.set(cacheKey, p);
          return p;
        },
        async loadPage(canvas) {
          const pKey = `${cacheKey}/${canvas}`;
          if (pageCache.has(pKey)) return pageCache.get(pKey);
          const pageTitle = `${ocrMeta.pageNs}:${ocrMeta.file}/${canvas}`;
          const url =
            `${apiBase}?` +
            new URLSearchParams({
              action: 'parse',
              page: pageTitle,
              prop: 'text',
              disableeditsection: '1',
              format: 'json',
              origin: '*',
            }).toString();
          const p = fetch(url)
            .then((r) => {
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              return r.json();
            })
            .then((data) => {
              const html = (data && data.parse && data.parse.text && data.parse.text['*']) || '';
              const txt = extractWikisourcePageText(html);
              return plainTextToOcrPage(txt, `ws_p${canvas}`, 'wikisource', false);
            });
          p.catch(() => pageCache.delete(pKey));
          cachePage(pKey, p);
          return p;
        },
        async loadFullText(book) {
          // Batch-fetch wikitext/content via MediaWiki API (50 pages per request)
          const canvases = (book && book.textCanvases) || [];
          const out = [];
          const BATCH = 40;
          for (let i = 0; i < Math.min(canvases.length, 400); i += BATCH) {
            const slice = canvases.slice(i, i + BATCH);
            const titles = slice.map((c) => `${ocrMeta.pageNs}:${ocrMeta.file}/${c}`).join('|');
            const url =
              `${apiBase}?` +
              new URLSearchParams({
                action: 'query',
                titles,
                prop: 'revisions',
                rvprop: 'content',
                rvslots: 'main',
                format: 'json',
                origin: '*',
              }).toString();
            try {
              const resp = await fetch(url);
              if (!resp.ok) continue;
              const data = await resp.json();
              const pages = (data && data.query && data.query.pages) || {};
              Object.values(pages).forEach((pg) => {
                const m = String(pg.title || '').match(/\/(\d+)$/);
                const rev = pg.revisions && pg.revisions[0];
                const rawWikitext = (rev && rev.slots && rev.slots.main && rev.slots.main['*']) || '';
                if (!m || !rawWikitext) return;
                const clean = rawWikitext
                  .replace(/<noinclude>[\s\S]*?<\/noinclude>/gi, '')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1');
                const rec = makeSearchableOcrPage(Number(m[1]), clean.split('\n'));
                if (rec.text) out.push(rec);
              });
            } catch (_) {}
          }
          out.sort((a, b) => a.canvas - b.canvas);
          return out;
        },
      };
    }

    // 3. Per-canvas IIIF hOCR (BSB MDZ `api.digitale-sammlungen.de/ocr/<id>/<N>` with real bboxes!)
    if (ocrMeta.kind === 'hocr') {
      const rawPages = Array.isArray(ocrMeta.pages) ? ocrMeta.pages : [];
      const pagesByCanvas = new Map();
      const textCanvases = [];
      for (let i = 0; i < rawPages.length; i++) {
        if (rawPages[i] && rawPages[i].ocrUrl) {
          pagesByCanvas.set(i + 1, { id: rawPages[i].ocrUrl, lines: 1 });
          textCanvases.push(i + 1);
        }
      }
      const label = ocrMeta.sourceLabel || 'Archive OCR';
      const cacheKey = `hocr:${rawPages[0] ? rawPages[0].ocrUrl : 'unknown'}`;

      return {
        id: cacheKey,
        sourceLabel: label,
        trustTier: 'ocr',
        defaultExpanded: false,
        supportsExactSeq: true,
        async loadBook() {
          return {
            pagesByCanvas,
            textCanvases,
            textCanvasSet: new Set(textCanvases),
            sourceLabel: label,
            trustTier: 'ocr',
          };
        },
        async loadPage(canvas) {
          const info = pagesByCanvas.get(canvas);
          if (!info || !info.id) {
            return { width: 0, height: 0, regions: [], lines: [], sourceCounts: {}, uncertainCount: 0, unplaced: 0 };
          }
          const pKey = `hocr:${info.id}`;
          if (pageCache.has(pKey)) return pageCache.get(pKey);
          const p = fetch(info.id)
            .then((r) => {
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              return r.text();
            })
            .then((html) => parseHocrHtml(html, `hocr_p${canvas}`));
          p.catch(() => pageCache.delete(pKey));
          cachePage(pKey, p);
          return p;
        },
        async loadFullText() {
          // On-demand per-page hOCR: fetch in polite small batches (capped to avoid hammering BSB)
          const out = [];
          const maxPages = Math.min(textCanvases.length, 250);
          let cursor = 0;
          const worker = async () => {
            while (cursor < maxPages) {
              const c = textCanvases[cursor++];
              try {
                const pg = await this.loadPage(c);
                if (pg && pg.lines.length) {
                  const rec = makeSearchableOcrPage(
                    c,
                    pg.lines.map((l) => l.text)
                  );
                  if (rec.text) out.push(rec);
                }
              } catch (_) {}
            }
          };
          await Promise.all([worker(), worker(), worker()]);
          out.sort((a, b) => a.canvas - b.canvas);
          return out;
        },
      };
    }

    // 4. Inline scholarly editions & translations (e.g., SRITE Kerala Syriac,
    //    Vattezhuttu, and Cochin Hebrew inscriptions delivered alongside photos).
    if (ocrMeta.kind === 'inline') {
      const label = ocrMeta.sourceLabel || 'Scholarly Transcription';
      const srcTag = ocrMeta.srcTag || 'srite-text';
      const sharedText = String(ocrMeta.sharedText || '').trim();
      const totalPages = Math.max(1, Number(ocrMeta.totalPages) || 1);
      const rawPages = Array.isArray(ocrMeta.pages) ? ocrMeta.pages : [];
      const textByCanvas = new Map();
      for (let i = 0; i < rawPages.length; i++) {
        const entry = rawPages[i];
        if (!entry) continue;
        const c = Number(entry.canvas) || i + 1;
        const txt = String(entry.text || '').trim();
        if (txt) textByCanvas.set(c, txt);
      }
      if (!textByCanvas.size && sharedText) {
        for (let c = 1; c <= totalPages; c++) textByCanvas.set(c, sharedText);
      }
      const pagesByCanvas = new Map();
      const textCanvases = [];
      textByCanvas.forEach((txt, c) => {
        const lc = txt.split('\n').filter((s) => s.trim()).length;
        pagesByCanvas.set(c, { id: `inline_p${c}`, lines: lc });
        textCanvases.push(c);
      });
      textCanvases.sort((a, b) => a - b);

      return {
        id: ocrMeta.id || 'inline:doc',
        sourceLabel: label,
        trustTier: 'proofread',
        defaultExpanded: ocrMeta.defaultExpanded !== false,
        supportsExactSeq: true,
        async loadBook() {
          return {
            pagesByCanvas,
            textCanvases,
            textCanvasSet: new Set(textCanvases),
            sourceLabel: label,
            trustTier: 'proofread',
          };
        },
        async loadPage(canvas) {
          const txt = textByCanvas.get(canvas) || sharedText || '';
          return plainTextToOcrPage(txt, `inline_p${canvas}`, srcTag, false);
        },
        async loadFullText() {
          if (sharedText && !rawPages.length) {
            const rec = makeSearchableOcrPage(1, sharedText.split('\n'));
            return rec.text ? [rec] : [];
          }
          const out = [];
          textByCanvas.forEach((txt, c) => {
            const rec = makeSearchableOcrPage(c, txt.split('\n'));
            if (rec.text) out.push(rec);
          });
          out.sort((a, b) => a.canvas - b.canvas);
          return out;
        },
      };
    }

    return null;
  }

  return {
    gunzipToBytes,
    plainTextToOcrPage,
    parseHocrBbox,
    parseHocrHtml,
    parseDjvuXml,
    sliceIaPageTexts,
    extractWikisourcePageText,
    createExternalOcrProvider,
  };
});
