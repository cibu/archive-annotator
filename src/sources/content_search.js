/**
 * Section/TOC Index matching & live cross-volume full-text search for Archive Annotator.
 *
 * Capabilities (all 100% client-side / CORS-safe on static GitHub Pages):
 *   1. Pre-extracted Table of Contents (`data/toc_index.json`) hydration &
 *      cross-script phonetic matching (`Thiruvalla` <-> `Tiruvalla` <-> `തിരുവല്ല`,
 *      plus English plural stemming like `inscriptions` -> `inscription`).
 *   2. Combined metadata + TOC matching so multi-term queries like
 *      `travancore archaeological thiruvalla` match the volume's title AND
 *      surface the exact section & calibrated scan leaf underneath.
 *   3. On-demand "Search inside these volumes" live fan-out across:
 *        - Internet Archive (`inside.php` with diacritic folding + phonetic variant expansion)
 *        - Malayalam Wikisource (`action=query&list=search&srnamespace=106&origin=*`, batched in 1 call)
 *        - Granthappura Corpus (`gpura.org` books with TEI OCR)
 */
(function (root, factory) {
  const api = factory(root.GpuraParser);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveContentSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Parser) {
  'use strict';

  const iaMetaCache = new Map();

  // Bidirectional irregular colonial <-> modern Kerala city/region name swaps
  // (regular transliteration differences like th/t, dh/d, bh/b, oo/u, ee/i are
  // handled generically by the phonological normalizer below).
  const SPELLING_PAIRS = [
    ['thiruvananthapuram', 'trivandrum'],
    ['kozhikode', 'calicut'],
    ['kochi', 'cochin'],
    ['kollam', 'quilon'],
    ['kodungallur', 'cranganore'],
    ['thrissur', 'trichur'],
    ['alappuzha', 'alleppey'],
    ['kannur', 'cannanore'],
    ['thalassery', 'tellicherry'],
    ['palakkad', 'palghat'],
    ['kanyakumari', 'cape comorin'],
    ['vatteluttu', 'vattezhuthu'],
  ];

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function stemEnglishWord(word) {
    const w = String(word || '').toLowerCase().trim();
    if (w.length < 5 || !/^[a-z]+$/.test(w)) return w;
    if (w.endsWith('ies') && w.length > 5) return w.slice(0, -3) + 'y';
    if (w.endsWith('ses') || w.endsWith('ches') || w.endsWith('shes')) return w.slice(0, -2);
    if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
      return w.slice(0, -1);
    }
    return w;
  }

  /**
   * Expands a user query into up to 3 high-signal spelling variants for upstream
   * full-text APIs (e.g. `Thiruvalla` -> `["Thiruvalla", "tiruvalla"]`,
   * `thiruvalla inscriptions` -> `["thiruvalla inscriptions", "tiruvalla inscription"]`).
   */
  function expandQueryVariants(rawQuery) {
    const clean = String(rawQuery || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const out = [clean];
    const seen = new Set([clean.toLowerCase()]);
    const add = (v) => {
      const s = String(v || '').replace(/\s+/g, ' ').trim();
      const k = s.toLowerCase();
      if (s && !seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    };

    const lower = clean.toLowerCase();
    // 1. Direct curated historical/modern Kerala place-name swaps
    for (let i = 0; i < SPELLING_PAIRS.length; i++) {
      const [a, b] = SPELLING_PAIRS[i];
      if (lower.includes(a)) {
        add(lower.replace(a, b));
      } else if (lower.includes(b)) {
        add(lower.replace(b, a));
      }
    }

    // 2. General colonial transliteration de-aspiration & vowel normalization
    //    (th->t, dh->d, bh->b, kh->k, gh->g, oo->u, ee->i)
    if (/[a-z]/i.test(lower)) {
      const deAsp = lower
        .replace(/\bth/g, 't')
        .replace(/th(?=[aeiou])/g, 't')
        .replace(/dh(?=[aeiou])/g, 'd')
        .replace(/bh(?=[aeiou])/g, 'b')
        .replace(/kh(?=[aeiou])/g, 'k')
        .replace(/gh(?=[aeiou])/g, 'g')
        .replace(/oo/g, 'u')
        .replace(/ee/g, 'i');
      if (deAsp !== lower) add(deAsp);

      // 3. Stemmed singular fallback when query has English plurals (e.g. "thiruvalla inscriptions")
      const words = (out[1] || lower).split(' ');
      const stemmed = words.map(stemEnglishWord).join(' ');
      if (stemmed !== lower) add(stemmed);
    }

    return out.slice(0, 3);
  }

  /**
   * Parses a printed-page citation token such as `278`, `p.278`, `pp.278`, or `278-282`.
   * Bare integers are capped at 1..1499 so publication years are not treated as pages.
   */
  function parsePageQueryToken(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return null;
    const m = /^(pp?\.)?\s*(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?\.?$/.exec(s);
    if (!m) return null;
    const explicit = Boolean(m[1] || m[3]);
    const start = parseInt(m[2], 10);
    const end = m[3] ? parseInt(m[3], 10) : start;
    const maxPage = explicit ? 5000 : 1499;
    if (start < 1 || end < start || end > maxPage) return null;
    return { start, end, explicit };
  }

  function isPagePrefixToken(normKw, nextRawKw) {
    return (normKw === 'p' || normKw === 'pp') && parsePageQueryToken(nextRawKw) !== null;
  }

  /**
   * Formats optional cross-edition page concordance ranges (e.g. `alt. ed. pp. 187 to 195`).
   */
  function formatTocAltPages(entry) {
    const alts = entry && Array.isArray(entry.altPages) ? entry.altPages : [];
    if (!alts.length) return '';
    const parts = alts.map(([s, e]) => (e > s ? `pp. ${s} to ${e}` : `p. ${s}`));
    return `alt. ed. ${parts.join(', ')}`;
  }

  /**
   * Hydrates compact `data/toc_index.json` payload into a Map keyed by canonical item ID.
   */
  function hydrateTocIndex(payload, parserOverride) {
    const P = parserOverride || Parser;
    const map = new Map();
    if (!payload || typeof payload !== 'object' || !payload.books) return map;

    const books = payload.books;
    const keys = Object.keys(books);
    for (let i = 0; i < keys.length; i++) {
      const itemId = keys[i];
      const rawList = books[itemId];
      if (!Array.isArray(rawList) || !rawList.length) continue;
      const hydrated = [];
      for (let j = 0; j < rawList.length; j++) {
        const raw = rawList[j];
        if (!raw || !raw.t) continue;
        const title = String(raw.t).trim();
        const printedPage = raw.p !== undefined && raw.p !== null ? String(raw.p).trim() : '';
        const printedEnd =
          raw.pe !== undefined && raw.pe !== null && Number.isInteger(Number(raw.pe)) && Number(raw.pe) >= 1
            ? Number(raw.pe)
            : null;
        const altPages = [];
        if (Array.isArray(raw.ap)) {
          for (let a = 0; a < raw.ap.length; a++) {
            const pair = raw.ap[a];
            if (Array.isArray(pair) && pair.length >= 2) {
              const s = parseInt(pair[0], 10);
              const e = parseInt(pair[1], 10);
              if (s >= 1 && e >= s) altPages.push([s, e]);
            }
          }
        }
        const leaf = Math.max(1, Number(raw.l) || 1);
        const normText = P ? P.normalizeSearchText(title) : title.toLowerCase();
        const words = normText.split(/\s+/).filter(Boolean);
        const stemWords = words.map(stemEnglishWord);
        const phoneticTokens = [];
        if (P && P.phoneticKey) {
          for (let w = 0; w < words.length; w++) {
            const pk = P.phoneticKey(words[w]);
            if (pk && pk.length >= 2) phoneticTokens.push(pk);
          }
        }
        const phoneticText = P && P.phoneticKey ? P.phoneticKey(title) : '';
        hydrated.push({
          title,
          printedPage,
          printedEnd,
          altPages,
          primaryRange: null,
          leaf,
          normText,
          words,
          stemWords,
          phoneticTokens,
          phoneticText,
        });
      }
      for (let j = 0; j < hydrated.length; j++) {
        const cur = hydrated[j];
        if (/^\d+$/.test(cur.printedPage)) {
          const start = parseInt(cur.printedPage, 10);
          let end = cur.printedEnd && cur.printedEnd >= start ? cur.printedEnd : null;
          if (end === null && j + 1 < hydrated.length && /^\d+$/.test(hydrated[j + 1].printedPage)) {
            const nextStart = parseInt(hydrated[j + 1].printedPage, 10);
            if (nextStart > start && nextStart - start <= 250) {
              end = nextStart - 1;
            }
          }
          cur.primaryRange = [start, end !== null ? end : start];
        }
      }
      if (hydrated.length) map.set(itemId, hydrated);
    }
    return map;
  }

  /**
   * Returns `'primary'` when `pq` overlaps the entry's own printed page span,
   * `'alt'` when it overlaps a cross-edition span (`altPages`), or `''` otherwise.
   */
  function matchTocPageRangeKind(entry, pq) {
    if (!entry || !pq) return '';
    if (entry.primaryRange) {
      const [s, e] = entry.primaryRange;
      if (pq.start <= e && pq.end >= s) return 'primary';
    }
    if (Array.isArray(entry.altPages)) {
      for (let i = 0; i < entry.altPages.length; i++) {
        const [s, e] = entry.altPages[i];
        if (pq.start <= e && pq.end >= s) return 'alt';
      }
    }
    return '';
  }

  /**
   * Checks whether a single hydrated TOC entry matches one search keyword
   * (exact substring, English singular/plural stem, cross-script phonetic key,
   * or overlapping printed/alternate-edition page range).
   */
  function tocEntryMatchesKeyword(entry, rawKw, normKw, parserOverride, opts) {
    const P = parserOverride || Parser;
    if (!entry || !normKw) return false;
    if (entry.normText.includes(normKw)) return true;

    const pq = parsePageQueryToken(rawKw || normKw);
    if (pq && (pq.explicit || (opts && opts.allowPageRange)) && matchTocPageRangeKind(entry, pq)) {
      return true;
    }

    const stemKw = stemEnglishWord(normKw);
    if (stemKw && stemKw !== normKw && entry.normText.includes(stemKw)) return true;
    if (stemKw && entry.stemWords && entry.stemWords.some((sw) => sw === stemKw || sw.startsWith(stemKw))) {
      return true;
    }

    if (P && P.phoneticKey) {
      const pk = P.phoneticKey(rawKw || normKw);
      if (pk && pk.length >= 3) {
        if (entry.phoneticTokens && entry.phoneticTokens.some((tok) => tok.includes(pk) || (tok.length >= 4 && pk.includes(tok)))) {
          return true;
        }
        if (entry.phoneticText && entry.phoneticText.includes(pk)) return true;
      }
      if (stemKw && stemKw !== normKw) {
        const spk = P.phoneticKey(stemKw);
        if (spk && spk.length >= 3 && entry.phoneticTokens && entry.phoneticTokens.some((tok) => tok.includes(spk))) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Matches an item's TOC entries against query keywords.
   *
   * Returns:
   *   {
   *     matched: boolean,            // true if all unmatched keywords are satisfied by TOC
   *     hits: Array<TocEntry>,       // matching TOC entries ranked by relevance
   *   }
   */
  function evaluateTocForKeywords(tocEntries, rawKeywords, normKeywords, metaMatchedFlags, parserOverride) {
    if (!Array.isArray(tocEntries) || !tocEntries.length || !normKeywords || !normKeywords.length) {
      return { matched: false, hits: [] };
    }
    const unmatchedIdx = [];
    for (let i = 0; i < normKeywords.length; i++) {
      if (!metaMatchedFlags || !metaMatchedFlags[i]) unmatchedIdx.push(i);
    }

    // Allow bare numeric tokens (e.g. `278` in `TAS vol 1 278`) to match printed page spans
    // once at least one query term already matched the book's metadata, or when prefixed by `p.`/`pp.`.
    const hasMetaAnchor = Array.isArray(metaMatchedFlags) && metaMatchedFlags.some(Boolean);
    const isMarker = new Array(normKeywords.length).fill(false);
    const pageTokens = new Array(normKeywords.length).fill(null);
    for (let i = 0; i < normKeywords.length; i++) {
      pageTokens[i] = parsePageQueryToken(rawKeywords[i] || normKeywords[i]);
      if (i + 1 < normKeywords.length && isPagePrefixToken(normKeywords[i], rawKeywords[i + 1])) {
        isMarker[i] = true;
      }
    }

    // Precompute per-keyword frequency across this book's TOC so rare specific terms
    // (e.g. "Tiruvalla") outrank generic terms (e.g. "inscriptions") within a volume.
    const kwDf = new Array(normKeywords.length).fill(0);
    const entryMatches = new Array(tocEntries.length);
    const entryWeights = new Array(tocEntries.length);
    for (let e = 0; e < tocEntries.length; e++) {
      const entry = tocEntries[e];
      const flags = new Array(normKeywords.length).fill(false);
      const weights = new Array(normKeywords.length).fill(1);
      for (let i = 0; i < normKeywords.length; i++) {
        if (isMarker[i]) continue;
        const allowPageRange = hasMetaAnchor || (i > 0 && isMarker[i - 1]);
        const hit = tocEntryMatchesKeyword(entry, rawKeywords[i], normKeywords[i], parserOverride, {
          allowPageRange,
        });
        flags[i] = hit;
        if (hit) {
          kwDf[i]++;
          if (pageTokens[i] && allowPageRange && !entry.normText.includes(normKeywords[i])) {
            if (matchTocPageRangeKind(entry, pageTokens[i]) === 'alt') {
              weights[i] = 0.75;
            }
          }
        }
      }
      for (let i = 0; i < normKeywords.length; i++) {
        if (isMarker[i] && flags[i + 1]) {
          flags[i] = true;
          weights[i] = 0;
          kwDf[i]++;
        }
      }
      entryMatches[e] = flags;
      entryWeights[e] = weights;
    }

    // Score every TOC entry by unmatched count, specificity (IDF), and total matches
    const scored = [];
    for (let e = 0; e < tocEntries.length; e++) {
      const flags = entryMatches[e];
      const weights = entryWeights[e];
      let unmatchedHits = 0;
      let totalHits = 0;
      let specificity = 0;
      for (let i = 0; i < normKeywords.length; i++) {
        if (flags[i]) {
          const w = weights[i];
          totalHits += w > 0 ? 1 : 0;
          const idf = w / Math.max(1, kwDf[i]);
          if (!metaMatchedFlags || !metaMatchedFlags[i]) {
            unmatchedHits += w > 0 ? 1 : 0;
            specificity += idf * 2;
          } else {
            specificity += idf * 0.5;
          }
        }
      }
      if (totalHits > 0) {
        scored.push({ entry: tocEntries[e], unmatchedHits, totalHits, specificity });
      }
    }

    if (!scored.length) {
      return { matched: unmatchedIdx.length === 0, hits: [] };
    }

    // If some keywords did not match metadata, require every unmatched keyword to be
    // covered by this book's TOC entries (preferring entries that cover all of them).
    let satisfied = unmatchedIdx.length === 0;
    if (!satisfied) {
      satisfied = unmatchedIdx.every((ki) => kwDf[ki] > 0);
    }

    scored.sort(
      (a, b) =>
        b.unmatchedHits - a.unmatchedHits ||
        b.specificity - a.specificity ||
        b.totalHits - a.totalHits ||
        a.entry.leaf - b.entry.leaf
    );

    // Filter out low-specificity generic hits (e.g. "Inscription") when higher-specificity
    // entries (e.g. matching "Tiruvalla") exist in this book.
    let filtered =
      unmatchedIdx.length > 0 && scored.some((s) => s.unmatchedHits > 0)
        ? scored.filter((s) => s.unmatchedHits > 0)
        : scored;
    if (filtered.length > 1) {
      const topSpec = filtered[0].specificity;
      const focused = filtered.filter((s) => s.specificity >= topSpec * 0.45);
      if (focused.length) filtered = focused;
    }

    return {
      matched: satisfied,
      hits: filtered.map((s) => s.entry),
    };
  }

  /**
   * Formats an Internet Archive `inside.php` snippet safely as HTML with `<mark>`.
   */
  function formatIaInsideSnippet(rawText) {
    const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
    const OPEN_TOKEN = '__AA_MARK_OPEN__';
    const CLOSE_TOKEN = '__AA_MARK_CLOSE__';
    const tokenized = clean
      .replace(/<IA_FTS_MATCH>/gi, OPEN_TOKEN)
      .replace(/<\/IA_FTS_MATCH>/gi, CLOSE_TOKEN)
      .replace(/\{\{\{?/g, OPEN_TOKEN)
      .replace(/\}\}\}?/g, CLOSE_TOKEN);
    return escapeHtml(tokenized)
      .replace(new RegExp(OPEN_TOKEN, 'g'), '<mark>')
      .replace(new RegExp(CLOSE_TOKEN, 'g'), '</mark>');
  }

  /**
   * Formats a MediaWiki `list=search` snippet safely as HTML with `<mark>`.
   */
  function formatWikiSearchSnippet(rawSnippet) {
    const OPEN_TOKEN = '__AA_MARK_OPEN__';
    const CLOSE_TOKEN = '__AA_MARK_CLOSE__';
    const tokenized = String(rawSnippet || '')
      .replace(/<span\s+class="searchmatch">/gi, OPEN_TOKEN)
      .replace(/<\/span>/gi, CLOSE_TOKEN)
      .replace(/<[^>]+>/g, '');
    return escapeHtml(tokenized.replace(/\s+/g, ' ').trim())
      .replace(new RegExp(OPEN_TOKEN, 'g'), '<mark>')
      .replace(new RegExp(CLOSE_TOKEN, 'g'), '</mark>');
  }

  async function resolveIaInsideEndpoint(iaId, signal) {
    if (iaMetaCache.has(iaId)) return iaMetaCache.get(iaId);
    const resp = await fetch(`https://archive.org/metadata/${encodeURIComponent(iaId)}`, { signal });
    if (!resp.ok) return null;
    const meta = await resp.json();
    const server = meta.d1 || meta.server || '';
    const dir = meta.dir || '';
    const files = Array.isArray(meta.files) ? meta.files : [];
    const hocr = files.find((f) => f && String(f.name || '').endsWith('_hocr_searchtext.txt.gz'));
    const djvu = files.find((f) => f && String(f.name || '').endsWith('_djvu.txt'));
    const abbyy = files.find((f) => f && String(f.name || '').endsWith('_abbyy.gz'));
    const chosen = hocr || djvu || abbyy;
    if (!server || !dir || !chosen) {
      iaMetaCache.set(iaId, null);
      return null;
    }
    const stem = String(chosen.name)
      .replace(/_hocr_searchtext\.txt\.gz$/i, '')
      .replace(/_djvu\.txt$/i, '')
      .replace(/_abbyy\.gz$/i, '');
    const info = { server, dir, stem };
    iaMetaCache.set(iaId, info);
    return info;
  }

  async function searchInsideIaItem(item, variants, opts) {
    const signal = opts && opts.signal;
    const maxSnippets = (opts && opts.maxSnippetsPerBook) || 4;
    const info = await resolveIaInsideEndpoint(item.sourceId, signal);
    if (!info) return null;

    const byLeaf = new Map();
    let totalHits = 0;

    for (let v = 0; v < variants.length; v++) {
      if (signal && signal.aborted) return null;
      const q = variants[v];
      const url =
        `https://${info.server}/fulltext/inside.php` +
        `?item_id=${encodeURIComponent(item.sourceId)}` +
        `&doc=${encodeURIComponent(info.stem)}` +
        `&path=${encodeURIComponent(info.dir)}` +
        `&q=${encodeURIComponent(q)}`;
      try {
        const resp = await fetch(url, { signal });
        if (!resp.ok) continue;
        const data = await resp.json();
        const matches = Array.isArray(data && data.matches) ? data.matches : [];
        if (!matches.length) continue;
        totalHits = Math.max(totalHits, matches.length);
        for (let i = 0; i < matches.length; i++) {
          const m = matches[i];
          const par = Array.isArray(m.par) && m.par[0] ? m.par[0] : null;
          const rawPage = par && par.page !== undefined ? Number(par.page) : NaN;
          if (!Number.isFinite(rawPage) || rawPage < 0) continue;
          // IA inside.php returns 0-based leaf index -> convert to 1-based viewer page
          const leaf = Math.max(1, Math.round(rawPage) + 1);
          if (!byLeaf.has(leaf)) {
            byLeaf.set(leaf, {
              leaf,
              printedPage: '',
              snippetHtml: formatIaInsideSnippet(m.text || ''),
              matchedVariant: q,
            });
          }
        }
        // If primary or second variant already found hits, no need for extra variant round-trips
        if (byLeaf.size >= maxSnippets) break;
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
      }
    }

    if (!byLeaf.size) return null;
    const hits = [...byLeaf.values()]
      .sort((a, b) => a.leaf - b.leaf)
      .slice(0, maxSnippets);
    return {
      item,
      totalHits: Math.max(totalHits, byLeaf.size),
      pageCountHits: byLeaf.size,
      hits,
      engine: 'ia',
    };
  }

  /**
   * Live Malayalam Wikisource `Page:` (namespace 106 / `താൾ:`) full-text search.
   * One CORS API call searches every proofread page across all books on ml.wikisource.org.
   */
  async function searchMlWikisourcePages(rawQuery, opts) {
    const signal = opts && opts.signal;
    const limit = (opts && opts.limit) || 40;
    const clean = String(rawQuery || '').trim();
    if (!clean) return [];
    const url =
      `https://ml.wikisource.org/w/api.php?action=query&list=search` +
      `&srnamespace=106&srsearch=${encodeURIComponent(clean)}` +
      `&srlimit=${limit}&format=json&origin=*`;
    const resp = await fetch(url, { signal });
    if (!resp.ok) return [];
    const data = await resp.json();
    const list = (data && data.query && data.query.search) || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const hit = list[i];
      const title = String(hit.title || '');
      // Pattern: "താൾ:CiXIV125.pdf/12" or "Page:File.djvu/42"
      const m = title.match(/^(?:താൾ|Page):(.+?)\/(\d+)$/i);
      if (!m) continue;
      const fileName = m[1].trim();
      const leaf = Math.max(1, parseInt(m[2], 10));
      out.push({
        itemId: `ws:${fileName}`,
        fileName,
        leaf,
        snippetHtml: formatWikiSearchSnippet(hit.snippet || ''),
      });
    }
    return out;
  }

  /**
   * Fans out a live full-text search across an array of catalog items (IA, Wikisource,
   * and Granthappura Corpus OCR), streaming per-book matches as they arrive.
   */
  async function searchInsideItems(items, rawQuery, opts = {}) {
    const clean = String(rawQuery || '').trim();
    if (!clean || !Array.isArray(items) || !items.length) {
      return { results: [], searchedCount: 0, totalHits: 0 };
    }

    const signal = opts.signal;
    const concurrency = Math.max(1, Math.min(6, opts.concurrency || 5));
    const maxSnippets = opts.maxSnippetsPerBook || 4;
    const variants = expandQueryVariants(clean);
    const results = [];
    let totalHits = 0;
    let done = 0;

    // Partition items by source so Wikisource can be queried in 1 batched call
    const wsByFile = new Map();
    const perBookQueue = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      if (it.source === 'ws') {
        const rawSid = String(it.sourceId || '');
        if (!/^(en|ta|sa|kn|hi|de|fr|commons):/i.test(rawSid)) {
          wsByFile.set(rawSid.replace(/ /g, '_'), it);
        }
      } else if (it.source === 'ia') {
        perBookQueue.push(it);
      } else if (
        it.source === 'gpura' &&
        opts.lookupGpuraOcr &&
        opts.loadGpuraBookFullText &&
        opts.searchGpuraOcrBook &&
        it.slug &&
        opts.lookupGpuraOcr(it.slug)
      ) {
        perBookQueue.push(it);
      }
    }

    const totalWork = perBookQueue.length + (wsByFile.size > 0 ? 1 : 0);
    const emitProgress = () => {
      if (opts.onProgress) {
        opts.onProgress({
          done,
          total: totalWork,
          matchedBooks: results.length,
          totalHits,
        });
      }
    };
    emitProgress();

    // 1. Batched Wikisource search (single CORS call for all ws items in scope)
    if (wsByFile.size > 0 && !(signal && signal.aborted)) {
      try {
        const wsHits = await searchMlWikisourcePages(clean, { signal, limit: 50 });
        const grouped = new Map();
        for (let i = 0; i < wsHits.length; i++) {
          const h = wsHits[i];
          const item = wsByFile.get(h.fileName) || wsByFile.get(String(h.fileName || '').replace(/ /g, '_'));
          if (!item) continue;
          if (!grouped.has(item.id)) grouped.set(item.id, { item, hits: [] });
          grouped.get(item.id).hits.push({
            leaf: h.leaf,
            printedPage: String(h.leaf),
            snippetHtml: h.snippetHtml,
          });
        }
        grouped.forEach((entry) => {
          entry.hits.sort((a, b) => a.leaf - b.leaf);
          const bookRes = {
            item: entry.item,
            totalHits: entry.hits.length,
            pageCountHits: entry.hits.length,
            hits: entry.hits.slice(0, maxSnippets),
            engine: 'ws',
          };
          results.push(bookRes);
          totalHits += bookRes.totalHits;
          if (opts.onBookMatch) opts.onBookMatch(bookRes);
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return { results, searchedCount: done, totalHits };
      }
      done++;
      emitProgress();
    }

    // 2. Bounded parallel worker pool across IA + Gpura Corpus OCR books
    let cursor = 0;
    const worker = async () => {
      while (cursor < perBookQueue.length) {
        if (signal && signal.aborted) return;
        const it = perBookQueue[cursor++];
        let bookRes = null;
        try {
          if (it.source === 'ia') {
            bookRes = await searchInsideIaItem(it, variants, {
              signal,
              maxSnippetsPerBook: maxSnippets,
            });
          } else if (it.source === 'gpura') {
            const corpusItem = opts.lookupGpuraOcr(it.slug);
            if (corpusItem) {
              const fullText = await opts.loadGpuraBookFullText(corpusItem);
              if (signal && signal.aborted) return;
              if (fullText) {
                const sr = opts.searchGpuraOcrBook(fullText, clean);
                if (sr && Array.isArray(sr.matches) && sr.matches.length) {
                  bookRes = {
                    item: it,
                    totalHits: sr.totalHits || sr.matches.length,
                    pageCountHits: sr.matches.length,
                    hits: sr.matches.slice(0, maxSnippets).map((m) => ({
                      leaf: m.canvas,
                      printedPage: String(m.canvas),
                      snippetHtml: escapeHtml(m.snippet || ''),
                    })),
                    engine: 'gpura',
                  };
                }
              }
            }
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
        if (bookRes) {
          results.push(bookRes);
          totalHits += bookRes.totalHits;
          if (opts.onBookMatch) opts.onBookMatch(bookRes);
        }
        done++;
        emitProgress();
      }
    };

    const workers = [];
    for (let w = 0; w < Math.min(concurrency, perBookQueue.length); w++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    results.sort((a, b) => b.totalHits - a.totalHits);
    return { results, searchedCount: done, totalHits };
  }

  return {
    stemEnglishWord,
    expandQueryVariants,
    parsePageQueryToken,
    formatTocAltPages,
    hydrateTocIndex,
    tocEntryMatchesKeyword,
    evaluateTocForKeywords,
    formatIaInsideSnippet,
    formatWikiSearchSnippet,
    searchMlWikisourcePages,
    searchInsideItems,
  };
});
