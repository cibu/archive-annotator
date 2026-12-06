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
   * Slices UTF-8 `searchtext` bytes using Internet Archive's `[textStart, textEnd, ...]`
   * page index entries (byte offsets, NOT UTF-16 code units!) so multi-byte
   * Malayalam/Tamil/Sanskrit/diacritic text never splits mid-codepoint.
   */
  function sliceIaPageTexts(pageIndexArr, searchTextBytes) {
    const decoder = new TextDecoder('utf-8');
    const out = new Map();
    const arr = Array.isArray(pageIndexArr) ? pageIndexArr : [];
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

    // 1. Internet Archive OCR (`hocr_pageindex.json.gz` + `hocr_searchtext.txt.gz`, fallback `djvu.txt`)
    if (ocrMeta.kind === 'ia') {
      const cacheKey = `ia:${ocrMeta.id}`;
      let pageTextMapPromise = null;

      const ensureIaTexts = () => {
        if (pageTextMapPromise) return pageTextMapPromise;
        pageTextMapPromise = (async () => {
          if (ocrMeta.pageIndexUrl && ocrMeta.searchTextUrl) {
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
            for (let i = 0; i < chunks.length; i++) {
              const t = chunks[i].trim();
              if (t) out.set(i + 1, t);
            }
            return out;
          }
          throw new Error('No CORS-accessible OCR files available for this Internet Archive item.');
        })();
        pageTextMapPromise.catch(() => {
          pageTextMapPromise = null;
        });
        return pageTextMapPromise;
      };

      return {
        id: cacheKey,
        sourceLabel: 'Internet Archive (auto-OCR)',
        trustTier: 'auto',
        defaultExpanded: false,
        async loadBook() {
          if (bookCache.has(cacheKey)) return bookCache.get(cacheKey);
          const p = ensureIaTexts().then((textMap) => {
            const pagesByCanvas = new Map();
            const textCanvases = [];
            textMap.forEach((txt, canvas) => {
              const lineCount = txt.split('\n').filter((s) => s.trim()).length;
              pagesByCanvas.set(canvas, { id: `p${canvas}`, lines: lineCount });
              if (lineCount > 0) textCanvases.push(canvas);
            });
            textCanvases.sort((a, b) => a - b);
            return {
              pagesByCanvas,
              textCanvases,
              textCanvasSet: new Set(textCanvases),
              sourceLabel: 'Internet Archive (auto-OCR)',
              trustTier: 'auto',
            };
          });
          p.catch(() => bookCache.delete(cacheKey));
          bookCache.set(cacheKey, p);
          return p;
        },
        async loadPage(canvas) {
          const textMap = await ensureIaTexts();
          return plainTextToOcrPage(textMap.get(canvas) || '', `ia_p${canvas}`, 'ia-ocr', false);
        },
        async loadFullText() {
          const textMap = await ensureIaTexts();
          const out = [];
          textMap.forEach((txt, canvas) => {
            const lines = txt
              .split('\n')
              .map((s) => s.replace(/\s+/g, ' ').trim())
              .filter(Boolean);
            if (lines.length) out.push({ canvas, lines });
          });
          out.sort((a, b) => a.canvas - b.canvas);
          return out;
        },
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
                const lines = clean
                  .split('\n')
                  .map((s) => s.replace(/\s+/g, ' ').trim())
                  .filter(Boolean);
                if (lines.length) out.push({ canvas: Number(m[1]), lines });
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
                  out.push({ canvas: c, lines: pg.lines.map((l) => l.text) });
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

    return null;
  }

  return {
    gunzipToBytes,
    plainTextToOcrPage,
    parseHocrBbox,
    parseHocrHtml,
    sliceIaPageTexts,
    extractWikisourcePageText,
    createExternalOcrProvider,
  };
});
