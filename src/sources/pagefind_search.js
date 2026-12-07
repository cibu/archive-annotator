/**
 * Static Pagefind full-text shard search client for Archive Annotator.
 *
 * Lazily loads script-optimized Pagefind shards built by
 * `scripts/build_pagefind_shards.py` (0 KB on initial page load):
 *   - `indic` shard (`--force-language unknown`): queried with
 *     `exactDiacritics: true` for Malayalam/Indic queries so Unicode combining
 *     vowel signs (U+0D3E..U+0D4D) are never collapsed to bare consonants, and
 *     with `exactDiacritics: false` for English/Latin queries against bilingual
 *     Granthappura Corpus books.
 *   - `latin` shard (`--force-language en`): queried with
 *     `exactDiacritics: false` so ASCII `Tiruvalla` / `Kottayam` automatically
 *     matches diacriticized OCR like `Tiruvallā` / `Kōṭṭayam`.
 *
 * Returns the exact same per-book match shape as `ArchiveContentSearch`:
 *   `{ item, totalHits, pageCountHits, hits: [{ leaf, printedPage, snippetHtml, matchedVariant }], engine: 'pagefind' }`
 */
(function (root, factory) {
  const api = factory(root.ArchiveContentSearch);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchivePagefindSearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (ContentSearch) {
  'use strict';

  const DEFAULT_BASE_URL = 'data/pagefind';
  const INDIC_RE = /[\u0900-\u0D7F]/;

  // Legacy Malayalam ZWJ chillus -> Unicode 5.1+ atomic chillus (mirrors build_pagefind_shards.py)
  const ZWJ_CHILLU_MAP = [
    ['\u0d23\u0d4d\u200d', '\u0d7a'], // ണ്‍ -> ൺ
    ['\u0d28\u0d4d\u200d', '\u0d7b'], // ന് -> ൻ
    ['\u0d30\u0d4d\u200d', '\u0d7c'], // ര്‍ -> ർ
    ['\u0d32\u0d4d\u200d', '\u0d7d'], // ല് -> ൽ
    ['\u0d33\u0d4d\u200d', '\u0d7e'], // ള്‍ -> ൾ
    ['\u0d15\u0d4d\u200d', '\u0d7f'], // ക് -> ൿ
  ];

  const manifestCache = new Map(); // baseUrl -> Promise<manifest|null>
  const shardInstanceCache = new Map(); // shardUrl -> Promise<pagefindModule|null>

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function hasIndicScript(text) {
    return INDIC_RE.test(String(text || ''));
  }

  /**
   * Normalizes Malayalam orthographic variants identically to the offline
   * Pagefind index builder (`scripts/build_pagefind_shards.py:clean_text_for_index`).
   *
   * Example:
   *   normalizeQueryForIndex('നിൻ്റെ മാൎജെരി റൈസ്\u200c')
   *   -> 'നിന്റെ മാർജെരി റൈസ്'
   */
  function normalizeQueryForIndex(rawText) {
    let s = String(rawText || '');
    for (let i = 0; i < ZWJ_CHILLU_MAP.length; i++) {
      const [seq, ch] = ZWJ_CHILLU_MAP[i];
      if (s.includes(seq)) s = s.split(seq).join(ch);
    }
    if (s.includes('\u0d7b')) {
      s = s.split('\u0d7b\u0d4d\u0d31\u0d46').join('\u0d28\u0d4d\u0d31\u0d46');
      s = s.split('\u0d7b\u0d46\u0d31').join('\u0d28\u0d4d\u0d31\u0d46');
    }
    if (s.includes('\u0d4e')) {
      s = s.split('\u0d4e').join('\u0d7c');
    }
    if (s.includes('\u200c') || s.includes('\u200d')) {
      s = s.replace(/[\u200c\u200d]/g, '');
    }
    return s.replace(/\s+/g, ' ').trim();
  }

  /**
   * Strips Latin diacritics and lowercases text for safe snippet validation.
   */
  function foldLatin(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  /**
   * Extracts a 1-based scan leaf number from a Pagefind sub_result anchor
   * (`p-95` -> `95`) or falls back to the chunk's `pages` metadata (`81-100` -> `81`).
   */
  function parseAnchorPage(anchorId, pagesMeta) {
    const m = String(anchorId || '').match(/^p-(\d+)$/i);
    if (m) return Math.max(1, parseInt(m[1], 10));
    const pm = String(pagesMeta || '').match(/^(\d+)/);
    if (pm) return Math.max(1, parseInt(pm[1], 10));
    return 1;
  }

  function decodeBasicEntities(s) {
    return String(s ?? '')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#(?:39|x27);/gi, "'")
      .replace(/&amp;/gi, '&');
  }

  /**
   * Sanitizes Pagefind excerpt HTML so only `<mark>` / `</mark>` tags survive.
   * Decodes Pagefind's pre-escaped entities (`&gt;`, `&amp;`, etc.) before
   * re-escaping so raw text like `>` never double-escapes into `&gt;` while
   * remaining strictly XSS-safe.
   */
  function sanitizeSnippetHtml(rawHtml) {
    const OPEN = '__AA_PF_MARK_OPEN__';
    const CLOSE = '__AA_PF_MARK_CLOSE__';
    const stripped = String(rawHtml || '')
      .replace(/<mark\b[^>]*>/gi, OPEN)
      .replace(/<\/mark>/gi, CLOSE)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return escapeHtml(decodeBasicEntities(stripped))
      .replace(new RegExp(OPEN, 'g'), '<mark>')
      .replace(new RegExp(CLOSE, 'g'), '</mark>');
  }

  /**
   * Guards against Pagefind's reverse-prefix fallback where an unquoted unknown
   * query (e.g. `Thiruvalla` or `അക്ഷരകാണ്ഡം`) matches a short OCR noise fragment
   * (`th«ir` -> `thir` or single-character Malayalam fragments).
   *
   * Returns true if at least one `<mark>` token in `snippetHtml` plausibly
   * matches a query word (prefix/stem match, not a truncated 2-3 char fragment).
   */
  function snippetMatchesQuery(snippetHtml, queryTerm, isIndic) {
    const marks = [];
    const re = /<mark>([^<]+)<\/mark>/gi;
    let m;
    while ((m = re.exec(String(snippetHtml || ''))) !== null) {
      marks.push(m[1]);
    }
    if (!marks.length) return true; // Pagefind matched outside excerpt window

    const words = String(queryTerm || '')
      .replace(/"/g, '')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 2);
    if (!words.length) return true;

    for (let i = 0; i < marks.length; i++) {
      const rawMark = marks[i].trim();
      const normMark = isIndic ? normalizeQueryForIndex(rawMark) : foldLatin(rawMark).replace(/[^a-z0-9]/g, '');
      if (!normMark) continue;
      for (let j = 0; j < words.length; j++) {
        const q = isIndic ? normalizeQueryForIndex(words[j]) : foldLatin(words[j]).replace(/[^a-z0-9]/g, '');
        if (!q) continue;
        if (isIndic) {
          // True exact or agglutinative suffix match (e.g. വ്യവഹാര -> വ്യവഹാരങ്ങളും)
          if (normMark.startsWith(q)) return true;
        } else {
          // Exact, prefix, or simple English stem match (min 4 chars or full word)
          const stem = q.length >= 5 ? q.slice(0, -1) : q;
          if (normMark.startsWith(stem) || (normMark.length >= q.length && normMark.includes(q))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function resolveBaseUrl(baseUrl) {
    const clean = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    if (/^https?:\/\//i.test(clean)) return clean;
    if (typeof window !== 'undefined' && window.location) {
      return new URL(clean + '/', window.location.href).href.replace(/\/+$/, '');
    }
    return clean;
  }

  /**
   * Lazily loads `data/pagefind/manifest.json` (cached per baseUrl).
   * Returns `null` if no static shard index is deployed.
   */
  function loadManifest(baseUrl) {
    const resolved = resolveBaseUrl(baseUrl);
    if (manifestCache.has(resolved)) return manifestCache.get(resolved);

    const p = (async () => {
      try {
        const resp = await fetch(`${resolved}/manifest.json`);
        if (!resp.ok) return null;
        const data = await resp.json();
        if (!data || !Array.isArray(data.shards) || !data.shards.length) return null;
        const allBookIds = new Set();
        const shards = data.shards.map((s) => {
          const idSet = new Set(Array.isArray(s.bookIds) ? s.bookIds.map(String) : []);
          idSet.forEach((id) => allBookIds.add(id));
          return {
            ...s,
            url: `${resolved}/${String(s.path || s.id).replace(/^\/+|\/+$/g, '')}/`,
            bookIdSet: idSet,
          };
        });
        return {
          ...data,
          baseUrl: resolved,
          shards,
          allBookIds,
        };
      } catch (_) {
        return null;
      }
    })();
    manifestCache.set(resolved, p);
    return p;
  }

  /**
   * Lazily imports and initializes one standalone Pagefind shard bundle.
   * Each shard URL gets its own ES module & WASM instance so `indic` and `latin`
   * can independently control `exactDiacritics`.
   */
  function loadShardInstance(shard) {
    if (shardInstanceCache.has(shard.url)) return shardInstanceCache.get(shard.url);

    const p = (async () => {
      try {
        const pf = await import(`${shard.url}pagefind.js`);
        await pf.options({
          bundlePath: shard.url,
          exactDiacritics: Boolean(shard.defaultExactDiacritics),
        });
        await pf.init(shard.forceLanguage || undefined);
        return pf;
      } catch (_) {
        shardInstanceCache.delete(shard.url);
        return null;
      }
    })();
    shardInstanceCache.set(shard.url, p);
    return p;
  }

  /**
   * Builds ordered Pagefind search passes for a user query:
   *   - Multi-word Latin: exact quoted phrase first, then unquoted all-words.
   *   - Single-word Latin: quoted variants (`"Thiruvalla"`, `"tiruvalla"`) first
   *     to block noisy reverse-prefix matches (`th«ir`), then unquoted prefix if needed.
   *   - Malayalam/Indic: normalized query with `exactDiacritics: true`.
   */
  function buildSearchPasses(rawQuery, isIndic) {
    const clean = String(rawQuery || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];

    // Respect user-supplied explicit quotes verbatim
    const hasQuotes = /"[^"]+"/.test(clean);
    if (hasQuotes) {
      return [{ term: isIndic ? normalizeQueryForIndex(clean) : clean, label: clean, exactPhrase: true, verify: false }];
    }

    if (isIndic) {
      const norm = normalizeQueryForIndex(clean);
      const passes = [{ term: norm, label: clean, exactPhrase: false, verify: true }];
      return passes;
    }

    const variants =
      ContentSearch && typeof ContentSearch.expandQueryVariants === 'function'
        ? ContentSearch.expandQueryVariants(clean)
        : [clean];
    const isMultiWord = clean.includes(' ');
    const passes = [];
    const seen = new Set();
    const pushPass = (term, label, exactPhrase, verify) => {
      const key = `${term.toLowerCase()}|${exactPhrase ? 1 : 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      passes.push({ term, label, exactPhrase, verify });
    };

    if (isMultiWord) {
      // Exact phrase first for each variant, then unquoted all-words fallback
      for (let i = 0; i < variants.length; i++) {
        pushPass(`"${variants[i]}"`, variants[i], true, false);
      }
      for (let i = 0; i < variants.length; i++) {
        pushPass(variants[i], variants[i], false, true);
      }
    } else {
      // Exact single-word variants first (blocks `Thiruvalla` -> `th«ir`)
      for (let i = 0; i < variants.length; i++) {
        pushPass(`"${variants[i]}"`, variants[i], true, false);
      }
      // Unquoted prefix fallback (e.g. `Tiruvall` -> `Tiruvalla`, `inscript` -> `inscriptions`)
      if (clean.length >= 4) {
        pushPass(variants[0], variants[0], false, true);
        if (variants[1] && variants[1].length >= 4) {
          pushPass(variants[1], variants[1], false, true);
        }
      }
    }
    return passes;
  }

  /**
   * Executes a full-text search across the static Pagefind shards and aggregates
   * 20-page chunk results into book-level cards with exact 1-based page anchors.
   */
  async function search(rawQuery, opts = {}) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const clean = String(rawQuery || '').replace(/\s+/g, ' ').trim();
    if (!clean) {
      return { available: false, results: [], indexedBooks: 0, indexedPages: 0, elapsedMs: 0 };
    }

    const signal = opts.signal;
    const manifest = await loadManifest(opts.baseUrl);
    if (!manifest || (signal && signal.aborted)) {
      return { available: false, results: [], indexedBooks: 0, indexedPages: 0, elapsedMs: 0 };
    }

    const isIndic = hasIndicScript(clean);
    const restrictIds = opts.restrictIds instanceof Set && opts.restrictIds.size > 0 ? opts.restrictIds : null;
    const maxBooks = Math.max(1, Number(opts.maxBooks) || 20);
    const maxSnippetsPerBook = Math.max(1, Number(opts.maxSnippetsPerBook) || 4);
    const maxChunksPerPass = Math.max(12, Math.min(40, maxBooks * 2));
    const resolveItem = typeof opts.resolveItem === 'function' ? opts.resolveItem : null;

    // Pick shards relevant to the query script and optional item restriction
    const targetShards = manifest.shards.filter((s) => {
      if (isIndic && s.id === 'latin') return false;
      if (restrictIds) {
        let overlap = false;
        restrictIds.forEach((id) => {
          if (s.bookIdSet.has(String(id))) overlap = true;
        });
        if (!overlap) return false;
      }
      return true;
    });

    if (!targetShards.length) {
      return {
        available: true,
        results: [],
        indexedBooks: manifest.totalBooks,
        indexedPages: manifest.totalPages,
        elapsedMs: 0,
      };
    }

    const passes = buildSearchPasses(clean, isIndic);
    const loadedShards = (
      await Promise.all(
        targetShards.map(async (shard) => {
          const pf = await loadShardInstance(shard);
          if (!pf) return null;
          // Each shard is its own standalone Pagefind primary instance, so
          // pf.options({ exactDiacritics }) reliably configures this shard alone.
          await pf.options({ exactDiacritics: isIndic });
          return { shard, pf };
        })
      )
    ).filter(Boolean);

    if (!loadedShards.length || (signal && signal.aborted)) {
      return {
        available: Boolean(loadedShards.length),
        results: [],
        indexedBooks: manifest.totalBooks,
        indexedPages: manifest.totalPages,
        elapsedMs: 0,
      };
    }

    // Aggregate hits across passes and 20-page chunks into per-book buckets
    const byBook = new Map(); // bookId -> { item, bookId, exactPhrase, score, pages: Map<leaf, hit> }
    const matchedVariants = new Set();

    const recordChunkDoc = (doc, pass, rankIdx) => {
      if (!doc || !doc.meta) return;
      const metaId = String(doc.meta.id || '').trim();
      const metaSlug = String(doc.meta.slug || '').trim();
      const item = resolveItem ? resolveItem(metaId, metaSlug) : null;
      const canonicalId = item ? String(item.id) : metaId || metaSlug;
      if (!canonicalId) return;
      if (restrictIds && !restrictIds.has(canonicalId) && !restrictIds.has(metaId)) return;

      const subResults = Array.isArray(doc.sub_results) && doc.sub_results.length
        ? doc.sub_results
        : [{ anchor: null, excerpt: doc.excerpt || '' }];

      const validHits = [];
      for (let i = 0; i < subResults.length; i++) {
        const sr = subResults[i];
        const snip = sanitizeSnippetHtml(sr.excerpt || doc.excerpt || '');
        if (pass.verify && !snippetMatchesQuery(snip, pass.label, isIndic)) continue;
        const leaf = parseAnchorPage(sr.anchor && sr.anchor.id, doc.meta.pages);
        validHits.push({
          leaf,
          printedPage: String(leaf),
          snippetHtml: snip,
          matchedVariant: pass.label,
        });
      }
      if (!validHits.length) return;

      matchedVariants.add(pass.label);
      let bucket = byBook.get(canonicalId);
      if (!bucket) {
        bucket = {
          bookId: canonicalId,
          item: item || {
            id: canonicalId,
            source: doc.meta.source || 'ia',
            sourceId: metaSlug || canonicalId,
            displayTitle: doc.meta.title || canonicalId,
            year: null,
          },
          exactPhrase: false,
          bestRank: rankIdx,
          pages: new Map(),
        };
        byBook.set(canonicalId, bucket);
      }
      if (pass.exactPhrase) bucket.exactPhrase = true;
      if (rankIdx < bucket.bestRank) bucket.bestRank = rankIdx;

      for (let i = 0; i < validHits.length; i++) {
        const h = validHits[i];
        if (!bucket.pages.has(h.leaf)) {
          bucket.pages.set(h.leaf, h);
        }
      }
    };

    for (let p = 0; p < passes.length; p++) {
      if (signal && signal.aborted) break;
      const pass = passes[p];
      // Once exact-phrase / exact-word passes already matched >= 1 book, do not dilute
      // precision with loose unquoted bag-of-words or partial-prefix fallbacks.
      if (!pass.exactPhrase && byBook.size > 0) break;
      if (byBook.size >= maxBooks) break;

      const shardResLists = await Promise.all(
        loadedShards.map(async ({ pf }) => {
          try {
            const res = await pf.search(pass.term);
            return (res && Array.isArray(res.results) ? res.results : []).slice(0, maxChunksPerPass);
          } catch (_) {
            return [];
          }
        })
      );
      if (signal && signal.aborted) break;

      // Interleave top chunk results across shards and hydrate `.data()` in parallel
      const flatHandles = [];
      const maxLen = Math.max(0, ...shardResLists.map((a) => a.length));
      for (let i = 0; i < maxLen && flatHandles.length < maxChunksPerPass; i++) {
        for (let s = 0; s < shardResLists.length && flatHandles.length < maxChunksPerPass; s++) {
          if (shardResLists[s][i]) flatHandles.push(shardResLists[s][i]);
        }
      }
      if (!flatHandles.length) continue;

      const docs = await Promise.all(
        flatHandles.map((h) => h.data().catch(() => null))
      );
      if (signal && signal.aborted) break;

      for (let i = 0; i < docs.length; i++) {
        recordChunkDoc(docs[i], pass, i);
      }
    }

    const bookResults = [...byBook.values()]
      .map((b) => {
        const allHits = [...b.pages.values()].sort((a, bHit) => a.leaf - bHit.leaf);
        return {
          item: b.item,
          totalHits: allHits.length,
          pageCountHits: allHits.length,
          hits: allHits.slice(0, maxSnippetsPerBook),
          exactPhrase: b.exactPhrase,
          bestRank: b.bestRank,
          engine: 'pagefind',
        };
      })
      .sort(
        (a, b) =>
          (b.exactPhrase ? 1 : 0) - (a.exactPhrase ? 1 : 0) ||
          b.pageCountHits - a.pageCountHits ||
          a.bestRank - b.bestRank
      )
      .slice(0, maxBooks);

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      available: true,
      results: bookResults,
      indexedBooks: manifest.totalBooks,
      indexedPages: manifest.totalPages,
      matchedVariants: [...matchedVariants],
      elapsedMs: Math.round(t1 - t0),
    };
  }

  return {
    DEFAULT_BASE_URL,
    hasIndicScript,
    normalizeQueryForIndex,
    parseAnchorPage,
    sanitizeSnippetHtml,
    snippetMatchesQuery,
    buildSearchPasses,
    loadManifest,
    search,
  };
});
