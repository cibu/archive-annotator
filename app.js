(function () {
  'use strict';

  const P = window.GpuraParser;
  const Sources = window.ArchiveSources;
  const Iiif = window.ArchiveIiif;
  const ScanFilters = window.ArchiveScanFilters;
  const ScriptTranslit = window.ArchiveScriptTranslit || null;
  const ScanGeo = window.ArchiveScanGeometry;
  const AnnotHistory = window.ArchiveAnnotHistory || null;
  const ScrollPageTurn = window.ArchiveScrollPageTurn || null;
  const MarkdownOcr = window.ArchiveMarkdownOcr || null;
  const DocProviders = window.ArchiveDocuments;
  const OcrProviders = window.ArchiveOcr;
  const ContentSearch = window.ArchiveContentSearch;
  const PagefindSearch = window.ArchivePagefindSearch;
  const UrlDialog = window.ArchiveUrlDialog;
  const FontPicker = window.ArchiveFontPicker || null;
  const SeqAutocomplete = window.ArchiveSeqAutocomplete || null;
  const fontManager = FontPicker
    ? new FontPicker.FontManager({
        onApply: () => {
          syncSiteFontTriggers();
          if (activeViewerControls && activeViewerControls.onFontChange) {
            activeViewerControls.onFontChange();
          }
        },
      })
    : null;

  let CATALOG = window.GPURA_CATALOG || {
    syncedAt: '',
    thumbMediumBase: 'https://kerala-digital-archive.sgp1.digitaloceanspaces.com/medium/',
    thumbLargeBase: 'https://kerala-digital-archive.sgp1.digitaloceanspaces.com/large/',
    itemUrlBase: 'https://gpura.org/item/',
    rows: [],
  };
  let EXTERNAL_ROWS = [];
  const EPHEMERAL_ITEMS = new Map();

  const PAGE_SIZE = 80;
  const SERIES_CHILD_PREVIEW = 18;
  const DEFAULT_QUERY = '';
  const STORAGE_KEY_STATE = 'gpura_last_search_v2';
  const STORAGE_KEY_THEME = 'gpura_theme';
  const STORAGE_KEY_OCR_PANE = 'gpura_ocr_pane_v1';
  const STORAGE_KEY_OCR_SPLIT = 'gpura_ocr_split_v1';
  const STORAGE_KEY_OCR_FONT_SCALE = 'aa_ocr_font_scale_v1';
  const STORAGE_KEY_STRIP_OPEN = 'aa_strip_open_v1';
  const OCR_FONT_SCALE_MIN = 70;
  const OCR_FONT_SCALE_MAX = 200;
  const OCR_FONT_SCALE_STEP = 10;
  const STORAGE_KEY_BOOK_VIEWS = 'gpura_book_views_v1';
  const STORAGE_KEY_MOZHI_ANNOT = 'gpura_mozhi_annot_v1';
  const STORAGE_KEY_MOZHI_SEARCH = 'gpura_mozhi_search_v1';
  const STORAGE_KEY_MOZHI_OCR_SEARCH = 'gpura_mozhi_ocr_search_v1';
  const MOZHI2_BUNDLE_URL = 'https://cibu.github.io/varamozhi/api/mozhi_v2_bundle.mjs';
  const IDB_KEY_MOZHI2_SRC = 'mozhi2_bundle_src_v1';
  const BOOK_VIEWS_MAX = 80;
  const isMobileViewport = () => window.innerWidth <= 720;

  // Curated pool of verified, rich, multi-clause queries organized into 5
  // distinct capability buckets. pickRandomExamples() draws strictly 1 query
  // per bucket so no two displayed examples ever share the same pattern.
  const TRY_EXAMPLES_POOL = [
    // Bucket 1: Page-count bounds, ranges & length superlatives
    { bucket: 'pages_length', q: 'books over 300 pages before 1900 oldest first' },
    { bucket: 'pages_length', q: 'longest 10 Malayalam books before 1920' },
    { bucket: 'pages_length', q: 'Malayalam books between 100 and 250 pages from 1900 to 1930' },
    { bucket: 'pages_length', q: 'shortest 10 Malayalam books before 1900' },
    { bucket: 'pages_length', q: 'periodicals under 40 pages from 1920 to 1950' },
    { bucket: 'pages_length', q: 'English books over 400 pages in chronological order' },

    // Bucket 2: Curated collections, official shelves & recently added catalog entries
    { bucket: 'collections_recent', q: 'rare documents oldest first' },
    { bucket: 'collections_recent', q: 'featured documents' },
    { bucket: 'collections_recent', q: 'textbooks before 1950 oldest first' },
    { bucket: 'collections_recent', q: 'film songbooks from 1950 to 1970 oldest first' },
    { bucket: 'collections_recent', q: 'Malayalam novels over 200 pages before 1960' },
    { bucket: 'collections_recent', q: 'Gundert Legacy Project before 1900 oldest first' },
    { bucket: 'collections_recent', q: 'Travancore government records oldest first' },
    { bucket: 'collections_recent', q: 'Malayalam linguistics over 100 pages' },
    { bucket: 'collections_recent', q: 'plays from 1900 to 1950 oldest first' },
    { bucket: 'collections_recent', q: 'recently added Malayalam periodicals' },
    { bucket: 'collections_recent', q: 'newest 15 additions in Malayalam' },

    // Bucket 3: Relative spans, bilingual works, language exclusions & eras
    { bucket: 'span_multilang', q: 'bilingual books before 1900 oldest first' },
    { bucket: 'span_multilang', q: 'books from 1896 onwards for 10 years oldest first' },
    { bucket: 'span_multilang', q: 'periodicals from 1890 for two decades newest first' },
    { bucket: 'span_multilang', q: 'non-Malayalam books before 1900 oldest first' },
    { bucket: 'span_multilang', q: 'Latin and Sanskrit books before 1880 oldest first' },
    { bucket: 'span_multilang', q: '1890s Malayalam periodicals കാലക്രമത്തിൽ' },

    // Bucket 4: Chronological superlatives, counted limits & authors
    { bucket: 'superlative_author', q: 'first book written by Hermann Gundert' },
    { bucket: 'superlative_author', q: 'oldest 15 manuscripts in chronological order' },
    { bucket: 'superlative_author', q: 'first 10 books written by Benjamin Bailey' },
    { bucket: 'superlative_author', q: 'latest book written by Kerala Varma' },
    { bucket: 'superlative_author', q: 'oldest English book before 1850' },
    { bucket: 'superlative_author', q: 'books about grammar before 1900 oldest first' },

    // Bucket 5: Cross-script Manglish phonetic & bilingual title search
    { bucket: 'phonetic', q: 'books about angaganitham oldest first', label: 'books about angaganitham → അങ്കഗണിതം' },
    { bucket: 'phonetic', q: 'books by pathmanabha menon', label: 'books by pathmanabha menon → പത്മനാഭമേനോൻ' },
    { bucket: 'phonetic', q: 'books written by kunhikkuttan', label: 'books by kunhikkuttan → കുഞ്ഞിക്കുട്ടൻ' },
    { bucket: 'phonetic', q: '1800s books about geethangal', label: '1800s books about geethangal → ഗീതങ്ങൾ' },
    { bucket: 'phonetic', q: '1800s books about panchathanthram', label: '1800s books about panchathanthram → പഞ്ചതന്ത്രം' },
    { bucket: 'phonetic', q: 'books about vaikom from 1920 onwards', label: 'books about vaikom from 1920 → വൈക്കം' },
    { bucket: 'phonetic', q: 'books by sreekandeswaram', label: 'books by sreekandeswaram → ശ്രീകണ്ഠേശ്വരം' },
  ];

  // Quiet clickable milestones along the overview Publication Timeline
  const TIMELINE_MILESTONES = [
    { year: 1772, label: '1772 · Samkshepavedartham (first printed Malayalam book)' },
    { year: 1821, label: '1821 · CMS Press, Kottayam' },
    { year: 1847, label: '1847 · Rajyasamacharam (first Malayalam periodical)' },
    { year: 1889, label: '1889 · Indulekha published' },
    { year: 1956, label: '1956 · Formation of Kerala' },
  ];
  const IDB_NAME = 'gpura_archive_cache_v1';
  const IDB_STORE_CATALOG = 'catalog';
  const IDB_STORE_ITEMS = 'item_details';
  const SYNC_STALE_MS = 6 * 60 * 60 * 1000; // 6 hours
  const SYNC_CONCURRENCY = 6;

  // Consistent mineral color families for charts (adapt cleanly across light & dark themes)
  const TYPE_COLORS = {
    book: 'var(--chart-1)',
    periodical: 'var(--chart-4)',
    manuscript: 'var(--chart-2)',
    newspaper: 'var(--chart-3)',
    map: 'var(--chart-5)',
    audio: 'var(--chart-6)',
    image: 'var(--teal-d)',
    video: 'var(--chart-2)',
    untyped: 'var(--mute)',
  };
  const LANG_COLORS = {
    ml: 'var(--chart-1)',
    en: 'var(--chart-2)',
    sa: 'var(--chart-4)',
    hi: 'var(--chart-3)',
    la: 'var(--chart-5)',
    ta: 'var(--chart-6)',
    kn: 'var(--teal-d)',
    te: 'var(--chart-5)',
    ar: 'var(--chart-2)',
    de: 'var(--chart-5)',
    pt: 'var(--chart-3)',
    ur: 'var(--soft)',
    he: 'var(--chart-4)',
    fr: 'var(--chart-6)',
    nl: 'var(--chart-3)',
    syr: 'var(--teal-d)',
    kok: 'var(--chart-5)',
    si: 'var(--chart-6)',
    bn: 'var(--chart-3)',
    und: 'var(--mute)',
  };

  const PREFIX_YEAR_RE = /^\s*(1[5-9]\d{2}|20[0-2]\d)\s*(?:[-–—:.\s]|$)/;
  const THUMB_LARGE_PREFIX = 'https://kerala-digital-archive.sgp1.digitaloceanspaces.com/large/';
  const API_BASE_DEFAULT = 'https://gpura.org/api/catalog';
  const ITEM_URL_SLUG_DEFAULT = 'https://gpura.org/items/';
  const IDB_CATALOG_KEY = 'latest_v4';
  const UMBRELLA_COLLECTION_IDS = new Set(['49', '50']);
  const DOC_ZOOM_MIN = 50;
  const DOC_ZOOM_MAX = 2000;

  function roundZoomPct(val) {
    const step = val > 1000 ? 50 : val > 400 ? 25 : val > 200 ? 10 : 5;
    return Math.max(DOC_ZOOM_MIN, Math.min(DOC_ZOOM_MAX, Math.round(val / step) * step));
  }

  function stepZoomPct(curPct, dir, factor = 1.32) {
    const raw = dir > 0 ? curPct * factor : curPct / factor;
    let next = roundZoomPct(raw);
    if (next === curPct) {
      const minBump = curPct >= 1000 ? 50 : curPct >= 400 ? 25 : curPct >= 200 ? 10 : 5;
      next = Math.max(DOC_ZOOM_MIN, Math.min(DOC_ZOOM_MAX, curPct + (dir > 0 ? minBump : -minBump)));
    }
    return next;
  }

  function normalizeGpuraOrigin(url) {
    return String(url || '').replace(/^https?:\/\/beta\.(gpura\.org)/i, 'https://$1');
  }

  // Hydrated catalog records & lookup maps
  let ITEMS = [];
  let ITEMS_BY_ID = new Map();
  let ITEMS_BY_SLUG = new Map();
  // IDs shipped in the static catalog_data.js bundle (used to append a `&g=<slug>`
  // fallback only for newer gpura.org items fetched dynamically via sync/API).
  const STATIC_GPURA_IDS = new Set();
  const EPHEMERAL_SLUGS = new Map();
  const INFLIGHT_GPURA_SLUGS = new Map();
  let idbCatalogHydrated = false;
  let pendingGpuraDeepLink = null;
  let pendingDeepLinkSeq = 0;
  let SERIES_MAP_ALL = new Map();
  let TOC_BY_ID = new Map();
  let GPURA_OCR_SUMMARY = new Map();
  // Granthappura item id -> { tue, doi, urn } for items that are copies of a
  // UB Tübingen Gundert Portal object (from data/external_catalog.json).
  let GPURA_HOLDING_LINKS = new Map();
  // Archive code -> { degraded, text, url, checked } outage notes from the catalog sync.
  let SOURCE_NOTICES = {};
  let phoneticHydratedCount = 0;

  function getCollectionMeta(cid) {
    const cols = CATALOG && CATALOG.collections ? CATALOG.collections : {};
    return cols[String(cid)] || null;
  }

  function getCollectionLabel(cid) {
    const c = getCollectionMeta(cid);
    if (!c) return `Collection ${cid}`;
    return c.alt || c.title || `Collection ${cid}`;
  }

  function hydrateRow(r) {
    const title = r[1] || '';
    const authors = Array.isArray(r[7]) ? r[7] : [];
    const thumbRaw = r[8] || '';
    let thumbMedium = '';
    let thumbLarge = '';
    if (thumbRaw) {
      if (thumbRaw.startsWith('http')) {
        thumbMedium = thumbRaw;
        thumbLarge = thumbRaw;
      } else {
        thumbMedium = CATALOG.thumbMediumBase + thumbRaw;
        thumbLarge = CATALOG.thumbLargeBase + thumbRaw;
      }
    }
    const numericId = Number(r[0]);
    const id = String(r[0]);
    const year = typeof r[2] === 'number' ? r[2] : null;
    const slug = typeof r[9] === 'string' ? r[9] : '';
    const altTitle = typeof r[10] === 'string' ? r[10] : '';
    const yearEnd = typeof r[11] === 'number' ? r[11] : null;
    const pageCount = typeof r[12] === 'number' && r[12] > 0 ? r[12] : null;
    const added = typeof r[13] === 'string' ? r[13] : '';
    const lang = r[5] || 'und';
    const langsExtra = Array.isArray(r[14]) ? r[14].filter((x) => x && x !== lang) : [];
    const langs = [lang, ...langsExtra];
    const colIds = Array.isArray(r[15]) ? r[15].map((x) => String(x)) : [];

    const slugBase = normalizeGpuraOrigin(CATALOG.betaItemUrlBase || ITEM_URL_SLUG_DEFAULT);
    const slugUrl = slug ? slugBase + slug + '/' : '';
    const itemUrl =
      slugUrl || (CATALOG.itemUrlBase || 'https://gpura.org/item/') + id;
    const holding = GPURA_HOLDING_LINKS.get(id) || null;

    const item = {
      id,
      numericId: Number.isFinite(numericId) ? numericId : 0,
      source: 'gpura',
      sourceId: id,
      slug,
      title,
      altTitle,
      displayTitle: P.stripLeadingYearPrefix(title, year),
      year,
      yearEnd,
      yearInferred: Boolean(r[3]),
      type: r[4] || 'untyped',
      lang,
      langs,
      langInferred: Boolean(r[6]),
      docScripts: [],
      authors,
      pageCount,
      added,
      colIds,
      thumbMedium,
      thumbLarge,
      itemUrl,
      manifestUrl: '',
      pdfUrl: '',
      mirrors: [],
      ocr: (slug && GPURA_OCR_SUMMARY.get(slug)) || null,
      scanQuality: 'hi',
      tueId: holding ? holding.tue : '',
      doi: holding ? holding.doi : '',
      urn: holding ? holding.urn : '',
      normTitle: P.normalizeSearchText(title + (altTitle ? ' ' + altTitle : '')),
      normAuthors: P.normalizeSearchText(authors.join(' ')),
      seriesInfo: P.extractSeriesInfo(title, id),
      phoneticProfile: null,
      phoneticAuthors: null,
    };
    return item;
  }

  function hydrateExternalRow(entry) {
    if (!entry || !entry.source || !entry.sourceId) return null;
    const source = String(entry.source).toLowerCase();
    const sourceId = String(entry.sourceId).trim();
    const id = Sources.makeItemKey(source, sourceId);
    const title = String(entry.title || sourceId).trim();
    const altTitle = String(entry.altTitle || '').trim();
    const year = typeof entry.year === 'number' && Number.isFinite(entry.year) ? entry.year : null;
    const yearEnd = typeof entry.yearEnd === 'number' && Number.isFinite(entry.yearEnd) ? entry.yearEnd : null;
    const authors = Array.isArray(entry.authors) ? entry.authors.filter(Boolean) : [];
    const lang = String(entry.lang || 'und').toLowerCase();
    const rawLangs = Array.isArray(entry.langs) && entry.langs.length ? entry.langs : [lang];
    const langs = rawLangs.filter((c, i) => c && rawLangs.indexOf(c) === i);
    const pageCount = typeof entry.pageCount === 'number' && entry.pageCount > 0 ? entry.pageCount : null;
    const link = Sources.getArchiveLink({ source, sourceId, itemUrl: entry.itemUrl || '' });
    const thumb = String(entry.thumb || '').trim();

    return {
      id,
      numericId: 0,
      source,
      sourceId,
      slug: '',
      title,
      altTitle,
      displayTitle: P.stripLeadingYearPrefix(title, year),
      year,
      yearEnd,
      yearInferred: false,
      type: entry.type || 'book',
      lang: langs[0] || 'und',
      langs: langs.length ? langs : ['und'],
      langInferred: false,
      docScripts: Array.isArray(entry.scripts)
        ? entry.scripts.map((s) => String(s || '').toLowerCase()).filter(Boolean)
        : [],
      authors,
      pageCount,
      added: String(entry.added || ''),
      colIds: Array.isArray(entry.colIds) ? entry.colIds.map(String) : [],
      thumbMedium: thumb,
      thumbLarge: thumb,
      itemUrl: link.url,
      manifestUrl: String(entry.manifestUrl || Sources.getDefaultManifestUrl(source, sourceId) || ''),
      pdfUrl: String(entry.pdfUrl || ''),
      mirrors: Array.isArray(entry.mirrors) ? entry.mirrors : [],
      ocr: entry.ocr && typeof entry.ocr === 'object' ? entry.ocr : null,
      scanQuality: String(entry.q || entry.scanQuality || '').toLowerCase(),
      tueId: String(entry.tue || '').trim(),
      doi: String(entry.doi || '').trim(),
      urn: String(entry.urn || '').trim(),
      ephemeral: Boolean(entry.ephemeral),
      normTitle: P.normalizeSearchText(title + (altTitle ? ' ' + altTitle : '')),
      normAuthors: P.normalizeSearchText(authors.join(' ')),
      seriesInfo: P.extractSeriesInfo(title, id),
      phoneticProfile: null,
      phoneticAuthors: null,
    };
  }

  function getItemById(rawId) {
    if (rawId === null || rawId === undefined) return null;
    const key = String(rawId);
    return ITEMS_BY_ID.get(key) || EPHEMERAL_ITEMS.get(key) || null;
  }

  function createOrGetEphemeralItem(parsed) {
    if (!parsed || !parsed.source || !parsed.sourceId) return null;
    const key = Sources.makeItemKey(parsed.source, parsed.sourceId);
    const existing = getItemById(key);
    if (existing) return existing;
    const item = hydrateExternalRow({
      source: parsed.source,
      sourceId: parsed.sourceId,
      title: parsed.titleHint || parsed.sourceId,
      year: parsed.yearHint || null,
      authors: parsed.authorsHint || [],
      type: 'book',
      lang: 'und',
      itemUrl: parsed.itemUrl || '',
      manifestUrl: parsed.manifestUrl || '',
      pdfUrl: parsed.pdfUrl || '',
      ephemeral: true,
    });
    if (item) EPHEMERAL_ITEMS.set(item.id, item);
    return item;
  }

  function rebuildSeriesAndCopyLinks() {
    P.linkEditionCopies(ITEMS);
    SERIES_MAP_ALL = new Map();
    const coalescedAll = P.coalesceEditionCopies(ITEMS);
    for (let i = 0; i < coalescedAll.length; i++) {
      const it = coalescedAll[i];
      const sk = it.seriesInfo.key;
      let list = SERIES_MAP_ALL.get(sk);
      if (!list) {
        list = [];
        SERIES_MAP_ALL.set(sk, list);
      }
      list.push(it);
    }
  }

  function loadCatalogPayload(payload) {
    CATALOG = payload;
    const gpuraItems = (payload.rows || []).map(hydrateRow);
    const extItems = (EXTERNAL_ROWS || []).map(hydrateExternalRow).filter(Boolean);
    ITEMS = gpuraItems.concat(extItems);
    ITEMS.sort((a, b) => {
      const aNull = a.year === null;
      const bNull = b.year === null;
      if (aNull !== bNull) return aNull ? 1 : -1;
      if (a.year !== b.year) return a.year - b.year;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    ITEMS_BY_ID = new Map();
    ITEMS_BY_SLUG = new Map();
    for (let i = 0; i < ITEMS.length; i++) {
      const it = ITEMS[i];
      ITEMS_BY_ID.set(it.id, it);
      if (it.slug) ITEMS_BY_SLUG.set(it.slug, it);
    }
    rebuildSeriesAndCopyLinks();
    phoneticHydratedCount = 0;
    scheduleIdlePhoneticIndexing();
  }

  function applyGpuraOcrSummary(summaryObj) {
    if (!summaryObj || typeof summaryObj !== 'object') return false;
    let changed = false;
    const keys = Object.keys(summaryObj);
    for (let i = 0; i < keys.length; i++) {
      const slug = keys[i];
      const rec = summaryObj[slug];
      if (!slug || !rec || typeof rec !== 'object') continue;
      GPURA_OCR_SUMMARY.set(slug, rec);
      const it = ITEMS_BY_SLUG.get(slug);
      if (it && !it.ocr) {
        it.ocr = rec;
        changed = true;
      } else if (
        it &&
        it.ocr &&
        ((Number(rec.p) || 0) > (Number(it.ocr.p) || 0) ||
          (Array.isArray(rec.e) &&
            rec.e.length > 0 &&
            (!Array.isArray(it.ocr.e) || it.ocr.e.join(',') !== rec.e.join(','))))
      ) {
        it.ocr = rec;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Records which Granthappura items are copies of a UB Tübingen Gundert Portal
   * object (`{ "<gpura id>": [openDigiId, doi, urn] }`), so they link with the
   * archive.org, Commons, and Wikisource copies of the same shelfmark and show
   * the same persistent identifiers.
   */
  function applyGpuraHoldingLinks(linksObj) {
    if (!linksObj || typeof linksObj !== 'object') return false;
    let changed = false;
    const ids = Object.keys(linksObj);
    for (let i = 0; i < ids.length; i++) {
      const raw = linksObj[ids[i]];
      const arr = Array.isArray(raw) ? raw : [raw];
      const tue = String(arr[0] || '').trim();
      if (!tue) continue;
      const rec = { tue, doi: String(arr[1] || '').trim(), urn: String(arr[2] || '').trim() };
      GPURA_HOLDING_LINKS.set(String(ids[i]), rec);
      const it = ITEMS_BY_ID.get(String(ids[i]));
      if (it && it.source === 'gpura' && it.tueId !== tue) {
        it.tueId = tue;
        it.doi = rec.doi;
        it.urn = rec.urn;
        changed = true;
      }
    }
    return changed;
  }

  function applySourceNotices(noticesObj) {
    SOURCE_NOTICES = noticesObj && typeof noticesObj === 'object' ? noticesObj : {};
    if (P.setDegradedSources) {
      P.setDegradedSources(Object.keys(SOURCE_NOTICES).filter((k) => SOURCE_NOTICES[k] && SOURCE_NOTICES[k].degraded));
    }
  }

  function getSourceNoticeText(source) {
    const n = SOURCE_NOTICES[String(source || '').toLowerCase()];
    return n && n.degraded && n.text ? String(n.text) : '';
  }

  /**
   * Incrementally merges external archive rows into the already-hydrated
   * catalog without re-hydrating all 9,200+ Granthappura records.
   */
  function appendExternalRows(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    EXTERNAL_ROWS = rows;
    const extItems = rows.map(hydrateExternalRow).filter((it) => it && !ITEMS_BY_ID.has(it.id));
    if (!extItems.length) return;
    for (let i = 0; i < extItems.length; i++) {
      const it = extItems[i];
      ITEMS.push(it);
      ITEMS_BY_ID.set(it.id, it);
    }
    ITEMS.sort((a, b) => {
      const aNull = a.year === null;
      const bNull = b.year === null;
      if (aNull !== bNull) return aNull ? 1 : -1;
      if (a.year !== b.year) return a.year - b.year;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    rebuildSeriesAndCopyLinks();
    // Reset pointer so newly merged items also get idle phonetic indexing
    phoneticHydratedCount = 0;
    scheduleIdlePhoneticIndexing();
  }

  function ensureItemPhonetics(it) {
    if (!it.phoneticProfile) {
      const fullTitle = it.altTitle ? `${it.title} ${it.altTitle}` : it.title;
      it.phoneticProfile = P.buildPhoneticProfile(fullTitle + ' ' + it.authors.join(' '));
      it.phoneticAuthors = it.authors.length
        ? P.buildPhoneticProfile(it.authors.join(' ') + ' ' + fullTitle)
        : it.phoneticProfile;
    }
  }

  function ensureAllPhoneticsSync() {
    if (phoneticHydratedCount >= ITEMS.length) return;
    for (let i = phoneticHydratedCount; i < ITEMS.length; i++) {
      ensureItemPhonetics(ITEMS[i]);
    }
    phoneticHydratedCount = ITEMS.length;
  }

  function scheduleIdlePhoneticIndexing() {
    const CHUNK = 400;
    const step = (deadline) => {
      const start = performance.now();
      let processed = 0;
      while (
        phoneticHydratedCount < ITEMS.length &&
        processed < CHUNK &&
        (deadline ? deadline.timeRemaining() > 4 : performance.now() - start < 14)
      ) {
        ensureItemPhonetics(ITEMS[phoneticHydratedCount++]);
        processed++;
      }
      if (phoneticHydratedCount < ITEMS.length) {
        if (window.requestIdleCallback) {
          window.requestIdleCallback(step, { timeout: 600 });
        } else {
          setTimeout(() => step(null), 35);
        }
      }
    };
    if (window.requestIdleCallback) {
      window.requestIdleCallback(step, { timeout: 500 });
    } else {
      setTimeout(() => step(null), 60);
    }
  }

  // Application state
  const state = {
    query: '',
    filter: P.emptyFilter(),
    view: 'table', // 'table' | 'grid'
    grouped: true,
    chartsOpenDesktop: false,
    chartsOpenMobile: false,
    chartsOpen: false,
    mobileChartTab: 0,
    visibleLimit: PAGE_SIZE,
    renderedCount: 0,
    renderEpoch: 0,
    showAllStreaming: false,
    matchedItems: [],
    nonYearMatchedItems: [],
    groupedRows: [],
    activeColumns: [],
    timelineZoom: null,
    timelineView: null,
    timelineRenderMeta: null,
    pinnedFacets: [null, null],
    lastRenderedFacets: [null, null],
    chartAnchoredFacets: new Set(),
    expandedSeries: new Set(),
    expandedSeriesFull: new Set(),
    seriesYearFilter: new Map(),
    tocHitsByItem: new Map(),
    ocrHitsQuery: '',
    ocrHitsByItem: new Map(),
    ocrHitsPending: false,
    ocrHitsMeta: null,
    ocrOnlyIds: new Set(),
    relevanceScores: new Map(),
    insideSearchPanelOpen: false,
    insideSearchAborts: new Map(),
    untypedMatchesCount: 0,
    hasLiveProxy: false,
    hasPdfProxy: false,
    syncActive: false,
    syncRefreshed: false,
    itemDetailCache: new Map(),
    globalRetrievalErrors: [],
    itemRetrievalErrors: new Map(),
    modalItemId: null,
    lastReturnedItemId: null,
    facetScrollTopByKey: new Map(),
    modalNavList: [],
  };

  // DOM References
  const elMetaLine = document.getElementById('catalog-meta-line');
  const elFooterSync = document.getElementById('footer-sync-note');
  const elGlobalErrorBanner = document.getElementById('global-error-banner');
  const elQueryInput = document.getElementById('query-input');
  const elBtnClear = document.getElementById('btn-clear-query');
  const elBtnSearchSeq = document.getElementById('btn-search-seq');
  const elBtnSearchMozhi = document.getElementById('btn-search-mozhi');
  const elExamplesRow = document.getElementById('examples-row');
  const elParsedBar = document.getElementById('parsed-bar');
  const elChipsWrap = document.getElementById('chips-wrap');
  const elResultsSortWrap = document.getElementById('results-sort-wrap');
  const elSelSort = document.getElementById('sel-sort');
  const elBtnToggleCharts = document.getElementById('btn-toggle-charts');
  const elChartsToggleLabel = document.getElementById('charts-toggle-label');
  const elChartsToggleCaret = document.getElementById('charts-toggle-caret');
  const elChartsGrid = document.getElementById('charts-grid');
  const elChartsMobileTabs = document.getElementById('charts-mobile-tabs');
  const elMobChartTab1 = document.getElementById('mob-chart-tab-1');
  const elMobChartTab2 = document.getElementById('mob-chart-tab-2');
  const elTimelineSvg = document.getElementById('timeline-svg');
  const elTimelineMilestones = document.getElementById('timeline-milestones');
  const elTimelineAxis = document.getElementById('timeline-axis');
  const elTimelineReadout = document.getElementById('timeline-readout');
  const elBtnTimelineReset = document.getElementById('btn-timeline-reset');
  const elFacetSlots = [
    {
      card: document.getElementById('facet-card-0'),
      titleText: document.getElementById('facet-title-0'),
      lens: document.getElementById('facet-lens-0'),
      hint: document.getElementById('facet-hint-0'),
      body: document.getElementById('facet-body-0'),
    },
    {
      card: document.getElementById('facet-card-1'),
      titleText: document.getElementById('facet-title-1'),
      lens: document.getElementById('facet-lens-1'),
      hint: document.getElementById('facet-hint-1'),
      body: document.getElementById('facet-body-1'),
    },
  ];
  const elResultsCount = document.getElementById('results-count');
  const elResultsDesc = document.getElementById('results-desc');
  const elBtnShowAllTop = document.getElementById('btn-show-all-top');
  const elBtnUntyped = document.getElementById('btn-untyped-toggle');
  const elBtnSearchInside = document.getElementById('btn-search-inside-results');
  const elResultsInsidePanel = document.getElementById('results-inside-search-panel');
  const elResultsInsideForm = document.getElementById('results-inside-form');
  const elResultsInsideInput = document.getElementById('results-inside-input');
  const elResultsInsideStop = document.getElementById('results-inside-stop');
  const elResultsInsideStatus = document.getElementById('results-inside-status');
  const elResultsInsideResults = document.getElementById('results-inside-results');
  const elBtnGroupToggle = document.getElementById('btn-group-toggle');
  const elResultsSecondaryWrap = document.getElementById('results-secondary-wrap');
  const elBtnResultsMore = document.getElementById('btn-results-more');
  const elChartsActiveBadge = document.getElementById('charts-active-badge');
  const elViewTable = document.getElementById('view-table');
  const elViewGrid = document.getElementById('view-grid');
  const elTableWrap = document.getElementById('table-wrap');
  const elGridWrap = document.getElementById('grid-wrap');
  const elThead = document.getElementById('results-thead');
  const elTbody = document.getElementById('results-tbody');
  const elLoadMoreRow = document.getElementById('load-more-row');
  const elBtnLoadMore = document.getElementById('btn-load-more');
  let resetSearchMozhi = null;
  const elModalBackdrop = document.getElementById('item-modal-backdrop');
  const elModalBack = document.getElementById('modal-back');
  const elModalBarTitle = document.getElementById('modal-bar-title');
  const elModalNav = document.getElementById('modal-nav');
  const elModalPrev = document.getElementById('modal-prev');
  const elModalNext = document.getElementById('modal-next');
  const elModalPos = document.getElementById('modal-pos');
  const elModalContent = document.getElementById('modal-content');
  const elCoverPeek = document.getElementById('cover-peek');
  const elToast = document.getElementById('toast');
  const elSiteFontPop = document.getElementById('site-font-pop');
  const elBtnSiteFont = document.getElementById('btn-site-font');
  const elSiteFontLabel = document.getElementById('site-font-label');
  const elBtnModalFont = document.getElementById('btn-modal-font');
  const elModalFontLabel = document.getElementById('modal-font-label');
  let siteFontPickerCtrl = null;
  let ocrFontScalePct = 100;

  // -------------------------------------------------------------------------
  // Utilities
  // -------------------------------------------------------------------------

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Wrap Malayalam script runs so Noto Serif Malayalam matches Georgia optically.
  const MALAYALAM_RUN_RE = /[\u0D00-\u0D7F\u200C\u200D]+(?:[ \u00A0]+[\u0D00-\u0D7F\u200C\u200D]+)*/g;
  function formatScriptHtml(s) {
    return escapeHtml(s).replace(MALAYALAM_RUN_RE, '<span class="ml-text" lang="ml">$&</span>');
  }

  function getActiveHighlightTerms() {
    const terms = [];
    if (state.filter.authorQuery) terms.push(state.filter.authorQuery);
    if (Array.isArray(state.filter.keywords)) {
      const literalSet = new Set(Array.isArray(state.filter.literalKeywords) ? state.filter.literalKeywords : []);
      for (let i = 0; i < state.filter.keywords.length; i++) {
        const kw = state.filter.keywords[i];
        if (!kw) continue;
        const isLit = literalSet.has(kw);
        if (!isLit && P.parseSeqExpression && /^seq:/i.test(kw)) {
          const parsed = P.parseSeqExpression(kw);
          if (parsed && parsed.ok && !parsed.matchedSpec && P.isSeqPreservedByIndex && P.isSeqPreservedByIndex(parsed.text)) {
            terms.push(parsed.text);
          }
          continue;
        }
        if (!isLit && P.matchOcrCharSpec && P.matchOcrCharSpec(kw)) continue;
        const resolved = !isLit && P.resolveRawSearchNeedle ? P.resolveRawSearchNeedle(kw) : kw;
        if (!P.normalizeSearchText(resolved)) continue;
        terms.push(resolved);
      }
    }
    return terms;
  }

  function formatHighlightedScriptHtml(s, terms) {
    const active = terms && terms.length ? terms : getActiveHighlightTerms();
    if (!active.length || !s) return formatScriptHtml(s);
    const segs = P.splitForHighlight(s, active);
    let out = '';
    for (let i = 0; i < segs.length; i++) {
      const html = formatScriptHtml(segs[i].text);
      out += segs[i].match ? `<mark class="match-hl">${html}</mark>` : html;
    }
    return out;
  }

  function renderClickableAuthorsHtml(authorsArr, terms) {
    if (!authorsArr || authorsArr.length === 0) return '';
    return authorsArr
      .map(
        (a) =>
          `<button type="button" class="author-inline-btn" data-filter-author="${escapeHtml(a)}" title="Filter to works by ${escapeHtml(a)}">${formatHighlightedScriptHtml(a, terms)}</button>`
      )
      .join('<span class="author-sep" aria-hidden="true">·</span>');
  }

  let toastTimer = null;
  function showToast(msg) {
    elToast.textContent = msg;
    elToast.classList.add('is-shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.remove('is-shown'), 2600);
  }

  // -------------------------------------------------------------------------
  // Shared Dialog FocusScope (Focus Trap + Trigger Focus Restoration Stack)
  // -------------------------------------------------------------------------
  const FOCUSABLE_SEL =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

  const focusScopeStack = [];

  function getVisibleFocusable(root) {
    if (!root) return [];
    const nodes = root.querySelectorAll(FOCUSABLE_SEL);
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) continue;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      out.push(el);
    }
    return out;
  }

  function pushFocusScope(id, rootEl, initialFocusEl) {
    const existing = focusScopeStack.find((s) => s.id === id);
    if (existing) {
      existing.rootEl = rootEl;
      return;
    }
    const triggerEl =
      document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    focusScopeStack.push({ id, rootEl, triggerEl });
    requestAnimationFrame(() => {
      const top = focusScopeStack[focusScopeStack.length - 1];
      if (!top || top.id !== id || !rootEl) return;
      const target =
        (typeof initialFocusEl === 'function' ? initialFocusEl() : initialFocusEl) ||
        getVisibleFocusable(rootEl)[0] ||
        rootEl;
      if (target && typeof target.focus === 'function') {
        if (target === rootEl && !rootEl.hasAttribute('tabindex')) {
          rootEl.setAttribute('tabindex', '-1');
        }
        target.focus({ preventScroll: true });
      }
    });
  }

  function popFocusScope(id, restoreFocus = true) {
    const idx = focusScopeStack.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const [scope] = focusScopeStack.splice(idx, 1);
    if (restoreFocus && scope && scope.triggerEl && scope.triggerEl.isConnected) {
      try {
        scope.triggerEl.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  function handleFocusTrapKeydown(e) {
    if (e.key !== 'Tab') return;
    if (elSiteFontPop && elSiteFontPop.classList.contains('is-open')) {
      const popList = getVisibleFocusable(elSiteFontPop);
      if (popList.length === 0) {
        e.preventDefault();
        return;
      }
      const firstPop = popList[0];
      const lastPop = popList[popList.length - 1];
      const activePop = document.activeElement;
      if (e.shiftKey) {
        if (activePop === firstPop || !elSiteFontPop.contains(activePop)) {
          e.preventDefault();
          lastPop.focus();
        }
      } else if (activePop === lastPop || !elSiteFontPop.contains(activePop)) {
        e.preventDefault();
        firstPop.focus();
      }
      return;
    }
    if (focusScopeStack.length === 0) return;
    const top = focusScopeStack[focusScopeStack.length - 1];
    if (!top || !top.rootEl) return;
    const list = getVisibleFocusable(top.rootEl);
    if (list.length === 0) {
      e.preventDefault();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !top.rootEl.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !top.rootEl.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (_) {}
    }
    const prevSel = window.getSelection ? window.getSelection() : null;
    const savedRanges = [];
    if (prevSel && prevSel.rangeCount > 0) {
      for (let i = 0; i < prevSel.rangeCount; i++) {
        savedRanges.push(prevSel.getRangeAt(i).cloneRange());
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
    } catch (_) {}
    document.body.removeChild(ta);
    if (prevSel && savedRanges.length > 0) {
      try {
        prevSel.removeAllRanges();
        for (let i = 0; i < savedRanges.length; i++) prevSel.addRange(savedRanges[i]);
      } catch (_) {}
    }
  }

  function safeReadStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function safeWriteStorage(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) {}
  }

  function readStoredOcrFontScale() {
    const rawStr = safeReadStorage(STORAGE_KEY_OCR_FONT_SCALE);
    if (rawStr === null || rawStr === '') return 100;
    const raw = Number(rawStr);
    if (!Number.isFinite(raw)) return 100;
    const snapped = Math.round(raw / OCR_FONT_SCALE_STEP) * OCR_FONT_SCALE_STEP;
    return Math.max(OCR_FONT_SCALE_MIN, Math.min(OCR_FONT_SCALE_MAX, snapped));
  }

  function applyOcrFontScale(pct, opts = {}) {
    const num = Number(pct);
    const snapped = Number.isFinite(num)
      ? Math.round(num / OCR_FONT_SCALE_STEP) * OCR_FONT_SCALE_STEP
      : 100;
    ocrFontScalePct = Math.max(OCR_FONT_SCALE_MIN, Math.min(OCR_FONT_SCALE_MAX, snapped));
    document.documentElement.style.setProperty('--ocr-font-scale', String(ocrFontScalePct / 100));
    if (opts.persist !== false) {
      safeWriteStorage(STORAGE_KEY_OCR_FONT_SCALE, String(ocrFontScalePct));
    }
    if (activeViewerControls && activeViewerControls.onOcrScaleChange) {
      activeViewerControls.onOcrScaleChange(ocrFontScalePct);
    }
  }

  function getSiteFontContext() {
    if (activeViewerControls && activeViewerControls.getFontContext) {
      const viewerCtx = activeViewerControls.getFontContext();
      if (viewerCtx) return viewerCtx;
    }
    const cur = state.modalItemId ? getItemById(state.modalItemId) : null;
    return { text: '', allScripts: true, itemLang: (cur && cur.lang) || '' };
  }

  function syncSiteFontTriggers() {
    if (!FontPicker || !fontManager) return;
    const ctx = getSiteFontContext();
    const tabs = FontPicker.detectScriptTabs(ctx.text, ctx);
    const customFont =
      tabs
        .map((k) => (!fontManager.isDefault(k) ? fontManager.getActiveFont(k) : null))
        .find(Boolean) || null;
    const labelText = customFont ? customFont.name : 'Font';
    const isOpen = Boolean(siteFontPickerCtrl && siteFontPickerCtrl.isOpen());
    if (elSiteFontLabel) elSiteFontLabel.textContent = labelText;
    if (elModalFontLabel) elModalFontLabel.textContent = labelText;
    if (elBtnSiteFont) {
      elBtnSiteFont.classList.toggle(
        'is-active',
        Boolean(customFont) || (isOpen && elBtnSiteFont.getAttribute('aria-expanded') === 'true')
      );
    }
    if (elBtnModalFont) {
      elBtnModalFont.classList.toggle(
        'is-active',
        Boolean(customFont) || (isOpen && elBtnModalFont.getAttribute('aria-expanded') === 'true')
      );
    }
  }

  function openSiteFontPicker(anchorBtn) {
    if (siteFontPickerCtrl) siteFontPickerCtrl.open(anchorBtn);
  }

  function loadBookViewState(itemId) {
    if (!itemId) return null;
    try {
      const raw = safeReadStorage(STORAGE_KEY_BOOK_VIEWS);
      if (!raw) return null;
      const map = JSON.parse(raw);
      const entry = map && typeof map === 'object' ? map[String(itemId)] : null;
      if (!entry || typeof entry !== 'object') return null;
      const page = Number(entry.page);
      const zoom = Number(entry.zoom);
      let rot;
      if (entry.rot && typeof entry.rot === 'object' && !Array.isArray(entry.rot)) {
        const cleaned = {};
        for (const pg of Object.keys(entry.rot)) {
          const deg = ScanGeo ? ScanGeo.normalizeRotation(entry.rot[pg]) : 0;
          if (deg && /^\d+$/.test(pg) && Number(pg) >= 1) cleaned[pg] = deg;
        }
        if (Object.keys(cleaned).length > 0) rot = cleaned;
      }
      return {
        mode: entry.mode === 'pdf' ? 'pdf' : 'iiif',
        page: Number.isFinite(page) && page >= 1 ? Math.round(page) : 1,
        zoom:
          Number.isFinite(zoom) && zoom >= 50 && zoom <= 2000
            ? Math.round(zoom / 5) * 5
            : 100,
        viewport:
          entry.viewport &&
          Number.isFinite(Number(entry.viewport.vx)) &&
          Number.isFinite(Number(entry.viewport.vy))
            ? { vx: Number(entry.viewport.vx), vy: Number(entry.viewport.vy) }
            : null,
        ocrOpen: typeof entry.ocrOpen === 'boolean' ? entry.ocrOpen : null,
        ocrScrollTop: Math.max(0, Math.round(Number(entry.ocrScrollTop) || 0)),
        ocrAlignPadTop: Math.max(0, Math.round(Number(entry.ocrAlignPadTop) || 0)),
        ocrAlignPadBottom: Math.max(0, Math.round(Number(entry.ocrAlignPadBottom) || 0)),
        expanded: typeof entry.expanded === 'boolean' ? entry.expanded : null,
        modalScrollTop: Math.max(0, Math.round(Number(entry.modalScrollTop) || 0)),
        ...(rot ? { rot } : {}),
      };
    } catch (_) {
      return null;
    }
  }

  // Remembers, per book, whether its masters are blown-up copies (pixel replication factor, see
  // Iiif.estimatePixelReplication) so a revisit asks for the right image size straight away.
  const STORAGE_KEY_MASTER_REPL = 'aa_master_repl_v1';
  const MASTER_REPL_MAX = 300;

  function readStoredMasterRepl(itemId) {
    if (!itemId) return 0;
    try {
      const raw = safeReadStorage(STORAGE_KEY_MASTER_REPL);
      const map = raw ? JSON.parse(raw) : null;
      const k = map && typeof map === 'object' ? Number(map[String(itemId)]) : 0;
      return Number.isInteger(k) && k >= 1 && k <= 8 ? k : 0;
    } catch (_) {
      return 0;
    }
  }

  function writeStoredMasterRepl(itemId, factor) {
    if (!itemId || !(factor >= 1)) return;
    try {
      const raw = safeReadStorage(STORAGE_KEY_MASTER_REPL);
      const parsed = raw ? JSON.parse(raw) : {};
      const map = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      delete map[String(itemId)];
      map[String(itemId)] = factor; // re-insert so the newest entry is last
      const keys = Object.keys(map);
      for (let i = 0; i < keys.length - MASTER_REPL_MAX; i++) delete map[keys[i]];
      safeWriteStorage(STORAGE_KEY_MASTER_REPL, JSON.stringify(map));
    } catch (_) {}
  }

  // "Adjust scan" slider values (see src/viewer/scan_filters.js): per-page and optional
  // per-book overrides (LRU 80 books) plus a 2-slot recent history for "Copy previous".
  const STORAGE_KEY_SCAN_ADJUST_LEGACY = 'aa_scan_adjust_v1';
  const STORAGE_KEY_SCAN_ADJUST = 'aa_scan_adjust_v2';
  const SCAN_ADJUST_BOOKS_MAX = 80;

  function readScanAdjustStore() {
    try {
      const raw = safeReadStorage(STORAGE_KEY_SCAN_ADJUST);
      if (raw) {
        const parsed = JSON.parse(raw);
        const books =
          parsed && parsed.books && typeof parsed.books === 'object' && !Array.isArray(parsed.books)
            ? parsed.books
            : {};
        const history = Array.isArray(parsed && parsed.history) ? parsed.history : [];
        return { books, history };
      }
      // One-time seed from legacy global v1 setting into "Copy previous" history without
      // forcing old copper-plate/palm-leaf sliders onto unrelated fresh books.
      const legacyRaw = safeReadStorage(STORAGE_KEY_SCAN_ADJUST_LEGACY);
      if (legacyRaw) {
        const legacyAdj = ScanFilters.normalizeAdjust(JSON.parse(legacyRaw));
        if (!ScanFilters.isDefaultAdjust(legacyAdj)) {
          return {
            books: {},
            history: ScanFilters.recordAdjustHistory([], legacyAdj, { itemId: '', page: 0 }),
          };
        }
      }
    } catch (_) {}
    return { books: {}, history: [] };
  }

  function writeScanAdjustStore(store) {
    try {
      const books = store && store.books && typeof store.books === 'object' ? { ...store.books } : {};
      const keys = Object.keys(books);
      if (keys.length > SCAN_ADJUST_BOOKS_MAX) {
        keys.sort((a, b) => ((books[a] && books[a].ts) || 0) - ((books[b] && books[b].ts) || 0));
        for (let i = 0; i < keys.length - SCAN_ADJUST_BOOKS_MAX; i++) delete books[keys[i]];
      }
      safeWriteStorage(
        STORAGE_KEY_SCAN_ADJUST,
        JSON.stringify({
          books,
          history: Array.isArray(store && store.history) ? store.history.slice(0, 2) : [],
        })
      );
      try {
        localStorage.removeItem(STORAGE_KEY_SCAN_ADJUST_LEGACY);
      } catch (_) {}
    } catch (_) {}
  }

  function loadBookScanAdjust(itemId) {
    const store = readScanAdjustStore();
    const rec = itemId && store.books ? store.books[String(itemId)] : null;
    const pages = new Map();
    let book = null;
    if (rec && typeof rec === 'object') {
      if (rec.book && typeof rec.book === 'object') {
        book = ScanFilters.normalizeAdjust(rec.book);
      }
      if (rec.pages && typeof rec.pages === 'object') {
        Object.keys(rec.pages).forEach((pg) => {
          const idx = Number(pg) - 1;
          if (Number.isInteger(idx) && idx >= 0 && rec.pages[pg]) {
            const norm = ScanFilters.normalizeAdjust(rec.pages[pg]);
            if (!ScanFilters.isDefaultAdjust(norm)) pages.set(idx, norm);
          }
        });
      }
    }
    return { book, pages, history: store.history };
  }

  function saveBookScanAdjust(itemId, bookAdj, pageAdjMap, history) {
    const store = readScanAdjustStore();
    if (itemId) {
      const pagesObj = {};
      if (pageAdjMap instanceof Map) {
        pageAdjMap.forEach((adj, idx) => {
          const norm = ScanFilters.normalizeAdjust(adj);
          if (Number.isInteger(idx) && idx >= 0 && !ScanFilters.isDefaultAdjust(norm)) {
            pagesObj[String(idx + 1)] = norm;
          }
        });
      }
      const normBook = bookAdj ? ScanFilters.normalizeAdjust(bookAdj) : null;
      const hasAnyPages = Object.keys(pagesObj).length > 0;
      if (normBook || hasAnyPages) {
        store.books[String(itemId)] = {
          book: normBook,
          pages: hasAnyPages ? pagesObj : undefined,
          ts: Date.now(),
        };
      } else {
        delete store.books[String(itemId)];
      }
    }
    if (Array.isArray(history)) store.history = history.slice(0, 2);
    writeScanAdjustStore(store);
  }

  function saveBookViewState(itemId, snap) {
    if (!itemId || !snap) return;
    try {
      const raw = safeReadStorage(STORAGE_KEY_BOOK_VIEWS);
      const map = raw ? JSON.parse(raw) : {};
      const safeMap = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
      safeMap[String(itemId)] = { ...snap, ts: Date.now() };
      const keys = Object.keys(safeMap);
      if (keys.length > BOOK_VIEWS_MAX) {
        keys.sort((a, b) => ((safeMap[a] && safeMap[a].ts) || 0) - ((safeMap[b] && safeMap[b].ts) || 0));
        for (let i = 0; i < keys.length - BOOK_VIEWS_MAX; i++) delete safeMap[keys[i]];
      }
      safeWriteStorage(STORAGE_KEY_BOOK_VIEWS, JSON.stringify(safeMap));
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // Retrieval Error Tracking, Display & Suggestion Integration
  // -------------------------------------------------------------------------

  const HTTP_REASON_FALLBACK = {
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

  async function formatFetchHttpError(resp) {
    const reason = (resp.statusText && resp.statusText.trim()) || HTTP_REASON_FALLBACK[resp.status] || '';
    const base = `HTTP ${resp.status}${reason ? ' ' + reason : ''}`;
    try {
      const txt = (await resp.clone().text()).trim();
      if (txt) {
        if (txt.startsWith('{') || txt.startsWith('[')) {
          try {
            const j = JSON.parse(txt);
            const detail =
              (j && (j.detail || j.error || j.message || (Array.isArray(j.errors) && j.errors[0]))) ||
              '';
            if (detail && typeof detail === 'string') {
              return `${base}: ${detail.slice(0, 140)}`;
            }
          } catch (_) {}
        } else if (!/^<!doctype|^<html/i.test(txt)) {
          const snippet = txt.replace(/\s+/g, ' ').slice(0, 120);
          if (snippet) return `${base}: ${snippet}`;
        }
      }
    } catch (_) {}
    return base;
  }

  function formatFetchNetworkError(err) {
    if (!err) return 'Network/CORS error';
    if (err.name === 'AbortError') return 'Request timed out';
    const status = err.status || err.statusCode;
    const rawMsg = String(err.message || err).replace(/\s+/g, ' ').trim();
    if (status) {
      return `HTTP ${status}${rawMsg ? ': ' + rawMsg.slice(0, 140) : ''}`;
    }
    if (/failed to fetch|load failed|networkerror|network error/i.test(rawMsg)) {
      return `Network/CORS error (${rawMsg})`;
    }
    return rawMsg.slice(0, 180) || 'Unexpected retrieval error';
  }

  async function probeUrlErrorDetail(url) {
    if (!url) return 'Resource failed to load';
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    try {
      let resp = await fetch(url, { method: 'HEAD', signal: ctrl ? ctrl.signal : undefined });
      if (resp.status === 405) {
        resp = await fetch(url, { method: 'GET', signal: ctrl ? ctrl.signal : undefined });
      }
      if (!resp.ok) {
        return await formatFetchHttpError(resp);
      }
      return `Image/resource decode failed (HTTP ${resp.status})`;
    } catch (err) {
      return formatFetchNetworkError(err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function formatRetrievalErrorLine(err) {
    if (!err) return '';
    const src = err.source || 'Retrieval';
    const msg = err.message || 'Unknown error';
    return err.url ? `[${src}] ${msg} · ${err.url}` : `[${src}] ${msg}`;
  }

  function getItemRetrievalErrors(itemId) {
    if (itemId === null || itemId === undefined) return [];
    const list = state.itemRetrievalErrors.get(String(itemId));
    return Array.isArray(list) ? list.slice() : [];
  }

  function getSuggestionRetrievalErrors(itemId) {
    const merged = [];
    const seen = new Set();
    const pushUnique = (e) => {
      if (!e) return;
      const key = `${e.source || ''}::${e.url || ''}::${e.message || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(e);
    };
    const itemErrs = getItemRetrievalErrors(itemId);
    for (let i = 0; i < itemErrs.length; i++) pushUnique(itemErrs[i]);
    for (let i = 0; i < state.globalRetrievalErrors.length; i++) {
      pushUnique(state.globalRetrievalErrors[i]);
    }
    return merged;
  }

  function updateSuggestButtonsErrorBadge(itemId) {
    const key = String(itemId);
    if (state.modalItemId !== key) return;
    const it = getItemById(key);
    const isGpura = !it || it.source === 'gpura';
    const count = getSuggestionRetrievalErrors(key).length;
    const badgeHtml = count > 0 ? `<span class="suggest-error-badge">${count}</span>` : '';
    const viewerBtn = document.getElementById('doc-suggest-btn');
    if (viewerBtn) {
      if (!isGpura) {
        viewerBtn.classList.add('is-hidden');
      } else {
        viewerBtn.classList.remove('is-hidden');
        viewerBtn.innerHTML = `<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2.5v11M3 3.2h8.5l-1.8 3 1.8 3H3"/></svg><span class="doc-ribbon-label">Suggest</span>${badgeHtml}`;
        viewerBtn.title =
          count > 0
            ? `Suggest: report ${count} captured retrieval ${count === 1 ? 'error' : 'errors'} on gpura.org`
            : 'Suggest a correction on gpura.org';
      }
    }
  }

  function recordRetrievalError({
    itemId = null,
    source = 'API',
    url = '',
    message = '',
    page = 0,
    scope = 'modal',
  }) {
    const cleanUrl = String(url || '').trim();
    const cleanMsg = String(message || 'Retrieval failed').trim();
    const entry = {
      source: String(source || 'API').trim(),
      url: cleanUrl,
      message: cleanMsg,
      page: Number(page) || 0,
      scope: scope === 'viewer' ? 'viewer' : 'modal',
      at: new Date().toISOString(),
    };
    const dedupeKey = `${entry.source}::${entry.url}`;

    if (itemId !== null && itemId !== undefined) {
      const id = String(itemId);
      const list = state.itemRetrievalErrors.get(id) || [];
      const idx = list.findIndex((e) => `${e.source}::${e.url}` === dedupeKey);
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      state.itemRetrievalErrors.set(id, list);
      if (state.modalItemId === id) {
        renderModalRetrievalErrors(id);
      }
      return entry;
    }

    const idx = state.globalRetrievalErrors.findIndex(
      (e) => `${e.source}::${e.url}` === dedupeKey
    );
    if (idx >= 0) state.globalRetrievalErrors[idx] = entry;
    else state.globalRetrievalErrors.push(entry);
    renderGlobalRetrievalErrors();
    if (state.modalItemId !== null) {
      updateSuggestButtonsErrorBadge(state.modalItemId);
    }
    return entry;
  }

  function clearRetrievalError({ itemId = null, source = '', url = '', page = 0 }) {
    const matches = (e) => {
      if (source && e.source !== source) return false;
      if (url && e.url !== url) return false;
      if (page && e.page !== Number(page)) return false;
      return true;
    };
    if (itemId !== null && itemId !== undefined) {
      const id = String(itemId);
      const list = state.itemRetrievalErrors.get(id);
      if (!list) return;
      const next = list.filter((e) => !matches(e));
      if (next.length === 0) state.itemRetrievalErrors.delete(id);
      else state.itemRetrievalErrors.set(id, next);
      if (state.modalItemId === id) {
        renderModalRetrievalErrors(id);
      }
      return;
    }
    state.globalRetrievalErrors = state.globalRetrievalErrors.filter((e) => !matches(e));
    renderGlobalRetrievalErrors();
    if (state.modalItemId !== null) {
      updateSuggestButtonsErrorBadge(state.modalItemId);
    }
  }

  let globalErrExpanded = false;
  const modalErrExpandedIds = new Set();

  function renderGlobalRetrievalErrors() {
    if (!elGlobalErrorBanner) return;
    const errs = state.globalRetrievalErrors;
    if (!errs || errs.length === 0) {
      globalErrExpanded = false;
      elGlobalErrorBanner.innerHTML = '';
      elGlobalErrorBanner.classList.add('is-hidden');
      elGlobalErrorBanner.classList.remove('is-minimized');
      return;
    }
    const describedErrs = errs.map((e) =>
      P.describeRetrievalError
        ? P.describeRetrievalError({ source: e.source, url: e.url, message: e.message, page: e.page })
        : null
    );
    const copyPayload = errs
      .map((e, i) => (describedErrs[i] ? describedErrs[i].copyText : formatRetrievalErrorLine(e)))
      .join('\n\n');
    const titleText =
      errs.length === 1 && describedErrs[0]
        ? describedErrs[0].title
        : `Archive retrieval notices (${errs.length})`;
    const pillText =
      errs.length === 1 && describedErrs[0] && describedErrs[0].pillLabel
        ? describedErrs[0].pillLabel
        : titleText;
    elGlobalErrorBanner.classList.toggle('is-minimized', !globalErrExpanded);
    if (!globalErrExpanded) {
      elGlobalErrorBanner.innerHTML = `
        <div class="doc-err-pill">
          <button type="button" class="doc-err-pill-trigger" id="global-err-expand-pill" aria-expanded="false" title="Show details">
            <span class="doc-err-pill-text">⚠ ${escapeHtml(pillText)}</span>
          </button>
          <div class="retrieval-error-actions">
            <button type="button" class="retrieval-error-btn" id="global-err-expand" aria-expanded="false">Details</button>
            <button type="button" class="retrieval-error-btn" id="global-err-retry">Retry</button>
            <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="global-err-dismiss" aria-label="Dismiss notice">×</button>
          </div>
        </div>
      `;
    } else {
      elGlobalErrorBanner.innerHTML = `
        <div class="retrieval-error-head">
          <span class="retrieval-error-title">⚠ ${escapeHtml(titleText)}</span>
          <div class="retrieval-error-actions">
            <button type="button" class="retrieval-error-btn" id="global-err-copy">Copy details</button>
            <button type="button" class="retrieval-error-btn" id="global-err-retry">Retry sync</button>
            <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="global-err-minimize" title="Minimize to corner pill" aria-label="Minimize notice">−</button>
            <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="global-err-dismiss" aria-label="Dismiss notice">×</button>
          </div>
        </div>
        <ul class="retrieval-error-list">
          ${errs
            .map((e, i) => {
              const d = describedErrs[i];
              if (!d) {
                return `<li class="retrieval-error-item"><div class="retrieval-error-msg"><span class="retrieval-error-source">${escapeHtml(e.source)}:</span> ${escapeHtml(e.message)}</div>${e.url ? `<div class="retrieval-error-url">${escapeHtml(e.url)}</div>` : ''}</li>`;
              }
              return `
            <li class="retrieval-error-item">
              <div class="retrieval-error-plain"><strong>Issue:</strong> ${escapeHtml(d.whatHappened)}</div>
              <div class="retrieval-error-impact"><strong>Affected:</strong> ${escapeHtml(d.impact)}</div>
              <div class="retrieval-error-tech">
                <span class="retrieval-error-code">${escapeHtml(d.code)}</span>
                ${d.host ? `<span class="retrieval-error-host">${escapeHtml(d.host)}</span>` : ''}
              </div>
              ${d.url ? `<a class="retrieval-error-url" href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.url)}</a>` : ''}
            </li>`;
            })
            .join('')}
        </ul>
      `;
    }
    elGlobalErrorBanner.classList.remove('is-hidden');

    const expandGlobal = () => {
      globalErrExpanded = true;
      renderGlobalRetrievalErrors();
      const minBtn = elGlobalErrorBanner.querySelector('#global-err-minimize');
      if (minBtn) minBtn.focus();
    };
    const expandBtn = elGlobalErrorBanner.querySelector('#global-err-expand');
    const expandPill = elGlobalErrorBanner.querySelector('#global-err-expand-pill');
    if (expandBtn) expandBtn.addEventListener('click', expandGlobal);
    if (expandPill) expandPill.addEventListener('click', expandGlobal);
    const minBtn = elGlobalErrorBanner.querySelector('#global-err-minimize');
    if (minBtn) {
      minBtn.addEventListener('click', () => {
        globalErrExpanded = false;
        renderGlobalRetrievalErrors();
        const re = elGlobalErrorBanner.querySelector('#global-err-expand');
        if (re) re.focus();
      });
    }
    const copyBtn = elGlobalErrorBanner.querySelector('#global-err-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        await copyTextToClipboard(copyPayload);
        showToast('Error message copied to clipboard');
      });
    }
    const retryBtn = elGlobalErrorBanner.querySelector('#global-err-retry');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        globalErrExpanded = false;
        state.globalRetrievalErrors = [];
        renderGlobalRetrievalErrors();
        refreshCatalogInBackground(true);
      });
    }
    const dismissBtn = elGlobalErrorBanner.querySelector('#global-err-dismiss');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        globalErrExpanded = false;
        state.globalRetrievalErrors = [];
        renderGlobalRetrievalErrors();
        if (state.modalItemId !== null) updateSuggestButtonsErrorBadge(state.modalItemId);
      });
    }
  }

  function renderModalRetrievalErrors(itemId) {
    const key = String(itemId);
    if (state.modalItemId !== key) return;
    updateSuggestButtonsErrorBadge(key);
    const slot = document.getElementById('modal-error-slot');
    if (!slot) return;
    // Viewer/page errors render exclusively inside the Document Viewer page area
    // so they are never duplicated inside the modal.
    const errs = getItemRetrievalErrors(key).filter((e) => e.scope !== 'viewer');
    if (errs.length === 0) {
      modalErrExpandedIds.delete(key);
      slot.innerHTML = '';
      return;
    }
    const it = getItemById(key);
    const describedModalErrs = errs.map((e) =>
      P.describeRetrievalError
        ? P.describeRetrievalError({
            source: e.source,
            url: e.url,
            message: e.message,
            page: e.page,
            sourceNotice: it ? getSourceNoticeText(it.source) : '',
          })
        : null
    );
    const copyPayload = errs
      .map((e, i) => (describedModalErrs[i] ? describedModalErrs[i].copyText : formatRetrievalErrorLine(e)))
      .join('\n\n');
    const isGpura = !it || it.source === 'gpura';
    const extLink = it ? Sources.getArchiveLink(it) : null;
    // When this copy cannot load but the same edition is held on another
    // reachable archive, offer that copy as the main way forward.
    const altCopy =
      it && Array.isArray(it.editionCopies)
        ? it.editionCopies.find(
            (c) => c.id !== it.id && !(P.isDegradedSource && P.isDegradedSource(c.source))
          ) || null
        : null;
    const isExpanded = modalErrExpandedIds.has(key);
    const titleText =
      errs.length === 1 && describedModalErrs[0]
        ? describedModalErrs[0].title
        : `Archive retrieval notices (${errs.length})`;
    const pillText =
      errs.length === 1 && describedModalErrs[0] && describedModalErrs[0].pillLabel
        ? describedModalErrs[0].pillLabel
        : titleText;
    if (!isExpanded) {
      slot.innerHTML = `
        <div class="retrieval-error-banner retrieval-error-modal is-minimized" role="status" aria-live="polite">
          <div class="doc-err-pill">
            <button type="button" class="doc-err-pill-trigger" id="modal-err-expand-pill" aria-expanded="false" title="Show details">
              <span class="doc-err-pill-text">⚠ ${escapeHtml(pillText)}</span>
            </button>
            <div class="retrieval-error-actions">
              <button type="button" class="retrieval-error-btn" id="modal-err-expand" aria-expanded="false">Details</button>
              <button type="button" class="retrieval-error-btn" id="modal-err-retry">Retry</button>
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="modal-err-dismiss" title="Dismiss notice" aria-label="Dismiss notice">×</button>
            </div>
          </div>
        </div>
      `;
    } else {
      slot.innerHTML = `
        <div class="retrieval-error-banner retrieval-error-modal" role="alert">
          <div class="retrieval-error-head">
            <span class="retrieval-error-title">⚠ ${escapeHtml(titleText)}</span>
            <div class="retrieval-error-actions">
              <button type="button" class="retrieval-error-btn" id="modal-err-copy">Copy details</button>
              <button type="button" class="retrieval-error-btn" id="modal-err-retry">Retry</button>
              ${
                altCopy
                  ? `<button type="button" class="retrieval-error-btn is-primary" id="modal-err-alt-copy" title="Open the copy of this edition held on ${escapeHtml(getSourceFacetLabel(altCopy.source))}">View ${escapeHtml(getSourceFacetLabel(altCopy.source))} copy</button>`
                  : ''
              }
              ${
                isGpura
                  ? '<button type="button" class="retrieval-error-btn is-primary" id="modal-err-report">✎ Suggest correction</button>'
                  : extLink && extLink.url
                    ? `<a class="retrieval-error-btn${altCopy ? '' : ' is-primary'}" href="${escapeHtml(extLink.url)}" target="_blank" rel="noopener noreferrer">Open on ${escapeHtml(extLink.label)} ↗</a>`
                    : ''
              }
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="modal-err-minimize" title="Minimize to corner pill" aria-label="Minimize notice">−</button>
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="modal-err-dismiss" title="Dismiss notice" aria-label="Dismiss notice">×</button>
            </div>
          </div>
          <ul class="retrieval-error-list">
            ${errs
              .map((e, i) => {
                const d = describedModalErrs[i];
                if (!d) {
                  return `<li class="retrieval-error-item"><div class="retrieval-error-msg"><span class="retrieval-error-source">${escapeHtml(e.source)}:</span> ${escapeHtml(e.message)}</div>${e.url ? `<div class="retrieval-error-url">${escapeHtml(e.url)}</div>` : ''}</li>`;
                }
                return `
              <li class="retrieval-error-item">
                <div class="retrieval-error-plain"><strong>Issue:</strong> ${escapeHtml(d.whatHappened)}</div>
                <div class="retrieval-error-impact"><strong>Affected:</strong> ${escapeHtml(d.impact)}</div>
                <div class="retrieval-error-tech">
                  <span class="retrieval-error-code">${escapeHtml(d.code)}</span>
                  ${d.host ? `<span class="retrieval-error-host">${escapeHtml(d.host)}</span>` : ''}
                </div>
                ${d.url ? `<a class="retrieval-error-url" href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.url)}</a>` : ''}
              </li>`;
              })
              .join('')}
          </ul>
        </div>
      `;
    }

    const expandModal = () => {
      modalErrExpandedIds.add(key);
      renderModalRetrievalErrors(key);
      const minBtn = slot.querySelector('#modal-err-minimize');
      if (minBtn) minBtn.focus();
    };
    const expandBtn = slot.querySelector('#modal-err-expand');
    const expandPill = slot.querySelector('#modal-err-expand-pill');
    if (expandBtn) expandBtn.addEventListener('click', expandModal);
    if (expandPill) expandPill.addEventListener('click', expandModal);
    const minBtn = slot.querySelector('#modal-err-minimize');
    if (minBtn) {
      minBtn.addEventListener('click', () => {
        modalErrExpandedIds.delete(key);
        renderModalRetrievalErrors(key);
        const re = slot.querySelector('#modal-err-expand');
        if (re) re.focus();
      });
    }
    const dismissModalBtn = slot.querySelector('#modal-err-dismiss');
    if (dismissModalBtn) {
      dismissModalBtn.addEventListener('click', () => {
        modalErrExpandedIds.delete(key);
        slot.innerHTML = '';
      });
    }

    const copyBtn = slot.querySelector('#modal-err-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        await copyTextToClipboard(copyPayload);
        showToast('Error message copied to clipboard');
      });
    }
    const retryBtn = slot.querySelector('#modal-err-retry');
    if (retryBtn && it) {
      retryBtn.addEventListener('click', () => {
        const cacheKey = it.slug ? `v3:${it.slug}` : `id:${it.id}`;
        state.itemDetailCache.delete(cacheKey);
        state.itemRetrievalErrors.delete(it.id);
    modalErrExpandedIds.delete(it.id);
        openItemModal(it.id);
      });
    }
    const altCopyBtn = slot.querySelector('#modal-err-alt-copy');
    if (altCopyBtn && altCopy) {
      altCopyBtn.addEventListener('click', () => {
        openItemModal(altCopy.id);
      });
    }
    const reportBtn = slot.querySelector('#modal-err-report');
    if (reportBtn && it) {
      reportBtn.addEventListener('click', () => {
        const viewerErr = errs.find((e) => e.page > 0);
        openSuggestCorrectionDialog(it, {
          fromViewer: Boolean(viewerErr),
          page: viewerErr ? viewerErr.page : 0,
        });
      });
    }
  }

  // -------------------------------------------------------------------------
  // IndexedDB Persistence for Parallel Background Sync & Rich Item Details
  // -------------------------------------------------------------------------

  let idbPromise = null;
  function openCacheDb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise((resolve) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE_CATALOG)) {
            db.createObjectStore(IDB_STORE_CATALOG);
          }
          if (!db.objectStoreNames.contains(IDB_STORE_ITEMS)) {
            db.createObjectStore(IDB_STORE_ITEMS);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return idbPromise;
  }

  async function idbGet(storeName, key) {
    const db = await openCacheDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbPut(storeName, key, val) {
    const db = await openCacheDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  // Lazy ES-module loader for the canonical Mozhi 2 engine hosted by cibu/varamozhi
  // (zero engine duplication; caches source in IndexedDB for offline fallback).
  let mozhi2ModulePromise = null;
  let mozhi2CachedThisSession = false;

  async function importSourceBlob(srcText) {
    const blob = new Blob([srcText], { type: 'text/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      return await import(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  function loadMozhi2Module() {
    if (mozhi2ModulePromise) return mozhi2ModulePromise;
    mozhi2ModulePromise = (async () => {
      try {
        const mod = await import(MOZHI2_BUNDLE_URL);
        if (mod && typeof mod.attachMozhiInput === 'function') {
          if (!mozhi2CachedThisSession && typeof fetch === 'function') {
            mozhi2CachedThisSession = true;
            fetch(MOZHI2_BUNDLE_URL, { mode: 'cors', credentials: 'omit' })
              .then((r) => (r.ok ? r.text() : ''))
              .then((txt) => {
                if (txt && txt.includes('attachMozhiInput')) {
                  return idbPut(IDB_STORE_CATALOG, IDB_KEY_MOZHI2_SRC, { src: txt, ts: Date.now() });
                }
              })
              .catch(() => {});
          }
          return mod;
        }
      } catch (_) {}

      const cached = await idbGet(IDB_STORE_CATALOG, IDB_KEY_MOZHI2_SRC);
      if (cached && typeof cached.src === 'string' && cached.src.includes('attachMozhiInput')) {
        const mod = await importSourceBlob(cached.src);
        if (mod && typeof mod.attachMozhiInput === 'function') return mod;
      }
      mozhi2ModulePromise = null;
      throw new Error('Could not load Mozhi 2 typing module (internet needed on first load)');
    })();
    return mozhi2ModulePromise;
  }

  function bindMozhiToggle({ input, btn, storageKey, onToggle, onError, eagerIfEnabled }) {
    if (!input || !btn) {
      return {
        isEnabled: () => false,
        ensureLoaded: () => Promise.resolve(false),
        setSuspended: () => {},
        reset: () => {},
        detach: () => {},
      };
    }
    let enabled = safeReadStorage(storageKey) === '1';
    let suspended = false;
    let loading = false;
    let attachedCtrl = null;
    let disposed = false;

    const syncAttachedEnabled = () => {
      if (!attachedCtrl) return;
      if (typeof attachedCtrl.setEnabled === 'function') {
        attachedCtrl.setEnabled(enabled && !suspended);
      } else if (!enabled || suspended) {
        attachedCtrl.reset();
      }
    };

    const syncBtn = () => {
      btn.classList.toggle('is-active', enabled);
      btn.classList.toggle('is-loading', loading);
      btn.setAttribute('aria-pressed', String(enabled));
    };

    const ensureLoaded = async () => {
      if (disposed) return false;
      if (attachedCtrl) return true;
      loading = true;
      syncBtn();
      try {
        const mod = await loadMozhi2Module();
        if (disposed) return false;
        if (!attachedCtrl) {
          attachedCtrl = mod.attachMozhiInput(input, {
            isEnabled: () => enabled && !suspended,
            dispatchInputEvent: true,
          });
          syncAttachedEnabled();
        }
        loading = false;
        syncBtn();
        return true;
      } catch (err) {
        loading = false;
        enabled = false;
        safeWriteStorage(storageKey, '0');
        syncBtn();
        if (onToggle) onToggle(false);
        if (onError) onError(err);
        return false;
      }
    };

    const onBtnClick = async () => {
      enabled = !enabled;
      safeWriteStorage(storageKey, enabled ? '1' : '0');
      syncAttachedEnabled();
      syncBtn();
      if (onToggle) onToggle(enabled);
      if (enabled) await ensureLoaded();
      if (!disposed) input.focus();
    };

    btn.addEventListener('click', onBtnClick);
    syncBtn();
    if (onToggle) onToggle(enabled);
    if (enabled && eagerIfEnabled) ensureLoaded();

    return {
      isEnabled: () => enabled,
      ensureLoaded,
      setSuspended: (next) => {
        const flag = Boolean(next);
        if (flag === suspended) return;
        suspended = flag;
        syncAttachedEnabled();
      },
      reset: () => {
        if (attachedCtrl) attachedCtrl.reset();
      },
      detach: () => {
        disposed = true;
        btn.removeEventListener('click', onBtnClick);
        if (attachedCtrl) {
          attachedCtrl.detach();
          attachedCtrl = null;
        }
      },
    };
  }

  function inferLanguageFromTitle(title) {
    if (/[\u0D00-\u0D7F]/.test(title)) return 'ml';
    if (/[\u0B80-\u0BFF]/.test(title)) return 'ta';
    if (/[\u0C80-\u0CFF]/.test(title)) return 'kn';
    if (/[\u0900-\u097F]/.test(title)) return 'hi';
    if (/[\u0600-\u06FF]/.test(title)) return 'ar';
    if (/^[A-Za-z0-9\s.,:;!?'\"()\-–—/&+\[\]]+$/.test(title) && /[A-Za-z]{3,}/.test(title)) {
      return 'en';
    }
    return null;
  }

  function betaLangCode(langObj) {
    if (!langObj || typeof langObj !== 'object') return '';
    const c = String(langObj.code || '').trim().toLowerCase();
    if (c) return c.split('-')[0];
    const nameMap = {
      malayalam: 'ml', english: 'en', sanskrit: 'sa', hindi: 'hi', tamil: 'ta',
      kannada: 'kn', latin: 'la', arabic: 'ar', german: 'de', urdu: 'ur',
      hebrew: 'he', portuguese: 'pt', syriac: 'syr', french: 'fr', dutch: 'nl',
    };
    return nameMap[String(langObj.name || '').trim().toLowerCase()] || '';
  }

  function betaApiItemToRow(it) {
    const betaId = parseInt(it.id, 10);
    const id = Number.isFinite(betaId) ? 1000000 + betaId : 0;
    const title = String(it.title || '').trim();
    const altTitle = String(it.alternate_title || '').trim();
    const slug = String(it.slug || '').trim();
    let year = typeof it.year === 'number' ? it.year : null;
    let yearInferred = 0;
    if (year === null) {
      const m = title.match(PREFIX_YEAR_RE);
      if (m) {
        year = parseInt(m[1], 10);
        yearInferred = 1;
      }
    }
    const yearEnd = typeof it.year_end === 'number' && it.year_end !== year ? it.year_end : null;
    const pageCount = typeof it.page_count === 'number' && it.page_count > 0 ? it.page_count : null;
    const added = String(it.added || '').slice(0, 10);

    const langCodes = Array.isArray(it.languages)
      ? [...new Set(it.languages.map(betaLangCode).filter(Boolean))]
      : [];
    let lang = langCodes[0] || '';
    let langInferred = 0;
    if (!lang) {
      const inf = inferLanguageFromTitle(title);
      if (inf) {
        lang = inf;
        langInferred = 1;
      } else {
        lang = 'und';
      }
    }
    const langsExtra = langCodes.slice(1);
    const authors = Array.isArray(it.authors)
      ? it.authors.map((a) => String((a && a.name) || a || '').trim()).filter(Boolean)
      : [];
    let thumb = String(it.cover || '').trim();
    if (thumb.startsWith(THUMB_LARGE_PREFIX)) {
      thumb = thumb.slice(THUMB_LARGE_PREFIX.length);
    } else if (thumb.startsWith(CATALOG.thumbMediumBase || '')) {
      thumb = thumb.slice((CATALOG.thumbMediumBase || '').length);
    }
    return [
      id,
      title,
      year,
      yearInferred,
      'untyped',
      lang,
      langInferred,
      authors,
      thumb,
      slug,
      altTitle,
      yearEnd,
      pageCount,
      added,
      langsExtra,
      [],
    ];
  }

  function getGpuraItemBySlug(slug) {
    if (!slug) return null;
    return ITEMS_BY_SLUG.get(slug) || EPHEMERAL_SLUGS.get(slug) || null;
  }

  function clearPendingGpuraDeepLink() {
    pendingGpuraDeepLink = null;
    pendingDeepLinkSeq += 1;
  }

  function isGpuraDeepLink(dl) {
    return Boolean(
      dl && (dl.source === 'gpura' || (!dl.source && dl.itemId && /^\d+$/.test(String(dl.itemId))))
    );
  }

  /**
   * Fetches a single gpura.org item by slug (checking cached detail records first),
   * warms `itemDetailCache` + IndexedDB to avoid a duplicate request on modal open,
   * and registers the hydrated record in `EPHEMERAL_ITEMS` so it can be viewed and
   * linked even before `catalog_data.js` or a delta sync includes it.
   */
  function fetchAndRegisterGpuraSlug(rawSlug) {
    const slug = String(rawSlug || '').trim().replace(/^\/+|\/+$/g, '');
    if (!slug) return Promise.resolve({ item: null, notFound: true });
    const existing = getGpuraItemBySlug(slug);
    if (existing) return Promise.resolve({ item: existing, notFound: false });
    if (INFLIGHT_GPURA_SLUGS.has(slug)) return INFLIGHT_GPURA_SLUGS.get(slug);

    const reqPromise = (async () => {
      const registerData = (data) => {
        if (!data || (!data.slug && !data.id)) return null;
        const canonicalSlug = String(data.slug || slug).trim();
        const raceHit = getGpuraItemBySlug(canonicalSlug) || getGpuraItemBySlug(slug);
        if (raceHit) return raceHit;
        const cacheKey = `v3:${canonicalSlug}`;
        const wrapped = { _source: 'beta', data };
        state.itemDetailCache.set(cacheKey, wrapped);
        idbPut(IDB_STORE_ITEMS, cacheKey, wrapped);
        const row = betaApiItemToRow(data);
        if (!row[0]) return null;
        const item = hydrateRow(row);
        EPHEMERAL_ITEMS.set(item.id, item);
        if (item.slug) EPHEMERAL_SLUGS.set(item.slug, item);
        EPHEMERAL_SLUGS.set(slug, item);
        return item;
      };

      try {
        const cacheKey = `v3:${slug}`;
        const mem = state.itemDetailCache.get(cacheKey);
        const cached = mem || (await idbGet(IDB_STORE_ITEMS, cacheKey));
        if (cached && cached.data && (cached.data.slug || cached.data.id)) {
          const item = registerData(cached.data);
          if (item) return { item, notFound: false };
        }
      } catch (_) {}

      const apiBase = normalizeGpuraOrigin(CATALOG.betaApiBase || API_BASE_DEFAULT);
      const url = `${apiBase}/items/${encodeURIComponent(slug)}/`;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
      try {
        const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
        if (resp.status === 404) return { item: null, notFound: true };
        if (!resp.ok) return { item: null, notFound: false };
        const data = await resp.json();
        const item = registerData(data);
        return { item, notFound: !item };
      } catch (_) {
        return { item: null, notFound: false };
      } finally {
        if (timer) clearTimeout(timer);
      }
    })().finally(() => {
      INFLIGHT_GPURA_SLUGS.delete(slug);
    });

    INFLIGHT_GPURA_SLUGS.set(slug, reqPromise);
    return reqPromise;
  }

  function retryPendingGpuraDeepLink() {
    if (!pendingGpuraDeepLink) return false;
    const { deepLink, opts } = pendingGpuraDeepLink;
    const targetId =
      deepLink.itemId !== null && deepLink.itemId !== undefined ? String(deepLink.itemId) : '';
    const hit =
      (targetId && getItemById(targetId)) ||
      (deepLink.slug && getGpuraItemBySlug(deepLink.slug)) ||
      null;
    if (!hit) return false;
    openItemModal(hit.id, deepLink, opts);
    return true;
  }

  function finishIdbCatalogHydration() {
    idbCatalogHydrated = true;
    retryPendingGpuraDeepLink();
    if (pendingGpuraDeepLink && pendingGpuraDeepLink.slugFetchFailed) {
      clearPendingGpuraDeepLink();
      showToast('Could not load this record from gpura.org right now.');
    }
  }

  function updateHeaderStatus(syncNote) {
    const uniqueCount = P.coalesceEditionCopies(ITEMS).length;
    const activeSources = new Set();
    for (let i = 0; i < ITEMS.length; i++) {
      const s = ITEMS[i] && ITEMS[i].source;
      if (s && s !== 'iiif' && s !== 'pdf') activeSources.add(s);
    }
    const scopeStr = `${activeSources.size || 10} open archives`;
    if (syncNote) {
      elMetaLine.textContent = `${scopeStr} · ${syncNote}`;
      elMetaLine.classList.add('is-syncing');
    } else {
      elMetaLine.textContent = scopeStr;
      elMetaLine.classList.remove('is-syncing');
    }
    if (elFooterSync) {
      elFooterSync.textContent = CATALOG.syncedAt
        ? `${uniqueCount.toLocaleString()} editions (${ITEMS.length.toLocaleString()} copies) · Updated ${CATALOG.syncedAt}`
        : `${uniqueCount.toLocaleString()} editions indexed`;
    }
  }

  /**
   * Fast 1-page incremental background delta sync against gpura.org's
   * CORS-enabled REST API (`?sort=newest&per_page=100`). Stops immediately on
   * the first already-indexed slug (typically a single <300ms HTTP request
   * instead of re-fetching 90+ pages), caches the updated catalog in
   * IndexedDB, and silently stays on the embedded snapshot when offline.
   */
  async function refreshCatalogInBackground(force) {
    if (state.syncActive) return;

    // 1. Hydrate any previously synced enriched snapshot from IndexedDB.
    try {
      const cached = await idbGet(IDB_STORE_CATALOG, IDB_CATALOG_KEY);
      if (cached && Array.isArray(cached.rows) && cached.rows.length > 0) {
        const embeddedDate = CATALOG.syncedAt || '';
        const cachedDate = cached.syncedAt || '';
        const hasSchema = Array.isArray(cached.rows[0]) && cached.rows[0].length >= 16;
        const gpuraCount = Array.isArray(CATALOG.rows) ? CATALOG.rows.length : 0;
        if (hasSchema && (cachedDate > embeddedDate || cached.rows.length > gpuraCount)) {
          loadCatalogPayload(cached);
          updateHeaderStatus('');
          executeFilter(false, { preserveLimit: true });
        }
        finishIdbCatalogHydration();
        const needDeltaForDeepLink = Boolean(
          pendingGpuraDeepLink &&
            !pendingGpuraDeepLink.deltaChecked &&
            !pendingGpuraDeepLink.deepLink.slug
        );
        if (
          !force &&
          !needDeltaForDeepLink &&
          cached.refreshedAtMs &&
          Date.now() - cached.refreshedAtMs < SYNC_STALE_MS
        ) {
          return;
        }
      }
    } catch (_) {}
    finishIdbCatalogHydration();

    const apiBase = normalizeGpuraOrigin(CATALOG.betaApiBase || API_BASE_DEFAULT);
    const knownSlugs = new Set(ITEMS_BY_SLUG.keys());
    const newRows = [];
    const MAX_DELTA_PAGES = 5;
    const pendingAtStart = pendingGpuraDeepLink;
    if (pendingAtStart && !pendingAtStart.deltaChecked) {
      pendingAtStart.deltaChecked = true;
    }
    let anySuccess = false;
    let syncErrorRecorded = false;

    state.syncActive = true;
    try {
      let latestAddedSeen = CATALOG.latestAdded || '';
      let reachedKnown = false;

      for (let page = 1; page <= MAX_DELTA_PAGES; page++) {
        const url = `${apiBase}/items/?sort=newest&per_page=100&page=${page}`;
        let data = null;
        try {
          const resp = await fetch(url, { cache: 'no-cache' });
          if (!resp.ok) {
            recordRetrievalError({
              source: 'Catalog Sync API',
              url,
              message: await formatFetchHttpError(resp),
            });
            syncErrorRecorded = true;
            break;
          }
          data = await resp.json();
        } catch (err) {
          recordRetrievalError({
            source: 'Catalog Sync API',
            url,
            message: formatFetchNetworkError(err),
          });
          syncErrorRecorded = true;
          break;
        }
        const pageItems = Array.isArray(data && data.results)
          ? data.results
          : Array.isArray(data && data.items)
            ? data.items
            : [];
        if (pageItems.length === 0) break;
        anySuccess = true;

        for (let i = 0; i < pageItems.length; i++) {
          const raw = pageItems[i];
          const slug = String(raw.slug || '').trim();
          const addedDate = String(raw.added || '').slice(0, 10);
          if (addedDate && addedDate > latestAddedSeen) latestAddedSeen = addedDate;
          if (slug && knownSlugs.has(slug)) {
            reachedKnown = true;
            continue;
          }
          const row = betaApiItemToRow(raw);
          if (row[0] && slug && !knownSlugs.has(slug)) {
            knownSlugs.add(slug);
            newRows.push(row);
          }
        }
        if (reachedKnown || !(data.next || data.has_next)) break;
      }

      if (!anySuccess) return;
      if (!syncErrorRecorded) {
        clearRetrievalError({ source: 'Catalog Sync API' });
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (newRows.length === 0) {
        CATALOG.syncedAt = todayIso;
        CATALOG.refreshedAtMs = Date.now();
        await idbPut(IDB_STORE_CATALOG, IDB_CATALOG_KEY, CATALOG);
        updateHeaderStatus('');
        return;
      }

      const mergedRows = [...(CATALOG.rows || []), ...newRows];
      mergedRows.sort((a, b) => {
        const aNull = a[2] === null;
        const bNull = b[2] === null;
        if (aNull !== bNull) return aNull ? 1 : -1;
        if (a[2] !== b[2]) return a[2] - b[2];
        return a[0] - b[0];
      });

      const freshPayload = {
        syncedAt: todayIso,
        latestAdded: latestAddedSeen || todayIso,
        refreshedAtMs: Date.now(),
        totalCount: mergedRows.length,
        thumbMediumBase: CATALOG.thumbMediumBase,
        thumbLargeBase: CATALOG.thumbLargeBase,
        itemUrlBase: CATALOG.itemUrlBase,
        betaItemUrlBase: normalizeGpuraOrigin(CATALOG.betaItemUrlBase || ITEM_URL_SLUG_DEFAULT),
        betaApiBase: apiBase,
        collections: CATALOG.collections || {},
        columns: CATALOG.columns,
        rows: mergedRows,
      };

      state.syncRefreshed = true;
      await idbPut(IDB_STORE_CATALOG, IDB_CATALOG_KEY, freshPayload);
      loadCatalogPayload(freshPayload);
      updateHeaderStatus('');
      showToast(
        `Catalog updated (+${newRows.length} new archive ${newRows.length === 1 ? 'item' : 'items'})`
      );
      executeFilter(false, { preserveLimit: true });
      retryPendingGpuraDeepLink();
    } catch (err) {
      recordRetrievalError({
        source: 'Catalog Sync API',
        url: `${apiBase}/items/?sort=newest&per_page=100&page=1`,
        message: formatFetchNetworkError(err),
      });
      updateHeaderStatus('');
    } finally {
      state.syncActive = false;
      if (
        anySuccess &&
        !syncErrorRecorded &&
        pendingAtStart &&
        pendingGpuraDeepLink &&
        pendingGpuraDeepLink.seq === pendingAtStart.seq &&
        !pendingAtStart.deepLink.slug
      ) {
        clearPendingGpuraDeepLink();
        showToast('Record not found in the archive catalog.');
      }
    }
  }

  // -------------------------------------------------------------------------
  // Last Search Persistence & URL Sync
  // -------------------------------------------------------------------------

  function normalizeFilterState(f) {
    if (!Array.isArray(f.types)) f.types = [];
    if (!Array.isArray(f.excludeTypes)) f.excludeTypes = [];
    if (!Array.isArray(f.languages)) f.languages = [];
    if (!Array.isArray(f.excludeLanguages)) f.excludeLanguages = [];
    f.multilingual = Boolean(f.multilingual);
    if (!Array.isArray(f.collections)) f.collections = [];
    if (!Array.isArray(f.excludeCollections)) f.excludeCollections = [];
    if (!Array.isArray(f.sources)) f.sources = [];
    if (!Array.isArray(f.excludeSources)) f.excludeSources = [];
    if (!Array.isArray(f.ocr)) f.ocr = [];
    if (!Array.isArray(f.excludeOcr)) f.excludeOcr = [];
    if (!Array.isArray(f.ocrSources)) f.ocrSources = [];
    if (!Array.isArray(f.excludeOcrSources)) f.excludeOcrSources = [];
    if (!Array.isArray(f.quality)) f.quality = [];
    if (!Array.isArray(f.excludeQuality)) f.excludeQuality = [];
    if (!Array.isArray(f.pageBuckets)) f.pageBuckets = [];
    if (!Array.isArray(f.excludePageBuckets)) f.excludePageBuckets = [];
    if (typeof f.pagesMin !== 'number' || Number.isNaN(f.pagesMin)) f.pagesMin = null;
    if (typeof f.pagesMax !== 'number' || Number.isNaN(f.pagesMax)) f.pagesMax = null;
    if (!Array.isArray(f.excludeAuthors)) f.excludeAuthors = [];
    if (!Array.isArray(f.scripts)) f.scripts = f.script ? [f.script] : [];
    if (!Array.isArray(f.excludeScripts)) f.excludeScripts = [];
    if (!Array.isArray(f.keywords)) f.keywords = [];
    if (!Array.isArray(f.literalKeywords)) f.literalKeywords = [];
    if (!Array.isArray(f.unknownColonTokens)) f.unknownColonTokens = [];
    if (typeof f.seriesKey !== 'string') f.seriesKey = '';
    if (typeof f.seriesLabel !== 'string') f.seriesLabel = '';
    f.script = f.scripts.length === 1 ? f.scripts[0] : '';
    return f;
  }

  function saveSessionState() {
    const f = normalizeFilterState(state.filter);
    const payload = {
      query: state.query,
      view: state.view,
      grouped: state.grouped,
      chartsOpenDesktopV2: state.chartsOpenDesktop,
      chartsOpenMobile: state.chartsOpenMobile,
      filter: {
        types: f.types,
        excludeTypes: f.excludeTypes,
        includeUntyped: f.includeUntyped,
        languages: f.languages,
        excludeLanguages: f.excludeLanguages,
        multilingual: f.multilingual,
        collections: f.collections,
        excludeCollections: f.excludeCollections,
        sources: f.sources,
        excludeSources: f.excludeSources,
        ocr: f.ocr,
        excludeOcr: f.excludeOcr,
        ocrSources: f.ocrSources,
        excludeOcrSources: f.excludeOcrSources,
        quality: f.quality,
        excludeQuality: f.excludeQuality,
        pageBuckets: f.pageBuckets,
        excludePageBuckets: f.excludePageBuckets,
        pagesMin: f.pagesMin,
        pagesMax: f.pagesMax,
        yearMin: f.yearMin,
        yearMax: f.yearMax,
        yearSpanAltMax: f.yearSpanAltMax,
        authorQuery: f.authorQuery,
        excludeAuthors: f.excludeAuthors,
        scripts: f.scripts,
        excludeScripts: f.excludeScripts,
        seriesMode: f.seriesMode || '',
        seriesKey: f.seriesKey || '',
        seriesLabel: f.seriesLabel || '',
        keywords: f.keywords,
        literalKeywords: f.literalKeywords,
        unknownColonTokens: f.unknownColonTokens,
        sortBy: f.sortBy,
        sortOrder: f.sortOrder,
        limit: f.limit,
      },
    };
    safeWriteStorage(STORAGE_KEY_STATE, JSON.stringify(payload));
  }

  const URL_STATE_KEYS = [
    'q',
    'type',
    'xtype',
    'untyped',
    'lang',
    'xlang',
    'multi',
    'col',
    'xcol',
    'src',
    'xsrc',
    'ocr',
    'xocr',
    'ocrsrc',
    'xocrsrc',
    'qual',
    'xqual',
    'minp',
    'maxp',
    'from',
    'to',
    'author',
    'xauthor',
    'script',
    'xscript',
    'series',
    'skey',
    'sname',
    'kw',
    'limit',
    'sort',
    'view',
    'grouped',
  ];

  function buildStateParams() {
    const params = new URLSearchParams();
    const q = state.query.trim();
    const f = normalizeFilterState(state.filter);
    const base = normalizeFilterState(P.parseWithGrammar(q));

    if (q) params.set('q', q);

    const typesStr = f.types.join(',');
    if (typesStr !== base.types.join(',')) {
      params.set('type', typesStr || 'all');
    }
    const xtypeStr = f.excludeTypes.join(',');
    if (xtypeStr !== base.excludeTypes.join(',')) {
      params.set('xtype', xtypeStr || 'none');
    }
    if (Boolean(f.includeUntyped) !== Boolean(base.includeUntyped)) {
      params.set('untyped', f.includeUntyped ? '1' : '0');
    }

    const langsStr = f.languages.join(',');
    if (langsStr !== base.languages.join(',')) {
      params.set('lang', langsStr || 'all');
    }

    const xlangStr = f.excludeLanguages.join(',');
    if (xlangStr !== base.excludeLanguages.join(',')) {
      params.set('xlang', xlangStr || 'none');
    }
    if (Boolean(f.multilingual) !== Boolean(base.multilingual)) {
      params.set('multi', f.multilingual ? '1' : '0');
    }

    const colStr = f.collections.join(',');
    if (colStr !== base.collections.join(',')) {
      params.set('col', colStr || 'all');
    }
    const xcolStr = f.excludeCollections.join(',');
    if (xcolStr !== base.excludeCollections.join(',')) {
      params.set('xcol', xcolStr || 'none');
    }

    const srcStr = f.sources.join(',');
    if (srcStr !== base.sources.join(',')) {
      params.set('src', srcStr || 'all');
    }
    const xsrcStr = f.excludeSources.join(',');
    if (xsrcStr !== base.excludeSources.join(',')) {
      params.set('xsrc', xsrcStr || 'none');
    }

    const ocrStr = f.ocr.join(',');
    if (ocrStr !== base.ocr.join(',')) {
      params.set('ocr', ocrStr || 'all');
    }
    const xocrStr = f.excludeOcr.join(',');
    if (xocrStr !== base.excludeOcr.join(',')) {
      params.set('xocr', xocrStr || 'none');
    }

    const ocrSrcStr = f.ocrSources.join(',');
    if (ocrSrcStr !== base.ocrSources.join(',')) {
      params.set('ocrsrc', ocrSrcStr || 'all');
    }
    const xocrSrcStr = f.excludeOcrSources.join(',');
    if (xocrSrcStr !== base.excludeOcrSources.join(',')) {
      params.set('xocrsrc', xocrSrcStr || 'none');
    }

    const qualStr = f.quality.join(',');
    if (qualStr !== base.quality.join(',')) {
      params.set('qual', qualStr || 'all');
    }
    const xqualStr = f.excludeQuality.join(',');
    if (xqualStr !== base.excludeQuality.join(',')) {
      params.set('xqual', xqualStr || 'none');
    }

    const pbStr = f.pageBuckets.join(',');
    if (pbStr !== base.pageBuckets.join(',')) {
      params.set('pb', pbStr || 'all');
    }
    const xpbStr = f.excludePageBuckets.join(',');
    if (xpbStr !== base.excludePageBuckets.join(',')) {
      params.set('xpb', xpbStr || 'none');
    }

    if (f.pagesMin !== base.pagesMin) {
      params.set('minp', f.pagesMin !== null ? String(f.pagesMin) : 'none');
    }
    if (f.pagesMax !== base.pagesMax) {
      params.set('maxp', f.pagesMax !== null ? String(f.pagesMax) : 'none');
    }

    if (f.yearMin !== base.yearMin) {
      params.set('from', f.yearMin !== null ? String(f.yearMin) : 'none');
    }
    if (f.yearMax !== base.yearMax) {
      params.set('to', f.yearMax !== null ? String(f.yearMax) : 'none');
    }

    if ((f.authorQuery || '') !== (base.authorQuery || '')) {
      params.set('author', f.authorQuery || 'none');
    }
    if (f.excludeAuthors.join('\u0000') !== base.excludeAuthors.join('\u0000')) {
      if (f.excludeAuthors.length === 0) {
        params.set('xauthor', 'none');
      } else {
        for (let i = 0; i < f.excludeAuthors.length; i++) {
          params.append('xauthor', f.excludeAuthors[i]);
        }
      }
    }

    const scriptsStr = f.scripts.join(',');
    if (scriptsStr !== base.scripts.join(',')) {
      params.set('script', scriptsStr || 'all');
    }
    const xscriptStr = f.excludeScripts.join(',');
    if (xscriptStr !== base.excludeScripts.join(',')) {
      params.set('xscript', xscriptStr || 'none');
    }
    if ((f.seriesMode || '') !== (base.seriesMode || '')) {
      params.set('series', f.seriesMode || 'all');
    }
    if (f.seriesKey) {
      params.set('skey', f.seriesKey);
      if (f.seriesLabel) params.set('sname', f.seriesLabel);
    }

    if (f.keywords.join('\u0000') !== base.keywords.join('\u0000')) {
      if (f.keywords.length === 0) {
        params.set('kw', 'none');
      } else {
        for (let i = 0; i < f.keywords.length; i++) {
          params.append('kw', f.keywords[i]);
        }
      }
    }

    if (f.limit !== base.limit) {
      params.set('limit', f.limit !== null ? String(f.limit) : 'none');
    }

    if (f.sortBy !== base.sortBy || f.sortOrder !== base.sortOrder) {
      params.set('sort', `${f.sortBy}:${f.sortOrder}`);
    }

    if (state.view !== 'table') params.set('view', state.view);
    if (!state.grouped) params.set('grouped', '0');

    return params;
  }

  const DOC_LINK_KEYS = ['p', 'item', 'v', 'pg', 'z', 'vp', 'fs', 'ann', 'g', 'ocr', 'ocroff'];

  function stripSlugParamFromQs(rawQs) {
    return String(rawQs || '')
      .split('&')
      .filter((seg) => seg && seg !== 'g' && !seg.startsWith('g='))
      .join('&');
  }

  function buildDocumentPermalinkQs(opts) {
    if (!opts || !opts.itemId) return buildStateParams().toString();
    const token = P.encodeDocPermalinkAny
      ? P.encodeDocPermalinkAny(opts)
      : P.encodeDocPermalink(opts);
    if (!token) return buildStateParams().toString();
    let qs;
    // v6 tokens (`~` with tag 12..15) pack rotation inside and use bare `?~...` (no `p=` or `&rot=`).
    if (P.isV6Permalink && P.isV6Permalink(token)) {
      qs = token;
    } else {
      // Legacy v1-v5 tokens keep `?p=<token>` with optional `&rot=90|180|270`.
      const rot = ScanGeo.normalizeRotation(opts.rotation);
      qs = rot ? `p=${token}&rot=${rot}` : `p=${token}`;
    }
    // Append a slug fallback only for gpura.org items not yet in static catalog_data.js,
    // so shared links resolve directly via /api/catalog/items/<slug>/ even on a fresh browser
    // or after >500 newer uploads. Once synced into catalog_data.js, links shrink back.
    const it = getItemById(opts.itemId);
    if (it && it.source === 'gpura' && it.slug && !STATIC_GPURA_IDS.has(String(it.id))) {
      qs += `&g=${encodeURIComponent(it.slug)}`;
    }
    if (opts.ocrMdUrl) {
      qs += `&ocr=${encodeURIComponent(String(opts.ocrMdUrl).trim())}`;
      const off = Number(opts.ocrMdOffset) || 0;
      if (off) qs += `&ocroff=${Math.round(off)}`;
    }
    return qs;
  }

  // Unified browser history stack & live URL synchronization
  let currentHistoryIdx = 0;
  let lastCommittedQs = '';
  let lastCatalogQs = '';
  let isRestoringFromPopstate = false;
  let lastTypingHistoryMs = 0;
  let lastTypingHistoryIdx = -1;

  function readCurrentUrlQs() {
    if (location.protocol === 'file:') {
      return location.hash && location.hash.startsWith('#') ? location.hash.slice(1) : '';
    }
    return location.search && location.search.startsWith('?') ? location.search.slice(1) : '';
  }

  function formatRelativeUrlForQs(qs) {
    if (location.protocol === 'file:') {
      return qs ? `#${qs}` : location.pathname;
    }
    return qs ? `?${qs}` : location.pathname;
  }

  function syncBackButtons() {
    if (elModalBack) {
      elModalBack.disabled = false;
      elModalBack.title = 'Back to listing';
    }
  }

  function commitBrowserUrl(qs, opts) {
    const cleanQs = String(qs || '');
    const kind = (opts && opts.kind) || (state.modalItemId !== null ? 'doc' : 'catalog');
    const wantPush = Boolean(opts && opts.push);
    const force = Boolean(opts && opts.force);
    if (kind === 'catalog') {
      lastCatalogQs = cleanQs;
      if (!isRestoringFromPopstate) {
        clearPendingGpuraDeepLink();
      }
    }
    if (isRestoringFromPopstate && !force) return;
    if (!force && cleanQs === lastCommittedQs) {
      syncBackButtons();
      return;
    }
    const targetUrl = formatRelativeUrlForQs(cleanQs);
    try {
      if (wantPush && history.pushState) {
        currentHistoryIdx += 1;
        history.pushState(
          { __aa: true, idx: currentHistoryIdx, kind, qs: cleanQs },
          '',
          targetUrl
        );
      } else if (history.replaceState) {
        history.replaceState(
          { __aa: true, idx: currentHistoryIdx, kind, qs: cleanQs },
          '',
          targetUrl
        );
      }
      lastCommittedQs = cleanQs;
    } catch (_) {
      // Safari throws SecurityError if history API exceeds 100 calls / 30s
    }
    syncBackButtons();
  }

  function extractBareCompactToken(rawQs) {
    if (!rawQs || typeof rawQs !== 'string') return '';
    const clean = rawQs.replace(/^[?#]/, '');
    const head = clean.split('&')[0];
    if (!head || head.includes('=')) return '';
    let decoded = head;
    try {
      decoded = decodeURIComponent(head);
    } catch (_) {}
    return decoded.startsWith('~') ? decoded : '';
  }

  function resolveCatalogDeepLink(dl) {
    if (!dl || dl.itemId || !dl.catalogId) return dl;
    const resolvedKey = P.resolveCatalogShortId ? P.resolveCatalogShortId(dl.catalogId) : '';
    if (!resolvedKey || !Sources) return dl;
    const parsed = Sources.parseItemKey(resolvedKey);
    if (!parsed) return dl;
    return Object.assign({}, dl, {
      itemId: Sources.makeItemKey(parsed.source, parsed.sourceId),
      source: parsed.source,
      sourceId: parsed.sourceId,
    });
  }

  function parseDocDeepLink(params, rawQs) {
    const rotParam = params ? ScanGeo.normalizeRotation(parseInt(params.get('rot') || '0', 10)) : 0;
    const slugParam = params ? String(params.get('g') || '').trim() : '';
    const ocrMdUrlParam = params ? String(params.get('ocr') || '').trim() : '';
    const ocrMdOffsetRaw = params ? parseInt(params.get('ocroff') || '0', 10) : 0;
    const ocrMdOffsetParam = Number.isFinite(ocrMdOffsetRaw) ? ocrMdOffsetRaw : 0;
    const attachSlug = (dl) => {
      if (!dl) return dl;
      if (slugParam) dl.slug = slugParam;
      if (ocrMdUrlParam) {
        dl.ocrMdUrl = ocrMdUrlParam;
        if (ocrMdOffsetParam) dl.ocrMdOffset = ocrMdOffsetParam;
      }
      return dl;
    };
    const bareTok = extractBareCompactToken(rawQs);
    if (bareTok && P.decodeDocPermalinkAny) {
      const compact = P.decodeDocPermalinkAny(bareTok);
      if (compact) {
        const rotation = compact.rotation ? ScanGeo.normalizeRotation(compact.rotation) : rotParam;
        return attachSlug(resolveCatalogDeepLink(Object.assign(compact, { rotation })));
      }
    }
    if (!params) return null;
    if (params.has('p')) {
      const rawP = params.get('p');
      const compact = P.decodeDocPermalinkAny
        ? P.decodeDocPermalinkAny(rawP)
        : P.decodeDocPermalink(rawP);
      if (compact) {
        const rotation = compact.rotation ? ScanGeo.normalizeRotation(compact.rotation) : rotParam;
        return attachSlug(resolveCatalogDeepLink(Object.assign(compact, { rotation })));
      }
    }
    if (!params.has('item')) return null;
    const rawItem = String(params.get('item') || '').trim();
    const parsedKey = Sources ? Sources.parseItemKey(rawItem) : null;
    if (!parsedKey) return null;
    const itemId = Sources.makeItemKey(parsedKey.source, parsedKey.sourceId);
    const viewMode = params.get('v') === 'pdf' ? 'pdf' : 'iiif';
    const pgRaw = parseInt(params.get('pg') || '1', 10);
    const page = Number.isFinite(pgRaw) && pgRaw >= 1 ? pgRaw : 1;
    const zRaw = parseInt(params.get('z') || '100', 10);
    const zoom = Number.isFinite(zRaw) ? Math.max(DOC_ZOOM_MIN, Math.min(DOC_ZOOM_MAX, zRaw)) : 100;
    const viewport = P.parseViewportParam(params.get('vp') || '');
    const fullscreen = params.get('fs') === '1';
    const annotations = P.parseAnnotations(params.get('ann') || '');
    return attachSlug({
      itemId,
      source: parsedKey.source,
      sourceId: parsedKey.sourceId,
      viewMode,
      page,
      zoom,
      viewport,
      fullscreen,
      annotations,
      rotation: rotParam,
    });
  }

  function tryOpenResolvedDeepLink(rawDl, openOpts) {
    const dl = resolveCatalogDeepLink(rawDl);
    if (!dl) return { opened: false, needsSync: false };
    const targetId = dl.itemId !== null && dl.itemId !== undefined ? String(dl.itemId) : '';
    const directItem = targetId ? getItemById(targetId) : null;
    if (directItem) {
      openItemModal(directItem.id, dl, openOpts);
      return { opened: true, needsSync: false };
    }
    if (isGpuraDeepLink(dl)) {
      if (dl.slug) {
        const bySlug = getGpuraItemBySlug(dl.slug);
        if (bySlug) {
          openItemModal(bySlug.id, dl, openOpts);
          return { opened: true, needsSync: false };
        }
      }
      const seq = ++pendingDeepLinkSeq;
      pendingGpuraDeepLink = { deepLink: dl, opts: openOpts || {}, deltaChecked: false, seq };
      if (dl.slug) {
        fetchAndRegisterGpuraSlug(dl.slug).then((res) => {
          if (!pendingGpuraDeepLink || pendingGpuraDeepLink.seq !== seq) return;
          if (res && res.item) {
            openItemModal(res.item.id, dl, openOpts);
            return;
          }
          if (res && !res.notFound && !idbCatalogHydrated) {
            pendingGpuraDeepLink.slugFetchFailed = true;
            return;
          }
          clearPendingGpuraDeepLink();
          showToast(
            res && res.notFound
              ? 'Record not found on gpura.org.'
              : 'Could not load this record from gpura.org right now.'
          );
        });
        return { opened: false, needsSync: false };
      }
      return { opened: false, needsSync: true };
    }
    if (dl.source && dl.source !== 'gpura' && dl.sourceId) {
      const ephem = createOrGetEphemeralItem({
        source: dl.source,
        sourceId: dl.sourceId,
        manifestUrl: Sources.getDefaultManifestUrl(dl.source, dl.sourceId),
        pdfUrl: dl.source === 'pdf' ? dl.sourceId : '',
      });
      if (ephem) {
        openItemModal(ephem.id, dl, openOpts);
        return { opened: true, needsSync: false };
      }
    }
    return { opened: false, needsSync: false };
  }

  function updateUrlState(opts) {
    const replace = Boolean(opts && opts.replace);
    commitBrowserUrl(buildStateParams().toString(), { push: !replace, kind: 'catalog' });
  }

  function handlePopState(ev) {
    hideCoverPeek();
    closeSuggestCorrectionDialog(false);
    if (openUrlDialogCtrl && openUrlDialogCtrl.isOpen()) {
      openUrlDialogCtrl.close(false);
    }
    if (isGuideOpen()) {
      closeUserGuide(false);
    }

    const rawQs = readCurrentUrlQs();
    currentHistoryIdx =
      ev && ev.state && ev.state.__aa && typeof ev.state.idx === 'number'
        ? Math.max(0, ev.state.idx)
        : 0;
    lastCommittedQs = rawQs;
    lastTypingHistoryIdx = -1;
    lastTypingHistoryMs = 0;

    const params = new URLSearchParams(rawQs);
    const docLink = parseDocDeepLink(params, rawQs);
    clearPendingGpuraDeepLink();

    isRestoringFromPopstate = true;
    try {
      if (docLink) {
        const targetId = String(docLink.itemId);
        if (
          state.modalItemId === targetId &&
          activeViewerControls &&
          activeViewerControls.applyDeepLinkState
        ) {
          activeViewerControls.applyDeepLinkState(docLink);
        } else {
          const res = tryOpenResolvedDeepLink({ ...docLink, silent: true }, { fromPopstate: true });
          if (!res.opened) {
            if (state.modalItemId !== null) {
              closeModal(false, {
                fromPopstate: true,
                skipUrlUpdate: true,
                keepPendingDeepLink: true,
              });
            }
            if (res.needsSync) {
              refreshCatalogInBackground(false);
            }
          }
        }
      } else {
        lastCatalogQs = rawQs;
        if (state.modalItemId !== null) {
          closeModal(false, { fromPopstate: true, skipUrlUpdate: true });
        }
        // If the underlying catalog already matches this URL, preserve scroll,
        // expanded series accordions, and modalNavList without re-rendering.
        if (buildStateParams().toString() !== rawQs) {
          applyUrlParamsToState(params);
          elQueryInput.value = state.query;
          elBtnClear.classList.toggle('is-visible', Boolean(state.query.trim()));
          syncUrlPasteBar('');
          executeFilter(false);
          saveSessionState();
        }
      }
    } finally {
      isRestoringFromPopstate = false;
    }
    syncBackButtons();
  }

  function applyUrlParamsToState(params) {
    const initialQ = params.has('q') ? params.get('q') : '';
    state.query = initialQ;
    const f = normalizeFilterState(P.parseWithGrammar(initialQ));

    if (params.has('type')) {
      const v = params.get('type').trim();
      f.types = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('xtype')) {
      const v = params.get('xtype').trim();
      f.excludeTypes = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('untyped')) {
      f.includeUntyped = params.get('untyped') === '1';
    }
    if (params.has('lang')) {
      const v = params.get('lang').trim();
      f.languages = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('xlang')) {
      const v = params.get('xlang').trim();
      f.excludeLanguages = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('multi')) {
      f.multilingual = params.get('multi') === '1';
    }
    if (params.has('col')) {
      const v = params.get('col').trim();
      f.collections = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('xcol')) {
      const v = params.get('xcol').trim();
      f.excludeCollections = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('src')) {
      const v = params.get('src').trim();
      f.sources = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('xsrc')) {
      const v = params.get('xsrc').trim();
      f.excludeSources = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('ocr')) {
      const v = params.get('ocr').trim();
      f.ocr = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('xocr')) {
      const v = params.get('xocr').trim();
      f.excludeOcr = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('ocrsrc')) {
      const v = params.get('ocrsrc').trim();
      f.ocrSources = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('xocrsrc')) {
      const v = params.get('xocrsrc').trim();
      f.excludeOcrSources = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('qual')) {
      const v = params.get('qual').trim();
      f.quality = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('xqual')) {
      const v = params.get('xqual').trim();
      f.excludeQuality = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('pb')) {
      const v = params.get('pb').trim();
      f.pageBuckets = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('xpb')) {
      const v = params.get('xpb').trim();
      f.excludePageBuckets = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
    if (params.has('minp')) {
      const v = params.get('minp').trim();
      const n = parseInt(v, 10);
      f.pagesMin = v === 'none' || isNaN(n) ? null : n;
    }
    if (params.has('maxp')) {
      const v = params.get('maxp').trim();
      const n = parseInt(v, 10);
      f.pagesMax = v === 'none' || isNaN(n) ? null : n;
    }
    if (params.has('from')) {
      const v = params.get('from').trim();
      const n = parseInt(v, 10);
      f.yearMin = v === 'none' || isNaN(n) ? null : n;
      f.yearSpanAltMax = null;
    }
    if (params.has('to')) {
      const v = params.get('to').trim();
      const n = parseInt(v, 10);
      f.yearMax = v === 'none' || isNaN(n) ? null : n;
      f.yearSpanAltMax = null;
    }
    if (params.has('author')) {
      const v = params.get('author').trim();
      f.authorQuery = v === 'none' ? '' : v;
    }
    if (params.has('xauthor')) {
      const xas = params.getAll('xauthor').map((s) => s.trim()).filter(Boolean);
      f.excludeAuthors = xas.length === 1 && xas[0] === 'none' ? [] : xas;
    }
    if (params.has('script')) {
      const v = params.get('script').trim();
      f.scripts = !v || v === 'all' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
      f.script = f.scripts.length === 1 ? f.scripts[0] : '';
    }
    if (params.has('xscript')) {
      const v = params.get('xscript').trim();
      f.excludeScripts = !v || v === 'none' ? [] : v.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (params.has('series')) {
      const v = params.get('series').trim();
      f.seriesMode = v === 'series' || v === 'standalone' ? v : '';
    }
    if (params.has('skey')) {
      f.seriesKey = params.get('skey').trim();
      f.seriesLabel = (params.get('sname') || '').trim() || f.seriesKey;
    }
    if (params.has('kw')) {
      const kws = params.getAll('kw').map((s) => s.trim()).filter(Boolean);
      f.keywords = kws.length === 1 && kws[0] === 'none' ? [] : kws;
    }
    if (params.has('limit')) {
      const v = params.get('limit').trim();
      const n = parseInt(v, 10);
      f.limit = v === 'none' || isNaN(n) || n <= 0 ? null : n;
    }
    if (params.has('sort')) {
      const parts = params.get('sort').split(':');
      if (parts[0]) f.sortBy = parts[0];
      if (parts[1] === 'asc' || parts[1] === 'desc') f.sortOrder = parts[1];
    }
    state.view = params.get('view') === 'grid' ? 'grid' : 'table';
    state.grouped = params.get('grouped') !== '0';
    state.timelineZoom = null;
    state.chartAnchoredFacets.clear();
    state.expandedSeries.clear();
    state.seriesYearFilter.clear();

    state.filter = normalizeFilterState(f);
  }

  // -------------------------------------------------------------------------
  // Phonetic + Bibliographic Filtering Engine
  // -------------------------------------------------------------------------

  function buildOcrQueryKey(f) {
    const kws = Array.isArray(f && f.keywords) ? f.keywords : [];
    const litSet = new Set(Array.isArray(f && f.literalKeywords) ? f.literalKeywords : []);
    return kws
      .filter(Boolean)
      .map((k) => (litSet.has(k) ? `lit:${k}` : k))
      .join(' ')
      .trim();
  }

  function compileFilterContext(f) {
    normalizeFilterState(f);
    const rawAuthor = f.authorQuery || '';
    const normAuthor = P.normalizeSearchText(rawAuthor);
    const rawKeywords = f.keywords.filter(Boolean);
    const literalSet = new Set(f.literalKeywords);
    const charSpecs = [];
    const normKeywords = [];
    const normRawKeywords = [];
    const rawOnlyKeywords = [];
    const normalSeqs = [];
    const unindexedSeqs = [];
    const invalidSeqs = [];
    const unknownColons = f.unknownColonTokens.slice();
    for (let i = 0; i < rawKeywords.length; i++) {
      const k = rawKeywords[i];
      const isLit = literalSet.has(k);
      if (!isLit && P.parseSeqExpression && /^seq:/i.test(k)) {
        const parsed = P.parseSeqExpression(k);
        if (parsed && parsed.ok && parsed.matchedSpec) {
          charSpecs.push({ spec: parsed.matchedSpec, raw: k });
        } else if (parsed && parsed.ok && P.isSeqPreservedByIndex && P.isSeqPreservedByIndex(parsed.text)) {
          normKeywords.push(parsed.text);
          normRawKeywords.push(parsed.text);
          normalSeqs.push({ raw: k, parsed });
        } else if (parsed && parsed.ok) {
          unindexedSeqs.push({ raw: k, parsed });
        } else if (parsed) {
          invalidSeqs.push({ raw: k, parsed });
        }
        continue;
      }
      const spec = !isLit && P.matchOcrCharSpec ? P.matchOcrCharSpec(k) : null;
      if (spec) {
        charSpecs.push({ spec, raw: k });
        continue;
      }
      const esc = !isLit && P.parseUnicodeEscapeToken ? P.parseUnicodeEscapeToken(k) : null;
      const effectiveRaw = esc ? esc.char : k;
      const nk = P.normalizeSearchText(effectiveRaw);
      if (nk) {
        normKeywords.push(nk);
        normRawKeywords.push(effectiveRaw);
      } else {
        rawOnlyKeywords.push(!isLit && P.resolveRawSearchNeedle ? P.resolveRawSearchNeedle(k) : effectiveRaw);
      }
    }
    const excAuthorKeys = new Set(
      f.excludeAuthors.map((a) => P.phoneticKey(a) || a.toLowerCase()).filter(Boolean)
    );
    if (normAuthor || normKeywords.length > 0 || excAuthorKeys.size > 0) {
      ensureAllPhoneticsSync();
    }
    const ocrQueryKey = buildOcrQueryKey(f);
    const ocrHitsMap =
      ocrQueryKey && state.ocrHitsQuery === ocrQueryKey && state.ocrHitsByItem.size > 0
        ? state.ocrHitsByItem
        : null;
    return {
      rawAuthor,
      normAuthor,
      rawKeywords,
      charSpecs,
      normKeywords,
      normRawKeywords,
      rawOnlyKeywords,
      normalSeqs,
      unindexedSeqs,
      invalidSeqs,
      unknownColons,
      excAuthorKeys,
      ocrQueryKey,
      ocrHitsMap,
    };
  }

  function itemMatchesCore(item, f, ctx, ignoreFacet) {
    if (ignoreFacet !== 'lang') {
      if (f.languages.length > 0 && !item.langs.some((l) => f.languages.includes(l))) {
        return false;
      }
      if (
        f.excludeLanguages.length > 0 &&
        item.langs.some((l) => f.excludeLanguages.includes(l))
      ) {
        return false;
      }
      if (f.multilingual && item.langs.length < 2) {
        return false;
      }
    }
    if (ignoreFacet !== 'collection') {
      if (f.collections.length > 0 && !item.colIds.some((c) => f.collections.includes(c))) {
        return false;
      }
      if (
        f.excludeCollections.length > 0 &&
        item.colIds.some((c) => f.excludeCollections.includes(c))
      ) {
        return false;
      }
    }
    if (ignoreFacet !== 'source') {
      const srcCode = item.source || 'gpura';
      if (f.sources.length > 0 && !f.sources.includes(srcCode)) {
        return false;
      }
      if (f.excludeSources.length > 0 && f.excludeSources.includes(srcCode)) {
        return false;
      }
    }
    if (ignoreFacet !== 'ocr') {
      if ((f.ocr.length > 0 || f.excludeOcr.length > 0) && P.matchesOcrFilter) {
        if (!P.matchesOcrFilter(item, f.ocr, f.excludeOcr)) return false;
      }
    }
    if (ignoreFacet !== 'ocrSource') {
      if ((f.ocrSources.length > 0 || f.excludeOcrSources.length > 0) && P.matchesOcrSourceFilter) {
        if (!P.matchesOcrSourceFilter(item, f.ocrSources, f.excludeOcrSources)) return false;
      }
    }
    if (ignoreFacet !== 'quality') {
      if ((f.quality.length > 0 || f.excludeQuality.length > 0) && P.matchesScanQualityFilter) {
        if (!P.matchesScanQualityFilter(item, f.quality, f.excludeQuality)) return false;
      }
    }
    if (ignoreFacet !== 'pages') {
      if ((f.pageBuckets.length > 0 || f.excludePageBuckets.length > 0) && P.matchesPageBucketFilter) {
        if (!P.matchesPageBucketFilter(item, f.pageBuckets, f.excludePageBuckets)) return false;
      }
      if (f.pagesMin !== null && (item.pageCount === null || item.pageCount < f.pagesMin)) {
        return false;
      }
      if (f.pagesMax !== null && (item.pageCount === null || item.pageCount > f.pagesMax)) {
        return false;
      }
    }
    if (ignoreFacet !== 'script') {
      if (f.scripts.length > 0 || f.excludeScripts.length > 0) {
        const scKeys = getItemScriptKeys(item);
        if (f.scripts.length > 0 && !scKeys.some((k) => f.scripts.includes(k))) return false;
        if (f.excludeScripts.length > 0 && scKeys.some((k) => f.excludeScripts.includes(k))) {
          return false;
        }
      }
    }
    if (f.seriesMode) {
      const sibCount = (SERIES_MAP_ALL.get(item.seriesInfo.key) || []).length;
      if (f.seriesMode === 'series' && sibCount < 2) return false;
      if (f.seriesMode === 'standalone' && sibCount >= 2) return false;
    }
    if (ignoreFacet !== 'series' && f.seriesKey) {
      if (item.seriesInfo.key !== f.seriesKey) return false;
    }
    if (ignoreFacet !== 'author') {
      if (ctx.normAuthor) {
        const directHay = item.normAuthors + ' ' + item.normTitle;
        if (!directHay.includes(ctx.normAuthor)) {
          ensureItemPhonetics(item);
          if (!P.matchesPhoneticQuery(ctx.rawAuthor, item.phoneticAuthors)) {
            return false;
          }
        }
      }
      if (ctx.excAuthorKeys.size > 0 && item.authors.length > 0) {
        const primary = item.authors[0];
        const akey = P.phoneticKey(primary) || primary.toLowerCase();
        if (ctx.excAuthorKeys.has(akey)) return false;
      }
    }
    if (ctx.normKeywords.length > 0) {
      const metaMatched = new Array(ctx.normKeywords.length);
      let allMetaMatched = true;
      for (let k = 0; k < ctx.normKeywords.length; k++) {
        const kw = ctx.normKeywords[k];
        const rawKw = ctx.normRawKeywords[k];
        const directHay = item.normTitle + ' ' + item.normAuthors + ' ' + String(item.id);
        let hit = directHay.includes(kw);
        if (!hit) {
          ensureItemPhonetics(item);
          hit = P.matchesPhoneticQuery(rawKw, item.phoneticProfile);
        }
        metaMatched[k] = hit;
        if (!hit) allMetaMatched = false;
      }

      if (!allMetaMatched) {
        const tocList = TOC_BY_ID.get(item.id);
        let matchedViaContent = false;
        if (tocList && ContentSearch) {
          const tocEval = ContentSearch.evaluateTocForKeywords(
            tocList,
            ctx.normRawKeywords,
            ctx.normKeywords,
            metaMatched,
            P
          );
          if (tocEval.matched) {
            matchedViaContent = true;
            if (ctx.tocHitsMap && tocEval.hits.length) {
              ctx.tocHitsMap.set(item.id, tocEval.hits);
            }
          }
        }
        if (
          !matchedViaContent &&
          ctx.charSpecs.length === 0 &&
          ctx.rawOnlyKeywords.length === 0 &&
          ctx.ocrHitsMap &&
          ctx.ocrHitsMap.has(String(item.id))
        ) {
          matchedViaContent = true;
          if (ctx.ocrOnlyIds) ctx.ocrOnlyIds.add(String(item.id));
        }
        if (!matchedViaContent) return false;
      } else if (ctx.tocHitsMap && ContentSearch && TOC_BY_ID.has(item.id)) {
        // When metadata already matched all keywords, only surface TOC pills for
        // keywords beyond the parent series name itself (avoids noisy pills when
        // searching just "travancore archaeological series", while keeping
        // section pills for "travancore archaeological series thiruvalla").
        const seriesNorm = P.normalizeSearchText(
          (item.seriesInfo && item.seriesInfo.displayTitle) || ''
        );
        const extraRaw = [];
        const extraNorm = [];
        for (let k = 0; k < ctx.normKeywords.length; k++) {
          if (!seriesNorm || !seriesNorm.includes(ctx.normKeywords[k])) {
            extraRaw.push(ctx.normRawKeywords[k]);
            extraNorm.push(ctx.normKeywords[k]);
          }
        }
        if (extraRaw.length > 0) {
          const tocEval = ContentSearch.evaluateTocForKeywords(
            TOC_BY_ID.get(item.id),
            extraRaw,
            extraNorm,
            null,
            P
          );
          if (tocEval.hits.length) {
            ctx.tocHitsMap.set(item.id, tocEval.hits);
          }
        }
      }
    }
    if (ctx.unindexedSeqs.length > 0 || ctx.invalidSeqs.length > 0 || ctx.unknownColons.length > 0) {
      return false;
    }
    if (ctx.rawOnlyKeywords.length > 0) {
      const rawHay = `${item.title || ''} ${(item.authors || []).join(' ')}`;
      for (let k = 0; k < ctx.rawOnlyKeywords.length; k++) {
        if (!ctx.rawOnlyKeywords[k] || !rawHay.includes(ctx.rawOnlyKeywords[k])) return false;
      }
    }
    if (ctx.charSpecs.length > 0) {
      const idStr = String(item.id);
      if (!ctx.ocrHitsMap || !ctx.ocrHitsMap.has(idStr)) return false;
      if (ctx.normKeywords.length === 0 && ctx.ocrOnlyIds) ctx.ocrOnlyIds.add(idStr);
    }
    return true;
  }

  function itemMatchesType(item, f) {
    if (f.excludeTypes.includes(item.type)) return false;
    if (f.types.length === 0 || f.types.includes(item.type)) return true;
    if (item.type === 'untyped' && f.includeUntyped) return true;
    return false;
  }

  /**
   * Computes peer items matching all active filters EXCEPT `ignoreFacet`,
   * allowing interactive 3-state charts (Donut, Mosaic, Authors, Scripts)
   * to keep peer slices visible for multi-select and 1st/2nd/3rd-click cycling.
   */
  function computePeerItems(ignoreFacet) {
    const f = state.filter;
    const ctx = compileFilterContext(f);
    const out = [];
    for (let i = 0; i < ITEMS.length; i++) {
      const it = ITEMS[i];
      if (!itemMatchesCore(it, f, ctx, ignoreFacet)) continue;
      if (ignoreFacet !== 'type' && !itemMatchesType(it, f)) continue;
      if (ignoreFacet !== 'year' && !matchesYearBounds(it, f)) continue;
      out.push(it);
    }
    return out;
  }

  function matchesYearBounds(item, f) {
    if (f.yearMin !== null) {
      if (item.year === null || item.year < f.yearMin) return false;
    }
    if (f.yearMax !== null) {
      if (item.year === null || item.year > f.yearMax) return false;
    }
    return true;
  }

  const SORT_LABELS = {
    relevance: ['Relevance: Lowest first', 'Relevance'],
    year: ['Year: Oldest first', 'Year: Newest first'],
    title: ['Title: A to Z', 'Title: Z to A'],
    author: ['Author: A to Z', 'Author: Z to A'],
    type: ['Type: A to Z', 'Type: Z to A'],
    lang: ['Language: A to Z', 'Language: Z to A'],
    pages: ['Pages: Shortest first', 'Pages: Longest first'],
    added: ['Added: Oldest first', 'Added: Newest first'],
    count: ['Items: Fewest first', 'Items: Most first'],
    script: ['Script: A to Z', 'Script: Z to A'],
  };

  function compareNullableNumber(aNum, bNum, dir) {
    const aNull = aNum === null || aNum === undefined;
    const bNull = bNum === null || bNum === undefined;
    if (aNull !== bNull) return aNull ? 1 : -1;
    if (aNum !== bNum) return (aNum - bNum) * dir;
    return 0;
  }

  function compareNullableText(aText, bText, dir) {
    const aEmpty = !aText;
    const bEmpty = !bText;
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    if (!aEmpty) {
      const cmp = aText.localeCompare(bText, 'ml');
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  }

  // Treat null or bogus single-digit placeholder years (e.g. year = 1) as undated when sorting.
  function isValidSortYear(y) {
    return typeof y === 'number' && Number.isFinite(y) && y > 10;
  }

  function compareYears(aYear, bYear, dir) {
    const aNull = !isValidSortYear(aYear);
    const bNull = !isValidSortYear(bYear);
    if (aNull !== bNull) return aNull ? 1 : -1;
    if (aYear !== bYear) return (aYear - bYear) * dir;
    return 0;
  }

  function sortItemsList(items, sortBy, sortOrder) {
    const dir = sortOrder === 'desc' ? -1 : 1;
    items.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'relevance') {
        const sa = state.relevanceScores.get(String(a.id)) || 0;
        const sb = state.relevanceScores.get(String(b.id)) || 0;
        if (sa !== sb) cmp = (sa - sb) * dir;
        else if (P.getScanQualityRank) {
          cmp = P.getScanQualityRank(a) - P.getScanQualityRank(b);
        }
      } else if (sortBy === 'title') {
        cmp = a.displayTitle.localeCompare(b.displayTitle, 'ml') * dir;
      } else if (sortBy === 'author') {
        cmp = compareNullableText(a.authors[0] || '', b.authors[0] || '', dir);
      } else if (sortBy === 'type') {
        const al = P.MEDIA_TYPE_LABELS[a.type] || a.type;
        const bl = P.MEDIA_TYPE_LABELS[b.type] || b.type;
        cmp = al.localeCompare(bl, 'en') * dir;
      } else if (sortBy === 'lang') {
        const al = P.LANGUAGE_LABELS[a.lang] || a.lang;
        const bl = P.LANGUAGE_LABELS[b.lang] || b.lang;
        cmp = al.localeCompare(bl, 'en') * dir;
      } else if (sortBy === 'pages') {
        cmp = compareNullableNumber(a.pageCount, b.pageCount, dir);
      } else if (sortBy === 'added') {
        cmp = compareNullableText(a.added || '', b.added || '', dir);
      } else if (sortBy === 'script') {
        cmp = formatItemScriptLabel(a).localeCompare(formatItemScriptLabel(b), 'en') * dir;
      } else {
        cmp = compareYears(a.year, b.year, dir);
      }
      if (cmp !== 0) return cmp;
      const yrFallback = compareYears(a.year, b.year, 1);
      return yrFallback !== 0 ? yrFallback : a.id - b.id;
    });
  }

  function groupPageBounds(group) {
    let minP = null;
    let maxP = null;
    for (let i = 0; i < group.items.length; i++) {
      const p = group.items[i].pageCount;
      if (p !== null && p > 0) {
        if (minP === null || p < minP) minP = p;
        if (maxP === null || p > maxP) maxP = p;
      }
    }
    return { minP, maxP };
  }

  function groupAddedMax(group) {
    let best = '';
    for (let i = 0; i < group.items.length; i++) {
      const a = group.items[i].added || '';
      if (a > best) best = a;
    }
    return best;
  }

  function groupRelevanceScore(group) {
    let best = 0;
    let matchingCount = 0;
    for (let i = 0; i < group.items.length; i++) {
      const sc = state.relevanceScores.get(String(group.items[i].id)) || 0;
      if (sc > best) best = sc;
      if (sc > 0) matchingCount++;
    }
    return best + (matchingCount > 1 ? Math.min(20, Math.round(Math.log2(matchingCount) * 6)) : 0);
  }

  function sortGroupedList(groups, sortBy, sortOrder) {
    const dir = sortOrder === 'desc' ? -1 : 1;
    groups.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'relevance') {
        const sa = groupRelevanceScore(a);
        const sb = groupRelevanceScore(b);
        if (sa !== sb) cmp = (sa - sb) * dir;
      } else if (sortBy === 'title') {
        cmp = a.title.localeCompare(b.title, 'ml') * dir;
      } else if (sortBy === 'author') {
        const aa = [...a.authors][0] || '';
        const ba = [...b.authors][0] || '';
        cmp = compareNullableText(aa, ba, dir);
      } else if (sortBy === 'type') {
        cmp = formatGroupPrimaryType(a).localeCompare(formatGroupPrimaryType(b), 'en') * dir;
      } else if (sortBy === 'lang') {
        cmp = formatGroupPrimaryLang(a).localeCompare(formatGroupPrimaryLang(b), 'en') * dir;
      } else if (sortBy === 'pages') {
        const ap = groupPageBounds(a);
        const bp = groupPageBounds(b);
        cmp = compareNullableNumber(
          sortOrder === 'desc' ? ap.maxP : ap.minP,
          sortOrder === 'desc' ? bp.maxP : bp.minP,
          dir
        );
      } else if (sortBy === 'added') {
        cmp = compareNullableText(groupAddedMax(a), groupAddedMax(b), dir);
      } else if (sortBy === 'count') {
        cmp = (a.items.length - b.items.length) * dir;
      } else if (sortBy === 'script') {
        cmp = formatGroupPrimaryScript(a).localeCompare(formatGroupPrimaryScript(b), 'en') * dir;
      } else {
        const ay = sortOrder === 'desc' ? a.maxYear : a.minYear;
        const by = sortOrder === 'desc' ? b.maxYear : b.minYear;
        cmp = compareYears(ay, by, dir);
      }
      if (cmp !== 0) return cmp;
      const yrFallback = compareYears(a.minYear, b.minYear, 1);
      if (yrFallback !== 0) return yrFallback;
      return a.items[0].id - b.items[0].id;
    });
  }

  /**
   * Selects dynamic list columns based on genuine variation in the current result
   * set — omitting single-value constant columns (e.g. Type when filtered to
   * Uncategorized or Books) and promoting informative sortable metadata columns
   * (Author, Pages, Added, Items, Script) into freed slots.
   */
  function selectDynamicTableColumns(matched, groupedRows) {
    if (!matched || matched.length === 0) {
      return [
        { key: 'year', label: 'Year', cls: 'col-year', sortable: true, defaultOrder: 'asc' },
        { key: 'title', label: 'Title & Authors', cls: 'col-title', sortable: true, defaultOrder: 'asc' },
        { key: 'type', label: 'Type', cls: 'col-type', sortable: true, defaultOrder: 'asc' },
        { key: 'lang', label: 'Language', cls: 'col-lang', sortable: true, defaultOrder: 'asc' },
      ];
    }

    const typeCounts = new Map();
    const langCounts = new Map();
    const distinctAuthors = new Set();
    const distinctScripts = new Set();
    let itemsWithAuthor = 0;
    let itemsWithPages = 0;

    for (let i = 0; i < matched.length; i++) {
      const it = matched[i];
      typeCounts.set(it.type, (typeCounts.get(it.type) || 0) + 1);
      langCounts.set(it.lang, (langCounts.get(it.lang) || 0) + 1);
      distinctScripts.add(formatItemScriptLabel(it));
      if (it.pageCount !== null) itemsWithPages++;
      if (it.authors.length > 0) {
        itemsWithAuthor++;
        const primary = it.authors[0];
        distinctAuthors.add(P.phoneticKey(primary) || primary.toLowerCase());
      }
    }

    let multiSeriesCount = 0;
    if (state.grouped && groupedRows) {
      for (let i = 0; i < groupedRows.length; i++) {
        if (groupedRows[i].items.length > 1) multiSeriesCount++;
      }
    }

    const f = state.filter;
    let maxTypeCount = 0;
    typeCounts.forEach((c) => {
      if (c > maxTypeCount) maxTypeCount = c;
    });
    let maxLangCount = 0;
    langCounts.forEach((c) => {
      if (c > maxLangCount) maxLangCount = c;
    });
    // Hide near-uniform (>=97% dominant) Type/Language columns unless actively sorted by them
    const showType =
      f.sortBy === 'type' ||
      (typeCounts.size >= 2 && maxTypeCount / Math.max(1, matched.length) < 0.97);
    const showLang =
      f.sortBy === 'lang' ||
      (langCounts.size >= 2 && maxLangCount / Math.max(1, matched.length) < 0.97);
    const forcePages =
      itemsWithPages > 0 &&
      (f.sortBy === 'pages' ||
        f.pagesMin !== null ||
        f.pagesMax !== null ||
        f.pageBuckets.length > 0 ||
        f.excludePageBuckets.length > 0);
    const forceAdded = f.sortBy === 'added';
    const authorEnough =
      itemsWithAuthor / matched.length >= 0.25 ||
      (!showType && !showLang && itemsWithAuthor >= 3) ||
      f.sortBy === 'author';
    const showAuthor =
      (!showType || !showLang) &&
      !f.authorQuery &&
      distinctAuthors.size >= 2 &&
      authorEnough;

    const middle = [];
    if (showAuthor) {
      middle.push({ key: 'author', label: 'Author', cls: 'col-author', sortable: true, defaultOrder: 'asc' });
    }
    if (forcePages) {
      middle.push({ key: 'pages', label: 'Pages', cls: 'col-pages', sortable: true, defaultOrder: 'desc' });
    }
    if (forceAdded) {
      middle.push({ key: 'added', label: 'Added', cls: 'col-added', sortable: true, defaultOrder: 'desc' });
    }
    if (showType) {
      middle.push({ key: 'type', label: 'Type', cls: 'col-type', sortable: true, defaultOrder: 'asc' });
    }
    if (showLang) {
      middle.push({ key: 'lang', label: 'Language', cls: 'col-lang', sortable: true, defaultOrder: 'asc' });
    }
    if (!forcePages && middle.length < 2 && itemsWithPages / matched.length >= 0.5) {
      middle.push({ key: 'pages', label: 'Pages', cls: 'col-pages', sortable: true, defaultOrder: 'desc' });
    }
    if (middle.length < 2 && state.grouped && multiSeriesCount >= 2) {
      middle.push({ key: 'count', label: 'Items', cls: 'col-count', sortable: true, defaultOrder: 'desc' });
    }
    if (middle.length < 2 && matched.length >= 2 && distinctScripts.size >= 2) {
      middle.push({ key: 'script', label: 'Script', cls: 'col-script', sortable: true, defaultOrder: 'asc' });
    }

    return [
      { key: 'year', label: 'Year', cls: 'col-year', sortable: true, defaultOrder: 'asc' },
      {
        key: 'title',
        label: showAuthor || itemsWithAuthor === 0 ? 'Title' : 'Title & Authors',
        cls: 'col-title',
        sortable: true,
        defaultOrder: 'asc',
      },
      ...middle,
    ];
  }

  function applySortAndColumns() {
    const f = state.filter;
    state.activeColumns = selectDynamicTableColumns(state.matchedItems, state.groupedRows);
    const activeSortKeys = new Set(
      state.activeColumns.filter((c) => c.sortable).map((c) => c.key)
    );
    const hasSearchRelevance = Array.isArray(f.keywords) && f.keywords.length > 0;
    activeSortKeys.add('pages');
    activeSortKeys.add('added');
    if (hasSearchRelevance) activeSortKeys.add('relevance');
    if (!activeSortKeys.has(f.sortBy)) {
      f.sortBy = hasSearchRelevance ? 'relevance' : 'year';
      f.sortOrder = hasSearchRelevance ? 'desc' : 'asc';
    }
    sortItemsList(state.matchedItems, f.sortBy, f.sortOrder);
    state.groupedRows = P.groupSimilarItems(state.matchedItems);
    sortGroupedList(state.groupedRows, f.sortBy, f.sortOrder);
  }

  function executeFilter(persist = true, opts = {}) {
    const f = normalizeFilterState(state.filter);
    const ocrQueryKey = buildOcrQueryKey(f);
    if (!ocrQueryKey || ocrQueryKey !== state.ocrHitsQuery) {
      if (state.ocrHitsByItem.size > 0) state.ocrHitsByItem = new Map();
      state.ocrHitsQuery = '';
      state.ocrHitsMeta = null;
      if (!ocrQueryKey) {
        state.ocrHitsPending = false;
        scheduleCatalogPagefindSearch('');
      }
    }

    const ctx = compileFilterContext(f);
    const hasBlockingSeq =
      ctx.unindexedSeqs.length > 0 || ctx.invalidSeqs.length > 0 || ctx.unknownColons.length > 0;
    state.seqEmptyContext = hasBlockingSeq
      ? { unindexedSeqs: ctx.unindexedSeqs, invalidSeqs: ctx.invalidSeqs, unknownColons: ctx.unknownColons }
      : null;
    state.normalSeqSearches = !hasBlockingSeq && ctx.normalSeqs.length > 0 ? ctx.normalSeqs : null;
    if (hasBlockingSeq) {
      scheduleCatalogPagefindSearch('');
      state.ocrHitsPending = false;
    }
    if (
      !hasBlockingSeq &&
      ctx.charSpecs.length > 0 &&
      (state.ocrHitsQuery !== ocrQueryKey ||
        !state.ocrHitsMeta ||
        state.ocrHitsMeta.catalogSize !== ITEMS.length)
    ) {
      scheduleCatalogPagefindSearch('');
      if (OCR_CHARS_INDEX) {
        const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const nextMap = buildCharIndexHitsMap(ctx.charSpecs);
        const elapsedMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
        state.ocrHitsQuery = ocrQueryKey;
        state.ocrHitsByItem = nextMap;
        state.ocrHitsPending = false;
        state.ocrHitsMeta = {
          indexedBooks: Number(OCR_CHARS_INDEX.indexedBooks) || 0,
          indicBooks: Number(OCR_CHARS_INDEX.indicBooks) || 0,
          latinBooks: Number(OCR_CHARS_INDEX.latinBooks) || 0,
          elapsedMs,
          isCharIndex: true,
          catalogSize: ITEMS.length,
        };
        ctx.ocrHitsMap = nextMap.size > 0 ? nextMap : null;
      } else if (ocrCharsFailed) {
        state.ocrHitsQuery = ocrQueryKey;
        state.ocrHitsByItem = new Map();
        state.ocrHitsPending = false;
        state.ocrHitsMeta = {
          indexedBooks: 0,
          isCharIndex: true,
          unavailable: true,
          catalogSize: ITEMS.length,
        };
        ctx.ocrHitsMap = null;
      } else {
        state.ocrHitsPending = true;
        loadOcrCharsIndex().then(() => {
          if (buildOcrQueryKey(state.filter) === ocrQueryKey) {
            executeFilter(false, { preserveLimit: true, skipOcrTrigger: true });
          }
        });
      }
    }
    const tocHitsMap = new Map();
    const ocrOnlyIds = new Set();
    ctx.tocHitsMap = tocHitsMap;
    ctx.ocrOnlyIds = ocrOnlyIds;

    const matched = [];
    const nonYearMatched = [];
    const matchedTypeClusters = new Set();
    const untypedOnlyClusters = new Set();
    const clusterOf = (it) =>
      Array.isArray(it && it.editionCopies) && it.editionCopies.length > 1
        ? it.editionCopies
        : it;

    for (let i = 0; i < ITEMS.length; i++) {
      const it = ITEMS[i];
      if (!itemMatchesCore(it, f, ctx, null)) {
        continue;
      }

      const inYear = matchesYearBounds(it, f);
      if (f.excludeTypes.includes(it.type)) {
        continue;
      }
      if (f.types.length === 0 || f.types.includes(it.type)) {
        nonYearMatched.push(it);
        if (inYear) {
          matched.push(it);
          matchedTypeClusters.add(clusterOf(it));
        }
      } else if (it.type === 'untyped') {
        if (inYear) untypedOnlyClusters.add(clusterOf(it));
        if (f.includeUntyped) {
          nonYearMatched.push(it);
          if (inYear) matched.push(it);
        }
      }
    }
    let extraUntyped = 0;
    untypedOnlyClusters.forEach((ck) => {
      if (!matchedTypeClusters.has(ck)) extraUntyped++;
    });

    const relScores = new Map();
    if (ctx.normKeywords.length > 0 && P.computeSearchRelevance) {
      for (let i = 0; i < matched.length; i++) {
        const it = matched[i];
        const sc = P.computeSearchRelevance(it, {
          rawKeywords: ctx.normRawKeywords,
          normKeywords: ctx.normKeywords,
          tocHits: tocHitsMap.get(it.id) || null,
          ocrHit: ctx.ocrHitsMap ? ctx.ocrHitsMap.get(String(it.id)) || null : null,
        });
        relScores.set(String(it.id), sc);
      }
    } else if (ctx.charSpecs.length > 0 && ctx.ocrHitsMap) {
      for (let i = 0; i < matched.length; i++) {
        const idStr = String(matched[i].id);
        const hit = ctx.ocrHitsMap.get(idStr);
        if (hit) relScores.set(idStr, hit.totalHits || 1);
      }
    }
    state.relevanceScores = relScores;
    state.ocrOnlyIds = ocrOnlyIds;

    sortItemsList(matched, f.sortBy, f.sortOrder);

    const coalesceOpts = {
      ocrHitsMap: ctx.ocrHitsMap,
      preferOcr: f.ocr.some((k) => k !== 'none') || f.ocrSources.length > 0,
      ocrSources: f.ocrSources,
      excludeOcrSources: f.excludeOcrSources,
    };
    const coalescedMatched = P.coalesceEditionCopies(matched, coalesceOpts);
    const coalescedNonYear = P.coalesceEditionCopies(nonYearMatched, coalesceOpts);

    // Preserve OCR hits and highest relevance score across folded edition copies
    if ((ctx.ocrHitsMap && ctx.ocrHitsMap.size > 0) || relScores.size > 0) {
      for (let i = 0; i < coalescedMatched.length; i++) {
        const it = coalescedMatched[i];
        const copyList = Array.isArray(it.editionCopies)
          ? it.editionCopies
          : Array.isArray(it.copies)
            ? it.copies
            : null;
        if (copyList && copyList.length > 1) {
          if (ctx.ocrHitsMap && !ctx.ocrHitsMap.has(String(it.id))) {
            const hitCopy = copyList.find((c) => c && ctx.ocrHitsMap.has(String(c.id)));
            if (hitCopy) {
              ctx.ocrHitsMap.set(String(it.id), ctx.ocrHitsMap.get(String(hitCopy.id)));
            }
          }
          if (relScores.size > 0 && ctx.normKeywords.length > 0 && P.computeSearchRelevance) {
            let bestSc = P.computeSearchRelevance(it, {
              rawKeywords: ctx.normRawKeywords,
              normKeywords: ctx.normKeywords,
              tocHits: tocHitsMap.get(it.id) || null,
              ocrHit: ctx.ocrHitsMap ? ctx.ocrHitsMap.get(String(it.id)) || null : null,
            });
            let anyMetaMatch = !ocrOnlyIds.has(String(it.id));
            for (let ci = 0; ci < copyList.length; ci++) {
              const cp = copyList[ci];
              if (!cp) continue;
              const cSc = relScores.get(String(cp.id)) || 0;
              if (cSc > bestSc) bestSc = cSc;
              if (!ocrOnlyIds.has(String(cp.id))) anyMetaMatch = true;
            }
            relScores.set(String(it.id), bestSc);
            if (anyMetaMatch) ocrOnlyIds.delete(String(it.id));
          }
        }
      }
      if (f.sortBy === 'relevance') {
        sortItemsList(coalescedMatched, f.sortBy, f.sortOrder);
      }
    }

    // Always query the static Pagefind OCR shard for any keyword search (>= 2 chars
    // or any Indic character) so OCR full-text matches merge seamlessly alongside
    // title/author/TOC matches in the same sortable catalog table.
    const normQueryKey = ctx.normRawKeywords.join(' ').trim();
    const ocrEligible =
      !hasBlockingSeq &&
      ctx.charSpecs.length === 0 &&
      ctx.rawOnlyKeywords.length === 0 &&
      (normQueryKey.length >= 2 || /[\u0900-\u0D7F]/.test(normQueryKey));
    const shouldTriggerOcr =
      !opts.skipOcrTrigger &&
      ocrEligible &&
      Boolean(PagefindSearch) &&
      state.ocrHitsQuery !== ocrQueryKey;
    if (shouldTriggerOcr) {
      state.ocrHitsPending = true;
      scheduleCatalogPagefindSearch(ocrQueryKey, normQueryKey);
    } else if (ctx.charSpecs.length === 0 && (!ocrEligible || state.ocrHitsQuery === ocrQueryKey)) {
      state.ocrHitsPending = false;
    }

    state.untypedMatchesCount = extraUntyped;
    state.tocHitsByItem = tocHitsMap;
    state.rawMatchedItems = matched;
    state.nonYearMatchedItems = coalescedNonYear;
    state.matchedItems = f.limit ? coalescedMatched.slice(0, f.limit) : coalescedMatched;
    state.groupedRows = P.groupSimilarItems(state.matchedItems);
    applySortAndColumns();
    // Auto-expand folded series when section/TOC or OCR full-text matches were found inside
    // a small result set (capping series size so huge 50+ volume series stay folded until clicked).
    const activeOcrMap = ctx.ocrHitsMap;
    if ((tocHitsMap.size > 0 || (activeOcrMap && activeOcrMap.size > 0)) && state.groupedRows.length <= 5) {
      for (let i = 0; i < state.groupedRows.length; i++) {
        const g = state.groupedRows[i];
        if (
          g.items.length > 1 &&
          g.items.length <= 12 &&
          g.items.some((x) => tocHitsMap.has(x.id) || (activeOcrMap && activeOcrMap.has(String(x.id))))
        ) {
          state.expandedSeries.add(g.key);
        }
      }
    }
    if (!opts.preserveLimit) {
      state.visibleLimit = PAGE_SIZE;
    }

    hideCoverPeek();
    syncManualControls();
    renderChips();
    renderInsightsAndCharts();
    renderResults();
    if (persist) {
      abortInsideSearch('results');
      if (elResultsInsideResults) {
        elResultsInsideResults.innerHTML = '';
        elResultsInsideResults.classList.add('is-hidden');
      }
      if (elResultsInsideStatus) elResultsInsideStatus.textContent = '';
      saveSessionState();
      updateUrlState({ replace: Boolean(opts.replaceHistory) });
    }
  }

  function runRealtimeParse(rawQuery, opts = {}) {
    state.query = rawQuery;
    elBtnClear.classList.toggle('is-visible', Boolean(rawQuery.trim()));
    const parsedUrl = Sources ? Sources.parseExternalUrl(rawQuery) : null;
    if (parsedUrl) {
      syncUrlPasteBar(rawQuery);
      return;
    }
    syncUrlPasteBar('');
    state.filter = normalizeFilterState(P.parseWithGrammar(rawQuery));
    state.timelineZoom = null;
    state.chartAnchoredFacets.clear();
    state.expandedSeries.clear();
    state.seriesYearFilter.clear();
    const historyMode = opts.historyMode || 'typing';
    if (historyMode === 'typing') {
      const now = Date.now();
      const isContinuation =
        currentHistoryIdx === lastTypingHistoryIdx && now - lastTypingHistoryMs <= 1500;
      executeFilter(true, { replaceHistory: isContinuation });
      lastTypingHistoryIdx = currentHistoryIdx;
      lastTypingHistoryMs = now;
    } else {
      lastTypingHistoryIdx = -1;
      lastTypingHistoryMs = 0;
      executeFilter(true, { replaceHistory: historyMode === 'replace' });
    }
  }

  // -------------------------------------------------------------------------
  // Controls, Progressive "Try:" Row & Active Chips Rendering
  // -------------------------------------------------------------------------

  function pickRandomExamples() {
    const shuffle = (arr) => {
      const copy = arr.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    };
    const firstGroup = shuffle(['pages_length', 'collections_recent']);
    const otherBuckets = shuffle(['span_multilang', 'superlative_author', 'phonetic']);
    const pickFrom = (b) => {
      const pool = TRY_EXAMPLES_POOL.filter((x) => x.bucket === b);
      return pool[Math.floor(Math.random() * pool.length)];
    };
    const chosen = [firstGroup[0], otherBuckets[0]]
      .map(pickFrom)
      .filter(Boolean);
    return shuffle(chosen);
  }

  function initTryExamples() {
    if (!elExamplesRow) return;
    const chosen = pickRandomExamples();
    const pillsHtml = chosen
      .map(
        (ex) =>
          `<button type="button" class="example-pill" data-query="${escapeHtml(ex.q)}"><span>${formatScriptHtml(ex.label || ex.q)}</span></button>`
      )
      .join('');
    elExamplesRow.innerHTML = `<span class="examples-label">Try:</span>${pillsHtml}`;
  }

  function countActiveFacetFilters(f) {
    let n = 0;
    n += f.types.length + f.excludeTypes.length;
    n += f.languages.length + f.excludeLanguages.length + (f.multilingual ? 1 : 0);
    n += f.sources.length + f.excludeSources.length;
    n += f.ocr.length + f.excludeOcr.length;
    n += f.ocrSources.length + f.excludeOcrSources.length;
    n += f.quality.length + f.excludeQuality.length;
    n += f.pageBuckets.length + f.excludePageBuckets.length;
    n += f.collections.length + f.excludeCollections.length;
    n += f.scripts.length + f.excludeScripts.length;
    n += (f.authorQuery ? 1 : 0) + f.excludeAuthors.length;
    if (f.yearMin !== null || f.yearMax !== null) n += 1;
    if (f.pagesMin !== null || f.pagesMax !== null) n += 1;
    if (f.seriesKey) n += 1;
    return n;
  }

  function syncManualControls() {
    const f = normalizeFilterState(state.filter);

    // Compact Sort dropdown (5 defaults, plus Relevance when searching; desktop headers still sort all visible columns)
    const hasSearchRelevance = (Array.isArray(f.keywords) && f.keywords.length > 0) || f.sortBy === 'relevance';
    const baseOpts = [
      ...(hasSearchRelevance ? [['relevance:desc', 'Relevance']] : []),
      ['year:asc', 'Oldest first'],
      ['year:desc', 'Newest first'],
      ['title:asc', 'Title: A to Z'],
      ['pages:desc', 'Most pages'],
      ['added:desc', 'Recently added'],
    ];
    const currentVal = f.sortBy === 'relevance' ? 'relevance:desc' : `${f.sortBy}:${f.sortOrder}`;
    if (!baseOpts.some(([val]) => val === currentVal)) {
      const pair = SORT_LABELS[f.sortBy] || [`${f.sortBy}: A to Z`, `${f.sortBy}: Z to A`];
      baseOpts.push([currentVal, f.sortOrder === 'desc' ? pair[1] : pair[0]]);
    }
    elSelSort.innerHTML = baseOpts
      .map(([val, lbl]) => `<option value="${escapeHtml(val)}">${escapeHtml(lbl)}</option>`)
      .join('');
    elSelSort.value = currentVal;

    elBtnGroupToggle.classList.toggle('is-active', state.grouped);
    elBtnGroupToggle.setAttribute('aria-pressed', String(state.grouped));
    if (elViewTable) {
      elViewTable.classList.toggle('is-active', state.view !== 'grid');
      elViewTable.setAttribute('aria-pressed', String(state.view !== 'grid'));
    }
    if (elViewGrid) {
      elViewGrid.classList.toggle('is-active', state.view === 'grid');
      elViewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
    }
    elChartsGrid.classList.toggle('is-hidden', !state.chartsOpen);
    if (elChartsToggleCaret) elChartsToggleCaret.textContent = state.chartsOpen ? '▴' : '▾';
    else elChartsToggleLabel.textContent = state.chartsOpen ? 'Filters & charts ▴' : 'Filters & charts ▾';
    elBtnToggleCharts.setAttribute('aria-expanded', String(state.chartsOpen));
    if (elChartsActiveBadge) {
      const activeCount = countActiveFacetFilters(f);
      const showBadge = !state.chartsOpen && activeCount > 0;
      elChartsActiveBadge.textContent = showBadge ? String(activeCount) : '';
      elChartsActiveBadge.classList.toggle('is-empty', !showBadge);
    }
  }

  function addChip(label, value, onRemove, extraClass) {
    const span = document.createElement('span');
    span.className = 'chip' + (extraClass ? ' ' + extraClass : '');
    span.innerHTML = `<span class="chip-label">${escapeHtml(label)}:</span> <span>${formatScriptHtml(value)}</span>`;
    if (onRemove) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-remove';
      btn.textContent = '×';
      btn.title = `Remove ${label} filter`;
      btn.addEventListener('click', onRemove);
      span.appendChild(btn);
    }
    elChipsWrap.appendChild(span);
  }

  function renderChips() {
    elChipsWrap.innerHTML = '';
    const f = normalizeFilterState(state.filter);

    if (f.types.length > 0) {
      const names = f.types.map((t) => P.MEDIA_TYPE_LABELS[t] || t).join(' + ');
      addChip('Type', names, () => {
        f.types = [];
        f.includeUntyped = false;
        if (f.excludeTypes.length === 0) state.chartAnchoredFacets.delete('type');
        executeFilter(true);
      });
    }

    for (const ex of f.excludeTypes) {
      addChip(
        'Exclude type',
        P.MEDIA_TYPE_LABELS[ex] || ex,
        () => {
          f.excludeTypes = f.excludeTypes.filter((x) => x !== ex);
          if (f.types.length === 0 && f.excludeTypes.length === 0) {
            state.chartAnchoredFacets.delete('type');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.languages.length > 0) {
      const names = f.languages.map((l) => P.LANGUAGE_LABELS[l] || l).join(', ');
      addChip('Language', names, () => {
        f.languages = [];
        if (f.excludeLanguages.length === 0) state.chartAnchoredFacets.delete('lang');
        executeFilter(true);
      });
    }

    for (const ex of f.excludeLanguages) {
      addChip(
        'Exclude',
        P.LANGUAGE_LABELS[ex] || ex,
        () => {
          f.excludeLanguages = f.excludeLanguages.filter((x) => x !== ex);
          if (f.languages.length === 0 && f.excludeLanguages.length === 0) {
            state.chartAnchoredFacets.delete('lang');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.multilingual) {
      addChip('Languages', 'Multilingual (2+)', () => {
        f.multilingual = false;
        executeFilter(true);
      });
    }

    if (f.collections.length > 0) {
      const names = f.collections.map((cid) => getCollectionLabel(cid)).join(' + ');
      addChip('Collection', names, () => {
        f.collections = [];
        if (f.excludeCollections.length === 0) state.chartAnchoredFacets.delete('collection');
        executeFilter(true);
      });
    }

    for (const exC of f.excludeCollections) {
      addChip(
        'Exclude collection',
        getCollectionLabel(exC),
        () => {
          f.excludeCollections = f.excludeCollections.filter((x) => x !== exC);
          if (f.collections.length === 0 && f.excludeCollections.length === 0) {
            state.chartAnchoredFacets.delete('collection');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.sources.length > 0) {
      const names = f.sources.map((sc) => getSourceFacetLabel(sc)).join(' + ');
      addChip('Source', names, () => {
        f.sources = [];
        if (f.excludeSources.length === 0) state.chartAnchoredFacets.delete('source');
        executeFilter(true);
      });
    }

    for (const exS of f.excludeSources) {
      addChip(
        'Exclude source',
        getSourceFacetLabel(exS),
        () => {
          f.excludeSources = f.excludeSources.filter((x) => x !== exS);
          if (f.sources.length === 0 && f.excludeSources.length === 0) {
            state.chartAnchoredFacets.delete('source');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.ocr.length > 0) {
      const labels = P.OCR_BUCKET_LABELS || {};
      const names = f.ocr.map((ok) => labels[ok] || ok).join(' + ');
      addChip('OCR', names, () => {
        f.ocr = [];
        if (f.excludeOcr.length === 0) state.chartAnchoredFacets.delete('ocr');
        executeFilter(true);
      });
    }

    for (const exO of f.excludeOcr) {
      const labels = P.OCR_BUCKET_LABELS || {};
      addChip(
        'Exclude OCR',
        labels[exO] || exO,
        () => {
          f.excludeOcr = f.excludeOcr.filter((x) => x !== exO);
          if (f.ocr.length === 0 && f.excludeOcr.length === 0) {
            state.chartAnchoredFacets.delete('ocr');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.ocrSources.length > 0) {
      const labels = P.OCR_SOURCE_LABELS || {};
      const names = f.ocrSources.map((ok) => labels[ok] || ok).join(' + ');
      addChip('OCR source', names, () => {
        f.ocrSources = [];
        if (f.excludeOcrSources.length === 0) state.chartAnchoredFacets.delete('ocrSource');
        executeFilter(true);
      });
    }

    for (const exOs of f.excludeOcrSources) {
      const labels = P.OCR_SOURCE_LABELS || {};
      addChip(
        'Exclude OCR source',
        labels[exOs] || exOs,
        () => {
          f.excludeOcrSources = f.excludeOcrSources.filter((x) => x !== exOs);
          if (f.ocrSources.length === 0 && f.excludeOcrSources.length === 0) {
            state.chartAnchoredFacets.delete('ocrSource');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.quality.length > 0) {
      const labels = P.SCAN_QUALITY_LABELS || {};
      const names = f.quality.map((qk) => labels[qk] || qk).join(' + ');
      addChip('Scan quality', names, () => {
        f.quality = [];
        if (f.excludeQuality.length === 0) state.chartAnchoredFacets.delete('quality');
        executeFilter(true);
      });
    }

    for (const exQ of f.excludeQuality) {
      const labels = P.SCAN_QUALITY_LABELS || {};
      addChip(
        'Exclude scan quality',
        labels[exQ] || exQ,
        () => {
          f.excludeQuality = f.excludeQuality.filter((x) => x !== exQ);
          if (f.quality.length === 0 && f.excludeQuality.length === 0) {
            state.chartAnchoredFacets.delete('quality');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.pageBuckets.length > 0) {
      const labels = P.PAGE_BUCKET_LABELS || {};
      const names = f.pageBuckets.map((pk) => labels[pk] || pk).join(' + ');
      addChip('Pages', names, () => {
        f.pageBuckets = [];
        if (f.excludePageBuckets.length === 0 && f.pagesMin === null && f.pagesMax === null) {
          state.chartAnchoredFacets.delete('pages');
        }
        executeFilter(true);
      });
    }

    for (const exPb of f.excludePageBuckets) {
      const labels = P.PAGE_BUCKET_LABELS || {};
      addChip(
        'Exclude pages',
        labels[exPb] || exPb,
        () => {
          f.excludePageBuckets = f.excludePageBuckets.filter((x) => x !== exPb);
          if (
            f.pageBuckets.length === 0 &&
            f.excludePageBuckets.length === 0 &&
            f.pagesMin === null &&
            f.pagesMax === null
          ) {
            state.chartAnchoredFacets.delete('pages');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.pagesMin !== null || f.pagesMax !== null) {
      let pageText = '';
      if (f.pagesMin !== null && f.pagesMax !== null) {
        pageText =
          f.pagesMin === f.pagesMax
            ? `${f.pagesMin} pp`
            : `${f.pagesMin} to ${f.pagesMax} pp`;
      } else if (f.pagesMin !== null) {
        pageText = `${f.pagesMin}+ pp`;
      } else {
        pageText = `up to ${f.pagesMax} pp`;
      }
      addChip('Pages', pageText, () => {
        f.pagesMin = null;
        f.pagesMax = null;
        state.chartAnchoredFacets.delete('pages');
        executeFilter(true);
      });
    }

    if (f.yearMin !== null || f.yearMax !== null) {
      let rangeText = '';
      if (f.yearMin !== null && f.yearMax !== null) {
        rangeText = f.yearMin === f.yearMax ? String(f.yearMin) : `${f.yearMin} to ${f.yearMax}`;
      } else if (f.yearMin !== null) {
        rangeText = `${f.yearMin} onwards`;
      } else {
        rangeText = `up to ${f.yearMax}`;
      }
      addChip('Years', rangeText, () => {
        f.yearMin = null;
        f.yearMax = null;
        f.yearSpanAltMax = null;
        state.timelineZoom = null;
        executeFilter(true);
      });

      if (f.yearMin !== null && f.yearSpanAltMax !== null && f.yearMax !== null) {
        const altBtn = document.createElement('button');
        altBtn.type = 'button';
        altBtn.className = 'chip chip-alt';
        altBtn.textContent = `End at ${f.yearSpanAltMax}?`;
        altBtn.title = `Switch inclusive span end year to ${f.yearSpanAltMax}`;
        altBtn.addEventListener('click', () => {
          const prev = f.yearMax;
          f.yearMax = f.yearSpanAltMax;
          f.yearSpanAltMax = prev;
          executeFilter(true);
        });
        elChipsWrap.appendChild(altBtn);
      }
    }

    if (f.authorQuery) {
      addChip('Author', f.authorQuery, () => {
        f.authorQuery = '';
        if (f.excludeAuthors.length === 0) state.chartAnchoredFacets.delete('author');
        executeFilter(true);
      });
    }

    for (const exA of f.excludeAuthors) {
      addChip(
        'Exclude author',
        exA,
        () => {
          f.excludeAuthors = f.excludeAuthors.filter((x) => x !== exA);
          if (!f.authorQuery && f.excludeAuthors.length === 0) {
            state.chartAnchoredFacets.delete('author');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.scripts.length > 0) {
      const names = f.scripts.map((sc) => SCRIPT_LABELS[sc] || sc).join(', ');
      addChip('Script', names, () => {
        f.scripts = [];
        f.script = '';
        if (f.excludeScripts.length === 0) state.chartAnchoredFacets.delete('script');
        executeFilter(true);
      });
    }

    for (const exS of f.excludeScripts) {
      addChip(
        'Exclude script',
        SCRIPT_LABELS[exS] || exS,
        () => {
          f.excludeScripts = f.excludeScripts.filter((x) => x !== exS);
          if (f.scripts.length === 0 && f.excludeScripts.length === 0) {
            state.chartAnchoredFacets.delete('script');
          }
          executeFilter(true);
        },
        'chip-exclude'
      );
    }

    if (f.seriesMode) {
      const modeLbl =
        f.seriesMode === 'series' ? 'Multi-issue series & volumes' : 'Standalone works';
      addChip('Structure', modeLbl, () => {
        f.seriesMode = '';
        executeFilter(true);
      });
    }

    if (f.seriesKey) {
      addChip('Series', f.seriesLabel || f.seriesKey, () => {
        f.seriesKey = '';
        f.seriesLabel = '';
        state.chartAnchoredFacets.delete('series');
        executeFilter(true);
      });
    }

    const literalChipSet = new Set(f.literalKeywords || []);
    for (const kw of f.keywords) {
      const isLit = literalChipSet.has(kw);
      const isSeq = !isLit && Boolean(P.parseSeqExpression && /^seq:/i.test(kw));
      const isChar = !isLit && !isSeq && Boolean(P.matchOcrCharSpec && P.matchOcrCharSpec(kw));
      const chipVal = !isLit && P.formatKeywordChipLabel ? P.formatKeywordChipLabel(kw) : kw;
      addChip(isSeq ? 'Sequence' : isChar ? 'OCR char' : 'Match', chipVal, () => {
        f.keywords = f.keywords.filter((x) => x !== kw);
        if (isLit) f.literalKeywords = f.literalKeywords.filter((x) => x !== kw);
        if (state.query) {
          const updated = P.removeKeywordFromQuery
            ? P.removeKeywordFromQuery(state.query, kw)
            : state.query;
          state.query = updated;
          if (elQueryInput) elQueryInput.value = updated;
          if (resetSearchMozhi) resetSearchMozhi();
          if (elBtnClear) elBtnClear.classList.toggle('is-visible', Boolean(updated.trim()));
        }
        executeFilter(true);
      });
    }

    for (const tok of f.unknownColonTokens) {
      addChip('Preset', tok, () => {
        f.unknownColonTokens = f.unknownColonTokens.filter((x) => x !== tok);
        if (state.query) {
          const updated = P.removeKeywordFromQuery
            ? P.removeKeywordFromQuery(state.query, tok)
            : state.query;
          state.query = updated;
          if (elQueryInput) elQueryInput.value = updated;
          if (resetSearchMozhi) resetSearchMozhi();
          if (elBtnClear) elBtnClear.classList.toggle('is-visible', Boolean(updated.trim()));
        }
        executeFilter(true);
      });
    }

    if (f.limit !== null) {
      const limLabel =
        f.limit === 1
          ? f.sortOrder === 'desc'
            ? 'Latest match'
            : 'First match'
          : `Top ${f.limit}`;
      addChip('Limit', limLabel, () => {
        f.limit = null;
        executeFilter(true);
      });
    }

    const hasActiveChips = elChipsWrap.children.length > 0;
    if (hasActiveChips) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'chip-reset';
      resetBtn.id = 'btn-reset-filters';
      resetBtn.textContent = 'Reset';
      resetBtn.title = 'Clear search and all active filters';
      resetBtn.addEventListener('click', () => {
        if (resetSearchMozhi) resetSearchMozhi();
        elQueryInput.value = '';
        state.query = '';
        elBtnClear.classList.remove('is-visible');
        state.filter = normalizeFilterState(P.emptyFilter());
        state.timelineZoom = null;
        state.chartAnchoredFacets.clear();
        state.expandedSeries.clear();
        state.seriesYearFilter.clear();
        state.lastReturnedItemId = null;
        state.facetScrollTopByKey.clear();
        executeFilter(true);
      });
      elChipsWrap.appendChild(resetBtn);
    }

    // Unified zero-shift slot: show Try: pills when unfiltered, or active chips + Reset when filtered
    if (elExamplesRow) elExamplesRow.classList.toggle('is-hidden', hasActiveChips);
    if (elParsedBar) elParsedBar.classList.toggle('is-hidden', !hasActiveChips);
  }

  // -------------------------------------------------------------------------
  // Interactive Visual Insights & Widgets
  //   - Publication Timeline (Brush Zoom + Saffron Hover Brushing + Milestones)
  //   - Media Types (Proportional Mosaic Ribbon + 2-Column 3-State Tiles)
  //   - Languages & Title Scripts (Interactive Pop-Out SVG Donut + Linked Legend)
  //   - Top Authors (Career-Span + Volume Bars with 3-State Filter)
  //   - Top Series, Decades, Historical Eras (Brushed Horizontal Bars)
  // -------------------------------------------------------------------------

  const TIMELINE_MIN = 1770;
  const TIMELINE_MAX = 2025;
  const TIMELINE_STEP = 5;
  const TIMELINE_BINS = Math.floor((TIMELINE_MAX - TIMELINE_MIN) / TIMELINE_STEP) + 1;
  const TIMELINE_DEFAULT_W = 520;
  const TIMELINE_DEFAULT_H = 76;

  let timelineBrush = null;

  const SCRIPT_COLORS = {
    ml: 'var(--teal)',
    lat: 'var(--indigo)',
    ml_lat: 'var(--saff)',
    deva: 'var(--red)',
    ta: 'var(--green)',
    vatt: 'var(--chart-6)',
    grantha: 'var(--chart-8)',
    kole: 'var(--chart-9)',
    brahmi: 'var(--chart-10)',
    syr: 'var(--teal-d)',
    garshuni: 'var(--chart-7)',
    other: 'var(--mute)',
  };

  const SOURCE_COLORS = {
    gpura: 'var(--teal)',
    ia: 'var(--indigo)',
    ws: 'var(--saff)',
    commons: 'var(--chart-7)',
    wc: 'var(--red)',
    eap: 'var(--chart-6)',
    bsb: 'var(--teal-d)',
    onb: 'var(--chart-8)',
    hei: 'var(--chart-9)',
    erara: 'var(--chart-10)',
    tueb: 'var(--green)',
    vatlib: 'var(--chart-4)',
    cudl: 'var(--chart-5)',
    srite: 'var(--chart-3)',
    rijks: 'var(--chart-2)',
    iiif: 'var(--soft)',
    pdf: 'var(--mute)',
  };

  function getSourceFacetLabel(code) {
    const key = String(code || 'gpura').toLowerCase();
    if (key === 'tueb') return 'ub.uni-tuebingen.de';
    const meta = Sources && Sources.SOURCE_REGISTRY ? Sources.SOURCE_REGISTRY[key] : null;
    return (meta && (meta.shortHost || meta.name)) || key;
  }

  function hasUsefulVariation(entries, total, requireCommonality) {
    if (entries.length < 2 || total < 2) return false;
    const topCount = entries[0][1];
    if (topCount / total >= 0.97) return false;
    if (requireCommonality && topCount < 2) return false;
    return true;
  }

  const SCRIPT_LABELS = P.SCRIPT_LABELS || {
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

  const HIST_SCRIPT_KEYS = new Set(['vatt', 'grantha', 'kole', 'brahmi', 'syr', 'garshuni']);

  function detectTitleScriptKey(title) {
    return P.detectTitleScriptKey ? P.detectTitleScriptKey(title) : 'other';
  }

  function getItemScriptKeys(item) {
    if (!item) return ['other'];
    return P.detectItemScriptKeys ? P.detectItemScriptKeys(item) : [detectTitleScriptKey(item.displayTitle || item.title)];
  }

  function getItemHistoricalScripts(item) {
    return getItemScriptKeys(item).filter((k) => HIST_SCRIPT_KEYS.has(k));
  }

  function formatItemScriptLabel(item) {
    const keys = getItemScriptKeys(item);
    const activeScripts = state.filter && Array.isArray(state.filter.scripts) ? state.filter.scripts : [];
    const activeHit = activeScripts.find((k) => keys.includes(k));
    if (activeHit) return SCRIPT_LABELS[activeHit] || activeHit;
    const hist = keys.filter((k) => HIST_SCRIPT_KEYS.has(k));
    if (hist.length === 1) return SCRIPT_LABELS[hist[0]] || hist[0];
    if (hist.length > 1) return `${SCRIPT_LABELS[hist[0]] || hist[0]} +${hist.length - 1}`;
    return SCRIPT_LABELS[keys[0]] || 'Other';
  }

  function formatGroupPrimaryScript(group) {
    if (!group || !Array.isArray(group.items) || !group.items.length) {
      return SCRIPT_LABELS[detectTitleScriptKey(group && group.title)] || 'Other';
    }
    const counts = new Map();
    for (let i = 0; i < group.items.length; i++) {
      const keys = getItemScriptKeys(group.items[i]);
      for (let j = 0; j < keys.length; j++) {
        counts.set(keys[j], (counts.get(keys[j]) || 0) + 1);
      }
    }
    const activeScripts = state.filter && Array.isArray(state.filter.scripts) ? state.filter.scripts : [];
    const activeHit = activeScripts.find((k) => counts.has(k));
    if (activeHit) return SCRIPT_LABELS[activeHit] || activeHit;
    const histHits = [...counts.entries()]
      .filter(([k]) => HIST_SCRIPT_KEYS.has(k))
      .sort((a, b) => b[1] - a[1]);
    if (histHits.length === 1) return SCRIPT_LABELS[histHits[0][0]] || histHits[0][0];
    if (histHits.length > 1) return `${SCRIPT_LABELS[histHits[0][0]] || histHits[0][0]} +${histHits.length - 1}`;
    return SCRIPT_LABELS[detectTitleScriptKey(group.title)] || 'Other';
  }

  /**
   * 3-state multi-select filter toggle:
   *   1st click: neutral -> selected (added to `incArr`)
   *   2nd click: selected -> excluded (moved to `excArr`)
   *   3rd click: excluded -> neutral (removed from `excArr`)
   */
  function cycleThreeStateList(incArr, excArr, key) {
    const incIdx = incArr.indexOf(key);
    const excIdx = excArr.indexOf(key);
    if (incIdx >= 0) {
      incArr.splice(incIdx, 1);
      if (excIdx < 0) excArr.push(key);
      return 'excluded';
    }
    if (excIdx >= 0) {
      excArr.splice(excIdx, 1);
      return 'neutral';
    }
    incArr.push(key);
    return 'selected';
  }

  function formatCompactSpan(minY, maxY) {
    if (minY === null || maxY === null) return '';
    if (minY === maxY) return String(minY);
    if (Math.floor(minY / 100) === Math.floor(maxY / 100)) {
      return `${minY} to ${String(maxY).slice(-2)}`;
    }
    return `${minY} to ${maxY}`;
  }

  function formatPct(val, total) {
    if (!total || !val) return '0%';
    const pct = (val / total) * 100;
    if (pct >= 99.95) return '100%';
    if (pct >= 10) return `${pct.toFixed(1)}%`;
    if (pct >= 0.1) return `${pct.toFixed(1)}%`;
    return '<0.1%';
  }

  /**
   * Builds all available facet chart specs for the current query.
   * Facets actively interacted with via chart clicks or exclusions read from
   * their peer item set so 3-state cycling never teleports a widget away.
   */
  function buildAllFacetSpecs(matched, groupedRows) {
    const f = normalizeFilterState(state.filter);
    const specs = [];

    const hasTypeInteract =
      state.chartAnchoredFacets.has('type') || f.excludeTypes.length > 0;
    const hasLangInteract =
      state.chartAnchoredFacets.has('lang') || f.excludeLanguages.length > 0;
    const hasCollectionInteract =
      state.chartAnchoredFacets.has('collection') ||
      f.collections.length > 0 ||
      f.excludeCollections.length > 0;
    const hasSourceInteract =
      state.chartAnchoredFacets.has('source') ||
      f.sources.length > 0 ||
      f.excludeSources.length > 0;
    const hasOcrInteract =
      state.chartAnchoredFacets.has('ocr') ||
      f.ocr.length > 0 ||
      f.excludeOcr.length > 0;
    const hasOcrSrcInteract =
      state.chartAnchoredFacets.has('ocrSource') ||
      f.ocrSources.length > 0 ||
      f.excludeOcrSources.length > 0;
    const hasQualityInteract =
      state.chartAnchoredFacets.has('quality') ||
      f.quality.length > 0 ||
      f.excludeQuality.length > 0;
    const hasPagesInteract =
      state.chartAnchoredFacets.has('pages') ||
      f.pageBuckets.length > 0 ||
      f.excludePageBuckets.length > 0 ||
      f.pagesMin !== null ||
      f.pagesMax !== null;
    const hasScriptInteract =
      state.chartAnchoredFacets.has('script') ||
      f.scripts.length > 0 ||
      f.excludeScripts.length > 0;

    // Count unique edition clusters per bucket so every facet badge matches the
    // exact deduplicated result count shown after P.coalesceEditionCopies().
    const clusterOf = (it) =>
      Array.isArray(it && it.editionCopies) && it.editionCopies.length > 1
        ? it.editionCopies
        : it;
    const rawBase = !f.limit && state.rawMatchedItems ? state.rawMatchedItems : matched;
    const countUniqueClusters = (list) => {
      const seen = new Set();
      for (let i = 0; i < list.length; i++) seen.add(clusterOf(list[i]));
      return seen.size;
    };
    const pushClusterBucket = (bucketMap, seenMap, key, item) => {
      let seen = seenMap.get(key);
      if (!seen) {
        seen = new Set();
        seenMap.set(key, seen);
      }
      const ck = clusterOf(item);
      if (seen.has(ck)) return false;
      seen.add(ck);
      let arr = bucketMap.get(key);
      if (!arr) {
        arr = [];
        bucketMap.set(key, arr);
      }
      arr.push(item);
      return true;
    };

    // 1. Media Types -> Interactive Proportional Mosaic Ribbon + 2-Column 3-State Tiles
    const typeSource = hasTypeInteract ? computePeerItems('type') : rawBase;
    const typeTotal = countUniqueClusters(typeSource);
    const typeBuckets = new Map();
    const typeSeen = new Map();
    for (let i = 0; i < typeSource.length; i++) {
      const it = typeSource[i];
      pushClusterBucket(typeBuckets, typeSeen, it.type, it);
    }
    const typeSorted = [...typeBuckets.entries()].sort((a, b) => b[1].length - a[1].length);
    const typePairs = typeSorted.map(([k, arr]) => [k, arr.length]);
    if (hasTypeInteract || hasUsefulVariation(typePairs, typeTotal, false)) {
      specs.push({
        facetKey: 'type',
        title: 'Media Types',
        widget: 'mosaic',
        priority: hasTypeInteract ? 0 : 1,
        hint: typeSorted.length > 4 ? `${typeSorted.length} types` : '',
        total: typeTotal,
        entries: typeSorted.map(([k, arr]) => ({
          key: k,
          label: P.MEDIA_TYPE_LABELS[k] || k,
          value: arr.length,
          items: arr,
          color: TYPE_COLORS[k] || 'var(--teal)',
          state: f.types.includes(k)
            ? 'selected'
            : f.excludeTypes.includes(k)
              ? 'excluded'
              : 'neutral',
        })),
        onClick: (typeKey) => {
          cycleThreeStateList(f.types, f.excludeTypes, typeKey);
          f.includeUntyped = false;
          if (f.types.length > 0 || f.excludeTypes.length > 0) {
            state.chartAnchoredFacets.add('type');
          } else {
            state.chartAnchoredFacets.delete('type');
          }
          executeFilter(true);
        },
      });
    }

    // 2. Languages -> Proportional Mosaic Ribbon + 2-Column 3-State Tiles
    const langSource = hasLangInteract ? computePeerItems('lang') : rawBase;
    const langTotal = countUniqueClusters(langSource);
    const langBuckets = new Map();
    const langSeen = new Map();
    for (let i = 0; i < langSource.length; i++) {
      const it = langSource[i];
      for (let li = 0; li < it.langs.length; li++) {
        pushClusterBucket(langBuckets, langSeen, it.langs[li], it);
      }
    }
    const langSorted = [...langBuckets.entries()].sort((a, b) => b[1].length - a[1].length);
    const langPairs = langSorted.map(([k, arr]) => [k, arr.length]);
    if (hasLangInteract || hasUsefulVariation(langPairs, langTotal, false)) {
      specs.push({
        facetKey: 'lang',
        title: 'Languages',
        widget: 'mosaic',
        priority: hasLangInteract ? 0 : 2,
        hint: langSorted.length > 4 ? `${langSorted.length} languages` : '',
        total: langTotal,
        entries: langSorted.map(([k, arr]) => ({
          key: k,
          label: P.LANGUAGE_LABELS[k] || k,
          value: arr.length,
          items: arr,
          color: LANG_COLORS[k] || 'var(--teal)',
          state: f.languages.includes(k)
            ? 'selected'
            : f.excludeLanguages.includes(k)
              ? 'excluded'
              : 'neutral',
        })),
        onClick: (langKey) => {
          cycleThreeStateList(f.languages, f.excludeLanguages, langKey);
          if (f.languages.length > 0 || f.excludeLanguages.length > 0) {
            state.chartAnchoredFacets.add('lang');
          } else {
            state.chartAnchoredFacets.delete('lang');
          }
          executeFilter(true);
        },
      });
    }

    // 2a. Archive Sources (gpura.org, archive.org, ml.wikisource.org, etc.) -> 2-Column 3-State Mosaic
    const srcPeerItems = hasSourceInteract ? computePeerItems('source') : rawBase;
    const srcTotal = countUniqueClusters(srcPeerItems);
    const srcBuckets = new Map();
    const srcSeen = new Map();
    for (let i = 0; i < srcPeerItems.length; i++) {
      const it = srcPeerItems[i];
      pushClusterBucket(srcBuckets, srcSeen, it.source || 'gpura', it);
    }
    const srcSorted = [...srcBuckets.entries()].sort((a, b) => b[1].length - a[1].length);
    if (hasSourceInteract || srcSorted.length >= 2) {
      specs.push({
        facetKey: 'source',
        title: 'Sources',
        widget: 'mosaic',
        priority: hasSourceInteract ? 0 : 2.2,
        hint: srcSorted.length > 4 ? `${srcSorted.length} sources` : '',
        total: srcTotal,
        entries: srcSorted.map(([sc, arr]) => ({
          key: sc,
          label: getSourceFacetLabel(sc),
          value: arr.length,
          items: arr,
          color: SOURCE_COLORS[sc] || 'var(--teal)',
          state: f.sources.includes(sc)
            ? 'selected'
            : f.excludeSources.includes(sc)
              ? 'excluded'
              : 'neutral',
        })),
        onClick: (srcKey) => {
          cycleThreeStateList(f.sources, f.excludeSources, srcKey);
          if (f.sources.length > 0 || f.excludeSources.length > 0) {
            state.chartAnchoredFacets.add('source');
          } else {
            state.chartAnchoredFacets.delete('source');
          }
          executeFilter(true);
        },
      });
    }

    // 2a-bis. OCR Coverage & Script -> 3-State Brushed Horizontal Bars
    if (Array.isArray(P.OCR_BUCKET_DEFS) && P.classifyItemOcrBuckets) {
      const ocrSource = hasOcrInteract ? computePeerItems('ocr') : rawBase;
      const ocrTotal = countUniqueClusters(ocrSource);
      const ocrBuckets = P.OCR_BUCKET_DEFS.map((b) => ({ ...b, items: [], seen: new Set() }));
      const ocrBucketByKey = new Map(ocrBuckets.map((b) => [b.key, b]));
      const withOcrClusters = new Set();
      for (let i = 0; i < ocrSource.length; i++) {
        const it = ocrSource[i];
        const ck = clusterOf(it);
        const tags = P.classifyItemOcrBuckets(it);
        if (tags[0] !== 'none') withOcrClusters.add(ck);
        for (let ti = 0; ti < tags.length; ti++) {
          const b = ocrBucketByKey.get(tags[ti]);
          if (b && !b.seen.has(ck)) {
            b.seen.add(ck);
            b.items.push(it);
          }
        }
      }
      const visibleOcrBuckets = ocrBuckets.filter(
        (b) => b.items.length > 0 || f.ocr.includes(b.key) || f.excludeOcr.includes(b.key)
      );
      if (hasOcrInteract || visibleOcrBuckets.length >= 2) {
        specs.push({
          facetKey: 'ocr',
          title: 'OCR',
          widget: 'bars',
          priority: hasOcrInteract ? 0 : 2.3,
          hint: withOcrClusters.size > 0 ? `${withOcrClusters.size.toLocaleString()} with OCR` : '',
          total: ocrTotal,
          entries: visibleOcrBuckets.map((b) => ({
            key: b.key,
            label: b.label,
            desc: b.desc,
            value: b.items.length,
            items: b.items,
            color: b.color,
            state: f.ocr.includes(b.key)
              ? 'selected'
              : f.excludeOcr.includes(b.key)
                ? 'excluded'
                : 'neutral',
          })),
          onClick: (ocrKey) => {
            cycleThreeStateList(f.ocr, f.excludeOcr, ocrKey);
            if (f.ocr.length > 0 || f.excludeOcr.length > 0) {
              state.chartAnchoredFacets.add('ocr');
            } else {
              state.chartAnchoredFacets.delete('ocr');
            }
            executeFilter(true);
          },
        });
      }
    }

    // 2a-bis2. OCR Source & Technology -> 3-State Brushed Horizontal Bars
    if (Array.isArray(P.OCR_SOURCE_DEFS) && P.classifyItemOcrSources) {
      const rawOcrSrcPeer = hasOcrSrcInteract ? computePeerItems('ocrSource') : rawBase;
      const ocrSrcBuckets = P.OCR_SOURCE_DEFS.map((b) => ({
        ...b,
        items: [],
        seenClusters: new Set(),
      }));
      const ocrSrcByKey = new Map(ocrSrcBuckets.map((b) => [b.key, b]));
      const withOcrClusters = new Set();
      for (let i = 0; i < rawOcrSrcPeer.length; i++) {
        const it = rawOcrSrcPeer[i];
        const tags = P.classifyItemOcrSources(it);
        if (!tags.length) continue;
        const clusterKey = clusterOf(it);
        withOcrClusters.add(clusterKey);
        for (let ti = 0; ti < tags.length; ti++) {
          const b = ocrSrcByKey.get(tags[ti]);
          if (b && !b.seenClusters.has(clusterKey)) {
            b.seenClusters.add(clusterKey);
            b.items.push(it);
          }
        }
      }
      const visibleOcrSrcBuckets = ocrSrcBuckets.filter(
        (b) =>
          b.items.length > 0 ||
          f.ocrSources.includes(b.key) ||
          f.excludeOcrSources.includes(b.key)
      );
      if (hasOcrSrcInteract || visibleOcrSrcBuckets.length >= 2) {
        const hasPositiveOcr = f.ocr.some((k) => k !== 'none');
        specs.push({
          facetKey: 'ocrSource',
          title: 'OCR Source',
          widget: 'bars',
          priority: hasOcrSrcInteract ? 0 : hasPositiveOcr ? 0.5 : 2.32,
          hint: withOcrClusters.size > 0 ? `${withOcrClusters.size.toLocaleString()} with OCR` : '',
          total: withOcrClusters.size || matched.length,
          entries: visibleOcrSrcBuckets.map((b) => ({
            key: b.key,
            label: b.label,
            desc: b.desc,
            groupLabel: b.groupLabel,
            value: b.items.length,
            items: b.items,
            color: b.color,
            state: f.ocrSources.includes(b.key)
              ? 'selected'
              : f.excludeOcrSources.includes(b.key)
                ? 'excluded'
                : 'neutral',
          })),
          onClick: (srcKey) => {
            cycleThreeStateList(f.ocrSources, f.excludeOcrSources, srcKey);
            if (f.ocrSources.length > 0 || f.excludeOcrSources.length > 0) {
              state.chartAnchoredFacets.add('ocrSource');
            } else {
              state.chartAnchoredFacets.delete('ocrSource');
            }
            executeFilter(true);
          },
        });
      }
    }

    // 2a-ter. Scan Quality -> 3-State Brushed Horizontal Bars
    if (Array.isArray(P.SCAN_QUALITY_DEFS) && P.getItemScanQuality) {
      const qSource = hasQualityInteract ? computePeerItems('quality') : rawBase;
      const qTotal = countUniqueClusters(qSource);
      const qBuckets = P.SCAN_QUALITY_DEFS.map((b) => ({ ...b, items: [], seen: new Set() }));
      const qBucketByKey = new Map(qBuckets.map((b) => [b.key, b]));
      const colorClusters = new Set();
      for (let i = 0; i < qSource.length; i++) {
        const it = qSource[i];
        const ck = clusterOf(it);
        const qk = P.getItemScanQuality(it);
        if (qk === 'hi') colorClusters.add(ck);
        const b = qBucketByKey.get(qk);
        if (b && !b.seen.has(ck)) {
          b.seen.add(ck);
          b.items.push(it);
        }
      }
      const visibleQBuckets = qBuckets.filter(
        (b) => b.items.length > 0 || f.quality.includes(b.key) || f.excludeQuality.includes(b.key)
      );
      if (hasQualityInteract || visibleQBuckets.length >= 2) {
        specs.push({
          facetKey: 'quality',
          title: 'Scan Quality',
          widget: 'bars',
          priority: hasQualityInteract ? 0 : 2.35,
          hint: colorClusters.size > 0 ? `${colorClusters.size.toLocaleString()} color / grayscale` : '',
          total: qTotal,
          entries: visibleQBuckets.map((b) => ({
            key: b.key,
            label: b.label,
            desc: b.desc,
            value: b.items.length,
            items: b.items,
            color: b.color,
            state: f.quality.includes(b.key)
              ? 'selected'
              : f.excludeQuality.includes(b.key)
                ? 'excluded'
                : 'neutral',
          })),
          onClick: (qKey) => {
            cycleThreeStateList(f.quality, f.excludeQuality, qKey);
            if (f.quality.length > 0 || f.excludeQuality.length > 0) {
              state.chartAnchoredFacets.add('quality');
            } else {
              state.chartAnchoredFacets.delete('quality');
            }
            executeFilter(true);
          },
        });
      }
    }

    // 2b. Curated Collections -> Scrollable 3-State Brushed Horizontal Bars
    const colSource = hasCollectionInteract ? computePeerItems('collection') : rawBase;
    const colTotal = countUniqueClusters(colSource);
    const colBuckets = new Map();
    const colSeen = new Map();
    for (let i = 0; i < colSource.length; i++) {
      const it = colSource[i];
      for (let ci = 0; ci < it.colIds.length; ci++) {
        pushClusterBucket(colBuckets, colSeen, it.colIds[ci], it);
      }
    }
    const colSorted = [...colBuckets.entries()].sort((a, b) => {
      const aActive = f.collections.includes(a[0]) || f.excludeCollections.includes(a[0]);
      const bActive = f.collections.includes(b[0]) || f.excludeCollections.includes(b[0]);
      if (aActive !== bActive) return aActive ? -1 : 1;
      const aUmb = UMBRELLA_COLLECTION_IDS.has(a[0]);
      const bUmb = UMBRELLA_COLLECTION_IDS.has(b[0]);
      if (aUmb !== bUmb) return aUmb ? 1 : -1;
      return b[1].length - a[1].length;
    });
    const specializedCols = colSorted.filter(([cid]) => !UMBRELLA_COLLECTION_IDS.has(cid));
    if (hasCollectionInteract || specializedCols.length >= 2) {
      specs.push({
        facetKey: 'collection',
        title: 'Collections',
        widget: 'bars',
        priority: hasCollectionInteract ? 0 : 2.5,
        hint: colSorted.length > 5 ? `${colSorted.length} sets` : '',
        total: colTotal,
        entries: colSorted.map(([cid, arr]) => ({
          key: cid,
          label: getCollectionLabel(cid),
          value: arr.length,
          items: arr,
          color: 'var(--teal)',
          state: f.collections.includes(cid)
            ? 'selected'
            : f.excludeCollections.includes(cid)
              ? 'excluded'
              : 'neutral',
        })),
        onClick: (cid) => {
          cycleThreeStateList(f.collections, f.excludeCollections, cid);
          if (f.collections.length > 0 || f.excludeCollections.length > 0) {
            state.chartAnchoredFacets.add('collection');
          } else {
            state.chartAnchoredFacets.delete('collection');
          }
          executeFilter(true);
        },
      });
    }

    // 3. Pages -> Document length distribution in 2-Column 3-State Mosaic
    if (Array.isArray(P.PAGE_BUCKET_DEFS) && P.getItemPageBucket) {
      const pagesSource = hasPagesInteract ? computePeerItems('pages') : rawBase;
      const pagesTotal = countUniqueClusters(pagesSource);
      const pBuckets = P.PAGE_BUCKET_DEFS.map((b) => ({ ...b, items: [], seen: new Set() }));
      const pBucketByKey = new Map(pBuckets.map((b) => [b.key, b]));
      const knownPages = [];
      const seenMedianClusters = new Set();
      for (let i = 0; i < pagesSource.length; i++) {
        const it = pagesSource[i];
        const ck = clusterOf(it);
        if (typeof it.pageCount === 'number' && it.pageCount > 0 && !seenMedianClusters.has(ck)) {
          seenMedianClusters.add(ck);
          knownPages.push(it.pageCount);
        }
        const pk = P.getItemPageBucket(it);
        const b = pBucketByKey.get(pk);
        if (b && !b.seen.has(ck)) {
          b.seen.add(ck);
          b.items.push(it);
        }
      }
      const visiblePBuckets = pBuckets.filter(
        (b) =>
          b.items.length > 0 ||
          f.pageBuckets.includes(b.key) ||
          f.excludePageBuckets.includes(b.key)
      );
      if (hasPagesInteract || visiblePBuckets.length >= 2) {
        let medianHint = '';
        if (knownPages.length > 0) {
          knownPages.sort((a, b) => a - b);
          const mid = Math.floor(knownPages.length / 2);
          const med =
            knownPages.length % 2 === 1
              ? knownPages[mid]
              : Math.round((knownPages[mid - 1] + knownPages[mid]) / 2);
          medianHint = `median ${med.toLocaleString()} pp`;
        }
        specs.push({
          facetKey: 'pages',
          title: 'Pages',
          widget: 'mosaic',
          priority: hasPagesInteract ? 0 : 3,
          hint: medianHint,
          total: pagesTotal,
          entries: visiblePBuckets.map((b) => ({
            key: b.key,
            label: b.label,
            desc: b.desc,
            value: b.items.length,
            items: b.items,
            color: b.color,
            state: f.pageBuckets.includes(b.key)
              ? 'selected'
              : f.excludePageBuckets.includes(b.key)
                ? 'excluded'
                : 'neutral',
          })),
          onClick: (pKey) => {
            cycleThreeStateList(f.pageBuckets, f.excludePageBuckets, pKey);
            if (
              f.pageBuckets.length > 0 ||
              f.excludePageBuckets.length > 0 ||
              f.pagesMin !== null ||
              f.pagesMax !== null
            ) {
              state.chartAnchoredFacets.add('pages');
            } else {
              state.chartAnchoredFacets.delete('pages');
            }
            executeFilter(true);
          },
        });
      }
    }

    // 5. Scripts (title + historical document scripts such as Vatteluttu, Grantha, Kolezhuthu)
    const scriptSource = hasScriptInteract ? computePeerItems('script') : rawBase;
    const scriptTotal = countUniqueClusters(scriptSource);
    const scriptBuckets = new Map();
    const scriptSeen = new Map();
    for (let i = 0; i < scriptSource.length; i++) {
      const it = scriptSource[i];
      const scKeys = getItemScriptKeys(it);
      for (let si = 0; si < scKeys.length; si++) {
        pushClusterBucket(scriptBuckets, scriptSeen, scKeys[si], it);
      }
    }
    const scriptSorted = [...scriptBuckets.entries()].sort((a, b) => b[1].length - a[1].length);
    const scriptPairs = scriptSorted.map(([k, arr]) => [k, arr.length]);
    if (hasScriptInteract || hasUsefulVariation(scriptPairs, scriptTotal, false)) {
      specs.push({
        facetKey: 'script',
        title: 'Scripts',
        widget: 'mosaic',
        priority: hasScriptInteract ? 0 : 5,
        hint: scriptSorted.length > 4 ? `${scriptSorted.length} scripts` : '',
        total: scriptTotal,
        entries: scriptSorted.map(([scKey, arr]) => ({
          key: scKey,
          label: SCRIPT_LABELS[scKey] || scKey,
          value: arr.length,
          items: arr,
          color: SCRIPT_COLORS[scKey] || 'var(--teal)',
          state: f.scripts.includes(scKey)
            ? 'selected'
            : f.excludeScripts.includes(scKey)
              ? 'excluded'
              : 'neutral',
        })),
        onClick: (scKey) => {
          cycleThreeStateList(f.scripts, f.excludeScripts, scKey);
          f.script = f.scripts.length === 1 ? f.scripts[0] : '';
          if (f.scripts.length > 0 || f.excludeScripts.length > 0) {
            state.chartAnchoredFacets.add('script');
          } else {
            state.chartAnchoredFacets.delete('script');
          }
          executeFilter(true);
        },
      });
    }

    specs.sort((a, b) => a.priority - b.priority);
    return specs;
  }

  const THREE_STATE_FACETS = new Set([
    'type',
    'lang',
    'source',
    'ocr',
    'ocrSource',
    'quality',
    'collection',
    'pages',
    'script',
  ]);

  function formatFacetActionCue(itemState, isThreeState) {
    if (!isThreeState) {
      return itemState === 'selected' ? 'click to clear filter' : 'click to filter';
    }
    if (itemState === 'selected') return 'click again to exclude';
    if (itemState === 'excluded') return 'click to clear exclusion';
    return 'click to filter, click twice to exclude';
  }

  function bindScrollOverflowFade(el, facetKey) {
    if (!el) return;
    const sync = () => {
      const hasMore = el.scrollHeight - el.clientHeight - el.scrollTop > 4;
      el.classList.toggle('has-overflow', hasMore);
      if (facetKey) state.facetScrollTopByKey.set(facetKey, el.scrollTop);
    };
    requestAnimationFrame(sync);
    el.addEventListener('scroll', sync, { passive: true });
  }

  function readPreservedFacetScroll(container, selector, facetKey) {
    const prevEl = container.querySelector(selector);
    if (prevEl && container.dataset.lastFacetKey === facetKey) {
      return prevEl.scrollTop;
    }
    return (facetKey && state.facetScrollTopByKey.get(facetKey)) || 0;
  }

  function syncMobileChartTabs(chosen) {
    if (!elChartsGrid || !elChartsMobileTabs) return;
    const tabs = [
      { idx: 0, el: elChartsMobileTabs.querySelector('[data-mobile-chart-tab="0"]'), label: 'Timeline', available: true },
      { idx: 1, el: elMobChartTab1, label: chosen[0] ? chosen[0].title : '', available: Boolean(chosen[0]) },
      { idx: 2, el: elMobChartTab2, label: chosen[1] ? chosen[1].title : '', available: Boolean(chosen[1]) },
    ];
    if (state.mobileChartTab === 1 && !tabs[1].available) state.mobileChartTab = 0;
    if (state.mobileChartTab === 2 && !tabs[2].available) state.mobileChartTab = tabs[1].available ? 1 : 0;
    elChartsGrid.setAttribute('data-mobile-tab', String(state.mobileChartTab));
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i];
      if (!t.el) continue;
      t.el.classList.toggle('is-hidden', !t.available);
      if (t.label) t.el.textContent = t.label;
      const active = state.mobileChartTab === t.idx;
      t.el.classList.toggle('is-active', active);
      t.el.setAttribute('aria-selected', String(active));
    }
  }

  function renderInsightsAndCharts() {
    if (!state.chartsOpen) return;

    renderTimelineChart();

    const allSpecs = buildAllFacetSpecs(state.matchedItems, state.groupedRows);
    const byKey = new Map(allSpecs.map((s) => [s.facetKey, s]));

    // Pick 2 non-duplicate slots respecting user's pinned lenses while keeping
    // actively clicked/excluded facets anchored in their exact existing slot
    // so 3-state clicks never swap Card 2 and Card 3 under the pointer.
    const chosen = [null, null];
    const used = new Set();

    for (let s = 0; s < 2; s++) {
      const pinned = state.pinnedFacets[s];
      if (pinned && byKey.has(pinned) && !used.has(pinned)) {
        chosen[s] = byKey.get(pinned);
        used.add(pinned);
      }
    }
    for (let s = 0; s < 2; s++) {
      if (chosen[s]) continue;
      const prev = state.lastRenderedFacets[s];
      if (prev && state.chartAnchoredFacets.has(prev) && byKey.has(prev) && !used.has(prev)) {
        chosen[s] = byKey.get(prev);
        used.add(prev);
      }
    }
    for (let s = 0; s < 2; s++) {
      if (chosen[s]) continue;
      const next = allSpecs.find((sp) => !used.has(sp.facetKey));
      if (next) {
        chosen[s] = next;
        used.add(next.facetKey);
      }
    }
    state.lastRenderedFacets = [
      chosen[0] ? chosen[0].facetKey : null,
      chosen[1] ? chosen[1].facetKey : null,
    ];

    const activeCount = chosen.filter(Boolean).length;
    elChartsGrid.setAttribute('data-facets', String(activeCount));
    syncMobileChartTabs(chosen);

    for (let s = 0; s < elFacetSlots.length; s++) {
      const slot = elFacetSlots[s];
      const spec = chosen[s];
      if (!spec) {
        slot.card.classList.add('is-hidden');
        continue;
      }
      slot.card.classList.remove('is-hidden');
      const isThreeState = THREE_STATE_FACETS.has(spec.facetKey);
      spec.isThreeState = isThreeState;
      slot.card.classList.toggle('facet-is-3state', isThreeState);
      slot.card.title = isThreeState
        ? 'Click once to filter, twice to exclude, third time to reset'
        : 'Click to filter or reset';

      // Populate quiet editorial lens switcher excluding facets already shown in either slot
      const otherSpec = chosen[s === 0 ? 1 : 0];
      const otherKey = otherSpec ? otherSpec.facetKey : null;
      const switchableSpecs = allSpecs.filter(
        (sp) => sp.facetKey !== spec.facetKey && sp.facetKey !== otherKey
      );
      slot.titleText.textContent = spec.title;
      slot.lens.innerHTML =
        `<option value="${escapeHtml(spec.facetKey)}" hidden disabled selected>${escapeHtml(spec.title)}</option>` +
        switchableSpecs
          .map(
            (sp) =>
              `<option value="${escapeHtml(sp.facetKey)}">${escapeHtml(sp.title)}</option>`
          )
          .join('');
      slot.lens.value = spec.facetKey;
      slot.lens.disabled = switchableSpecs.length === 0;
      slot.card.querySelector('.chart-lens-caret').style.visibility =
        switchableSpecs.length > 0 ? 'visible' : 'hidden';

      slot.hint.textContent = spec.hint || '';
      slot.hint.classList.remove('is-highlight');

      const setSlotHint = (text, highlight) => {
        slot.hint.textContent = text !== null ? text : spec.hint || '';
        slot.hint.classList.toggle('is-highlight', Boolean(highlight));
      };

      if (spec.widget === 'donut') {
        renderFacetDonutChart(slot.body, spec, setSlotHint);
      } else if (spec.widget === 'mosaic') {
        renderFacetMosaicChart(slot.body, spec, setSlotHint);
      } else {
        renderFacetBarChart(slot.body, spec, setSlotHint);
      }
    }
  }

  function computeTimelineView() {
    const f = state.filter;
    if (f.yearMin !== null && f.yearMax !== null && f.yearMax - f.yearMin <= 40) {
      const span = f.yearMax - f.yearMin;
      if (
        !state.timelineZoom ||
        f.yearMin < state.timelineZoom.min ||
        f.yearMax > state.timelineZoom.max
      ) {
        const pad = span === 0 ? 3 : span <= 12 ? 2 : 1;
        state.timelineZoom = {
          min: Math.max(1670, f.yearMin - pad),
          max: Math.min(2026, f.yearMax + pad),
        };
      }
      return {
        min: state.timelineZoom.min,
        max: state.timelineZoom.max,
        step: 1,
        bins: state.timelineZoom.max - state.timelineZoom.min + 1,
        zoomed: true,
      };
    }
    state.timelineZoom = null;
    return {
      min: TIMELINE_MIN,
      max: TIMELINE_MAX,
      step: TIMELINE_STEP,
      bins: TIMELINE_BINS,
      zoomed: false,
    };
  }

  function formatTimelineReadout() {
    const f = state.filter;
    if (f.yearMin !== null && f.yearMax !== null) {
      return f.yearMin === f.yearMax ? String(f.yearMin) : `${f.yearMin} to ${f.yearMax}`;
    }
    if (f.yearMin !== null) return `${f.yearMin} onwards`;
    if (f.yearMax !== null) return `up to ${f.yearMax}`;
    return `${TIMELINE_MIN} to ${TIMELINE_MAX}`;
  }

  function renderTimelineChart() {
    const cfg = computeTimelineView();
    state.timelineView = cfg;

    const allCounts = new Array(cfg.bins).fill(0);
    const matchCounts = new Array(cfg.bins).fill(0);
    const bgSource =
      cfg.zoomed && state.nonYearMatchedItems.length > 0 ? state.nonYearMatchedItems : ITEMS;
    const upperBound = cfg.min + cfg.bins * cfg.step - 1;

    for (let i = 0; i < bgSource.length; i++) {
      const y = bgSource[i].year;
      if (y !== null && y >= cfg.min && y <= upperBound) {
        const b = Math.min(cfg.bins - 1, Math.floor((y - cfg.min) / cfg.step));
        allCounts[b]++;
      }
    }
    for (let i = 0; i < state.matchedItems.length; i++) {
      const y = state.matchedItems[i].year;
      if (y !== null && y >= cfg.min && y <= upperBound) {
        const b = Math.min(cfg.bins - 1, Math.floor((y - cfg.min) / cfg.step));
        matchCounts[b]++;
      }
    }

    const maxAll = Math.max(1, ...allCounts, ...matchCounts);
    const svgW = Math.max(240, Math.round(elTimelineSvg.clientWidth || TIMELINE_DEFAULT_W));
    const svgH = Math.max(64, Math.round(elTimelineSvg.clientHeight || TIMELINE_DEFAULT_H));
    elTimelineSvg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);
    const chartH = svgH - 8;
    const baseLineY = svgH - 6;
    const slotW = svgW / cfg.bins;
    const gap = cfg.zoomed && cfg.bins <= 16 ? Math.min(10, slotW * 0.22) : Math.min(2, slotW * 0.22);
    const barW = Math.max(2, slotW - gap);
    state.timelineRenderMeta = {
      cfg,
      upperBound,
      maxAll,
      chartH,
      baseLineY,
      slotW,
      gap,
      barW,
      svgW,
      svgH,
      allCounts,
      matchCounts,
    };

    const f = state.filter;
    const parts = [];

    parts.push(
      `<line x1="0" y1="${baseLineY}" x2="${svgW}" y2="${baseLineY}" stroke="var(--line)" stroke-width="1" />`
    );

    for (let b = 0; b < cfg.bins; b++) {
      const binStart = cfg.min + b * cfg.step;
      const binEnd = binStart + cfg.step - 1;
      const x = (b * slotW + gap / 2).toFixed(1);
      const inWindow =
        (f.yearMin === null || binEnd >= f.yearMin) &&
        (f.yearMax === null || binStart <= f.yearMax);

      const lbl = cfg.step === 1 ? String(binStart) : `${binStart} to ${binEnd}`;
      const tip = `${lbl}: ${matchCounts[b]} shown (${allCounts[b]} in scope)`;

      if (allCounts[b] > 0) {
        const scaleBg = cfg.zoomed
          ? allCounts[b] / maxAll
          : Math.sqrt(allCounts[b]) / Math.sqrt(maxAll);
        const bgH = Math.max(3, scaleBg * chartH);
        const bgY = (baseLineY - bgH).toFixed(1);
        parts.push(
          `<rect x="${x}" y="${bgY}" width="${barW.toFixed(1)}" height="${bgH.toFixed(1)}" rx="1.5" fill="var(--bar-bg)" opacity="${inWindow ? '0.78' : '0.32'}" data-b="${b}" data-bstart="${binStart}" data-bend="${binEnd}" data-all="${allCounts[b]}" data-match="${matchCounts[b]}"><title>${tip}</title></rect>`
        );
      }

      if (matchCounts[b] > 0) {
        const scaleFg = cfg.zoomed
          ? matchCounts[b] / maxAll
          : Math.sqrt(matchCounts[b]) / Math.sqrt(maxAll);
        const fgH = Math.max(4, scaleFg * chartH);
        const fgY = (baseLineY - fgH).toFixed(1);
        parts.push(
          `<rect class="tl-fg" x="${x}" y="${fgY}" width="${barW.toFixed(1)}" height="${fgH.toFixed(1)}" rx="1.5" fill="var(--bar-active)" data-b="${b}" data-bstart="${binStart}" data-bend="${binEnd}" data-all="${allCounts[b]}" data-match="${matchCounts[b]}"><title>${tip}</title></rect>`
        );
      }
    }

    // Dedicated saffron cross-chart hover-brushing layer (updated at 60fps on facet hover)
    parts.push('<g id="timeline-hover-layer" pointer-events="none"></g>');
    parts.push(
      `<line id="timeline-milestone-guide" x1="0" y1="2" x2="0" y2="${baseLineY}" stroke="var(--saff-d)" stroke-width="1" stroke-dasharray="2.5 2.5" visibility="hidden" pointer-events="none" />`
    );

    parts.push(
      `<rect id="timeline-brush-rect" x="0" y="1" width="0" height="${chartH + 1}" fill="var(--brush-fill)" stroke="var(--brush-stroke)" stroke-width="1.2" rx="2" visibility="hidden" pointer-events="none" />`
    );

    elTimelineSvg.classList.remove('is-brushed');
    elTimelineSvg.innerHTML = parts.join('');
    elTimelineReadout.classList.remove('is-brushing');
    elTimelineReadout.textContent = formatTimelineReadout();
    elBtnTimelineReset.classList.toggle('is-visible', f.yearMin !== null || f.yearMax !== null);

    // Render crisp, distortion-free CSS diamond milestones in overview mode
    if (elTimelineMilestones) {
      if (!cfg.zoomed) {
        elTimelineMilestones.innerHTML = TIMELINE_MILESTONES.map((ms) => {
          const frac = (ms.year - cfg.min) / (upperBound - cfg.min + 1);
          const pct = Math.max(1.2, Math.min(98.8, frac * 100));
          return `<button type="button" class="tl-milestone" style="left:${pct.toFixed(2)}%" data-milestone-year="${ms.year}" data-milestone-label="${escapeHtml(ms.label)}" data-milestone-x="${(frac * svgW).toFixed(1)}" title="${escapeHtml(ms.label)} (click to zoom)" aria-label="${escapeHtml(ms.label)}"></button>`;
        }).join('');
      } else {
        elTimelineMilestones.innerHTML = '';
      }
    }

    // Dynamic axis ticks: show every year beneath zoomed narrow bars, or bin-accurate ticks
    if (cfg.zoomed && cfg.bins <= 14) {
      elTimelineAxis.classList.remove('is-positioned');
      elTimelineAxis.classList.add('is-zoomed-grid');
      elTimelineAxis.style.gridTemplateColumns = `repeat(${cfg.bins}, 1fr)`;
      const ticks = [];
      for (let b = 0; b < cfg.bins; b++) {
        const yr = cfg.min + b;
        const active =
          (f.yearMin === null || yr >= f.yearMin) && (f.yearMax === null || yr <= f.yearMax);
        ticks.push(`<span class="${active ? 'axis-tick-active' : ''}">${yr}</span>`);
      }
      elTimelineAxis.innerHTML = ticks.join('');
    } else if (cfg.zoomed) {
      elTimelineAxis.classList.remove('is-zoomed-grid', 'is-positioned');
      elTimelineAxis.style.gridTemplateColumns = '';
      const count = 6;
      const ticks = [];
      for (let i = 0; i < count; i++) {
        const yr = Math.round(cfg.min + (i / (count - 1)) * (cfg.max - cfg.min));
        ticks.push(`<span>${yr}</span>`);
      }
      elTimelineAxis.innerHTML = ticks.join('');
    } else {
      elTimelineAxis.classList.remove('is-zoomed-grid');
      elTimelineAxis.classList.add('is-positioned');
      elTimelineAxis.style.gridTemplateColumns = '';
      const span = upperBound - cfg.min + 1;
      const overviewYears = [1770, 1820, 1870, 1920, 1970, 2025];
      elTimelineAxis.innerHTML = overviewYears
        .map((yr, idx) => {
          if (idx === 0) return `<span class="tl-tick is-first">${yr}</span>`;
          if (idx === overviewYears.length - 1) return `<span class="tl-tick is-last">${yr}</span>`;
          const pct = (((yr - cfg.min) / span) * 100).toFixed(2);
          return `<span class="tl-tick" style="left:${pct}%">${yr}</span>`;
        })
        .join('');
    }
  }

  /**
   * Cross-chart hover brushing: overlays a saffron distribution on the
   * Publication Timeline for whichever slice/tile/author is currently hovered.
   */
  function brushTimelineWithSubset(label, subsetItems) {
    const meta = state.timelineRenderMeta;
    const layer = document.getElementById('timeline-hover-layer');
    if (!meta || !layer || !subsetItems || subsetItems.length === 0) {
      clearTimelineBrushOverlay();
      return;
    }

    const { cfg, upperBound, maxAll, chartH, baseLineY, slotW, gap, barW } = meta;
    const counts = new Array(cfg.bins).fill(0);
    let minY = null;
    let maxY = null;

    for (let i = 0; i < subsetItems.length; i++) {
      const y = subsetItems[i].year;
      if (y === null) continue;
      if (minY === null || y < minY) minY = y;
      if (maxY === null || y > maxY) maxY = y;
      if (y >= cfg.min && y <= upperBound) {
        const b = Math.min(cfg.bins - 1, Math.floor((y - cfg.min) / cfg.step));
        counts[b]++;
      }
    }

    const rects = [];
    for (let b = 0; b < cfg.bins; b++) {
      if (counts[b] <= 0) continue;
      const x = (b * slotW + gap / 2).toFixed(1);
      const scale = cfg.zoomed
        ? counts[b] / maxAll
        : Math.sqrt(counts[b]) / Math.sqrt(maxAll);
      const h = Math.max(4, scale * chartH);
      const y = (baseLineY - h).toFixed(1);
      rects.push(
        `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="var(--saff)" />`
      );
    }

    layer.innerHTML = rects.join('');
    elTimelineSvg.classList.add('is-brushed');

    const spanStr =
      minY !== null && maxY !== null
        ? minY === maxY
          ? String(minY)
          : `${minY} to ${maxY}`
        : '';
    const shortLbl = label.length > 22 ? label.slice(0, 21) + '…' : label;
    elTimelineReadout.textContent = spanStr
      ? `${shortLbl} · ${spanStr}`
      : `${shortLbl} · ${subsetItems.length.toLocaleString()}`;
    elTimelineReadout.classList.add('is-brushing');
  }

  function clearTimelineBrushOverlay() {
    const layer = document.getElementById('timeline-hover-layer');
    if (layer) layer.innerHTML = '';
    elTimelineSvg.classList.remove('is-brushed');
    if (!timelineBrush) {
      elTimelineReadout.classList.remove('is-brushing');
      elTimelineReadout.textContent = formatTimelineReadout();
    }
  }

  /**
   * Builds SVG path for a donut ring segment from angle a0 to a1 (radians).
   */
  function donutArcPath(cx, cy, rOut, rIn, a0, a1) {
    const sweep = a1 - a0;
    if (sweep >= Math.PI * 2 - 0.002) {
      return (
        `M ${cx} ${cy - rOut} ` +
        `A ${rOut} ${rOut} 0 1 1 ${cx} ${cy + rOut} ` +
        `A ${rOut} ${rOut} 0 1 1 ${cx} ${cy - rOut} Z ` +
        `M ${cx} ${cy - rIn} ` +
        `A ${rIn} ${rIn} 0 1 0 ${cx} ${cy + rIn} ` +
        `A ${rIn} ${rIn} 0 1 0 ${cx} ${cy - rIn} Z`
      );
    }
    const x0 = cx + rOut * Math.cos(a0);
    const y0 = cy + rOut * Math.sin(a0);
    const x1 = cx + rOut * Math.cos(a1);
    const y1 = cy + rOut * Math.sin(a1);
    const x2 = cx + rIn * Math.cos(a1);
    const y2 = cy + rIn * Math.sin(a1);
    const x3 = cx + rIn * Math.cos(a0);
    const y3 = cy + rIn * Math.sin(a0);
    const large = sweep > Math.PI ? 1 : 0;
    return (
      `M ${x0.toFixed(2)} ${y0.toFixed(2)} ` +
      `A ${rOut} ${rOut} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} ` +
      `L ${x2.toFixed(2)} ${y2.toFixed(2)} ` +
      `A ${rIn} ${rIn} 0 ${large} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`
    );
  }

  /**
   * Interactive Pop-Out SVG Donut Widget + Linked Scrollable 3-State Legend
   * (used for Languages and Title Scripts).
   */
  function renderFacetDonutChart(container, spec, setSlotHint) {
    const entries = spec.entries;
    if (!entries || entries.length === 0) {
      container.innerHTML = '<div class="chart-empty">No matching items</div>';
      return;
    }

    const total = Math.max(1, spec.total || entries.reduce((s, e) => s + e.value, 0));
    const hasAnySelected = entries.some((e) => e.state === 'selected');
    const entryByKey = new Map(entries.map((e) => [e.key, e]));

    // Build up to 5 dedicated arcs (+ promote any selected/excluded tail items)
    // and group tiny remainder into a subtle "Other" ring wedge.
    const primarySlices = [];
    const otherEntries = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (i < 5 || e.state !== 'neutral' || entries.length <= 6) {
        primarySlices.push(e);
      } else {
        otherEntries.push(e);
      }
    }

    const ringSlices = primarySlices.map((e) => ({
      key: e.key,
      label: e.label,
      value: e.value,
      items: e.items,
      color: e.color,
      state: e.state,
      isOther: false,
    }));
    if (otherEntries.length > 0) {
      ringSlices.push({
        key: '__other__',
        label: `Other (${otherEntries.length})`,
        value: otherEntries.reduce((s, e) => s + e.value, 0),
        items: otherEntries.flatMap((e) => e.items),
        color: 'var(--mute)',
        state: 'neutral',
        isOther: true,
        childKeys: otherEntries.map((e) => e.key),
      });
    }

    // Normalize slice angles against the sum of slice values (not unique item count)
    // so multi-language records never push the ring past 360 degrees, while true
    // percentages of unique items remain displayed in the center callout & legend.
    const sliceTotal = Math.max(1, ringSlices.reduce((s, x) => s + x.value, 0));
    const MIN_DEG = ringSlices.length > 1 ? 6.5 : 360;
    const rawDegs = ringSlices.map((s) => (s.value / sliceTotal) * 360);
    let deficit = 0;
    const degs = rawDegs.map((d) => {
      if (d < MIN_DEG) {
        deficit += MIN_DEG - d;
        return MIN_DEG;
      }
      return d;
    });
    if (deficit > 0) {
      const donorSum = degs.reduce((sum, d) => sum + (d > 26 ? d - 26 : 0), 0);
      if (donorSum > 0) {
        for (let i = 0; i < degs.length; i++) {
          if (degs[i] > 26) {
            degs[i] -= deficit * ((degs[i] - 26) / donorSum);
          }
        }
      }
    }
    const degSum = degs.reduce((sum, d) => sum + d, 0);
    if (degSum > 0 && Math.abs(degSum - 360) > 0.01) {
      const k = 360 / degSum;
      for (let i = 0; i < degs.length; i++) degs[i] *= k;
    }

    const cx = 56;
    const cy = 56;
    const rOut = 48;
    const rIn = 34;
    let angle = -Math.PI / 2;
    const slicePaths = [];

    for (let i = 0; i < ringSlices.length; i++) {
      const s = ringSlices[i];
      const rad = (degs[i] * Math.PI) / 180;
      const a0 = angle;
      const a1 = angle + rad;
      angle = a1;
      const mid = (a0 + a1) / 2;
      const dx = (Math.cos(mid) * 4.5).toFixed(2);
      const dy = (Math.sin(mid) * 4.5).toFixed(2);
      const cls = [
        'donut-slice',
        s.state === 'selected' ? 'is-selected' : '',
        s.state === 'excluded' ? 'is-excluded' : '',
        hasAnySelected && s.state === 'neutral' ? 'is-dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const transform = s.state === 'selected' ? `transform="translate(${dx} ${dy})"` : '';
      const pct = formatPct(s.value, total);
      const pathD = donutArcPath(cx, cy, rOut, rIn, a0, a1);
      slicePaths.push(
        `<path class="${cls}" d="${pathD}" fill="${s.color}" data-key="${escapeHtml(s.key)}" data-dx="${dx}" data-dy="${dy}" ${transform}><title>${escapeHtml(s.label)}: ${s.value.toLocaleString()} (${pct})</title></path>`
      );
    }

    const defaultCenterVal = entries.length.toLocaleString();
    const defaultCenterSub = spec.unitLabel || 'groups';

    const legendHtml = entries
      .map((e) => {
        const cls = [
          'donut-leg-row',
          e.state === 'selected' ? 'is-selected' : '',
          e.state === 'excluded' ? 'is-excluded' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const pct = formatPct(e.value, total);
        const cue = formatFacetActionCue(e.state, spec.isThreeState !== false);
        return `
          <button type="button" class="${cls}" data-key="${escapeHtml(e.key)}" title="${escapeHtml(e.label)}: ${e.value.toLocaleString()} (${pct}) · ${cue}">
            <span class="donut-dot" style="background:${e.color}"></span>
            <span class="donut-leg-label">${formatScriptHtml(e.label)}</span>
            <span class="donut-leg-val">${e.value.toLocaleString()}</span>
          </button>
        `;
      })
      .join('');

    const prevLegendScroll = readPreservedFacetScroll(container, '.donut-legend', spec.facetKey);
    container.dataset.lastFacetKey = spec.facetKey || '';
    container.innerHTML = `
      <div class="donut-layout">
        <div class="donut-svg-wrap">
          <svg class="donut-svg" viewBox="0 0 112 112" role="img" aria-label="${escapeHtml(spec.title)} distribution">
            ${slicePaths.join('')}
            <g class="donut-center" pointer-events="none">
              <text class="donut-center-val" x="56" y="54" text-anchor="middle">${escapeHtml(defaultCenterVal)}</text>
              <text class="donut-center-sub" x="56" y="67" text-anchor="middle">${escapeHtml(defaultCenterSub)}</text>
            </g>
          </svg>
        </div>
        <div class="donut-legend">${legendHtml}</div>
      </div>
    `;
    const newLegend = container.querySelector('.donut-legend');
    if (newLegend && prevLegendScroll > 0) newLegend.scrollTop = prevLegendScroll;
    bindScrollOverflowFade(newLegend, spec.facetKey);

    const centerValEl = container.querySelector('.donut-center-val');
    const centerSubEl = container.querySelector('.donut-center-sub');
    const sliceMap = new Map();
    container.querySelectorAll('.donut-slice').forEach((el) => sliceMap.set(el.dataset.key, el));
    const legMap = new Map();
    container.querySelectorAll('.donut-leg-row').forEach((el) => legMap.set(el.dataset.key, el));

    const highlightKey = (key) => {
      const isOther = key === '__other__';
      const entry = isOther ? ringSlices.find((s) => s.isOther) : entryByKey.get(key);
      if (!entry) return;

      const sliceEl = sliceMap.get(key) || sliceMap.get('__other__');
      if (sliceEl) {
        sliceEl.classList.add('is-hovered');
        sliceEl.setAttribute('transform', `translate(${sliceEl.dataset.dx} ${sliceEl.dataset.dy})`);
      }
      const legEl = legMap.get(key);
      if (legEl) legEl.classList.add('is-hovered');

      const pct = formatPct(entry.value, total);
      centerValEl.textContent = pct;
      centerSubEl.textContent = entry.value.toLocaleString();
      setSlotHint(`${entry.label} · ${pct}`, true);
      brushTimelineWithSubset(entry.label, entry.items);
    };

    const clearHighlight = () => {
      sliceMap.forEach((el) => {
        el.classList.remove('is-hovered');
        if (el.classList.contains('is-selected')) {
          el.setAttribute('transform', `translate(${el.dataset.dx} ${el.dataset.dy})`);
        } else {
          el.removeAttribute('transform');
        }
      });
      legMap.forEach((el) => el.classList.remove('is-hovered'));
      centerValEl.textContent = defaultCenterVal;
      centerSubEl.textContent = defaultCenterSub;
      setSlotHint(null, false);
      clearTimelineBrushOverlay();
    };

    sliceMap.forEach((el, key) => {
      el.addEventListener('pointerenter', () => highlightKey(key));
      el.addEventListener('pointerleave', clearHighlight);
      el.addEventListener('click', () => {
        clearTimelineBrushOverlay();
        if (key === '__other__') {
          const other = ringSlices.find((s) => s.isOther);
          if (other && other.childKeys && other.childKeys.length) {
            spec.onClick(other.childKeys[0]);
          }
          return;
        }
        spec.onClick(key);
      });
    });

    legMap.forEach((el, key) => {
      el.addEventListener('pointerenter', () => highlightKey(key));
      el.addEventListener('pointerleave', clearHighlight);
      el.addEventListener('click', () => {
        clearTimelineBrushOverlay();
        spec.onClick(key);
      });
    });
  }

  /**
   * Interactive Proportional Mosaic Ribbon + 2-Column 3-State Tiles
   * (used for Media Types, Sources, and Scripts).
   */
  function renderFacetMosaicChart(container, spec, setSlotHint) {
    const entries = spec.entries;
    if (!entries || entries.length === 0) {
      container.innerHTML = '<div class="chart-empty">No matching items</div>';
      return;
    }

    const total = Math.max(1, spec.total || entries.reduce((s, e) => s + e.value, 0));
    const maxVal = Math.max(1, ...entries.map((e) => e.value));
    const hasAnySelected = entries.some((e) => e.state === 'selected');
    const entryByKey = new Map(entries.map((e) => [e.key, e]));

    const ribbonEntries = entries.filter(
      (e) => e.state !== 'neutral' || e.value / total >= 0.012
    );
    const ribbonHtml = (ribbonEntries.length ? ribbonEntries : entries)
      .map((e) => {
        const cls = [
          'mosaic-seg',
          e.state === 'selected' ? 'is-selected' : '',
          e.state === 'excluded' ? 'is-excluded' : '',
          hasAnySelected && e.state === 'neutral' ? 'is-dimmed' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const pct = formatPct(e.value, total);
        const cue = formatFacetActionCue(e.state, spec.isThreeState !== false);
        return `<button type="button" class="${cls}" style="flex:${Math.max(e.value, total * 0.025)} 1 0%;background:${e.color}" data-key="${escapeHtml(e.key)}" title="${escapeHtml(e.label)}: ${e.value.toLocaleString()} (${pct}) · ${cue}"></button>`;
      })
      .join('');

    const tilesHtml = entries
      .map((e) => {
        const cls = [
          'mosaic-tile',
          e.state === 'selected' ? 'is-selected' : '',
          e.state === 'excluded' ? 'is-excluded' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const pct = formatPct(e.value, total);
        const cue = formatFacetActionCue(e.state, spec.isThreeState !== false);
        return `
          <button type="button" class="${cls}" data-key="${escapeHtml(e.key)}" title="${escapeHtml(e.label)}: ${e.value.toLocaleString()} (${pct}) · ${cue}">
            <span class="mosaic-tile-dot" style="background:${e.color}"></span>
            <span class="mosaic-tile-label">${formatScriptHtml(e.label)}</span>
            <span class="mosaic-tile-val">${e.value.toLocaleString()}</span>
          </button>
        `;
      })
      .join('');

    const prevGridScroll = readPreservedFacetScroll(container, '.mosaic-grid', spec.facetKey);
    const denseCls = entries.length > 10 ? ' is-dense' : '';
    container.dataset.lastFacetKey = spec.facetKey || '';
    container.innerHTML = `
      <div class="mosaic-wrap${denseCls}">
        <div class="mosaic-ribbon" role="group" aria-label="${escapeHtml(spec.title)} proportions">${ribbonHtml}</div>
        <div class="mosaic-grid">${tilesHtml}</div>
      </div>
    `;
    const newGrid = container.querySelector('.mosaic-grid');
    if (newGrid && prevGridScroll > 0) newGrid.scrollTop = prevGridScroll;
    bindScrollOverflowFade(newGrid, spec.facetKey);

    const segMap = new Map();
    container.querySelectorAll('.mosaic-seg').forEach((el) => segMap.set(el.dataset.key, el));
    const tileMap = new Map();
    container.querySelectorAll('.mosaic-tile').forEach((el) => tileMap.set(el.dataset.key, el));

    const highlightKey = (key) => {
      const e = entryByKey.get(key);
      if (!e) return;
      const seg = segMap.get(key);
      const tile = tileMap.get(key);
      if (seg) seg.classList.add('is-hovered');
      if (tile) tile.classList.add('is-hovered');
      const pct = formatPct(e.value, total);
      setSlotHint(`${e.label} · ${pct}`, true);
      brushTimelineWithSubset(e.label, e.items);
    };

    const clearHighlight = () => {
      segMap.forEach((el) => el.classList.remove('is-hovered'));
      tileMap.forEach((el) => el.classList.remove('is-hovered'));
      setSlotHint(null, false);
      clearTimelineBrushOverlay();
    };

    const bindItem = (el, key) => {
      el.addEventListener('pointerenter', () => highlightKey(key));
      el.addEventListener('pointerleave', clearHighlight);
      el.addEventListener('click', () => {
        clearTimelineBrushOverlay();
        spec.onClick(key);
      });
    };

    segMap.forEach((el, k) => bindItem(el, k));
    tileMap.forEach((el, k) => bindItem(el, k));
  }

  /**
   * Scrollable Interactive Horizontal Bars (with optional career/series span
   * and full Publication Timeline hover brushing + 3-state styling).
   */
  function renderFacetBarChart(container, spec, setSlotHint) {
    const entries = spec.entries;
    if (!entries || entries.length === 0) {
      container.innerHTML = '<div class="chart-empty">No matching items</div>';
      return;
    }

    const maxVal = Math.max(1, ...entries.map((e) => e.value));
    const hasSpans = spec.widget === 'author' && entries.some((e) => e.span);
    const entryByKey = new Map(entries.map((e) => [e.key, e]));

    const distinctGroups = new Set(entries.map((e) => e.groupLabel).filter(Boolean));
    const showGroupLabels = distinctGroups.size >= 2;
    let lastGroup = '';

    const rowsHtml = entries
      .map((e) => {
        let groupHeader = '';
        if (showGroupLabels && e.groupLabel && e.groupLabel !== lastGroup) {
          lastGroup = e.groupLabel;
          groupHeader = `<div class="hbar-group-label" role="presentation">${escapeHtml(e.groupLabel)}</div>`;
        }
        const pct = Math.max(3, Math.round((e.value / maxVal) * 100));
        const cls = [
          'hbar-row',
          hasSpans ? 'has-span' : '',
          e.state === 'selected' ? 'is-selected' : '',
          e.state === 'excluded' ? 'is-excluded' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const spanCol = hasSpans
          ? `<span class="hbar-span">${escapeHtml(e.span || '')}</span>`
          : '';
        const cue = formatFacetActionCue(e.state, Boolean(spec.isThreeState));
        const descNote = e.desc ? ` · ${e.desc}` : '';
        return `${groupHeader}
          <button type="button" class="${cls}" data-key="${escapeHtml(e.key)}" title="${escapeHtml(e.label)}${escapeHtml(descNote)} (${e.value.toLocaleString()} items${e.span ? ', ' + e.span : ''}) · ${cue}">
            <span class="hbar-label">${formatScriptHtml(e.label)}</span>
            <span class="hbar-track"><span class="hbar-fill" style="width:${pct}%;background:${e.color}"></span></span>
            ${spanCol}
            <span class="hbar-val">${e.value.toLocaleString()}</span>
          </button>
        `;
      })
      .join('');

    const prevScroll = readPreservedFacetScroll(container, '.bar-chart-wrap', spec.facetKey);
    const compactCls =
      spec.facetKey === 'ocr' && entries.length <= 6
        ? ' bar-chart-compact'
        : spec.facetKey === 'ocrSource'
          ? ' bar-chart-dense'
          : '';
    container.dataset.lastFacetKey = spec.facetKey || '';
    container.innerHTML = `<div class="bar-chart-wrap${compactCls}">${rowsHtml}</div>`;
    const newWrap = container.querySelector('.bar-chart-wrap');
    if (newWrap && prevScroll > 0) newWrap.scrollTop = prevScroll;
    bindScrollOverflowFade(newWrap, spec.facetKey);

    container.querySelectorAll('.hbar-row').forEach((btn) => {
      const key = btn.dataset.key;
      const entry = entryByKey.get(key);
      btn.addEventListener('pointerenter', () => {
        if (!entry) return;
        if (entry.span) setSlotHint(entry.span, true);
        if (entry.items) brushTimelineWithSubset(entry.label, entry.items);
      });
      btn.addEventListener('pointerleave', () => {
        setSlotHint(null, false);
        clearTimelineBrushOverlay();
      });
      btn.addEventListener('click', () => {
        clearTimelineBrushOverlay();
        spec.onClick(key);
      });
    });
  }

  // -------------------------------------------------------------------------
  // Results Rendering (Coalesced Series + Run Strip + Clickable Authors + Highlights)
  // -------------------------------------------------------------------------

  function formatSeriesYearSpan(group) {
    if (group.minYear === null) return '<span class="cell-empty">—</span>';
    if (group.minYear === group.maxYear) return String(group.minYear);
    return `${group.minYear} to ${group.maxYear}`;
  }

  function formatGroupCountUnit(group) {
    const n = group.items.length;
    if (group.types.has('periodical') || group.types.has('newspaper')) {
      return `${n} issues`;
    }
    if (group.types.has('book')) {
      return `${n} volumes`;
    }
    return `${n} items`;
  }

  function formatGroupPrimaryType(group) {
    const types = [...group.types];
    if (types.length === 1) return P.MEDIA_TYPE_LABELS[types[0]] || types[0];
    if (types.includes('periodical')) return 'Periodicals';
    return P.MEDIA_TYPE_LABELS[types[0]] || types[0];
  }

  function formatGroupPrimaryLang(group) {
    const langs = [...group.langs].filter((l) => l !== 'und');
    if (langs.length === 0) return 'Unspecified';
    if (langs.length === 1) return P.LANGUAGE_LABELS[langs[0]] || langs[0];
    return `${P.LANGUAGE_LABELS[langs[0]] || langs[0]} +${langs.length - 1}`;
  }

  function renderTableHeader(cols) {
    const f = state.filter;
    elThead.innerHTML =
      '<tr>' +
      cols
        .map((col) => {
          if (!col.sortable) {
            return `<th class="${col.cls}">${escapeHtml(col.label)}</th>`;
          }
          const isSorted = f.sortBy === col.key;
          const arrow = isSorted ? (f.sortOrder === 'asc' ? '↑' : '↓') : '↕';
          const ariaSort = isSorted
            ? f.sortOrder === 'asc'
              ? 'ascending'
              : 'descending'
            : 'none';
          return `<th class="${col.cls} sortable${isSorted ? ' is-sorted' : ''}" data-sort="${col.key}" aria-sort="${ariaSort}" tabindex="0" title="Click or press Enter to sort by ${escapeHtml(col.label)}">${escapeHtml(col.label)} <span class="sort-ind" aria-hidden="true">${arrow}</span></th>`;
        })
        .join('') +
      '</tr>';
  }

  function renderTitleExtArrow(itOrUrl) {
    const link =
      itOrUrl && typeof itOrUrl === 'object'
        ? Sources.getArchiveLink(itOrUrl)
        : { url: String(itOrUrl || ''), label: 'original archive' };
    return `<a class="title-ext-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="Open original on ${escapeHtml(link.label)}" aria-label="Open original on ${escapeHtml(link.label)}">↗</a>`;
  }

  function renderTocHitsHtml(itemId, hlTerms, maxShow = 3, isCard = false) {
    const hits = state.tocHitsByItem.get(String(itemId));
    if (!hits || !hits.length) return '';
    const shown = hits.slice(0, maxShow);
    const itemsHtml = shown
      .map((sec) => {
        const pageLbl = sec.printedPage ? `p. ${sec.printedPage}` : `leaf ${sec.leaf}`;
        const altLbl = ContentSearch && ContentSearch.formatTocAltPages ? ContentSearch.formatTocAltPages(sec) : '';
        const altHtml = altLbl ? `<span class="toc-hit-alt">(${escapeHtml(altLbl)})</span>` : '';
        const tipLbl = altLbl ? `${pageLbl}, ${altLbl}` : pageLbl;
        return `<button type="button" class="toc-hit-btn" data-open-toc-item="${escapeHtml(itemId)}" data-open-toc-leaf="${sec.leaf}" title="Open directly to ${escapeHtml(tipLbl)} · ${escapeHtml(sec.title)}"><span class="toc-hit-arrow" aria-hidden="true">↳</span><span class="toc-hit-page">${escapeHtml(pageLbl)}</span><span class="toc-hit-title">${formatHighlightedScriptHtml(sec.title, hlTerms)}${altHtml}</span></button>`;
      })
      .join('');
    const extraHtml =
      hits.length > maxShow
        ? `<span class="toc-hit-more">+${hits.length - maxShow} more matching ${hits.length - maxShow === 1 ? 'section' : 'sections'}</span>`
        : '';
    return `<div class="${isCard ? 'card-toc-hits' : 'toc-hit-list'}">${itemsHtml}${extraHtml}</div>`;
  }

  function formatOcrSnippetHtml(rawSnippetHtml, item) {
    const raw = String(rawSnippetHtml || '').trim();
    if (!raw) return 'Open matching page';
    // Skip human-proofread Wikisource snippets; clean raw auto-OCR noise on IA/hOCR/Pagefind excerpts
    if (item && item.source === 'ws') return raw;
    return P.cleanGarbledOcrSnippet ? P.cleanGarbledOcrSnippet(raw) : raw;
  }

  function renderOcrHitsHtml(itemId, maxShow = 3, isCard = false) {
    const rec = state.ocrHitsByItem.get(String(itemId));
    if (!rec || !Array.isArray(rec.hits) || !rec.hits.length) return '';
    const item = ITEMS_BY_ID.get(String(itemId)) || null;
    const shown = rec.hits.slice(0, maxShow);
    const itemsHtml = shown
      .map((h) => {
        const pageLbl = `p. ${h.leaf}`;
        const qAttr = escapeHtml(rec.query || h.matchedVariant || '');
        const snipHtml = rec.isCharIndex
          ? String(h.snippetHtml || '')
          : formatOcrSnippetHtml(h.snippetHtml, item);
        return `<button type="button" class="toc-hit-btn ocr-hit-btn" data-open-toc-item="${escapeHtml(itemId)}" data-open-toc-leaf="${h.leaf}" data-open-toc-query="${qAttr}" title="Open directly to ${escapeHtml(pageLbl)}"><span class="toc-hit-arrow" aria-hidden="true">↳</span><span class="toc-hit-page">${escapeHtml(pageLbl)}</span><span class="ocr-hit-snippet">${snipHtml}</span></button>`;
      })
      .join('');
    const extraCount = Math.max(0, (rec.pageCountHits || rec.hits.length) - shown.length);
    const extraHtml =
      extraCount > 0
        ? `<span class="toc-hit-more">+${extraCount} more matching ${extraCount === 1 ? 'page' : 'pages'}</span>`
        : '';
    return `<div class="${isCard ? 'card-toc-hits' : 'toc-hit-list'}">${itemsHtml}${extraHtml}</div>`;
  }

  function isItemFullTextSearchable(it) {
    if (!it) return false;
    if (it.source === 'ws' || it.source === 'srite') return true;
    if (it.source === 'ia') return !(P.isOcrSuppressedForItem && P.isOcrSuppressedForItem(it));
    if (it.source === 'gpura' && it.slug && ocrIndexReady && lookupOcrCorpusItem(it.slug)) {
      return true;
    }
    if (Array.isArray(it.copies) && it.copies.some((c) => c && c !== it && isItemFullTextSearchable(c))) {
      return true;
    }
    return false;
  }

  function abortInsideSearch(slotKey) {
    const prev = state.insideSearchAborts.get(slotKey);
    if (prev) {
      try {
        prev.abort();
      } catch (_) {}
      state.insideSearchAborts.delete(slotKey);
    }
  }

  function renderInsideBookMatchCardHtml(bookRes, searchQuery) {
    const it = bookRes.item;
    const yrStr = it.year ? `${it.year} · ` : '';
    const hitBadge = `${bookRes.totalHits} ${bookRes.totalHits === 1 ? 'hit' : 'hits'} (${bookRes.pageCountHits} ${bookRes.pageCountHits === 1 ? 'page' : 'pages'})`;
    const hitsHtml = bookRes.hits
      .map(
        (h) => `
          <button type="button" class="inside-hit-btn" data-open-toc-item="${escapeHtml(it.id)}" data-open-toc-leaf="${h.leaf}" data-open-toc-query="${escapeHtml(searchQuery || h.matchedVariant || '')}" title="Open directly to page ${h.leaf}">
            <span class="inside-hit-page">p. ${h.leaf}</span>
            <span class="inside-hit-snippet">${formatOcrSnippetHtml(h.snippetHtml, it)}</span>
          </button>
        `
      )
      .join('');
    return `
      <div class="inside-book-card">
        <div class="inside-book-head">
          <span class="inside-book-title">${escapeHtml(yrStr)}${formatScriptHtml(it.displayTitle)}</span>
          <span class="inside-book-meta">${escapeHtml(hitBadge)}</span>
        </div>
        <div class="inside-hit-list">${hitsHtml}</div>
      </div>
    `;
  }

  function resolvePagefindItem(metaId, metaSlug) {
    const idStr = String(metaId || '').trim();
    if (idStr && ITEMS_BY_ID.has(idStr)) return ITEMS_BY_ID.get(idStr);
    const slugStr = String(metaSlug || '').trim();
    if (slugStr && ITEMS_BY_SLUG.has(slugStr)) return ITEMS_BY_SLUG.get(slugStr);
    if (slugStr && ITEMS_BY_ID.has(`ia:${slugStr}`)) return ITEMS_BY_ID.get(`ia:${slugStr}`);
    if (idStr.startsWith('gpura:') && ITEMS_BY_SLUG.has(idStr.slice(6))) {
      return ITEMS_BY_SLUG.get(idStr.slice(6));
    }
    return null;
  }

  let catalogPfTimer = null;
  let catalogPfInFlightQuery = '';
  let OCR_CHARS_INDEX = null;
  let ocrCharsPromise = null;
  let ocrCharsFailed = false;

  function loadOcrCharsIndex() {
    if (OCR_CHARS_INDEX) return Promise.resolve(OCR_CHARS_INDEX);
    if (ocrCharsFailed) return Promise.resolve(null);
    if (ocrCharsPromise) return ocrCharsPromise;
    ocrCharsPromise = fetch('data/ocr_chars.json', { cache: 'no-cache' })
      .then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.json();
      })
      .then((data) => {
        if (!data || typeof data.patterns !== 'object') throw new Error('Invalid OCR char index');
        OCR_CHARS_INDEX = data;
        return data;
      })
      .catch(() => {
        ocrCharsFailed = true;
        return null;
      });
    return ocrCharsPromise;
  }

  function formatQueryForDisplay(q) {
    const s = String(q || '');
    if (!P.formatKeywordChipLabel) return s;
    const seqMatch = /(?:^|(?<=\s))(seq:[\s\S]*)$/i.exec(s);
    if (seqMatch && (s.slice(0, seqMatch.index).split('"').length - 1) % 2 === 0) {
      const head = s.slice(0, seqMatch.index).replace(/[^\s]+/g, (tok) => P.formatKeywordChipLabel(tok));
      return head + P.formatKeywordChipLabel(seqMatch[1].trim());
    }
    return s.replace(/[^\s]+/g, (tok) => P.formatKeywordChipLabel(tok));
  }

  function charSpecFindQuery(entry) {
    if (!entry || !entry.spec) return '';
    const { spec, raw } = entry;
    if (spec.key === 'zwnj') return 'U+200C';
    if (spec.key === 'zwj') return 'U+200D';
    if (spec.key === 'legacyChillu') {
      const trimmed = String(raw || '').trim();
      return /^[\u0d23\u0d28\u0d30\u0d32\u0d33\u0d15]\u0d4d\u200d$/.test(trimmed)
        ? trimmed
        : 'legacy-chillu';
    }
    return spec.needle;
  }

  function buildCharIndexHitsMap(charSpecs) {
    const out = new Map();
    if (!OCR_CHARS_INDEX || !OCR_CHARS_INDEX.patterns || !charSpecs.length) return out;
    const primary = charSpecs[0];
    const firstMap = OCR_CHARS_INDEX.patterns[primary.spec.key];
    if (!firstMap || typeof firstMap !== 'object') return out;
    const findQuery = charSpecFindQuery(primary);
    const shortLabels = charSpecs.map((e) => e.spec.shortTag).filter((v, i, a) => a.indexOf(v) === i).join(' + ');

    const bids = Object.keys(firstMap);
    for (let i = 0; i < bids.length; i++) {
      const bid = bids[i];
      const item = resolvePagefindItem(bid, '');
      if (!item || (P.isOcrSuppressedForItem && P.isOcrSuppressedForItem(item))) continue;
      let totalHits = 0;
      let sharedPages = null;
      const unionPages = new Set();
      let allPresent = true;
      for (let s = 0; s < charSpecs.length; s++) {
        const pMap = OCR_CHARS_INDEX.patterns[charSpecs[s].spec.key];
        const bucket = pMap && pMap[bid];
        if (!Array.isArray(bucket) || bucket.length < 2 || !(bucket[0] > 0)) {
          allPresent = false;
          break;
        }
        totalHits += bucket[0];
        const pSet = new Set(bucket.slice(1));
        pSet.forEach((p) => unionPages.add(p));
        if (sharedPages === null) {
          sharedPages = pSet;
        } else {
          const nextShared = new Set();
          sharedPages.forEach((p) => {
            if (pSet.has(p)) nextShared.add(p);
          });
          sharedPages = nextShared;
        }
      }
      if (!allPresent) continue;
      const pageList = Array.from(sharedPages && sharedPages.size > 0 ? sharedPages : unionPages)
        .filter((p) => p >= 1)
        .sort((a, b) => a - b);
      if (!pageList.length) continue;
      const summary = `${shortLabels} · ${totalHits.toLocaleString()} ${totalHits === 1 ? 'hit' : 'hits'} in book`;
      const hits = pageList.slice(0, 6).map((leaf, idx) => ({
        leaf,
        snippetHtml: escapeHtml(idx === 0 ? summary : shortLabels),
      }));
      out.set(String(item.id), {
        query: findQuery,
        totalHits,
        pageCountHits: pageList.length,
        isCharIndex: true,
        hits,
      });
    }
    return out;
  }

  function scheduleCatalogPagefindSearch(cacheKeyRaw, searchTextRaw) {
    const cacheKey = String(cacheKeyRaw || '').trim();
    const searchText = String(searchTextRaw !== undefined ? searchTextRaw : cacheKey).trim();
    if (
      cacheKey &&
      cacheKey === catalogPfInFlightQuery &&
      (catalogPfTimer || state.insideSearchAborts.has('catalog-pf'))
    ) {
      return;
    }
    if (catalogPfTimer) {
      clearTimeout(catalogPfTimer);
      catalogPfTimer = null;
    }
    abortInsideSearch('catalog-pf');
    catalogPfInFlightQuery = cacheKey;
    if (!cacheKey || !searchText || !PagefindSearch) return;

    catalogPfTimer = setTimeout(async () => {
      catalogPfTimer = null;
      if (buildOcrQueryKey(state.filter) !== cacheKey) {
        if (catalogPfInFlightQuery === cacheKey) catalogPfInFlightQuery = '';
        return;
      }

      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (ctrl) state.insideSearchAborts.set('catalog-pf', ctrl);

      try {
        const res = await PagefindSearch.search(searchText, {
          signal: ctrl ? ctrl.signal : undefined,
          resolveItem: resolvePagefindItem,
          maxBooks: 40,
          maxSnippetsPerBook: 4,
        });
        if (ctrl && ctrl.signal.aborted) return;
        if (buildOcrQueryKey(state.filter) !== cacheKey) return;

        const nextMap = new Map();
        if (res && res.available && Array.isArray(res.results)) {
          for (let i = 0; i < res.results.length; i++) {
            const br = res.results[i];
            if (!br || !br.item || !br.item.id) continue;
            nextMap.set(String(br.item.id), {
              query: searchText,
              totalHits: br.totalHits || br.hits.length,
              pageCountHits: br.pageCountHits || br.hits.length,
              hits: br.hits || [],
            });
          }
        }
        state.ocrHitsQuery = cacheKey;
        state.ocrHitsByItem = nextMap;
        state.ocrHitsPending = false;
        state.ocrHitsMeta =
          res && res.available
            ? {
                indexedBooks: res.indexedBooks,
                elapsedMs: res.elapsedMs,
                matchedVariants: res.matchedVariants || [],
              }
            : null;
        executeFilter(false, { preserveLimit: true, skipOcrTrigger: true });
      } catch (err) {
        if (!err || err.name !== 'AbortError') {
          state.ocrHitsPending = false;
          renderResults();
        }
      } finally {
        if (catalogPfInFlightQuery === cacheKey) catalogPfInFlightQuery = '';
        if (state.insideSearchAborts.get('catalog-pf') === ctrl) {
          state.insideSearchAborts.delete('catalog-pf');
        }
      }
    }, 140);
  }

  async function runLiveInsideSearch({ items, query, resultsEl, statusEl, stopBtn, slotKey, useGlobalIndex }) {
    if ((!ContentSearch && !PagefindSearch) || !resultsEl || !statusEl) return;
    const clean = String(query || '').trim();
    if (!clean) {
      statusEl.textContent = 'Enter a place, name, or phrase to search inside full text.';
      return;
    }
    abortInsideSearch(slotKey);
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) state.insideSearchAborts.set(slotKey, ctrl);
    if (stopBtn) stopBtn.classList.remove('is-hidden');

    resultsEl.innerHTML = '';
    resultsEl.classList.remove('is-hidden');

    // 1. Instant local Pagefind shard lookup (global or scoped to narrowed volumes)
    let pfManifest = null;
    if (PagefindSearch) {
      pfManifest = await PagefindSearch.loadManifest().catch(() => null);
      if (ctrl && ctrl.signal.aborted) return;
    }

    if (useGlobalIndex) {
      if (!pfManifest) {
        if (stopBtn) stopBtn.classList.add('is-hidden');
        resultsEl.classList.add('is-hidden');
        statusEl.textContent = 'Narrow results to 80 volumes or fewer to search live upstream OCR.';
        return;
      }
      const f = state.filter || {};
      const hasUserFilter = Boolean(
        state.query.trim() ||
        f.yearMin !== null ||
        f.yearMax !== null ||
        f.pagesMin !== null ||
        f.pagesMax !== null ||
        f.multilingual ||
        f.authorQuery ||
        f.script ||
        f.seriesKey ||
        f.seriesMode ||
        (f.types && f.types.length) ||
        (f.excludeTypes && f.excludeTypes.length) ||
        (f.languages && f.languages.length) ||
        (f.excludeLanguages && f.excludeLanguages.length) ||
        (f.sources && f.sources.length) ||
        (f.excludeSources && f.excludeSources.length) ||
        (f.ocr && f.ocr.length) ||
        (f.excludeOcr && f.excludeOcr.length) ||
        (f.ocrSources && f.ocrSources.length) ||
        (f.excludeOcrSources && f.excludeOcrSources.length) ||
        (f.quality && f.quality.length) ||
        (f.excludeQuality && f.excludeQuality.length) ||
        (f.pageBuckets && f.pageBuckets.length) ||
        (f.excludePageBuckets && f.excludePageBuckets.length) ||
        (f.collections && f.collections.length) ||
        (f.excludeCollections && f.excludeCollections.length) ||
        (f.excludeAuthors && f.excludeAuthors.length) ||
        (f.scripts && f.scripts.length) ||
        (f.excludeScripts && f.excludeScripts.length)
      );
      let restrictIds = null;
      if (hasUserFilter && Array.isArray(items) && items.length > 0) {
        restrictIds = new Set();
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (!it) continue;
          restrictIds.add(String(it.id));
          if (Array.isArray(it.copies)) {
            for (let c = 0; c < it.copies.length; c++) {
              if (it.copies[c] && it.copies[c].id) restrictIds.add(String(it.copies[c].id));
            }
          }
        }
      }
      statusEl.textContent = `Searching indexed OCR texts (${pfManifest.totalBooks} volumes)…`;
      try {
        const pfRes = await PagefindSearch.search(clean, {
          signal: ctrl ? ctrl.signal : undefined,
          restrictIds,
          resolveItem: resolvePagefindItem,
          maxBooks: 25,
          maxSnippetsPerBook: 4,
        });
        if (ctrl && ctrl.signal.aborted) return;
        if (!pfRes.results.length) {
          resultsEl.innerHTML = `<div class="inside-book-card"><span class="inside-hit-snippet">No indexed OCR hits found for “${escapeHtml(clean)}” across ${pfRes.indexedBooks} indexed volumes. Narrow to a series to run live archive search.</span></div>`;
          statusEl.textContent = `0 hits in ${pfRes.indexedBooks} indexed volumes (${pfRes.elapsedMs}ms)`;
        } else {
          const pagesHit = pfRes.results.reduce((acc, r) => acc + r.pageCountHits, 0);
          resultsEl.innerHTML = pfRes.results
            .map((bookRes) => renderInsideBookMatchCardHtml(bookRes, clean))
            .join('');
          statusEl.textContent = `Found ${pagesHit} matching ${pagesHit === 1 ? 'page' : 'pages'} across ${pfRes.results.length} of ${pfRes.indexedBooks} indexed volumes (${pfRes.elapsedMs}ms)`;
        }
      } catch (err) {
        if (!err || err.name !== 'AbortError') {
          statusEl.textContent = 'Full-text index search failed.';
        }
      } finally {
        if (state.insideSearchAborts.get(slotKey) === ctrl) state.insideSearchAborts.delete(slotKey);
        if (stopBtn) stopBtn.classList.add('is-hidden');
      }
      return;
    }

    // Ensure Gpura OCR index is loaded if any gpura.org items are in scope
    if (items.some((x) => x && x.source === 'gpura') && !ocrIndexReady) {
      statusEl.textContent = 'Checking OCR catalog…';
      await loadOcrCorpusIndex().catch(() => {});
      if (ctrl && ctrl.signal.aborted) return;
    }

    const searchable = items.filter(isItemFullTextSearchable);
    if (!searchable.length) {
      if (stopBtn) stopBtn.classList.add('is-hidden');
      resultsEl.classList.add('is-hidden');
      statusEl.textContent = 'None of these records have searchable OCR text yet.';
      return;
    }

    let renderedBooks = 0;
    let totalHitCount = 0;
    const renderedIds = new Set();

    // Hybrid acceleration: check static Pagefind shards first for any volumes in scope
    let liveQueue = searchable;
    if (pfManifest && pfManifest.allBookIds && pfManifest.allBookIds.size > 0) {
      const pfScopeIds = new Set();
      const notInShard = [];
      for (let i = 0; i < searchable.length; i++) {
        const it = searchable[i];
        const copyIds = [String(it.id)];
        if (Array.isArray(it.copies)) {
          for (let c = 0; c < it.copies.length; c++) {
            if (it.copies[c] && it.copies[c].id) copyIds.push(String(it.copies[c].id));
          }
        }
        const matchedCopyId = copyIds.find((cid) => pfManifest.allBookIds.has(cid));
        if (matchedCopyId) {
          copyIds.forEach((cid) => pfScopeIds.add(cid));
        } else {
          notInShard.push(it);
        }
      }
      if (pfScopeIds.size > 0) {
        statusEl.textContent = `Searching ${pfScopeIds.size} indexed ${pfScopeIds.size === 1 ? 'volume' : 'volumes'}…`;
        try {
          const pfRes = await PagefindSearch.search(clean, {
            signal: ctrl ? ctrl.signal : undefined,
            restrictIds: pfScopeIds,
            resolveItem: resolvePagefindItem,
            maxBooks: pfScopeIds.size,
            maxSnippetsPerBook: 4,
          });
          if (ctrl && ctrl.signal.aborted) return;
          for (let i = 0; i < pfRes.results.length; i++) {
            const br = pfRes.results[i];
            renderedBooks++;
            totalHitCount += br.totalHits;
            renderedIds.add(String(br.item.id));
            resultsEl.insertAdjacentHTML('beforeend', renderInsideBookMatchCardHtml(br, clean));
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
        liveQueue = notInShard;
      }
    }

    if (!liveQueue.length) {
      if (renderedBooks === 0) {
        resultsEl.innerHTML = `<div class="inside-book-card"><span class="inside-hit-snippet">No full-text OCR hits found for “${escapeHtml(clean)}” across ${searchable.length} searchable ${searchable.length === 1 ? 'volume' : 'volumes'}. Try an alternate spelling or shorter root word.</span></div>`;
        statusEl.textContent = `0 hits across ${searchable.length} indexed ${searchable.length === 1 ? 'volume' : 'volumes'}`;
      } else {
        statusEl.textContent = `Found ${totalHitCount} ${totalHitCount === 1 ? 'hit' : 'hits'} across ${renderedBooks} of ${searchable.length} indexed ${searchable.length === 1 ? 'volume' : 'volumes'}`;
      }
      if (state.insideSearchAborts.get(slotKey) === ctrl) state.insideSearchAborts.delete(slotKey);
      if (stopBtn) stopBtn.classList.add('is-hidden');
      return;
    }

    const variants = ContentSearch.expandQueryVariants(clean);
    const variantNote = variants.length > 1 ? ` (also checking "${variants[1]}")` : '';
    const indexedDone = searchable.length - liveQueue.length;
    statusEl.textContent = indexedDone
      ? `Checked ${indexedDone} indexed · searching ${liveQueue.length} live ${liveQueue.length === 1 ? 'volume' : 'volumes'}${variantNote}…`
      : `Searching inside ${liveQueue.length} ${liveQueue.length === 1 ? 'volume' : 'volumes'}${variantNote}…`;

    try {
      const summary = await ContentSearch.searchInsideItems(liveQueue, clean, {
        signal: ctrl ? ctrl.signal : undefined,
        concurrency: 5,
        maxSnippetsPerBook: 4,
        lookupGpuraOcr: lookupOcrCorpusItem,
        loadGpuraBookFullText: (corpusItem) => loadOcrBookFullText(corpusItem),
        searchGpuraOcrBook: (fullText, q) => P.searchOcrBookPages(fullText, q),
        onBookMatch: (bookRes) => {
          if (ctrl && ctrl.signal.aborted) return;
          if (renderedIds.has(String(bookRes.item.id))) return;
          renderedIds.add(String(bookRes.item.id));
          renderedBooks++;
          totalHitCount += bookRes.totalHits;
          resultsEl.insertAdjacentHTML('beforeend', renderInsideBookMatchCardHtml(bookRes, clean));
        },
        onProgress: ({ done, total }) => {
          if (ctrl && ctrl.signal.aborted) return;
          statusEl.textContent = `Searched ${indexedDone + done} / ${indexedDone + total} · ${totalHitCount} ${totalHitCount === 1 ? 'hit' : 'hits'} in ${renderedBooks} ${renderedBooks === 1 ? 'volume' : 'volumes'}`;
        },
      });
      if (ctrl && ctrl.signal.aborted) {
        statusEl.textContent = `Stopped · ${renderedBooks} matching ${renderedBooks === 1 ? 'volume' : 'volumes'} shown`;
      } else if (renderedBooks === 0) {
        resultsEl.innerHTML = `<div class="inside-book-card"><span class="inside-hit-snippet">No full-text OCR hits found for “${escapeHtml(clean)}” across ${searchable.length} searchable ${searchable.length === 1 ? 'volume' : 'volumes'}. Try an alternate spelling or shorter root word.</span></div>`;
        statusEl.textContent = `0 hits across ${searchable.length} ${searchable.length === 1 ? 'volume' : 'volumes'}`;
      } else {
        statusEl.textContent = `Found ${totalHitCount} ${totalHitCount === 1 ? 'hit' : 'hits'} across ${renderedBooks} of ${searchable.length} ${searchable.length === 1 ? 'volume' : 'volumes'}`;
      }
    } catch (err) {
      if (!err || err.name !== 'AbortError') {
        statusEl.textContent = 'Search interrupted (upstream archive rate limit or network error).';
      }
    } finally {
      if (state.insideSearchAborts.get(slotKey) === ctrl) {
        state.insideSearchAborts.delete(slotKey);
      }
      if (stopBtn) stopBtn.classList.add('is-hidden');
    }
  }

  function getEditionIdSet(itemId) {
    const ids = new Set();
    if (itemId === null || itemId === undefined || itemId === '') return ids;
    const strId = String(itemId);
    ids.add(strId);
    const it = getItemById(strId);
    if (it && Array.isArray(it.editionCopies)) {
      for (let i = 0; i < it.editionCopies.length; i++) {
        if (it.editionCopies[i] && it.editionCopies[i].id !== undefined) {
          ids.add(String(it.editionCopies[i].id));
        }
      }
    }
    return ids;
  }

  function getLastReturnedIdSet() {
    return state.lastReturnedItemId ? getEditionIdSet(state.lastReturnedItemId) : null;
  }

  function isLastReturnedItem(it, returnedIds) {
    const ids = returnedIds || getLastReturnedIdSet();
    return Boolean(ids && it && ids.has(String(it.id)));
  }

  function isLastReturnedGroup(group, returnedIds) {
    const ids = returnedIds || getLastReturnedIdSet();
    if (!ids || !group || !Array.isArray(group.items)) return false;
    for (let i = 0; i < group.items.length; i++) {
      if (ids.has(String(group.items[i].id))) return true;
    }
    return false;
  }

  function renderStandaloneRowHtml(it, cols, colFlags, hlTerms) {
    const yrHtml =
      it.year !== null
        ? `${it.year}${it.yearInferred ? '<span class="inferred-tag" title="Year inferred from title">*</span>' : ''}`
        : '<span class="cell-empty">—</span>';
    const authorsHtml = renderClickableAuthorsHtml(it.authors, hlTerms);
    const tocHitsHtml = renderTocHitsHtml(it.id, hlTerms, 3, false);
    const ocrHitsHtml = renderOcrHitsHtml(it.id, 3, false);
    const typeLabel = P.MEDIA_TYPE_LABELS[it.type] || it.type;
    const langLabel = P.LANGUAGE_LABELS[it.lang] || it.lang;

    const cells = cols
      .map((col) => {
        switch (col.key) {
          case 'year':
            return `<td class="col-year">${yrHtml}</td>`;
          case 'title':
            return `<td class="col-title"><div class="row-title"><span class="row-title-text" data-peek-id="${escapeHtml(it.id)}">${formatHighlightedScriptHtml(it.displayTitle, hlTerms)}</span>${renderTitleExtArrow(it)}</div>${
              !colFlags.hasAuthor && authorsHtml
                ? `<div class="row-authors">${authorsHtml}</div>`
                : ''
            }${tocHitsHtml}${ocrHitsHtml}</td>`;
          case 'author':
            return authorsHtml
              ? `<td class="col-author">${authorsHtml}</td>`
              : `<td class="col-author is-empty">—</td>`;
          case 'type':
            return `<td class="col-type"><span class="badge-type">${escapeHtml(typeLabel)}</span></td>`;
          case 'lang':
            return `<td class="col-lang"><span class="badge-lang">${escapeHtml(langLabel)}</span></td>`;
          case 'pages':
            return `<td class="col-pages">${
              it.pageCount !== null
                ? `${it.pageCount.toLocaleString()} pp`
                : '<span class="cell-empty">—</span>'
            }</td>`;
          case 'added':
            return `<td class="col-added">${
              it.added ? escapeHtml(it.added) : '<span class="cell-empty">—</span>'
            }</td>`;
          case 'count':
            return `<td class="col-count">1 item</td>`;
          case 'script':
            return `<td class="col-script"><span class="badge-lang">${escapeHtml(formatItemScriptLabel(it))}</span></td>`;
          default:
            return '';
        }
      })
      .join('');

    const returnedAttr = isLastReturnedItem(it)
      ? ' class="is-returned-row" aria-current="true"'
      : '';
    return `<tr${returnedAttr} data-item-id="${escapeHtml(it.id)}" tabindex="0">${cells}</tr>`;
  }

  /**
   * Renders a compact interactive Year-by-Year Archive Coverage Strip inside an
   * expanded multi-year periodical or series so researchers can spot digitized
   * runs vs. archival gaps and click any year cell to focus those issues.
   */
  function renderSeriesRunStripHtml(group, colsLen) {
    const byYear = new Map();
    for (let i = 0; i < group.items.length; i++) {
      const y = group.items[i].year;
      if (y === null) continue;
      byYear.set(y, (byYear.get(y) || 0) + 1);
    }
    const years = [...byYear.keys()].sort((a, b) => a - b);
    if (group.items.length < 4 || years.length < 2) return '';

    const minY = years[0];
    const maxY = years[years.length - 1];
    const span = maxY - minY + 1;
    const maxCnt = Math.max(1, ...byYear.values());
    const activeYr = state.seriesYearFilter.get(group.key) ?? null;

    const cells = [];
    if (span <= 34) {
      for (let y = minY; y <= maxY; y++) {
        const cnt = byYear.get(y) || 0;
        if (cnt > 0) {
          const lvl = cnt >= Math.max(4, maxCnt * 0.65) ? 'lvl-3' : cnt >= 2 ? 'lvl-2' : '';
          const act = activeYr === y ? ' is-active' : '';
          cells.push(
            `<button type="button" class="run-cell ${lvl}${act}" data-series-year-key="${escapeHtml(group.key)}" data-series-year="${y}" title="${y}: ${cnt} ${cnt === 1 ? 'record' : 'records'} (click to filter)">${y}</button>`
          );
        } else {
          cells.push(
            `<span class="run-cell-gap" title="${y}: not digitized in archive">${y}</span>`
          );
        }
      }
    } else {
      for (let i = 0; i < years.length; i++) {
        const y = years[i];
        if (i > 0 && y - years[i - 1] > 1) {
          const gapLen = y - years[i - 1] - 1;
          cells.push(
            `<span class="run-cell-ellipsis" title="${gapLen} gap ${gapLen === 1 ? 'year' : 'years'} (${years[i - 1] + 1} to ${y - 1})">···</span>`
          );
        }
        const cnt = byYear.get(y) || 0;
        const lvl = cnt >= Math.max(4, maxCnt * 0.65) ? 'lvl-3' : cnt >= 2 ? 'lvl-2' : '';
        const act = activeYr === y ? ' is-active' : '';
        cells.push(
          `<button type="button" class="run-cell ${lvl}${act}" data-series-year-key="${escapeHtml(group.key)}" data-series-year="${y}" title="${y}: ${cnt} ${cnt === 1 ? 'record' : 'records'} (click to filter)">${y}</button>`
        );
      }
    }

    const metaText =
      span <= 34
        ? `Archive run <strong>${minY} to ${maxY}</strong> · ${years.length} of ${span} years digitized`
        : `Archive run <strong>${minY} to ${maxY}</strong> · ${years.length} years digitized`;

    const clearBtn =
      activeYr !== null
        ? `<button type="button" class="run-clear-btn" data-series-year-key="${escapeHtml(group.key)}" data-series-year="all">Showing ${activeYr} · All years</button>`
        : '';

    return `
      <tr class="series-run-row">
        <td colspan="${colsLen}">
          <div class="run-strip-head">
            <span class="run-strip-meta">${metaText}</span>
            ${clearBtn}
          </div>
          <div class="run-strip-cells">${cells.join('')}</div>
        </td>
      </tr>
    `;
  }

  function renderSeriesRowsHtml(group, cols, colFlags, hlTerms) {
    const isExpanded = state.expandedSeries.has(group.key);
    const authorsArr = [...group.authors].slice(0, 3);
    const authorsHtml = renderClickableAuthorsHtml(authorsArr, hlTerms);
    const countText = formatGroupCountUnit(group);
    const typeLabel = formatGroupPrimaryType(group);
    const langLabel = formatGroupPrimaryLang(group);
    const leadItem = group.items.find((x) => x.thumbMedium) || group.items[0];
    let groupTocMatchCount = 0;
    let groupOcrMatchCount = 0;
    for (let i = 0; i < group.items.length; i++) {
      const gid = String(group.items[i].id);
      const h = state.tocHitsByItem.get(gid);
      if (h) groupTocMatchCount += h.length;
      const oh = state.ocrHitsByItem.get(gid);
      if (oh) groupOcrMatchCount += oh.pageCountHits || oh.hits.length;
    }
    const seriesTocPillHtml =
      (groupTocMatchCount > 0
        ? `<span class="series-toc-pill">${groupTocMatchCount} ${groupTocMatchCount === 1 ? 'section match' : 'section matches'}</span>`
        : '') +
      (groupOcrMatchCount > 0
        ? `<span class="series-toc-pill">${groupOcrMatchCount} ${groupOcrMatchCount === 1 ? 'text match' : 'text matches'}</span>`
        : '');

    const parentCells = cols
      .map((col) => {
        switch (col.key) {
          case 'year':
            return `<td class="col-year">${formatSeriesYearSpan(group)}</td>`;
          case 'title':
            return `<td class="col-title">
              <div class="series-title-line">
                <button type="button" class="series-toggle-btn" data-series-toggle="${escapeHtml(group.key)}" aria-expanded="${isExpanded}">
                  <span class="series-chevron" aria-hidden="true">▸</span>
                  <span class="series-title-text">
                    <span class="row-title"><span class="row-title-text" data-peek-id="${escapeHtml(leadItem.id)}">${formatHighlightedScriptHtml(group.title, hlTerms)}</span></span>
                    ${!colFlags.hasCount ? `<span class="series-count-pill">${escapeHtml(countText)}</span>` : ''}${seriesTocPillHtml}
                  </span>
                </button>
              </div>
              ${!colFlags.hasAuthor && authorsHtml ? `<div class="row-authors">${authorsHtml}</div>` : ''}
            </td>`;
          case 'author':
            return authorsHtml
              ? `<td class="col-author">${authorsHtml}</td>`
              : `<td class="col-author is-empty">—</td>`;
          case 'type':
            return `<td class="col-type"><span class="badge-type">${escapeHtml(typeLabel)}</span></td>`;
          case 'lang':
            return `<td class="col-lang"><span class="badge-lang">${escapeHtml(langLabel)}</span></td>`;
          case 'pages': {
            const pb = groupPageBounds(group);
            const pText =
              pb.minP === null
                ? '<span class="cell-empty">—</span>'
                : pb.minP === pb.maxP
                  ? `${pb.minP.toLocaleString()} pp`
                  : `${pb.minP.toLocaleString()} to ${pb.maxP.toLocaleString()} pp`;
            return `<td class="col-pages">${pText}</td>`;
          }
          case 'added': {
            const ga = groupAddedMax(group);
            return `<td class="col-added">${ga ? escapeHtml(ga) : '<span class="cell-empty">—</span>'}</td>`;
          }
          case 'count':
            return `<td class="col-count"><span class="series-count-pill">${escapeHtml(countText)}</span></td>`;
          case 'script':
            return `<td class="col-script"><span class="badge-lang">${escapeHtml(formatGroupPrimaryScript(group))}</span></td>`;
          default:
            return '';
        }
      })
      .join('');

    const returnedIds = getLastReturnedIdSet();
    const groupHasReturned = isLastReturnedGroup(group, returnedIds);
    let childrenHtml = '';
    let childHighlighted = false;

    if (isExpanded) {
      childrenHtml += renderSeriesRunStripHtml(group, cols.length);
      const activeYr = state.seriesYearFilter.get(group.key) ?? null;
      const filteredItems =
        activeYr !== null ? group.items.filter((x) => x.year === activeYr) : group.items;
      const showAll = state.expandedSeriesFull.has(group.key) || activeYr !== null;
      const children = showAll ? filteredItems : filteredItems.slice(0, SERIES_CHILD_PREVIEW);

      for (let i = 0; i < children.length; i++) {
        const it = children[i];
        const yrHtml = it.year !== null ? `${it.year}${it.yearInferred ? '*' : ''}` : '—';
        const subTitleRaw = it.seriesInfo.issueLabel || it.displayTitle;
        const subTitle = P.stripLeadingYearPrefix(subTitleRaw, it.year);
        const childAuthorsHtml = renderClickableAuthorsHtml(it.authors, hlTerms);
        const childTocHtml = renderTocHitsHtml(it.id, hlTerms, 3, false);
        const childOcrHtml = renderOcrHitsHtml(it.id, 3, false);
        const typeLbl = P.MEDIA_TYPE_LABELS[it.type] || it.type;
        const langLbl = P.LANGUAGE_LABELS[it.lang] || it.lang;

        const childCells = cols
          .map((col) => {
            switch (col.key) {
              case 'year':
                return `<td class="col-year">${yrHtml}</td>`;
              case 'title':
                return `<td class="col-title">
                  <div class="series-child-title"><span class="row-title-text" data-peek-id="${escapeHtml(it.id)}">${formatHighlightedScriptHtml(subTitle, hlTerms)}</span>${renderTitleExtArrow(it)}</div>
                  ${!colFlags.hasAuthor && childAuthorsHtml ? `<div class="row-authors">${childAuthorsHtml}</div>` : ''}${childTocHtml}${childOcrHtml}
                </td>`;
              case 'author':
                return childAuthorsHtml
                  ? `<td class="col-author">${childAuthorsHtml}</td>`
                  : `<td class="col-author is-empty">—</td>`;
              case 'type':
                return `<td class="col-type"><span class="badge-type">${escapeHtml(typeLbl)}</span></td>`;
              case 'lang':
                return `<td class="col-lang"><span class="badge-lang">${escapeHtml(langLbl)}</span></td>`;
              case 'pages':
                return `<td class="col-pages">${
                  it.pageCount !== null
                    ? `${it.pageCount.toLocaleString()} pp`
                    : '<span class="cell-empty">—</span>'
                }</td>`;
              case 'added':
                return `<td class="col-added">${
                  it.added ? escapeHtml(it.added) : '<span class="cell-empty">—</span>'
                }</td>`;
              case 'count':
                return `<td class="col-count"><span class="cell-empty">—</span></td>`;
              case 'script':
                return `<td class="col-script"><span class="badge-lang">${escapeHtml(formatItemScriptLabel(it))}</span></td>`;
              default:
                return '';
            }
          })
          .join('');

        const isChildRet = isLastReturnedItem(it, returnedIds);
        if (isChildRet) childHighlighted = true;
        childrenHtml += `<tr class="series-child-row${isChildRet ? ' is-returned-row' : ''}"${isChildRet ? ' aria-current="true"' : ''} data-item-id="${escapeHtml(it.id)}" tabindex="0">${childCells}</tr>`;
      }
      if (!showAll && filteredItems.length > SERIES_CHILD_PREVIEW) {
        const rem = filteredItems.length - SERIES_CHILD_PREVIEW;
        childrenHtml += `
          <tr class="series-more-row">
            <td colspan="${cols.length}">
              <button type="button" class="btn-expand-more" data-series-more="${escapeHtml(group.key)}">
                Show all ${filteredItems.length} items in “${formatScriptHtml(group.title)}” (+${rem} more)
              </button>
            </td>
          </tr>
        `;
      }
    }

    const parentReturned = groupHasReturned && !childHighlighted;
    const parentCls = `series-row${isExpanded ? ' is-expanded' : ''}${parentReturned ? ' is-returned-row' : ''}`;
    return `<tr class="${parentCls}"${parentReturned ? ' aria-current="true"' : ''} data-series-key="${escapeHtml(group.key)}">${parentCells}</tr>${childrenHtml}`;
  }

  function getDisplayList() {
    return state.grouped ? state.groupedRows : state.matchedItems;
  }

  function getCurrentColFlags(cols) {
    return {
      hasAuthor: cols.some((c) => c.key === 'author'),
      hasType: cols.some((c) => c.key === 'type'),
      hasLang: cols.some((c) => c.key === 'lang'),
      hasCount: cols.some((c) => c.key === 'count'),
    };
  }

  function renderSliceRangeHtml(slice, cols, colFlags, hlTerms) {
    if (state.view === 'table') {
      if (state.grouped) {
        return slice
          .map((g) =>
            g.items.length > 1
              ? renderSeriesRowsHtml(g, cols, colFlags, hlTerms)
              : renderStandaloneRowHtml(g.items[0], cols, colFlags, hlTerms)
          )
          .join('');
      }
      return slice.map((it) => renderStandaloneRowHtml(it, cols, colFlags, hlTerms)).join('');
    }

    const returnedIds = getLastReturnedIdSet();
    if (state.grouped) {
      return slice
        .map((g) => {
          const lead = g.items.find((x) => x.thumbMedium) || g.items[0];
          const isSeries = g.items.length > 1;
          const isRet = isSeries
            ? isLastReturnedGroup(g, returnedIds)
            : isLastReturnedItem(lead, returnedIds);
          const yrLabel =
            g.minYear !== null
              ? g.minYear === g.maxYear
                ? String(g.minYear)
                : `${g.minYear} to ${g.maxYear}`
              : 'Undated';
          const coverInner = lead.thumbMedium
            ? `<img src="${escapeHtml(lead.thumbMedium)}" alt="" loading="lazy" decoding="async" />`
            : `<div class="cover-fallback">${formatScriptHtml(isSeries ? g.title : lead.displayTitle)}</div>`;
          const authorsStr = isSeries
            ? [...g.authors].slice(0, 2).join(' · ')
            : lead.authors.join(' · ');
          const footMeta = [
            colFlags.hasType ? formatGroupPrimaryType(g) : '',
            colFlags.hasLang ? formatGroupPrimaryLang(g) : '',
          ]
            .filter(Boolean)
            .join(' · ');
          const cardTocHtml = isSeries
            ? (() => {
                const hitItem = g.items.find((x) => state.tocHitsByItem.has(x.id));
                const ocrItem = g.items.find((x) => state.ocrHitsByItem.has(String(x.id)));
                return (
                  (hitItem ? renderTocHitsHtml(hitItem.id, hlTerms, 2, true) : '') +
                  (ocrItem ? renderOcrHitsHtml(ocrItem.id, 2, true) : '')
                );
              })()
            : renderTocHitsHtml(lead.id, hlTerms, 2, true) + renderOcrHitsHtml(lead.id, 2, true);
          return `
            <article class="book-card${isSeries ? ' is-series-card' : ''}${isRet ? ' is-returned-card' : ''}"${isRet ? ' aria-current="true"' : ''} data-item-id="${escapeHtml(lead.id)}" tabindex="0">
              <div class="cover-box">
                ${coverInner}
                <span class="cover-year-pill">${escapeHtml(yrLabel)}</span>
                ${isSeries ? `<span class="cover-count-pill">${escapeHtml(formatGroupCountUnit(g))}</span>` : ''}
              </div>
              <div class="card-body">
                <div class="card-title">${formatHighlightedScriptHtml(isSeries ? g.title : lead.displayTitle, hlTerms)}</div>
                <div class="card-authors">${authorsStr ? formatHighlightedScriptHtml(authorsStr, hlTerms) : '—'}</div>
                ${cardTocHtml}
                <div class="card-foot">
                  <span>${escapeHtml(footMeta)}</span>
                  <a href="${escapeHtml(lead.itemUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Open ↗</a>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    return slice
      .map((it) => {
        const isRet = isLastReturnedItem(it, returnedIds);
        const yrLabel = it.year !== null ? `${it.year}${it.yearInferred ? '*' : ''}` : 'Undated';
        const coverInner = it.thumbMedium
          ? `<img src="${escapeHtml(it.thumbMedium)}" alt="" loading="lazy" decoding="async" />`
          : `<div class="cover-fallback">${formatScriptHtml(it.displayTitle)}</div>`;
        const footMeta = [
          colFlags.hasType ? P.MEDIA_TYPE_LABELS[it.type] || it.type : '',
          colFlags.hasLang ? P.LANGUAGE_LABELS[it.lang] || it.lang : '',
          it.pageCount !== null ? `${it.pageCount.toLocaleString()} pp` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        const cardTocHtml = renderTocHitsHtml(it.id, hlTerms, 2, true) + renderOcrHitsHtml(it.id, 2, true);
        return `
          <article class="book-card${isRet ? ' is-returned-card' : ''}"${isRet ? ' aria-current="true"' : ''} data-item-id="${escapeHtml(it.id)}" tabindex="0">
            <div class="cover-box">
              ${coverInner}
              <span class="cover-year-pill">${escapeHtml(yrLabel)}</span>
            </div>
            <div class="card-body">
              <div class="card-title">${formatHighlightedScriptHtml(it.displayTitle, hlTerms)}</div>
              <div class="card-authors">${it.authors.length ? formatHighlightedScriptHtml(it.authors.join(' · '), hlTerms) : '—'}</div>
              ${cardTocHtml}
              <div class="card-foot">
                <span>${escapeHtml(footMeta)}</span>
                <a href="${escapeHtml(it.itemUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Open ↗</a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function updateLoadMoreControls() {
    const displayList = getDisplayList();
    const total = displayList.length;
    const rem = Math.max(0, total - state.renderedCount);

    if (rem > 0) {
      if (elLoadMoreRow) elLoadMoreRow.classList.remove('is-done');
      if (state.showAllStreaming) {
        const prog = `Loading ${state.renderedCount.toLocaleString()} of ${total.toLocaleString()}…`;
        elBtnLoadMore.textContent = prog;
        elBtnLoadMore.disabled = true;
        if (elBtnShowAllTop) {
          elBtnShowAllTop.classList.remove('is-hidden');
          elBtnShowAllTop.textContent = prog;
          elBtnShowAllTop.disabled = true;
        }
      } else {
        elBtnLoadMore.disabled = false;
        elBtnLoadMore.textContent = `Show next ${Math.min(PAGE_SIZE, rem)} of ${rem.toLocaleString()} remaining`;
        if (elBtnShowAllTop) {
          const allowShowAll = total <= 500;
          elBtnShowAllTop.classList.toggle('is-hidden', !allowShowAll);
          elBtnShowAllTop.disabled = false;
          if (allowShowAll) {
            elBtnShowAllTop.textContent = `Show all ${total.toLocaleString()}`;
          }
        }
      }
    } else {
      if (elLoadMoreRow) elLoadMoreRow.classList.add('is-done');
      if (elBtnShowAllTop) {
        elBtnShowAllTop.classList.add('is-hidden');
        elBtnShowAllTop.disabled = false;
      }
    }
  }

  /**
   * Incrementally appends the next slice of rows or cover cards into the DOM
   * without rebuilding earlier nodes (keeps infinite scrolling silky smooth).
   */
  function appendNextBatch(batchSize = PAGE_SIZE) {
    const displayList = getDisplayList();
    const start = state.renderedCount;
    if (start >= displayList.length) {
      updateLoadMoreControls();
      return 0;
    }
    const end = Math.min(displayList.length, start + batchSize);
    const cols = state.activeColumns;
    const colFlags = getCurrentColFlags(cols);
    const hlTerms = getActiveHighlightTerms();
    const html = renderSliceRangeHtml(displayList.slice(start, end), cols, colFlags, hlTerms);

    if (state.view === 'table') {
      elTbody.insertAdjacentHTML('beforeend', html);
    } else {
      elGridWrap.insertAdjacentHTML('beforeend', html);
    }
    state.renderedCount = end;
    state.visibleLimit = Math.max(state.visibleLimit, end);
    updateLoadMoreControls();
    return end - start;
  }

  /**
   * Renders every remaining matching row into the page in non-blocking
   * animation-frame chunks so browser Find (Ctrl/Cmd+F) can search all rows
   * without ever freezing the tab.
   */
  function showAllResults() {
    const displayList = getDisplayList();
    const total = displayList.length;
    if (state.renderedCount >= total || state.showAllStreaming) return;

    state.visibleLimit = Infinity;
    const epoch = state.renderEpoch;
    const CHUNK_SIZE = 500;
    if (total - state.renderedCount <= CHUNK_SIZE) {
      appendNextBatch(total - state.renderedCount);
      showToast(`All ${total.toLocaleString()} rows loaded, ready for browser find`);
      return;
    }

    state.showAllStreaming = true;
    updateLoadMoreControls();

    const step = () => {
      if (state.renderEpoch !== epoch) {
        state.showAllStreaming = false;
        return;
      }
      appendNextBatch(CHUNK_SIZE);
      if (state.renderedCount < getDisplayList().length) {
        setTimeout(step, 0);
      } else {
        state.showAllStreaming = false;
        updateLoadMoreControls();
        showToast(`All ${total.toLocaleString()} rows loaded, ready for browser find`);
      }
    };
    setTimeout(step, 0);
  }

  function bindInfiniteScroll() {
    if (!elLoadMoreRow || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting && !state.showAllStreaming) {
            const displayList = getDisplayList();
            if (state.renderedCount > 0 && state.renderedCount < displayList.length) {
              appendNextBatch(PAGE_SIZE);
            }
          }
        }
      },
      { root: null, rootMargin: '450px 0px', threshold: 0 }
    );
    observer.observe(elLoadMoreRow);
  }

  function rebuildModalNavList() {
    const displayList = getDisplayList();
    const navIds = [];
    if (state.grouped) {
      for (let i = 0; i < displayList.length && navIds.length < 400; i++) {
        const g = displayList[i];
        if (g.items.length === 1) {
          navIds.push(g.items[0].id);
        } else if (state.expandedSeries.has(g.key)) {
          const activeYr = state.seriesYearFilter.get(g.key) ?? null;
          for (let j = 0; j < g.items.length && navIds.length < 400; j++) {
            if (activeYr === null || g.items[j].year === activeYr) {
              navIds.push(g.items[j].id);
            }
          }
        } else {
          const lead = g.items.find((x) => x.thumbMedium) || g.items[0];
          navIds.push(lead.id);
        }
      }
    } else {
      for (let i = 0; i < displayList.length && navIds.length < 400; i++) {
        navIds.push(displayList[i].id);
      }
    }
    state.modalNavList = navIds;
  }

  /**
   * Patches a single expanded or collapsed series group directly in place so
   * sibling rows stay intact, scroll position never jumps, and keyboard focus
   * remains anchored on the toggled control.
   */
  function patchSeriesGroupInPlace(seriesKey, focusOptions) {
    if (state.view !== 'table' || !state.grouped) {
      renderResults();
      return;
    }
    const group = state.groupedRows.find((g) => g.key === seriesKey);
    const parentRows = elTbody.querySelectorAll('tr.series-row[data-series-key]');
    let parentTr = null;
    for (let i = 0; i < parentRows.length; i++) {
      if (parentRows[i].dataset.seriesKey === seriesKey) {
        parentTr = parentRows[i];
        break;
      }
    }
    if (!group || !parentTr) {
      renderResults();
      return;
    }

    let next = parentTr.nextElementSibling;
    while (
      next &&
      (next.classList.contains('series-run-row') ||
        next.classList.contains('series-content-search-row') ||
        next.classList.contains('series-child-row') ||
        next.classList.contains('series-more-row'))
    ) {
      const toRemove = next;
      next = next.nextElementSibling;
      toRemove.remove();
    }

    const cols = state.activeColumns;
    const colFlags = getCurrentColFlags(cols);
    const hlTerms = getActiveHighlightTerms();
    const tmp = document.createElement('tbody');
    tmp.innerHTML = renderSeriesRowsHtml(group, cols, colFlags, hlTerms);
    const newParent = tmp.firstElementChild;
    const frag = document.createDocumentFragment();
    while (tmp.firstChild) {
      frag.appendChild(tmp.firstChild);
    }
    parentTr.replaceWith(frag);
    rebuildModalNavList();

    if (newParent && focusOptions) {
      let focusTarget = null;
      if (focusOptions.type === 'run-year' && focusOptions.year !== undefined) {
        const runRow =
          newParent.nextElementSibling &&
          newParent.nextElementSibling.classList.contains('series-run-row')
            ? newParent.nextElementSibling
            : null;
        if (runRow) {
          focusTarget = runRow.querySelector(
            `.run-cell[data-series-year="${focusOptions.year}"]`
          );
        }
      } else if (focusOptions.type === 'run-clear') {
        const runRow =
          newParent.nextElementSibling &&
          newParent.nextElementSibling.classList.contains('series-run-row')
            ? newParent.nextElementSibling
            : null;
        if (runRow) {
          focusTarget = runRow.querySelector('.run-cell');
        }
      }
      if (!focusTarget) {
        focusTarget = newParent.querySelector('.series-toggle-btn');
      }
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus({ preventScroll: true });
      }
    }
  }

  function renderResults() {
    state.renderEpoch++;
    state.showAllStreaming = false;

    const totalItems = state.matchedItems.length;
    const totalGroups = state.groupedRows.length;
    elResultsCount.textContent = totalItems.toLocaleString();

    const f = state.filter;
    let typeDesc =
      f.types.length === 1
        ? (P.MEDIA_TYPE_LABELS[f.types[0]] || 'items').toLowerCase()
        : 'items';
    if (totalItems === 1 && typeDesc.endsWith('s')) {
      typeDesc = typeDesc.slice(0, -1);
    }
    const groupNote =
      state.grouped && totalGroups < totalItems
        ? ` · <span class="results-num">${totalGroups.toLocaleString()}</span> ${totalGroups === 1 ? 'group' : 'groups'}`
        : '';
    let ocrMatchedCount = 0;
    let ocrOnlyCount = 0;
    if (totalItems > 0 && state.ocrHitsByItem.size > 0) {
      for (let i = 0; i < state.matchedItems.length; i++) {
        const idKey = String(state.matchedItems[i].id);
        if (state.ocrHitsByItem.has(idKey)) ocrMatchedCount++;
        if (state.ocrOnlyIds.has(idKey)) ocrOnlyCount++;
      }
    }
    const hasOcrMatches = ocrMatchedCount > 0;
    const ocrNote =
      state.ocrHitsPending && totalItems > 0
        ? ' · <span class="results-ocr-tag">searching OCR text…</span>'
        : hasOcrMatches
          ? ocrOnlyCount === totalItems
            ? ' · <span class="results-ocr-tag">from OCR text</span>'
            : ` · <span class="results-ocr-tag">${ocrMatchedCount} with OCR text hits</span>`
          : '';
    const hasNormalSeq = Boolean(state.normalSeqSearches && state.normalSeqSearches.length > 0);
    const seqScopeNote =
      hasNormalSeq && totalItems > 0 && !state.ocrHitsPending
        ? ' · <span class="results-ocr-tag" title="Not exhaustive raw mid-word OCR; open a book and use Find for exact code points">titles, authors &amp; normalized OCR words</span>'
        : '';
    elResultsDesc.innerHTML = `${escapeHtml(typeDesc)}${groupNote}${ocrNote}${seqScopeNote}`;

    if (f.types.length > 0 && state.untypedMatchesCount > 0) {
      elBtnUntyped.classList.remove('is-hidden');
      elBtnUntyped.textContent = f.includeUntyped
        ? `✓ Including ${state.untypedMatchesCount} uncategorized (hide)`
        : `+${state.untypedMatchesCount} uncategorized in range`;
    } else {
      elBtnUntyped.classList.add('is-hidden');
    }

    // Show "Search inside" only for narrowed sets (1 to 80 volumes) where live per-book OCR runs.
    // Larger result sets already receive automatic Pagefind matches directly from the main search bar.
    const isNarrowScope = Boolean(ContentSearch) && totalItems >= 1 && totalItems <= 80;
    const canSearchInsideResults = isNarrowScope;
    if (elBtnSearchInside) {
      elBtnSearchInside.classList.toggle('is-hidden', !canSearchInsideResults);
      if (canSearchInsideResults) {
        const lbl =
          totalItems === 1
            ? 'Search inside this volume'
            : `Search inside ${totalItems} volumes`;
        const lblEl = elBtnSearchInside.querySelector('#btn-search-inside-label') || elBtnSearchInside.querySelector('span');
        if (lblEl) lblEl.textContent = lbl;
      } else {
        state.insideSearchPanelOpen = false;
        abortInsideSearch('results');
      }
      elBtnSearchInside.classList.toggle('is-active', state.insideSearchPanelOpen);
      elBtnSearchInside.setAttribute('aria-expanded', String(state.insideSearchPanelOpen));
    }
    if (elResultsInsidePanel) {
      elResultsInsidePanel.classList.toggle(
        'is-hidden',
        !(canSearchInsideResults && state.insideSearchPanelOpen)
      );
    }

    const cols = state.activeColumns;
    const colFlags = getCurrentColFlags(cols);
    const displayList = getDisplayList();
    const slice = displayList.slice(0, state.visibleLimit);
    const hlTerms = getActiveHighlightTerms();

    rebuildModalNavList();

    const emptyQueryText = state.query.trim();
    const displayQueryText = formatQueryForDisplay(emptyQueryText);
    const emptyLitSet = new Set(f.literalKeywords || []);
    const isCharIndexQuery = Boolean(
      (state.ocrHitsMeta && state.ocrHitsMeta.isCharIndex) ||
        (Array.isArray(f.keywords) &&
          f.keywords.some((k) => !emptyLitSet.has(k) && P.matchOcrCharSpec && P.matchOcrCharSpec(k)))
    );
    const hasUnindexedRawChar =
      !isCharIndexQuery &&
      Array.isArray(f.keywords) &&
      f.keywords.some((k) => {
        if (!k || emptyLitSet.has(k)) return false;
        const resolved = P.resolveRawSearchNeedle ? P.resolveRawSearchNeedle(k) : k;
        return !P.normalizeSearchText(resolved);
      });
    const externalQueryText = hasNormalSeq
      ? (f.keywords || [])
          .filter(Boolean)
          .map((k) => {
            if (!emptyLitSet.has(k) && P.parseSeqExpression && /^seq:/i.test(k)) {
              const parsed = P.parseSeqExpression(k);
              return parsed && parsed.ok ? parsed.text : k;
            }
            return k;
          })
          .join(' ')
          .trim()
      : emptyQueryText;
    const iaFtsUrl = externalQueryText
      ? `https://archive.org/search?query=${encodeURIComponent(externalQueryText)}&sin=TXT`
      : '';
    const ocrIndexedNote =
      state.ocrHitsMeta && state.ocrHitsMeta.unavailable
        ? 'OCR code-point index could not be loaded. '
        : state.ocrHitsMeta && state.ocrHitsMeta.indexedBooks
          ? `0 matches in ${state.ocrHitsMeta.indexedBooks} indexed OCR volumes (${state.ocrHitsMeta.elapsedMs}ms). `
          : '';
    const seqCtx = state.seqEmptyContext || null;
    let seqFailMessage = '';
    if (seqCtx) {
      if (seqCtx.invalidSeqs && seqCtx.invalidSeqs.length > 0) {
        const bad = seqCtx.invalidSeqs[0].parsed;
        if (bad.unknownScript) {
          seqFailMessage = `Unknown script “${bad.unknownScript}”. Use default Malayalam (seq:), seq:deva:, or seq:taml:.`;
        } else if (bad.isEmpty) {
          seqFailMessage = 'Enter character token names after seq: (for example, seq: CHILLU_N VIRAMA RRA).';
        } else {
          seqFailMessage = `Unknown sequence token(s) in ${bad.scriptLabel}: ${bad.unknown.join(', ')}.`;
        }
      } else if (seqCtx.unindexedSeqs && seqCtx.unindexedSeqs.length > 0) {
        const u = seqCtx.unindexedSeqs[0].parsed;
        const decoded = P.formatUnicodeSequenceText ? P.formatUnicodeSequenceText(u.text) : u.text;
        const isSingleChillu =
          u.script === 'mlym' && /^[\u0d23\u0d28\u0d30\u0d32\u0d33\u0d15]\u0d4d\u200d$/.test(u.text);
        seqFailMessage = isSingleChillu
          ? `Sequence “${u.scriptLabel}: ${decoded}” is not indexed per base across the catalog. Use :ml-zwj-chillu for the grouped legacy-chillu index, or open a book and use Find.`
          : `Sequence “${u.scriptLabel}: ${decoded}” contains characters that the catalog index strips or folds. Open a book and use Find to search exact code points.`;
      } else if (seqCtx.unknownColons && seqCtx.unknownColons.length > 0) {
        seqFailMessage = `Unknown preset ${seqCtx.unknownColons.join(', ')}. Type : or click U+ to pick from the 7 pre-indexed presets.`;
      }
    }
    const emptyWsFallbackHtml =
      emptyQueryText && seqFailMessage
        ? `<div class="empty-ws-search-wrap">
             <div class="inside-search-status" style="white-space:normal;max-width:620px;line-height:1.45">${escapeHtml(seqFailMessage)}</div>
           </div>`
        : emptyQueryText && (isCharIndexQuery || hasUnindexedRawChar)
        ? `<div class="empty-ws-search-wrap">
             <div class="inside-search-status" style="white-space:normal;max-width:620px;line-height:1.45">${escapeHtml(ocrIndexedNote)}${
               hasUnindexedRawChar
                 ? 'Only ZWNJ [U+200C], ZWJ [U+200D], legacy ZWJ chillus, dot reph ൎ [U+0D4E], ൻ്റ, ന്റ, and ൻെറ are pre-indexed across raw OCR. Open a book and use Find to search other exact code points.'
                 : state.ocrHitsMeta && !state.ocrHitsMeta.unavailable
                   ? `Checked ${state.ocrHitsMeta.indicBooks} Indic and ${state.ocrHitsMeta.latinBooks} Latin indexed volumes.`
                   : ''
             }</div>
           </div>`
        : emptyQueryText && (ContentSearch || PagefindSearch)
          ? `<div class="empty-ws-search-wrap">
               <div class="empty-ws-btn-row" style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:6px">
                 <button type="button" class="btn-secondary" id="btn-empty-ws-search">Search “${escapeHtml(displayQueryText)}” inside Malayalam Wikisource texts</button>
                 <a class="btn-secondary" href="${escapeHtml(iaFtsUrl)}" target="_blank" rel="noopener noreferrer" title="Search full book text across Internet Archive (paste any result URL into Open URL to read & annotate here)">Search inside Internet Archive texts ↗</a>
               </div>
               <div class="inside-search-status" style="white-space:normal;max-width:620px;line-height:1.45">${escapeHtml(ocrIndexedNote)}Tip: the main bar searches titles, authors, indexed Tables of Contents, and indexed OCR full text. For books not yet in the OCR index, narrow to a series or up to 80 volumes and use <strong>Search inside volumes</strong>.</div>
               <div id="empty-ws-status" class="inside-search-status" aria-live="polite"></div>
               <div id="empty-ws-results" class="inside-search-results is-hidden" style="width:100%;max-width:760px;text-align:left"></div>
             </div>`
          : '';

    const ocrFooterInnerHtml =
      hasOcrMatches && emptyQueryText
        ? state.ocrHitsMeta && state.ocrHitsMeta.isCharIndex
          ? `<div class="empty-ws-search-wrap" style="width:100%">
               <div class="ocr-results-note">
                 <span>Matched raw OCR code points (${state.ocrHitsMeta.indexedBooks} indexed volumes: ${state.ocrHitsMeta.indicBooks} Indic, ${state.ocrHitsMeta.latinBooks} Latin).</span>
               </div>
             </div>`
          : `<div class="empty-ws-search-wrap" style="width:100%">
               <div class="ocr-results-note">
                 <span>Matched inside full OCR text (${state.ocrHitsMeta ? `${state.ocrHitsMeta.indexedBooks} indexed volumes · ${state.ocrHitsMeta.elapsedMs}ms` : 'indexed OCR'}).${hasNormalSeq ? ' Open a book and use Find for exact raw OCR code points.' : ''}</span>
                 <span class="ocr-results-note-actions">
                   <button type="button" class="btn-secondary" id="btn-empty-ws-search">Also search Malayalam Wikisource</button>
                   <a class="btn-secondary" href="${escapeHtml(iaFtsUrl)}" target="_blank" rel="noopener noreferrer">Internet Archive full text ↗</a>
                 </span>
               </div>
               <div id="empty-ws-status" class="inside-search-status" aria-live="polite"></div>
               <div id="empty-ws-results" class="inside-search-results is-hidden" style="width:100%;margin-top:6px;text-align:left"></div>
             </div>`
        : '';

    if (state.view === 'table') {
      elTableWrap.classList.remove('is-hidden');
      elGridWrap.classList.add('is-hidden');
      renderTableHeader(cols);

      if (slice.length === 0) {
        if (state.ocrHitsPending && emptyQueryText) {
          elTbody.innerHTML = `<tr><td colspan="${cols.length}" class="empty-state">Searching full OCR text for “${escapeHtml(displayQueryText)}”…</td></tr>`;
        } else {
          const emptyHeading = seqFailMessage
            ? 'Cannot search this sequence across the full catalog.'
            : 'No matching archive titles, sections, or indexed OCR texts.';
          elTbody.innerHTML = `<tr><td colspan="${cols.length}" class="empty-state">${emptyHeading}${emptyWsFallbackHtml}</td></tr>`;
        }
      } else {
        const footerRow = ocrFooterInnerHtml
          ? `<tr class="ocr-results-note-row"><td colspan="${cols.length}">${ocrFooterInnerHtml}</td></tr>`
          : '';
        elTbody.innerHTML = renderSliceRangeHtml(slice, cols, colFlags, hlTerms) + footerRow;
      }
    } else {
      elTableWrap.classList.add('is-hidden');
      elGridWrap.classList.remove('is-hidden');

      if (slice.length === 0) {
        if (state.ocrHitsPending && emptyQueryText) {
          elGridWrap.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Searching full OCR text for “${escapeHtml(displayQueryText)}”…</div>`;
        } else {
          const emptyHeading = seqFailMessage
            ? 'Cannot search this sequence across the full catalog.'
            : 'No matching archive titles, sections, or indexed OCR texts.';
          elGridWrap.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${emptyHeading}${emptyWsFallbackHtml}</div>`;
        }
      } else {
        const footerBox = ocrFooterInnerHtml
          ? `<div class="ocr-results-note-box" style="grid-column:1/-1;padding:10px 14px;border:1px solid var(--line);border-radius:var(--radius);background:color-mix(in srgb, var(--teal-l) 36%, var(--paper))">${ocrFooterInnerHtml}</div>`
          : '';
        elGridWrap.innerHTML = renderSliceRangeHtml(slice, cols, colFlags, hlTerms) + footerBox;
      }
    }

    state.renderedCount = slice.length;
    updateLoadMoreControls();
  }

  // -------------------------------------------------------------------------
  // Rich Item Metadata Drawer / Modal (Local + Live Enriched Metadata)
  // -------------------------------------------------------------------------

  function extractRawDcValues(raw, key) {
    const arr = raw && Array.isArray(raw[key]) ? raw[key] : [];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const entry = arr[i];
      if (!entry || typeof entry !== 'object') continue;
      if (entry['@id']) {
        out.push({ uri: entry['@id'], label: entry['o:label'] || entry['@id'] });
      } else if (entry['@value']) {
        out.push({ text: String(entry['@value']).trim() });
      }
    }
    return out;
  }

  function extractRichMetadata(detail) {
    const raw = detail && detail.raw ? detail.raw : {};
    const textVals = (k) =>
      extractRawDcValues(raw, k)
        .map((x) => x.text || x.label)
        .filter(Boolean);
    const uriVals = (k) => extractRawDcValues(raw, k).filter((x) => x.uri);

    const allTitles = textVals('dcterms:title');
    const altTitles = [
      ...allTitles.filter((t) => t !== detail.title),
      ...textVals('dcterms:alternative'),
    ];
    const uniqueAlts = [...new Set(altTitles)];

    const producers = [
      ...(detail.publisher ? [detail.publisher] : []),
      ...textVals('bibo:producer'),
      ...textVals('dcterms:publisher'),
    ];
    const uniqueProducers = [...new Set(producers)];

    const subjects = [
      ...(Array.isArray(detail.subjects) ? detail.subjects : []),
      ...textVals('dcterms:subject'),
    ];
    const uniqueSubjects = [...new Set(subjects.map((s) => String(s).trim()).filter(Boolean))];

    const pages = textVals('dcterms:extent');
    const description = [
      ...(detail.description ? [detail.description] : []),
      ...textVals('dcterms:description'),
    ];
    const uniqueDesc = [...new Set(description)];
    const sourceLib = textVals('dcterms:coverage');
    const digitCenter = textVals('dcterms:spatial');
    const digitizedOn = textVals('dcterms:available');
    const rights = [...(detail.rights ? [detail.rights] : []), ...textVals('dcterms:rights')];
    const uniqueRights = [...new Set(rights)];
    const identifier = textVals('dcterms:identifier');
    const refs = uriVals('dcterms:isReferencedBy');
    const mediaCount = Array.isArray(raw['o:media']) ? raw['o:media'].length : 0;
    const modified = raw['o:modified'] && raw['o:modified']['@value']
      ? String(raw['o:modified']['@value']).slice(0, 10)
      : '';

    // Capture any other non-empty Dublin Core / BIBO fields dynamically so
    // nothing realistically available is omitted.
    const handledKeys = new Set([
      'dcterms:title', 'dcterms:alternative', 'dcterms:creator', 'dcterms:issued',
      'dcterms:date', 'dcterms:language', 'dcterms:type', 'dcterms:subject',
      'dcterms:extent', 'dcterms:description', 'dcterms:coverage', 'dcterms:spatial',
      'dcterms:available', 'dcterms:rights', 'dcterms:identifier', 'dcterms:isReferencedBy',
      'dcterms:publisher', 'bibo:producer',
    ]);
    const extraFields = [];
    for (const [k, v] of Object.entries(raw)) {
      if (handledKeys.has(k) || !k.includes(':') || k.startsWith('o:')) continue;
      if (!Array.isArray(v) || v.length === 0) continue;
      const label = (v[0] && v[0].property_label) || k.split(':')[1];
      const vals = v.map((x) => x['@value'] || x['o:label'] || x['@id']).filter(Boolean);
      if (vals.length) extraFields.push({ label, value: [...new Set(vals)].join(' · ') });
    }

    return {
      altTitles: uniqueAlts,
      producers: uniqueProducers,
      subjects: uniqueSubjects,
      pages,
      description: uniqueDesc,
      sourceLib,
      digitCenter,
      digitizedOn,
      rights: uniqueRights,
      identifier,
      refs,
      mediaCount,
      modified,
      extraFields,
    };
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  async function fetchExtendedItemDetail(item) {
    const cacheKey = item.slug ? `v3:${item.slug}` : `id:${item.id}`;
    if (state.itemDetailCache.has(cacheKey)) {
      const cachedMem = state.itemDetailCache.get(cacheKey);
      if (cachedMem) return cachedMem;
    }
    const cachedIdb = await idbGet(IDB_STORE_ITEMS, cacheKey);
    if (cachedIdb) {
      state.itemDetailCache.set(cacheKey, cachedIdb);
      return cachedIdb;
    }

    let primaryFailed = false;
    // 1. Prefer gpura.org rich JSON detail directly over CORS when slug is available.
    //    Retry once after a brief backoff for transient network/5xx blips; give a
    //    clearer diagnosis when Cloudflare serves a cross-origin challenge without ACAO.
    if (item.slug) {
      const apiBase = normalizeGpuraOrigin(CATALOG.betaApiBase || API_BASE_DEFAULT);
      const recordUrl = `${apiBase}/items/${encodeURIComponent(item.slug)}/`;
      let lastErrMsg = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 650));
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
        try {
          const resp = await fetch(recordUrl, { signal: ctrl ? ctrl.signal : undefined });
          if (resp.ok) {
            const data = await resp.json();
            if (data && (data.slug || data.id)) {
              clearRetrievalError({ itemId: item.id, source: 'Record API' });
              const wrapped = { _source: 'beta', data };
              state.itemDetailCache.set(cacheKey, wrapped);
              idbPut(IDB_STORE_ITEMS, cacheKey, wrapped);
              return wrapped;
            }
            lastErrMsg = 'Unexpected empty or malformed JSON response';
            break;
          }
          lastErrMsg = await formatFetchHttpError(resp);
          if (resp.status < 500 && resp.status !== 429) break;
        } catch (err) {
          const baseMsg = formatFetchNetworkError(err);
          lastErrMsg =
            err && err.name === 'AbortError'
              ? 'Request timed out (12s)'
              : /Network\/CORS error/i.test(baseMsg)
                ? `${baseMsg}: gpura.org may have returned a temporary Cloudflare security challenge (without CORS headers) or dropped the connection; click Retry or open gpura.org in a tab`
                : baseMsg;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      primaryFailed = true;
      recordRetrievalError({
        itemId: item.id,
        source: 'Record API',
        url: recordUrl,
        message: lastErrMsg || 'Failed to load item metadata',
      });
    }

    // 2. Fallback to same-origin local proxy for legacy Omeka records when available.
    //    (Do not call https://gpura.space directly from static hosts: it sends no
    //    Access-Control-Allow-Origin header and always fails CORS.)
    if (item.source === 'gpura' && item.numericId > 0 && item.numericId < 1000000 && state.hasLiveProxy) {
      const url = `/api/catalog/item/${item.numericId}`;
      let lastFallbackErr = null;
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.id) {
            clearRetrievalError({ itemId: item.id, source: 'Legacy Record API' });
            const wrapped = { _source: 'space', data };
            state.itemDetailCache.set(cacheKey, wrapped);
            idbPut(IDB_STORE_ITEMS, cacheKey, wrapped);
            return wrapped;
          }
          lastFallbackErr = { url, message: 'Unexpected empty or malformed JSON response' };
        } else {
          lastFallbackErr = { url, message: await formatFetchHttpError(resp) };
        }
      } catch (err) {
        lastFallbackErr = { url, message: formatFetchNetworkError(err) };
      }
      if (lastFallbackErr && (!item.slug || primaryFailed)) {
        recordRetrievalError({
          itemId: item.id,
          source: 'Legacy Record API',
          url: lastFallbackErr.url,
          message: lastFallbackErr.message,
        });
      }
    }

    return null;
  }

  const iiifPatternCache = new Map();
  const IIIF_PAGE_SCHEMES = [
    { tag: '', start: 1, pad: 4, ext: '.jpg' },       // __0001.jpg (standard modern)
    { tag: 'page_', start: 0, pad: 2, ext: '.jpg' },  // __page_00.jpg .. __page_100.jpg (early 2015-2016 scans)
    { tag: 'page_', start: 1, pad: 2, ext: '.jpg' },  // __page_01.jpg
    { tag: 'page_', start: 0, pad: 3, ext: '.jpg' },  // __page_000.jpg
    { tag: 'page_', start: 1, pad: 4, ext: '.jpg' },  // __page_0001.jpg
    { tag: '', start: 0, pad: 4, ext: '.jpg' },       // __0000.jpg
    { tag: '', start: 1, pad: 3, ext: '.jpg' },       // __001.jpg
    { tag: '', start: 1, pad: 2, ext: '.jpg' },       // __01.jpg
    { tag: 'page_', start: 0, pad: 1, ext: '.jpg' },  // __page_0.jpg
    { tag: 'page_', start: 1, pad: 1, ext: '.jpg' },  // __page_1.jpg
  ];

  function buildIiifPageBase(prefix, scheme, zeroBasedIdx) {
    const numStr = String(scheme.start + zeroBasedIdx).padStart(scheme.pad, '0');
    return `https://iiif.gpura.org/iiif/3/${encodeURIComponent(prefix)}__${scheme.tag}${numStr}${scheme.ext}`;
  }

  async function probeIiifInfoExists(baseUrl) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
    try {
      const resp = await fetch(`${baseUrl}/info.json`, {
        method: 'HEAD',
        signal: ctrl ? ctrl.signal : undefined,
      });
      return resp.ok;
    } catch (_) {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function detectIiifPageScheme(prefix) {
    if (iiifPatternCache.has(prefix)) return iiifPatternCache.get(prefix);
    const primary = IIIF_PAGE_SCHEMES[0];
    if (await probeIiifInfoExists(buildIiifPageBase(prefix, primary, 0))) {
      iiifPatternCache.set(prefix, primary);
      return primary;
    }
    const alts = IIIF_PAGE_SCHEMES.slice(1);
    const results = await Promise.all(
      alts.map((scheme) => probeIiifInfoExists(buildIiifPageBase(prefix, scheme, 0)))
    );
    const hitIdx = results.findIndex(Boolean);
    const chosen = hitIdx >= 0 ? alts[hitIdx] : primary;
    if (hitIdx >= 0) {
      iiifPatternCache.set(prefix, chosen);
    }
    return chosen;
  }

  function extractManifestCanvasPages(manifest) {
    return Iiif ? Iiif.parseIiifManifest(manifest).pages : [];
  }

  async function resolveIiifPageBases(iiifEntry, totalHint, itemSlug, itemId) {
    if (!iiifEntry) return [];
    // 1. When a same-origin proxy is present, read exact IIIF v3 manifest canvases
    //    including native canvas widths so we never request upscaled widths (IIIF v3 HTTP 400).
    if (state.hasLiveProxy && iiifEntry.manifest) {
      try {
        const resp = await fetch(
          `/api/catalog/iiif?url=${encodeURIComponent(iiifEntry.manifest)}`
        );
        if (resp.ok) {
          const pages = extractManifestCanvasPages(await resp.json());
          if (pages.length > 0) {
            if (itemId) clearRetrievalError({ itemId, source: 'IIIF Manifest' });
            return pages;
          }
          if (itemId) {
            recordRetrievalError({
              itemId,
              source: 'IIIF Manifest',
              url: iiifEntry.manifest,
              message: 'IIIF manifest contained 0 image canvases',
            });
          }
        } else if (itemId) {
          recordRetrievalError({
            itemId,
            source: 'IIIF Manifest',
            url: iiifEntry.manifest,
            message: await formatFetchHttpError(resp),
          });
        }
      } catch (err) {
        if (itemId) {
          recordRetrievalError({
            itemId,
            source: 'IIIF Manifest',
            url: iiifEntry.manifest,
            message: formatFetchNetworkError(err),
          });
        }
      }
    } else if (iiifEntry.manifest) {
      // 2. On static hosts (e.g. GitHub Pages), try direct manifest fetch first in case
      //    artifacts.gpura.org enables CORS; fall through silently to Level-2 probing if blocked.
      try {
        const resp = await fetch(iiifEntry.manifest);
        if (resp.ok) {
          const pages = extractManifestCanvasPages(await resp.json());
          if (pages.length > 0) return pages;
        }
      } catch (_) {}
    }

    // 3. Direct zero-CORS fallback via iiif.gpura.org Level 2 Image API (sends ACAO: *).
    //    Extract image prefix from manifest filename first, then auto-probe the actual
    //    page filename convention (e.g. __0001.jpg vs early-archive __page_00.jpg).
    const manifestMatch = String(iiifEntry.manifest || '').match(/\/([^/]+)-manifest\.json(?:\?.*)?$/i);
    const prefix = (
      (manifestMatch && decodeURIComponent(manifestMatch[1])) ||
      String(itemSlug || '').trim() ||
      String(iiifEntry.title || '').trim()
    ).trim();
    if (!prefix) {
      if (itemId && iiifEntry.manifest) {
        recordRetrievalError({
          itemId,
          source: 'IIIF Manifest',
          url: iiifEntry.manifest,
          message: 'Could not determine IIIF image prefix from manifest URL',
        });
      }
      return [];
    }
    const scheme = await detectIiifPageScheme(prefix);
    const count = Math.max(1, Math.min(Number(totalHint) || 12, 2000));
    const pages = [];
    for (let i = 0; i < count; i++) {
      pages.push({
        base: buildIiifPageBase(prefix, scheme, i),
        width: 0,
      });
    }
    return pages;
  }

  // Cache for legacy gpura.space references (e.g., shijualex.in blog links not yet on beta),
  // resolved frameless PDF CDN URLs, and fetched WordPress blog post previews.
  const spaceDetailCache = new Map();
  const pdfResolvedCache = new Map();
  const blogPostCache = new Map();

  async function fetchLegacyReferences(item) {
    if (!item || item.source !== 'gpura' || !(item.numericId > 0 && item.numericId < 1000000)) return [];
    if (spaceDetailCache.has(item.id)) return spaceDetailCache.get(item.id);
    if (!state.hasLiveProxy) return [];
    try {
      const resp = await fetch(`/api/catalog/item/${item.numericId}`);
      if (!resp.ok) {
        spaceDetailCache.set(item.id, []);
        return [];
      }
      const d = await resp.json();
      const raw = (d && d.raw) || {};
      const refs = extractRawDcValues(raw, 'dcterms:isReferencedBy').filter((x) => x.uri);
      spaceDetailCache.set(item.id, refs);
      return refs;
    } catch (_) {
      spaceDetailCache.set(item.id, []);
      return [];
    }
  }

  async function resolveFramelessPdfUrl(pdfFile, itemSlug, itemId) {
    if (!pdfFile || !pdfFile.url) return '';
    const rawUrl = normalizeGpuraOrigin(String(pdfFile.url).trim());
    if (pdfResolvedCache.has(rawUrl)) return pdfResolvedCache.get(rawUrl);

    // 1. If running with our local proxy, resolve the 302 Location directly
    //    (gpura.org sends X-Frame-Options: SAMEORIGIN on the 302 hop,
    //    while the target CDN PDF URL allows iframe embedding cleanly).
    if (state.hasLiveProxy && rawUrl.startsWith('https://gpura.org/archive/files/')) {
      try {
        const resp = await fetch(`/api/catalog/pdf-resolve?url=${encodeURIComponent(rawUrl)}`);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.url) {
            if (itemId) clearRetrievalError({ itemId, source: 'PDF Resolve API' });
            pdfResolvedCache.set(rawUrl, data.url);
            return data.url;
          }
        } else if (itemId) {
          recordRetrievalError({
            itemId,
            source: 'PDF Resolve API',
            url: rawUrl,
            message: await formatFetchHttpError(resp),
          });
        }
      } catch (err) {
        if (itemId) {
          recordRetrievalError({
            itemId,
            source: 'PDF Resolve API',
            url: rawUrl,
            message: formatFetchNetworkError(err),
          });
        }
      }
    }

    // 2. Direct CDN PDF URL fallback for static/offline hosts (e.g. GitHub Pages).
    //    gpura.org/archive/files/<id>/ sets X-Frame-Options: SAMEORIGIN and has no
    //    CORS headers, so static hosts map known archive buckets directly:
    //    - Legacy Omeka file IDs (<= 2617) live on DigitalOcean Spaces under
    //      /original/<40-hex-sha1>.pdf matching the item's Omeka thumbnail hash.
    //    - Newer file IDs (>= 2618) live on artifacts.keraladigitalarchive.org/public/<slug>/<slug>.pdf.
    if (!rawUrl.startsWith('https://gpura.org/')) {
      pdfResolvedCache.set(rawUrl, rawUrl);
      return rawUrl;
    }
    const fileIdMatch = rawUrl.match(/^https:\/\/gpura\.org\/archive\/files\/(\d+)\/?$/i);
    const fileId = fileIdMatch ? parseInt(fileIdMatch[1], 10) : 0;
    if (fileId > 0 && fileId <= 2617) {
      const it = itemId ? getItemById(itemId) : null;
      const thumbSrc = (it && (it.thumbLarge || it.thumbMedium)) || '';
      const shaMatch = String(thumbSrc).match(/\/([0-9a-f]{40})\.[a-z]+$/i);
      if (shaMatch) {
        const legacyPdf = `https://kerala-digital-archive.sgp1.digitaloceanspaces.com/original/${shaMatch[1]}.pdf`;
        pdfResolvedCache.set(rawUrl, legacyPdf);
        return legacyPdf;
      }
      // Do not guess artifacts.keraladigitalarchive.org for legacy IDs (returns S3 AccessDenied XML)
      return '';
    }
    if (itemSlug) {
      const guess = `https://artifacts.keraladigitalarchive.org/public/${encodeURIComponent(itemSlug)}/${encodeURIComponent(itemSlug)}.pdf`;
      pdfResolvedCache.set(rawUrl, guess);
      return guess;
    }
    return '';
  }

  function extractWpPostCandidate(urlStr) {
    try {
      const u = new URL(urlStr);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      const host = u.hostname.toLowerCase();
      // Known WordPress archival blogs (shijualex.in, indicarchive blogs, etc.)
      const segments = u.pathname.split('/').filter(Boolean);
      if (segments.length === 0) return null;
      const slug = segments[segments.length - 1];
      if (!slug || /\.(pdf|jpg|jpeg|png|html|htm|php)$/i.test(slug)) return null;
      const knownWp = host === 'shijualex.in' || host.endsWith('.shijualex.in') || host.endsWith('.wordpress.com');
      return { origin: u.origin, host, slug, url: urlStr, knownWp };
    } catch (_) {
      return null;
    }
  }

  function sanitizeBlogHtml(rawHtml) {
    if (!rawHtml) return '';
    try {
      const doc = new DOMParser().parseFromString(String(rawHtml), 'text/html');
      const DROP_TAGS = new Set([
        'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM',
        'FIGURE', 'FIGCAPTION', 'IMG', 'PICTURE', 'SVG', 'VIDEO', 'AUDIO', 'NOSCRIPT',
      ]);
      const KEEP_TAGS = new Set([
        'P', 'BR', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'STRONG', 'B', 'EM', 'I', 'A',
      ]);

      const walk = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          return formatScriptHtml(node.nodeValue || '');
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const tag = node.tagName;
        if (DROP_TAGS.has(tag)) return '';
        const cls = String(node.className || '');
        if (/sharedaddy|jp-relatedposts|sd-sharing|wpcnt|wp-caption/i.test(cls)) return '';

        let inner = '';
        for (let i = 0; i < node.childNodes.length; i++) {
          inner += walk(node.childNodes[i]);
        }
        if (!KEEP_TAGS.has(tag)) return inner;
        if (tag === 'BR') return '<br />';

        const trimmedText = inner.replace(/<[^>]+>/g, '').replace(/\u00A0/g, ' ').trim();
        if (!trimmedText && tag !== 'BR') return '';

        if (tag === 'A') {
          const href = String(node.getAttribute('href') || '').trim();
          if (!/^https?:\/\//i.test(href)) return inner;
          return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
        }
        const outTag = tag === 'H2' ? 'h4' : tag.toLowerCase();
        return `<${outTag}>${inner}</${outTag}>`;
      };

      let html = '';
      for (let i = 0; i < doc.body.childNodes.length; i++) {
        html += walk(doc.body.childNodes[i]);
      }
      return html;
    } catch (_) {
      return '';
    }
  }

  async function fetchBlogPostPreview(urlStr, opts = {}) {
    if (!urlStr) return null;
    if (blogPostCache.has(urlStr)) return blogPostCache.get(urlStr);
    const cand = extractWpPostCandidate(urlStr);
    if (!cand || !cand.knownWp) {
      blogPostCache.set(urlStr, null);
      return null;
    }

    const wpApi = `${cand.origin}/wp-json/wp/v2/posts?slug=${encodeURIComponent(cand.slug)}&_fields=id,date,link,title,excerpt,content`;
    try {
      const resp = await fetch(wpApi);
      if (!resp.ok) {
        if (opts.explicit && opts.itemId) {
          recordRetrievalError({
            itemId: opts.itemId,
            source: 'Writeup API',
            url: wpApi,
            message: await formatFetchHttpError(resp),
          });
        }
        return null;
      }
      const arr = await resp.json();
      if (!Array.isArray(arr) || arr.length === 0) {
        blogPostCache.set(urlStr, null);
        return null;
      }
      const post = arr[0];
      const titleDoc = new DOMParser().parseFromString(
        String((post.title && post.title.rendered) || ''),
        'text/html'
      );
      const title = (titleDoc.body.textContent || '').trim();
      const bodyHtml = sanitizeBlogHtml(post.content && post.content.rendered);
      const result = {
        host: cand.host,
        url: (post.link && String(post.link)) || urlStr,
        date: String(post.date || '').slice(0, 10),
        title,
        bodyHtml,
      };
      if (opts.explicit && opts.itemId) {
        clearRetrievalError({ itemId: opts.itemId, source: 'Writeup API' });
      }
      blogPostCache.set(urlStr, result);
      return result;
    } catch (err) {
      if (opts.explicit && opts.itemId) {
        recordRetrievalError({
          itemId: opts.itemId,
          source: 'Writeup API',
          url: wpApi,
          message: formatFetchNetworkError(err),
        });
      }
      return null;
    }
  }

  function renderBlogWriteupSection(blogContainer, extLinksContainer, refs, itemSlug, itemId) {
    if (!blogContainer) return;
    const dedup = new Map();
    for (let i = 0; i < refs.length; i++) {
      const r = refs[i];
      if (!r || !r.uri) continue;
      const key = r.uri.replace(/\/+$/, '');
      if (!dedup.has(key)) dedup.set(key, r);
    }
    const uniqueRefs = [...dedup.values()];

    // Prioritize known blog writeups (e.g., shijualex.in)
    const blogRef = uniqueRefs.find((r) => {
      const c = extractWpPostCandidate(r.uri);
      return c && c.knownWp;
    });

    const otherRefs = uniqueRefs.filter((r) => r !== blogRef);

    const renderExternalLinks = (list) => {
      if (!extLinksContainer) return;
      if (!list.length) {
        extLinksContainer.innerHTML = '';
        return;
      }
      extLinksContainer.innerHTML = `
        <details class="modal-section modal-fold" open>
          <summary class="modal-section-title modal-fold-summary">External Sources &amp; Links</summary>
          <div class="modal-ext-sources">
            ${list
              .map((r) => {
                const lbl =
                  r.label && r.label !== 'Link' && r.label !== r.uri
                    ? `${r.label}: ${r.uri}`
                    : r.uri;
                return `<div><a href="${escapeHtml(r.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lbl)} ↗</a></div>`;
              })
              .join('')}
          </div>
        </details>
      `;
    };

    const targetBlogUrl = blogRef
      ? blogRef.uri
      : !state.hasLiveProxy && itemSlug
        ? `https://shijualex.in/${encodeURIComponent(itemSlug)}/`
        : '';

    renderExternalLinks(otherRefs);
    if (!targetBlogUrl) {
      blogContainer.innerHTML = '';
      return;
    }

    if (blogRef) {
      blogContainer.innerHTML = `
        <div class="blog-card blog-card-loading">
          <div class="blog-head">
            <span class="blog-label">Curator’s Writeup <span class="blog-host-note">· Loading post preview…</span></span>
            <a class="blog-ext-link" href="${escapeHtml(blogRef.uri)}" target="_blank" rel="noopener noreferrer">Open blog post ↗</a>
          </div>
        </div>
      `;
    }

    const activeItemId = state.modalItemId;
    fetchBlogPostPreview(targetBlogUrl, { explicit: Boolean(blogRef), itemId: itemId || activeItemId }).then((post) => {
      if (state.modalItemId !== activeItemId) return;
      if (!post || !post.bodyHtml) {
        blogContainer.innerHTML = '';
        renderExternalLinks(uniqueRefs);
        return;
      }

      const isLong = post.bodyHtml.length > 680;
      blogContainer.innerHTML = `
        <details class="blog-card modal-fold" open>
          <summary class="blog-head modal-fold-summary">
            <span class="blog-label">
              Curator’s Writeup
              <span class="blog-host-note">· ${escapeHtml(post.host)}${post.date ? ' · ' + escapeHtml(post.date) : ''}</span>
            </span>
            <a class="blog-ext-link" href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer">Read on ${escapeHtml(post.host)} ↗</a>
          </summary>
          ${post.title ? `<div class="blog-post-title">${formatScriptHtml(post.title)}</div>` : ''}
          <div class="blog-post-body${isLong ? ' is-clamped' : ''}" id="blog-post-body">${post.bodyHtml}</div>
          ${
            isLong
              ? '<button type="button" class="blog-toggle-btn" id="blog-toggle-btn">Read full writeup ▾</button>'
              : ''
          }
        </details>
      `;

      const toggleBtn = blogContainer.querySelector('#blog-toggle-btn');
      const bodyEl = blogContainer.querySelector('#blog-post-body');
      if (toggleBtn && bodyEl) {
        toggleBtn.addEventListener('click', () => {
          const expanded = !bodyEl.classList.toggle('is-clamped');
          toggleBtn.textContent = expanded ? 'Show less ▴' : 'Read full writeup ▾';
        });
      }
    });
  }

  // -------------------------------------------------------------------------
  // OCR Text Layer (line-level page text from the independent Gpura Corpus)
  //
  // gpura.org has no full-text API, so page text comes from the Gpura Corpus
  // project (https://beniza.github.io/gpura-corpus/), which places each line of
  // machine-read text on its scan. Its static, CORS-enabled JSON:
  //   specimen/index.json             the books it covers (a subset of the archive)
  //   specimen/<book>/book.json       which pages (IIIF canvases) of a book have text
  //   specimen/<book>/data/p011.json  regions and lines with [x, y, w, h] scan boxes
  // -------------------------------------------------------------------------

  const OCR_CORPUS_SITE = 'https://beniza.github.io/gpura-corpus/';
  const OCR_CORPUS_DATA = `${OCR_CORPUS_SITE}specimen/`;
  const OCR_ERROR_SOURCE = 'OCR text';
  // Where the text of a line comes from (the corpus records this per line)
  const OCR_SOURCE_LABELS = {
    gpura: "Gpura's own text (machine-made)",
    sarvam: 'Sarvam AI (Sarvam Vision OCR)',
    ai: 'Vision LLM line-crop fallback (model not listed in corpus feed)',
    tesseract: 'Tesseract OCR only',
    reviewed: 'Checked line by line by an AI model',
    'ia-ocr': 'Internet Archive (auto-OCR)',
    wikisource: 'Wikisource (proofread)',
    hocr: 'Archive hOCR',
    'srite-text': 'SRITE scholarly edition & translation',
    'custom-md': 'Alternate OCR (.md)',
  };
  // Corpus region type -> text style in the pane (anything else reads as a paragraph)
  const OCR_REGION_CLASSES = {
    heading: 'ocr-heading',
    table: 'ocr-table',
    'page-number': 'ocr-furniture',
    header: 'ocr-furniture',
    footer: 'ocr-furniture',
    marginalia: 'ocr-margin',
    'annotation-graphic': 'ocr-margin',
  };
  const OCR_MAX_ALIAS_LOOKUPS = 8;
  const OCR_PAGE_CACHE_MAX = 160;

  let ocrIndexPromise = null;
  let ocrIndexReady = null; // { bySlug: Map<gpura.org slug, corpus book id> } once loaded
  const ocrBookCache = new Map(); // corpus book id -> Promise<book page index>
  const ocrPageCache = new Map(); // "<book id>/<page id>" -> Promise<normalized page>
  const ocrBookFullTextCache = new Map(); // corpus book id -> Promise<Array<searchable page>>

  // Fetches corpus JSON, rejecting with an Error that carries a readable
  // `message` (e.g. "HTTP 404 Not Found") and the failing `url`.
  async function fetchOcrJson(url) {
    let resp;
    try {
      resp = await fetch(url);
    } catch (err) {
      const netErr = new Error(formatFetchNetworkError(err));
      netErr.url = url;
      throw netErr;
    }
    if (!resp.ok) {
      const httpErr = new Error(await formatFetchHttpError(resp));
      httpErr.url = url;
      throw httpErr;
    }
    try {
      return await resp.json();
    } catch (_) {
      const parseErr = new Error('Unexpected non-JSON response');
      parseErr.url = url;
      throw parseErr;
    }
  }

  // "https://gpura.org/items/1957-sir-isaac-newton/" -> "1957-sir-isaac-newton"
  function gpuraSlugFromItemUrl(url) {
    const m = String(url || '').match(/\/items?\/([^/?#]+)/);
    if (!m) return '';
    try {
      return decodeURIComponent(m[1]);
    } catch (_) {
      return m[1];
    }
  }

  function loadOcrBook(corpusItem) {
    if (ocrBookCache.has(corpusItem)) return ocrBookCache.get(corpusItem);
    const url = `${OCR_CORPUS_DATA}${encodeURIComponent(corpusItem)}/book.json`;
    const promise = fetchOcrJson(url).then((raw) => {
      const indexed = P.indexOcrBookPages(raw);
      return {
        corpusItem,
        pagesByCanvas: indexed.pagesByCanvas,
        textCanvases: indexed.textCanvases,
        textCanvasSet: new Set(indexed.textCanvases),
        gpuraSlug: gpuraSlugFromItemUrl(raw && raw.gpura_item),
        titleEn: String((raw && (raw.title_en || raw.title)) || corpusItem),
        status: String((raw && raw.summary && raw.summary.status) || ''),
        tei: String((raw && raw.tei) || '').trim(),
      };
    });
    // A failed load is not kept, so a later retry fetches again
    promise.catch(() => ocrBookCache.delete(corpusItem));
    ocrBookCache.set(corpusItem, promise);
    return promise;
  }

  /**
   * Loads searchable OCR text for every text-bearing page of a corpus book.
   * Uses the single combined TEI XML file (`book.tei`, typically `tei-source.txt`)
   * in one HTTP fetch, falling back to batched `data/pNNN.json` loads if absent.
   */
  function loadOcrBookFullText(corpusItem, book) {
    if (!corpusItem) return Promise.resolve([]);
    if (ocrBookFullTextCache.has(corpusItem)) return ocrBookFullTextCache.get(corpusItem);
    const promise = (async () => {
      const resolvedBook = book || (await loadOcrBook(corpusItem));
      const teiRel = resolvedBook && resolvedBook.tei ? resolvedBook.tei.replace(/^\/+/, '') : '';
      if (teiRel) {
        const teiUrl = /^https?:\/\//i.test(teiRel)
          ? teiRel
          : `${OCR_CORPUS_DATA}${encodeURIComponent(corpusItem)}/${teiRel}`;
        try {
          const resp = await fetch(teiUrl);
          if (resp.ok) {
            const xmlText = await resp.text();
            const parsed = P.parseOcrTeiPages(xmlText, resolvedBook.pagesByCanvas);
            if (parsed.length > 0) return parsed;
          }
        } catch (_) {}
      }
      // Fallback: batch-load per-page JSONs when TEI file is missing or unreachable
      const canvases = (resolvedBook && resolvedBook.textCanvases) || [];
      const entries = [];
      const concurrency = 8;
      let cursor = 0;
      const worker = async () => {
        while (cursor < canvases.length) {
          const idx = cursor++;
          const canvas = canvases[idx];
          const info = resolvedBook.pagesByCanvas.get(canvas);
          if (!info || !info.id) continue;
          try {
            const pageData = await loadOcrPage(corpusItem, info.id);
            entries.push({ pageId: info.id, canvas, pageData });
          } catch (_) {}
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, canvases.length) }, worker));
      return P.buildOcrSearchPagesFromJson(entries);
    })();
    promise.catch(() => ocrBookFullTextCache.delete(corpusItem));
    ocrBookFullTextCache.set(corpusItem, promise);
    return promise;
  }

  /**
   * Loads the list of books the corpus covers and maps them to gpura.org slugs.
   * Nearly all corpus book ids are the gpura.org slug itself. The few that are
   * not (e.g. corpus `american-aikyanadu-1971` is gpura.org
   * `1971-american-aikyanadinte-charithram`) are resolved through the IIIF image
   * prefix in the index or the gpura.org link in their `book.json`.
   */
  function loadOcrCorpusIndex() {
    if (ocrIndexPromise) return ocrIndexPromise;
    ocrIndexPromise = (async () => {
      const list = await fetchOcrJson(`${OCR_CORPUS_DATA}index.json`);
      const entries = Array.isArray(list) ? list : [];
      const bySlug = new Map();
      const byId = new Map();
      const unresolved = [];
      for (let i = 0; i < entries.length; i++) {
        const corpusItem = String((entries[i] && entries[i].item) || '').trim();
        if (!corpusItem) continue;
        bySlug.set(corpusItem, corpusItem);
        byId.set(corpusItem, entries[i]);
        if (ITEMS_BY_SLUG.has(corpusItem)) continue;
        // ".../iiif/3/<slug>__" -> "<slug>"
        const prefix = String(entries[i].image_base || '').match(/\/iiif\/\d+\/([^/]+?)__$/);
        let iiifSlug = '';
        if (prefix) {
          try {
            iiifSlug = decodeURIComponent(prefix[1]);
          } catch (_) {
            iiifSlug = prefix[1];
          }
        }
        if (iiifSlug && ITEMS_BY_SLUG.has(iiifSlug)) {
          bySlug.set(iiifSlug, corpusItem);
        } else {
          unresolved.push(corpusItem);
        }
      }
      await Promise.all(
        unresolved.slice(0, OCR_MAX_ALIAS_LOOKUPS).map(async (corpusItem) => {
          try {
            const book = await loadOcrBook(corpusItem);
            if (book.gpuraSlug) bySlug.set(book.gpuraSlug, corpusItem);
          } catch (_) {}
        })
      );
      ocrIndexReady = { bySlug, byId };
      // Merge live gpura-corpus OCR page/language metadata into catalog items so
      // any newly added corpus books appear immediately in the OCR category facet.
      const liveSummary = {};
      for (let i = 0; i < entries.length; i++) {
        const ent = entries[i];
        const cid = String((ent && ent.item) || '').trim();
        const pgs = Number(ent && ent.pages) || 0;
        if (!cid || pgs <= 0) continue;
        const tot = Number(ent && ent.pages_total) || pgs;
        const lg = String((ent && ent.language_group) || '').trim();
        const sCodes =
          lg === 'Malayalam'
            ? ['ml']
            : lg === 'English'
              ? ['en']
              : lg === 'Malayalam+English'
                ? ['ml', 'en']
                : lg === 'German'
                  ? ['de']
                  : null;
        const matchedSlugs = [cid];
        bySlug.forEach((val, sl) => {
          if (val === cid && sl !== cid) matchedSlugs.push(sl);
        });
        const rawSources = ent && ent.sources && typeof ent.sources === 'object' ? ent.sources : null;
        const engList = rawSources
          ? Object.entries(rawSources)
              .filter(([k, cnt]) => String(k || '').trim() && Number(cnt) > 0)
              .sort((a, b) => Number(b[1]) - Number(a[1]))
              .map(([k]) => String(k).trim().toLowerCase())
          : [];
        for (let mi = 0; mi < matchedSlugs.length; mi++) {
          const sl = matchedSlugs[mi];
          const it = ITEMS_BY_SLUG.get(sl);
          const langs =
            sCodes ||
            (it && Array.isArray(it.langs) && it.langs.filter((x) => x && x !== 'und').length
              ? it.langs.filter((x) => x && x !== 'und')
              : ['ml']);
          const sumRec = tot > pgs ? { p: pgs, s: langs, t: tot } : { p: pgs, s: langs };
          if (engList.length) sumRec.e = engList;
          liveSummary[sl] = sumRec;
        }
      }
      if (applyGpuraOcrSummary(liveSummary)) {
        renderInsightsAndCharts();
      }
      return ocrIndexReady;
    })();
    // A failed load is forgotten, so the next opened item tries again
    ocrIndexPromise.catch(() => {
      ocrIndexPromise = null;
    });
    return ocrIndexPromise;
  }

  // Corpus book id for a gpura.org slug, or '' (also '' while the index is not loaded yet)
  function lookupOcrCorpusItem(slug) {
    if (!slug || !ocrIndexReady) return '';
    return ocrIndexReady.bySlug.get(slug) || '';
  }

  function loadOcrPage(corpusItem, pageId) {
    const key = `${corpusItem}/${pageId}`;
    if (ocrPageCache.has(key)) return ocrPageCache.get(key);
    const url = `${OCR_CORPUS_DATA}${encodeURIComponent(corpusItem)}/data/${encodeURIComponent(pageId)}.json`;
    const promise = fetchOcrJson(url).then(P.normalizeOcrPage);
    promise.catch(() => ocrPageCache.delete(key));
    ocrPageCache.set(key, promise);
    if (ocrPageCache.size > OCR_PAGE_CACHE_MAX) {
      // Maps keep insertion order, so this drops the oldest page
      ocrPageCache.delete(ocrPageCache.keys().next().value);
    }
    return promise;
  }

  // Active document viewer controls (bound while an item viewer is mounted)
  let activeViewerControls = null;

  // Lazy PDF.js loader (only fetched when user views a PDF in annotatable mode)
  const PDFJS_CDN_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build';
  let pdfJsLibPromise = null;
  let pdfWorkerBlobUrl = null;

  function loadPdfJsLib() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfJsLibPromise) return pdfJsLibPromise;
    pdfJsLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `${PDFJS_CDN_BASE}/pdf.min.js`;
      script.async = true;
      script.onload = async () => {
        if (!window.pdfjsLib) {
          reject(new Error('PDF.js did not initialize'));
          return;
        }
        try {
          if (!pdfWorkerBlobUrl) {
            const resp = await fetch(`${PDFJS_CDN_BASE}/pdf.worker.min.js`);
            if (resp.ok) {
              const code = await resp.text();
              pdfWorkerBlobUrl = URL.createObjectURL(
                new Blob([code], { type: 'application/javascript' })
              );
            }
          }
          if (pdfWorkerBlobUrl) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerBlobUrl;
          }
        } catch (_) {
          // PDF.js falls back cleanly if worker fetch fails.
        }
        resolve(window.pdfjsLib);
      };
      script.onerror = () => {
        pdfJsLibPromise = null;
        reject(new Error('Could not load PDF.js'));
      };
      document.head.appendChild(script);
    });
    return pdfJsLibPromise;
  }

  const ANNOT_PALETTE = {
    r: { label: 'Crimson', stroke: '#d63333', fill: 'rgba(214, 51, 51, 0.12)' },
    s: { label: 'Saffron', stroke: '#d97706', fill: 'rgba(217, 119, 6, 0.14)' },
    g: { label: 'Green', stroke: '#1f8a4c', fill: 'rgba(31, 138, 76, 0.13)' },
    t: { label: 'Teal', stroke: '#1f7a8c', fill: 'rgba(31, 122, 140, 0.13)' },
    b: { label: 'Blue', stroke: '#2563eb', fill: 'rgba(37, 99, 235, 0.12)' },
    p: { label: 'Purple', stroke: '#6d28d9', fill: 'rgba(109, 40, 217, 0.12)' },
    m: { label: 'Magenta', stroke: '#c026d3', fill: 'rgba(192, 38, 211, 0.12)' },
    k: { label: 'Navy', stroke: '#1b2a41', fill: 'rgba(27, 42, 65, 0.12)' },
  };

  /**
   * Renders a full-width Zoomable & Annotatable Document Viewer inside the modal:
   *  - IIIF Deep-Zoom Pages mode (default when IIIF scans exist)
   *  - Annotatable PDF Canvas mode via PDF.js (byte-range streaming via local
   *    proxy or direct CORS, with seamless fallback to native browser PDF iframe)
   *  - Resolution-independent SVG annotations (Box, Underline, Arrow) shared
   *    across Pages and PDF views and encoded losslessly into compact permalinks
   *  - True Fullscreen mode for BOTH Pages and PDF views, with Copy Permalink
   *    available in both modal and fullscreen headers.
   */
  function renderDocumentViewer(container, opts) {
    if (!container) return;
    const {
      itemId,
      itemSource = 'gpura',
      pageBases,
      iiifManifest,
      pdfFile,
      itemTitle,
      itemSlug,
      ocrProvider = null,
      suppressAutoOcr = false,
      sourceAction = null,
      deepLink,
      savedView,
      fromPopstate = false,
    } = opts;
    const isGpuraItem = itemSource === 'gpura';
    const hasIiif = Array.isArray(pageBases) && pageBases.length > 0;
    const hasPdf = Boolean(pdfFile && pdfFile.url && !pdfFile.corsBlocked);
    if (!hasIiif && !hasPdf) return;

    let activeDeepLink = deepLink || null;
    let viewerMounted = false;
    const resumeView = !activeDeepLink && savedView ? savedView : null;
    const iiifTotal = hasIiif ? pageBases.length : 0;
    let totalPages = iiifTotal;
    const INITIAL_THUMBS = 14;
    let shownThumbs = Math.min(INITIAL_THUMBS, iiifTotal);
    const preferredMode =
      (deepLink && deepLink.viewMode) || (resumeView && resumeView.mode) || '';
    let mode =
      preferredMode === 'pdf' && hasPdf
        ? 'pdf'
        : hasIiif
          ? 'iiif'
          : 'pdf';
    let pdfUseNative = false;
    let activeIdx = 0; // 0-based requested/selected page index
    let displayedIdx = -1; // 0-based page index currently rendered on screen
    let browseDir = 1; // +1 forward, -1 backward browsing momentum for smart prefetch
    let iiifLoadSeq = 0;
    let iiifLoadingActive = false;
    let iiifPrefetchSeq = 0;
    let iiifPrefetchTimer = null;
    let iiifPrefetchActiveCount = 0;
    let thumbHoverTimer = null;
    let initialStripDeferred = true;
    let stripDeferTimer = null;
    let flushDeferredStrip = () => {};
    const IIIF_CACHE_MAX = 24;
    const iiifImgCache = new Map(); // url -> { img, idx, res } (decoded in RAM)
    const iiifInflight = new Map(); // url -> Promise<HTMLImageElement>
    let zoomPct =
      (deepLink && deepLink.zoom) || (resumeView && resumeView.zoom) || 100;
    let fitMode = zoomPct === 100 ? 'width' : null; // 'width' (horizontal fit) | 'height' (vertical fit) | null (manual zoom)
    const desiredIiifRes = (pct) => (pct >= 300 ? Infinity : pct >= 140 ? 2400 : 1100);
    let currentImgRes = desiredIiifRes(zoomPct);
    let nativePdfLoaded = false;
    let resolvedDirectPdfUrl = '';
    let pdfDoc = null;
    let pdfLoadingPromise = null;
    let pdfRenderTask = null;
    let pdfPrefetchTask = null;
    let pdfPrefetchTimer = null;
    let pdfPrefetchSeq = 0;
    const PDF_CACHE_MAX = 10;
    const pdfCanvasCache = new Map(); // "idx:desiredPxW" -> { idx, canvas, baseW, baseH }
    let pdfRenderSeq = 0;
    let pdfCanvasRenderTimer = null;
    let lastPdfRenderKey = '';
    let destroyed = false;

    // OCR text pane state (unified across Gpura Corpus, Wikisource, IA, BSB hOCR, and custom .md)
    let builtinOcrProvider = ocrProvider || null;
    let customMdProvider = null;
    let activeOcrProvider = builtinOcrProvider;
    let ocrCorpusItem = activeOcrProvider ? activeOcrProvider.id : ''; // truthy once an OCR provider covers this item
    let msAutoOcrSuppressed = false;
    let customMdLoading = false;
    let customMdError = '';
    let customMdLastUrl = String((deepLink && deepLink.ocrMdUrl) || '').trim();
    const deepLinkOcrMdUrl = customMdLastUrl;
    const deepLinkOcrMdOffset = Number.isFinite(Number(deepLink && deepLink.ocrMdOffset))
      ? Math.round(Number(deepLink.ocrMdOffset))
      : 0;
    let refOcrBookPromise = null;
    const refOcrPageCache = new Map();
    const scanGrayCache = new Map(); // pageIdx -> Promise<{ gray, width, height } | null>
    let ocrBook = null; // which pages (IIIF canvases) of the book have text
    let ocrBookLoading = false;
    let ocrBookError = null;
    let ocrPaneOpen = false;
    let ocrPageData = null; // normalized text of the page the pane shows (cleaned for raw auto-OCR)
    let ocrPageRawData = null; // unfiltered normalized OCR page for raw toggle & stable permalink indices
    let ocrPageFilterStats = null; // { hiddenLines, trimmedLines, totalRawLines }
    let ocrShowRaw = false; // toggled per viewer session via the subtle OCR filter bar
    let ocrPageCanvas = 0; // 1-based page number the pane currently describes
    let zoomScrollRaf = 0;
    let ocrLoadSeq = 0;
    let ocrLoadingTimer = null;
    let ocrHoverLineId = '';
    let ocrSelectedLineId = '';
    let ocrSourceHighlight = '';
    let ocrErrorRetry = null;
    let ocrErrorLine = '';
    let ocrHoverRaf = 0;
    let ocrPointer = null;
    let ocrDownPt = null;
    let ocrAlignPadTop = 0;
    let ocrAlignPadBottom = 0;
    let syncOcrFontSize = () => {};
    let pendingOcrRestore =
      resumeView &&
      (resumeView.ocrScrollTop > 0 || resumeView.ocrAlignPadTop > 0 || resumeView.ocrAlignPadBottom > 0)
        ? {
            page: resumeView.page || 1,
            scrollTop: resumeView.ocrScrollTop || 0,
            padTop: resumeView.ocrAlignPadTop || 0,
            padBottom: resumeView.ocrAlignPadBottom || 0,
          }
        : null;
    let ocrSearchOpen = false;
    let annotDrawerOpen = false;
    let stripUserHidden = safeReadStorage(STORAGE_KEY_STRIP_OPEN) !== '1';

    // Shared normalized annotations across all pages of this item (scan and OCR text)
    const annotations = Array.isArray(deepLink && deepLink.annotations)
      ? deepLink.annotations.map((a) => ({
          ...a,
          ...(a && a.ocrRange ? { ocrRange: { ...a.ocrRange } } : {}),
          ...(a && a.ocrRange2 ? { ocrRange2: { ...a.ocrRange2 } } : {}),
        }))
      : [];
    const annotHistory = AnnotHistory
      ? AnnotHistory.createAnnotHistory(annotations, (deepLink && deepLink.page) || 1)
      : null;
    const initialOcrHighlight = String((deepLink && deepLink.ocrHighlight) || '').trim();
    const deepLinkHasOcrAnns = Boolean(
      deepLink &&
        (annotations.some((a) => a && (a.target === 'ocr' || a.target2 === 'ocr')) ||
          (Number.isInteger(deepLink.ocrLineIdx) && deepLink.ocrLineIdx >= 0) ||
          Boolean(deepLink.ocrSel) ||
          Boolean(initialOcrHighlight))
    );
    let activeOcrCharSel = null; // { lineIdx, start, end } UTF-16 offsets inside active OCR line
    let suppressPopoverHideOnScroll = false;
    let pendingDeepOcrLineIdx =
      deepLink && Number.isInteger(deepLink.ocrLineIdx) && deepLink.ocrLineIdx >= 0
        ? deepLink.ocrLineIdx
        : -1;
    let pendingDeepOcrSel =
      deepLink && deepLink.ocrSel && typeof deepLink.ocrSel === 'object'
        ? {
            lineIdx: Number(deepLink.ocrSel.lineIdx),
            start: Number(deepLink.ocrSel.start),
            end: Number(deepLink.ocrSel.end),
          }
        : null;
    let viewportRestoreInFlight = false;
    let maybeApplyPendingDeepOcrState = () => {};
    let ignoreNextScroll = { scan: null, ocr: null };
    let suppressScrollSyncUntil = 0;
    let programmaticScroll = null; // { target: 'scan'|'ocr', destTop: number, expiresAt: number }
    const markIgnoredScroll = (pane, destTop) => {
      ignoreNextScroll[pane] = { top: Math.round(destTop), expiresAt: Date.now() + 450 };
    };
    const markProgrammaticScroll = (target, destTop, maxMs = 1200) => {
      programmaticScroll = { target, destTop: Math.round(destTop), expiresAt: Date.now() + maxMs };
    };
    const suppressScrollSyncFor = (ms = 260) => {
      suppressScrollSyncUntil = Math.max(suppressScrollSyncUntil, Date.now() + ms);
    };
    let syncPaneScroll = () => {};
    let activeTool = 'pan'; // 'pan' | 'b' | 'u' | 'a' | 't'
    let activeColor = 'r';
    let selectedAnnotIdx = -1;
    let draftAnnot = null;
    let aspectH = 1414; // Updated dynamically from loaded page natural aspect ratio
    let ocrAspectH = 1000; // Updated dynamically from rendered OCR text surface dimensions

    const modalCard = elModalBackdrop ? elModalBackdrop.querySelector('.item-modal') : null;
    const modalScrollEl = elModalBackdrop ? elModalBackdrop.querySelector('.modal-scroll') : null;
    const isExpanded = () => Boolean(modalCard && modalCard.classList.contains('is-expanded'));

    const initialCountLabel = hasIiif
      ? `(${iiifTotal.toLocaleString()} ${iiifTotal === 1 ? 'page' : 'pages'})`
      : '(PDF)';

    // ---- Scan display adjustments ("Adjust" panel; see src/viewer/scan_filters.js) ----
    const initialAdjustState = loadBookScanAdjust(itemId);
    let bookScanAdjust = initialAdjustState.book; // non-null when "Apply to all scans in this book" is active
    const pageScanAdjusts = initialAdjustState.pages; // Map<0-based pageIdx, normalized adj>
    let adjustHistory = initialAdjustState.history; // 2-slot recent non-default adjustments across pages/books
    const effectiveAdjustForPage = (idx) => {
      if (Number.isInteger(idx) && idx >= 0 && pageScanAdjusts.has(idx)) {
        return pageScanAdjusts.get(idx);
      }
      return bookScanAdjust ? { ...bookScanAdjust } : ScanFilters.defaultAdjust();
    };
    let scanAdjust = effectiveAdjustForPage(activeIdx);
    let syncAdjustPanel = () => {};
    const fmtAdjustVal = (ctrl, v) => (v > 0 && ctrl.min < 0 ? `+${v}` : v < 0 ? `\u2212${Math.abs(v)}` : String(v));
    const renderAdjustRowHtml = (c) => `
      <label class="doc-adjust-row" title="${escapeHtml(c.hint)}">
        <span class="doc-adjust-label">${c.label}</span>
        <input type="range" class="doc-adjust-range" data-adjust-key="${c.key}" min="${c.min}" max="${c.max}" step="1" value="${scanAdjust[c.key]}" aria-label="${c.label}" />
        <output class="doc-adjust-val" data-adjust-val="${c.key}">${fmtAdjustVal(c, scanAdjust[c.key])}</output>
      </label>`;
    const CORE_ADJUST_KEYS = ['exposure', 'contrast', 'clarity', 'sharpen', 'cleanPaper'];
    const FINE_ADJUST_KEYS = ['highlights', 'shadows', 'dehaze', 'vibrance'];
    const coreAdjustControls = CORE_ADJUST_KEYS.map((k) => ScanFilters.CONTROL_BY_KEY[k]).filter(Boolean);
    const fineAdjustControls = FINE_ADJUST_KEYS.map((k) => ScanFilters.CONTROL_BY_KEY[k]).filter(Boolean);
    const fineAdjustChanged = fineAdjustControls.some((c) => scanAdjust[c.key] !== c.def);
    const adjustRowsHtml = `
      <div class="doc-adjust-group" role="group" aria-label="Core scan adjustments">
        ${coreAdjustControls.map(renderAdjustRowHtml).join('')}
      </div>
      <details class="doc-adjust-fine"${fineAdjustChanged ? ' open' : ''}>
        <summary class="doc-adjust-fine-summary">Fine tone (${fineAdjustControls.length} sliders)</summary>
        <div class="doc-adjust-group" role="group" aria-label="Fine tone adjustments">
          ${fineAdjustControls.map(renderAdjustRowHtml).join('')}
        </div>
      </details>`;

    const ICO_FIT_H =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8h12M4.8 5.2 2 8l2.8 2.8M11.2 5.2 14 8l-2.8 2.8"/></svg>';
    const ICO_FIT_V =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v12M5.2 4.8 8 2l2.8 2.8M5.2 11.2 8 14l2.8-2.8"/></svg>';
    const ICO_ANNOT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.2 2.4a1.6 1.6 0 0 1 2.3 2.3L5.6 12.6 2.5 13.5l.9-3.1 7.8-8Z"/></svg>';
    const ICO_ROT_LEFT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8a6 6 0 1 0 6-6 6.5 6.5 0 0 0-4.49 1.83L2 5.33"/><path d="M2 2v3.33h3.33"/></svg>';
    const ICO_ROT_RIGHT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 8a6 6 0 1 1-6-6c1.68 0 3.29.67 4.49 1.83L14 5.33"/><path d="M14 2v3.33h-3.33"/></svg>';
    const ICO_THUMBS =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="6.8" rx="1"/><rect x="2" y="11.3" width="2.8" height="2.4" rx="0.4"/><rect x="6.6" y="11.3" width="2.8" height="2.4" rx="0.4"/><rect x="11.2" y="11.3" width="2.8" height="2.4" rx="0.4"/></svg>';
    const ICO_PDF =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2h5.2L13 5.8V14H4V2Z"/><path d="M9 2v4h4M6.2 9.5h3.6M6.2 11.7h2.4"/></svg>';
    const ICO_PAGES =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="3" width="8.2" height="10.2" rx="1"/><path d="M10.4 5.2h2.4a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6.2a1 1 0 0 1-1-1v-.2"/></svg>';
    const ICO_OCR_TEXT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1.4"/><path d="M5 5.6h6M5 8.2h6M5 10.8h3.8"/></svg>';
    const ICO_MD_FILE =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.2h5.2l3.3 3.3v8.3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z"/><path d="M9.2 2.2v3.3h3.3"/><path d="M8 12V7.6M6.1 9.5 8 7.6l1.9 1.9"/></svg>';
    const ICO_COPY =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.2" y="5.2" width="8.2" height="8.6" rx="1.1"/><path d="M10.8 5.2V3.3a1 1 0 0 0-1-1H3.6a1 1 0 0 0-1 1v6.6a1 1 0 0 0 1 1h1.6"/></svg>';
    const ICO_SCRIPT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 4.2h6M5.2 2.6v1.6M3.4 4.2c.4 2.4 1.8 4.4 4 5.4M7.2 4.2c-.5 2.4-2 4.4-4.4 5.6"/><path d="M8.8 13.4 11.2 7l2.4 6.4M9.6 11.4h3.2"/></svg>';
    const ICO_SUGGEST =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2.5v11M3 3.2h8.5l-1.8 3 1.8 3H3"/></svg>';
    const ICO_ADJUST =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h5.5M11 4h3M2 8h1.5M7 8h7M2 12h6.5M12 12h2"/><circle cx="9.25" cy="4" r="1.6"/><circle cx="5.25" cy="8" r="1.6"/><circle cx="10.25" cy="12" r="1.6"/></svg>';
    const ICO_FS_ENTER =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>';
    const ICO_FS_EXIT =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.5V6H2.5M10 2.5V6h3.5M13.5 10H10v3.5M2.5 10H6v3.5"/></svg>';
    const ICO_TRASH =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 4.4h10.4M6 4.4V3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.4M4.4 4.4l.6 8.6a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8.6"/></svg>';
    const ICO_UNDO =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 6.4h6.6a3.4 3.4 0 1 1 0 6.8H7.2"/><path d="M5.8 3.8 3.2 6.4 5.8 9"/></svg>';
    const ICO_REDO =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.8 6.4H6.2a3.4 3.4 0 1 0 0 6.8h2.6"/><path d="M10.2 3.8 12.8 6.4 10.2 9"/></svg>';
    const ICO_MORE =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.2" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.8" cy="8" r="1.25"/></svg>';
    const ICO_CHEVRON_UP =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 10 4.5-4.5L12.5 10"/></svg>';
    const ICO_CHEVRON_DOWN =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg>';

    container.innerHTML = `
      <div class="modal-section doc-viewer-section" id="doc-viewer-section">
        <div class="doc-fs-reveal-pill" id="doc-fs-reveal-pill" aria-hidden="true">
          <button type="button" class="doc-fs-reveal-btn" id="doc-fs-reveal-bar-btn" title="Show toolbar" aria-label="Show toolbar">
            <span class="doc-fs-reveal-page" id="doc-fs-reveal-page">1 / ${totalPages || '…'}</span>
            ${ICO_CHEVRON_DOWN}
          </button>
          <button type="button" class="doc-fs-reveal-exit" id="doc-fs-reveal-exit-btn" title="Exit fullscreen (Esc)" aria-label="Exit fullscreen">${ICO_FS_EXIT}</button>
        </div>
        <div class="doc-fs-head">
          <span class="doc-fs-head-title">${formatScriptHtml(itemTitle)} <span class="iiif-count-note" id="doc-count-note">${initialCountLabel}</span></span>
        </div>

        <div class="iiif-zoom-panel">
          <div class="iiif-zoom-bar" id="iiif-zoom-bar" role="toolbar" aria-label="Document controls">
            <div class="doc-bar-nav-group">
              <div class="iiif-zoom-nav">
                <button type="button" class="modal-nav-btn" id="iiif-prev" title="Previous page (←)" aria-label="Previous page">‹</button>
                <span class="doc-page-jump">
                  <input type="number" id="doc-page-input" class="doc-page-input" min="1" max="${Math.max(1, totalPages)}" value="1" aria-label="Jump to page number" />
                  <span class="doc-page-total" id="doc-page-total">/ ${totalPages || '…'}</span>
                </span>
                <button type="button" class="modal-nav-btn" id="iiif-next" title="Next page (→)" aria-label="Next page">›</button>
              </div>
              <span class="doc-bar-sep doc-view-sep${hasIiif ? '' : ' is-hidden'}" aria-hidden="true"></span>
              <div class="doc-view-controls">
                <button type="button" class="doc-tool-btn doc-strip-btn${hasIiif && mode === 'iiif' ? '' : ' is-hidden'}${!stripUserHidden ? ' is-active' : ''}" id="doc-strip-toggle-btn" aria-pressed="${String(!stripUserHidden)}" title="${stripUserHidden ? 'Show page thumbnails' : 'Hide page thumbnails'}" aria-label="${stripUserHidden ? 'Show page thumbnails' : 'Hide page thumbnails'}">${ICO_THUMBS}<span class="doc-ribbon-label">Thumbnails</span></button>
                ${
                  hasIiif && hasPdf
                    ? `<button type="button" class="doc-tool-btn doc-mode-btn" id="doc-mode-toggle-btn" title="${mode === 'iiif' ? 'Switch to PDF view' : 'Switch to Pages view'}" aria-label="${mode === 'iiif' ? 'Switch to PDF view' : 'Switch to Pages view'}">${mode === 'iiif' ? ICO_PDF : ICO_PAGES}<span class="doc-ribbon-label">${mode === 'iiif' ? 'PDF' : 'Pages'}</span></button>`
                    : ''
                }
              </div>
              <span class="doc-bar-sep doc-annot-sep" aria-hidden="true"></span>
              <div class="doc-annot-cluster">
                <button type="button" class="doc-tool-btn doc-annot-toggle" id="doc-annot-toggle" aria-expanded="false" aria-controls="doc-annot-bar" title="Annotate (B/L/T): draw boxes, lines, and notes" aria-label="Annotate">
                  ${ICO_ANNOT}<span class="doc-ribbon-label">Annotate</span>
                  <span class="doc-annot-badge is-hidden" id="doc-annot-badge"></span>
                </button>
                <div class="doc-annot-bar is-hidden" id="doc-annot-bar" role="group" aria-label="Page annotation tools">
                  <div class="doc-annot-tools" role="group" aria-label="Annotation tools">
                    <button type="button" class="doc-tool-btn" data-annot-tool="b" aria-pressed="false" title="Box (B): drag on scan or OCR text" aria-label="Box tool">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.2"/></svg>
                      <span class="doc-ribbon-label">Box</span>
                    </button>
                    <button type="button" class="doc-tool-btn" data-annot-tool="u" aria-pressed="false" title="Line (L): drag across scan or OCR; select to toggle arrows" aria-label="Line tool">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M2.8 13.2 13.2 2.8"/></svg>
                      <span class="doc-ribbon-label">Line</span>
                    </button>
                    <button type="button" class="doc-tool-btn" data-annot-tool="t" aria-pressed="false" title="Text (T): click to add a note or U+ Chars breakdown" aria-label="Text tool">
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 3.5h10M8 3.5v9M5.8 12.5h4.4"/></svg>
                      <span class="doc-ribbon-label">Text</span>
                    </button>
                  </div>
                  <div class="doc-annot-colors" role="group" aria-label="Annotation color">
                    <button type="button" class="doc-color-btn is-active" data-annot-color="r" style="--swatch:#d63333" title="Crimson" aria-label="Crimson"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="s" style="--swatch:#d97706" title="Saffron" aria-label="Saffron"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="g" style="--swatch:#1f8a4c" title="Green" aria-label="Green"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="t" style="--swatch:#1f7a8c" title="Teal" aria-label="Teal"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="b" style="--swatch:#2563eb" title="Blue" aria-label="Blue"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="p" style="--swatch:#6d28d9" title="Purple" aria-label="Purple"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="m" style="--swatch:#c026d3" title="Magenta" aria-label="Magenta"></button>
                    <button type="button" class="doc-color-btn" data-annot-color="k" title="Navy ink (light slate in dark mode)" aria-label="Navy ink"></button>
                  </div>
                  <div class="doc-annot-actions">
                    <span class="doc-annot-hint" id="doc-annot-hint"></span>
                    <button type="button" class="doc-tool-btn" id="doc-annot-undo" disabled title="Undo (Ctrl/⌘+Z)" aria-label="Undo">${ICO_UNDO}<span class="doc-ribbon-label">Undo</span></button>
                    <button type="button" class="doc-tool-btn" id="doc-annot-redo" disabled title="Redo (Ctrl/⌘+Shift+Z)" aria-label="Redo">${ICO_REDO}<span class="doc-ribbon-label">Redo</span></button>
                    <button type="button" class="doc-tool-btn is-hidden" id="doc-annot-del" disabled title="Remove selected mark (Delete)" aria-label="Remove">${ICO_TRASH}<span class="doc-ribbon-label">Remove</span></button>
                    <button type="button" class="doc-tool-btn is-hidden" id="doc-annot-clear" disabled title="Clear page annotations" aria-label="Clear">${ICO_TRASH}<span class="doc-ribbon-label">Clear</span></button>
                  </div>
                </div>
              </div>
            </div>

            <div class="doc-bar-tools-group">
              <div class="doc-bar-ocr-group">
                <button type="button" class="doc-tool-btn doc-ocr-toggle is-unavailable" id="doc-ocr-toggle" aria-pressed="false" aria-hidden="true" tabindex="-1" title="OCR text: view text beside scan" aria-label="OCR text">${ICO_OCR_TEXT}<span class="doc-ribbon-label">OCR text</span></button>
              </div>
              <span class="doc-bar-sep doc-tools-sep" aria-hidden="true"></span>
              <button type="button" class="doc-tool-btn is-fs-only" id="doc-fs-font-btn" title="Font: choose script and UI fonts" aria-label="Choose font">
                <span class="btn-font-glyph" aria-hidden="true">Aa</span><span class="doc-ribbon-label">Font</span>
              </button>
              <button type="button" class="doc-tool-btn doc-suggest-ribbon-btn" id="doc-suggest-btn" title="Suggest a correction on gpura.org" aria-label="Suggest a correction">
                ${ICO_SUGGEST}<span class="doc-ribbon-label">Suggest</span>
              </button>
              ${
                sourceAction && sourceAction.kind === 'external' && sourceAction.url
                  ? `<a class="doc-tool-btn doc-ext-ribbon-link" id="doc-ext-action-link" href="${escapeHtml(sourceAction.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(sourceAction.title || sourceAction.label || 'Edit source')}"><span class="doc-more-item-inner">${ICO_ANNOT}<span class="doc-ribbon-label">${escapeHtml(sourceAction.label || 'Edit source')} ↗</span></span></a>`
                  : ''
              }
              <button type="button" class="doc-tool-btn doc-fs-scan-tools-btn is-mob-fs-only" id="doc-fs-scan-tools-btn" aria-expanded="false" aria-controls="doc-scan-header" title="Scan tools: zoom, fit, rotate, and adjust" aria-label="Scan tools">
                ${ICO_ADJUST}
                <span class="doc-adjust-dot" id="doc-mob-adjust-dot" aria-hidden="true"></span>
              </button>
              <button type="button" class="doc-tool-btn doc-fs-chrome-btn is-fs-only" id="doc-fs-chrome-btn" aria-pressed="false" title="Hide toolbar for full-page reading" aria-label="Hide toolbar">
                ${ICO_CHEVRON_UP}
              </button>
              <button type="button" class="doc-fs-btn" id="doc-fullscreen-btn" aria-pressed="false" title="Fullscreen" aria-label="Fullscreen">
                ${ICO_FS_ENTER}<span class="doc-ribbon-label">Fullscreen</span>
              </button>
              <div class="doc-more-wrap is-hidden" id="doc-more-wrap">
                <button type="button" class="doc-tool-btn doc-more-btn" id="doc-more-btn" aria-haspopup="menu" aria-expanded="false" aria-label="More options" title="More options">
                  ${ICO_MORE}
                </button>
                <div class="doc-more-menu is-hidden" id="doc-more-menu" role="menu">
                  <button type="button" class="doc-more-item is-fs-only is-hidden" id="doc-fs-contents-btn" role="menuitem">Contents</button>
                  <button type="button" class="doc-more-item is-hidden" id="doc-native-pdf-btn" role="menuitem">Switch to browser PDF</button>
                  <button type="button" class="doc-more-item is-hidden" id="doc-raw-ms-ocr-btn" role="menuitem">View raw auto-OCR</button>
                </div>
              </div>
            </div>
          </div>

          <div class="doc-iiif-pane" id="doc-canvas-pane">
            <div class="doc-stage-row" id="doc-stage-row">
              <div class="doc-stage-wrap">
                <div class="doc-pane-header doc-scan-header" id="doc-scan-header" role="toolbar" aria-label="Scan controls">
                  <div class="doc-pane-hdr-left">
                    <span class="doc-pane-hdr-label">Scan</span>
                    <div class="doc-zoom-controls doc-pane-size-group">
                      <button type="button" class="doc-tool-btn doc-pane-size-btn" id="doc-zoom-out" title="Zoom out (−)" aria-label="Zoom out">−</button>
                      <span class="doc-zoom-readout" id="doc-zoom-readout">${zoomPct}%</span>
                      <button type="button" class="doc-tool-btn doc-pane-size-btn" id="doc-zoom-in" title="Zoom in (+)" aria-label="Zoom in">+</button>
                      <span class="doc-bar-sep doc-zoom-sep" aria-hidden="true"></span>
                      <button type="button" class="doc-fit-btn" id="doc-zoom-fit" data-fit-mode="${fitMode || 'width'}" title="Fit width (0): click for full page" aria-label="Fit width active, click for full page">${ICO_FIT_H}<span class="doc-ribbon-label">Fit</span></button>
                      <span class="doc-bar-sep doc-zoom-sep" aria-hidden="true"></span>
                      <button type="button" class="doc-tool-btn doc-rotate-btn doc-ico-only-btn" id="doc-rotate-left" title="Rotate left (Shift+R)" aria-label="Rotate left">${ICO_ROT_LEFT}</button>
                      <button type="button" class="doc-tool-btn doc-rotate-btn doc-ico-only-btn" id="doc-rotate-right" title="Rotate right (R)" aria-label="Rotate right">${ICO_ROT_RIGHT}</button>
                    </div>
                  </div>
                  <div class="doc-pane-hdr-right">
                    <button type="button" class="doc-tool-btn doc-adjust-toggle" id="doc-adjust-toggle" aria-expanded="false" aria-controls="doc-adjust-pop" title="Adjust scan: tone, clarity, and paper cleanup" aria-label="Adjust scan">
                      ${ICO_ADJUST}<span class="doc-ribbon-label">Adjust</span>
                      <span class="doc-adjust-dot" id="doc-adjust-dot" aria-hidden="true"></span>
                    </button>
                  </div>
                </div>
                <div class="doc-scan-body">
                  <div class="doc-adjust-pop is-hidden" id="doc-adjust-pop" role="dialog" aria-label="Adjust scan">
                    <div class="doc-adjust-head">
                      <span class="doc-adjust-title">Adjust scan</span>
                      <button type="button" class="doc-adjust-close" id="doc-adjust-close" aria-label="Close scan adjustments" title="Close">×</button>
                    </div>
                    <div class="doc-adjust-rows">${adjustRowsHtml}</div>
                    <label class="doc-adjust-scope" id="doc-adjust-scope" title="Use these slider values on every page of this book. Uncheck to adjust only the current page.">
                      <input type="checkbox" id="doc-adjust-book"${bookScanAdjust ? ' checked' : ''} />
                      <span>Apply to all scans in this book</span>
                    </label>
                    <div class="doc-adjust-foot">
                      <button type="button" class="doc-tool-btn doc-adjust-copy-prev is-hidden" id="doc-adjust-copy-prev" disabled title="Adjust any scan first to reuse its settings on another page">Copy previous</button>
                      <button type="button" class="doc-tool-btn doc-adjust-compare" id="doc-adjust-compare" title="Press and hold to see the scan exactly as the archive serves it, with no adjustments">Hold original</button>
                      <button type="button" class="doc-tool-btn doc-adjust-reset" id="doc-adjust-reset" title="Put every slider back to its starting value">Reset</button>
                    </div>
                  </div>
                  <div class="doc-page-loader is-hidden" id="doc-page-loader" role="status" aria-live="polite">
                    <span class="doc-spinner" aria-hidden="true"></span>
                    <span id="doc-page-loader-text">Loading page…</span>
                  </div>
                  <div class="retrieval-error-banner doc-viewer-error is-hidden" id="doc-viewer-error" role="alert" aria-live="polite"></div>
                  <div class="iiif-zoom-stage" id="iiif-zoom-stage" tabindex="-1" title="Double-click to zoom, drag to pan when zoomed, Ctrl/⌘+scroll to zoom">
                    <div class="doc-stage-canvas" id="doc-stage-canvas">
                      <div class="doc-pdf-loading-note is-hidden" id="doc-pdf-loading-note">Loading annotatable PDF page…</div>
                      <div class="doc-neighbor-page is-prev is-hidden" id="doc-neighbor-prev" aria-hidden="true">
                        <div class="doc-neighbor-surface" id="doc-neighbor-prev-surface" data-rot="0">
                          <div class="doc-page-rot">
                            <img class="doc-neighbor-img" id="doc-neighbor-prev-img" src="" alt="" draggable="false" />
                            <canvas class="doc-neighbor-canvas is-hidden" id="doc-neighbor-prev-canvas"></canvas>
                          </div>
                        </div>
                        <div class="doc-page-divider" id="doc-neighbor-prev-divider">
                          <span class="doc-page-divider-line"></span>
                          <span class="doc-page-divider-label" id="doc-neighbor-prev-label"></span>
                          <span class="doc-page-divider-line"></span>
                        </div>
                      </div>
                      <div class="doc-page-surface" id="doc-page-surface" data-rot="0">
                        <div class="doc-page-rot" id="doc-page-rot">
                        <img id="iiif-zoom-img" class="iiif-zoom-img${mode === 'iiif' ? '' : ' is-hidden'}" src="" alt="" draggable="false" decoding="sync" />
                        <div id="doc-iiif-tile-layer" class="doc-iiif-tile-layer" aria-hidden="true"></div>
                        <canvas id="doc-pdf-canvas" class="doc-pdf-canvas${mode === 'pdf' ? '' : ' is-hidden'}"></canvas>
                        <div class="doc-ocr-layer" aria-hidden="true">
                          <div class="doc-ocr-source-layer" id="doc-ocr-source-layer"></div>
                          <div class="doc-ocr-box is-hover" id="doc-ocr-box-hover"></div>
                          <div class="doc-ocr-box is-selected" id="doc-ocr-box-selected"></div>
                        </div>
                        <svg id="doc-annot-svg" class="doc-annot-svg" viewBox="0 0 1000 1414" aria-label="Page annotations"></svg>
                        </div>
                      </div>
                      <div class="doc-neighbor-page is-next is-hidden" id="doc-neighbor-next" aria-hidden="true">
                        <div class="doc-page-divider" id="doc-neighbor-next-divider">
                          <span class="doc-page-divider-line"></span>
                          <span class="doc-page-divider-label" id="doc-neighbor-next-label"></span>
                          <span class="doc-page-divider-line"></span>
                        </div>
                        <div class="doc-neighbor-surface" id="doc-neighbor-next-surface" data-rot="0">
                          <div class="doc-page-rot">
                            <img class="doc-neighbor-img" id="doc-neighbor-next-img" src="" alt="" draggable="false" />
                            <canvas class="doc-neighbor-canvas is-hidden" id="doc-neighbor-next-canvas"></canvas>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="doc-split-handle is-hidden" id="doc-ocr-resizer" role="separator" aria-orientation="vertical" aria-label="Resize scan and OCR text panes" aria-valuemin="20" aria-valuemax="75" aria-valuenow="46" tabindex="0" title="Drag to resize (double-click to reset)"></div>
              <aside class="doc-ocr-pane is-hidden" id="doc-ocr-pane" aria-label="OCR text of this page">
                <div class="doc-ocr-inner">
                  <div class="doc-pane-header doc-ocr-header" id="doc-ocr-header" role="toolbar" aria-label="OCR text controls">
                    <div class="doc-pane-hdr-left doc-ocr-hdr-left">
                      <span class="doc-pane-hdr-label doc-ocr-hdr-label">OCR</span>
                      <span class="doc-ocr-size-group doc-pane-size-group" role="group" aria-label="OCR text size">
                        <button type="button" class="doc-tool-btn doc-ocr-size-btn doc-pane-size-btn" id="doc-ocr-size-down" aria-label="Smaller OCR text" title="Smaller OCR text">−</button>
                        <button type="button" class="doc-tool-btn doc-ocr-size-reset" id="doc-ocr-size-reset" aria-label="Reset OCR text size to 100%" title="Reset OCR text size (100%)">100%</button>
                        <button type="button" class="doc-tool-btn doc-ocr-size-btn doc-pane-size-btn" id="doc-ocr-size-up" aria-label="Larger OCR text" title="Larger OCR text">+</button>
                      </span>
                    </div>
                    <div class="doc-pane-hdr-right doc-ocr-hdr-right">
                      <div class="doc-ocr-src-wrap" id="doc-ocr-src-wrap">
                        <button type="button" class="doc-tool-btn doc-ocr-src-btn" id="doc-ocr-src-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="doc-ocr-src-pop" title="Load alternate OCR from a local .md file or URL" aria-label="Alternate OCR source">
                          ${ICO_MD_FILE}<span class="doc-ribbon-label" id="doc-ocr-src-btn-label">Load .md</span><span class="btn-caret" aria-hidden="true">▾</span>
                        </button>
                        <div class="doc-ocr-src-pop is-hidden" id="doc-ocr-src-pop" role="dialog" aria-label="OCR text source"></div>
                        <input type="file" id="doc-ocr-file-input" class="is-hidden" accept=".md,.markdown,.txt,text/markdown,text/plain" />
                      </div>
                      <button type="button" class="doc-tool-btn doc-ocr-find-btn is-hidden" id="doc-ocr-find-toggle" aria-expanded="false" aria-controls="doc-ocr-search-wrap" title="Find: search OCR across this book" aria-label="Find in book">
                        <svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>
                        <span class="doc-ribbon-label">Find</span>
                      </button>
                      <button type="button" class="doc-tool-btn doc-ocr-copy-btn is-hidden" id="doc-ocr-copy" disabled title="Copy OCR" aria-label="Copy OCR">${ICO_COPY}<span class="doc-ribbon-label">Copy OCR</span></button>
                      <div class="doc-script-wrap is-hidden" id="doc-script-wrap">
                        <button type="button" class="doc-tool-btn doc-script-btn" id="doc-script-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="doc-script-pop" title="Script: transliterate Indic OCR to Malayalam or Roman" aria-label="Transliterate script">
                          ${ICO_SCRIPT}<span class="doc-ribbon-label" id="doc-script-btn-label">Script</span><span class="btn-caret" aria-hidden="true">▾</span>
                        </button>
                        <div class="doc-script-pop is-hidden" id="doc-script-pop" role="dialog" aria-label="OCR script transliteration">
                          <div role="radiogroup" aria-label="Transliteration script">
                            <button type="button" class="doc-more-item is-active" role="radio" aria-checked="true" data-ocr-script="orig">Original</button>
                            <button type="button" class="doc-more-item" role="radio" aria-checked="false" data-ocr-script="ml">Malayalam (മലയാളം)</button>
                            <button type="button" class="doc-more-item" role="radio" aria-checked="false" data-ocr-script="iso">Roman (ISO 15919)</button>
                          </div>
                          <div class="doc-script-sep" role="separator"></div>
                          <label class="doc-script-opt">
                            <input type="checkbox" id="doc-script-replace" />
                            <span>Replace original lines</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="doc-ocr-search-wrap doc-ocr-search-bar is-hidden" id="doc-ocr-search-wrap" role="search" aria-label="Search OCR text across whole document">
                    <div class="doc-ocr-search-box">
                      <svg class="doc-ocr-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>
                      <input type="search" id="doc-ocr-search-input" class="doc-ocr-search-input" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Search document OCR…" aria-label="Search OCR text across whole document" />
                      <button type="button" id="doc-ocr-search-clear" class="doc-ocr-search-clear is-hidden" aria-label="Clear OCR search" title="Clear OCR search (Esc)">×</button>
                      <button type="button" id="doc-ocr-search-seq" class="doc-ocr-search-mozhi doc-ocr-search-seq" aria-haspopup="listbox" aria-expanded="false" aria-label="Insert special Unicode character or sequence" title="Special characters and sequences (type : or seq:)">U+</button>
                      <button type="button" id="doc-ocr-search-mozhi" class="doc-ocr-search-mozhi" aria-pressed="false" title="Mozhi 2 Malayalam typing (e.g. nyuuttan → ന്യൂട്ടൻ, \word for English)">മൊഴി</button>
                    </div>
                    <span class="doc-ocr-search-meta is-hidden" id="doc-ocr-search-meta" aria-live="polite"></span>
                    <div class="doc-ocr-search-nav is-hidden" id="doc-ocr-search-nav">
                      <button type="button" class="modal-nav-btn doc-ocr-match-btn" id="doc-ocr-match-prev" disabled aria-label="Previous matching page" title="Previous matching page (Shift+Enter)">‹</button>
                      <button type="button" class="modal-nav-btn doc-ocr-match-btn" id="doc-ocr-match-next" disabled aria-label="Next matching page" title="Next matching page (Enter)">›</button>
                    </div>
                    <button type="button" class="doc-tool-btn doc-ocr-search-close" id="doc-ocr-search-close" aria-label="Close document OCR search" title="Close search (Esc)">×</button>
                  </div>
                  <div class="doc-ocr-scroll" id="doc-ocr-scroll" tabindex="0" role="region" aria-label="Machine-read text of this page">
                    <div class="doc-ocr-body" id="doc-ocr-body">
                      <div class="doc-ocr-surface" id="doc-ocr-surface">
                        <div class="doc-ocr-lines" id="doc-ocr-lines"></div>
                        <svg id="doc-ocr-annot-svg" class="doc-annot-svg doc-ocr-annot-svg" viewBox="0 0 1000 1000" aria-label="OCR text annotations"></svg>
                      </div>
                    </div>
                  </div>
                  <div class="doc-ocr-filter-bar is-hidden" id="doc-ocr-filter-bar"></div>
                </div>
              </aside>
              <svg id="doc-bridge-annot-svg" class="doc-bridge-annot-svg" aria-label="Cross-pane annotations"></svg>
              <div class="doc-char-cards-layer" id="doc-char-cards-layer" aria-label="Unicode character cards"></div>
            </div>
            <div class="iiif-strip${mode === 'iiif' ? '' : ' is-hidden'}${stripUserHidden ? ' is-user-hidden' : ''}" id="iiif-strip" role="list"></div>
          </div>

          <div class="doc-pdf-pane is-hidden" id="doc-pdf-pane">
            <div class="doc-pdf-status" id="doc-pdf-status">Loading embedded PDF viewer…</div>
          </div>
        </div>

        <div class="ocr-char-popover is-hidden" id="ocr-char-popover" role="dialog" aria-label="Unicode character details"></div>
        <div class="doc-fs-toast" id="doc-fs-toast" role="status" aria-live="polite"></div>
      </div>
    `;

    const viewerSection = container.querySelector('#doc-viewer-section');
    const canvasPane = container.querySelector('#doc-canvas-pane');
    const pdfFallbackPane = container.querySelector('#doc-pdf-pane');
    const countNoteEl = container.querySelector('#doc-count-note');
    const fsBtn = container.querySelector('#doc-fullscreen-btn');
    const viewerSuggestBtn = container.querySelector('#doc-suggest-btn');
    const moreWrap = container.querySelector('#doc-more-wrap');
    const moreBtn = container.querySelector('#doc-more-btn');
    const moreMenu = container.querySelector('#doc-more-menu');
    const modeToggleBtn = container.querySelector('#doc-mode-toggle-btn');
    const fsContentsBtn = container.querySelector('#doc-fs-contents-btn');
    const fsFontBtn = container.querySelector('#doc-fs-font-btn');
    const stripToggleBtn = container.querySelector('#doc-strip-toggle-btn');
    const rawMsOcrBtn = container.querySelector('#doc-raw-ms-ocr-btn');
    const rotateLeftBtn = container.querySelector('#doc-rotate-left');
    const rotateRightBtn = container.querySelector('#doc-rotate-right');
    const adjustToggleBtn = container.querySelector('#doc-adjust-toggle');
    const adjustPopEl = container.querySelector('#doc-adjust-pop');
    const adjustDotEl = container.querySelector('#doc-adjust-dot');
    const mobAdjustDotEl = container.querySelector('#doc-mob-adjust-dot');
    const fsScanToolsBtn = container.querySelector('#doc-fs-scan-tools-btn');
    const fsChromeBtn = container.querySelector('#doc-fs-chrome-btn');
    const fsRevealPillEl = container.querySelector('#doc-fs-reveal-pill');
    const fsRevealBarBtn = container.querySelector('#doc-fs-reveal-bar-btn');
    const fsRevealExitBtn = container.querySelector('#doc-fs-reveal-exit-btn');
    const fsRevealPageEl = container.querySelector('#doc-fs-reveal-page');
    const zoomBarEl = container.querySelector('#iiif-zoom-bar');
    const annotToggleBtn = container.querySelector('#doc-annot-toggle');
    const annotBadgeEl = container.querySelector('#doc-annot-badge');
    const annotBarEl = container.querySelector('#doc-annot-bar');
    const viewerErrorEl = container.querySelector('#doc-viewer-error');
    const fsToastEl = container.querySelector('#doc-fs-toast');

    const stripEl = container.querySelector('#iiif-strip');
    const stageEl = container.querySelector('#iiif-zoom-stage');
    const surfaceEl = container.querySelector('#doc-page-surface');
    const pageRotEl = container.querySelector('#doc-page-rot');
    let zoomImg = container.querySelector('#iiif-zoom-img');
    const iiifTileLayerEl = container.querySelector('#doc-iiif-tile-layer');
    const pdfCanvas = container.querySelector('#doc-pdf-canvas');
    const pdfLoadingNote = container.querySelector('#doc-pdf-loading-note');
    const annotSvg = container.querySelector('#doc-annot-svg');
    const pageInput = container.querySelector('#doc-page-input');
    const pageTotalEl = container.querySelector('#doc-page-total');
    const zoomReadout = container.querySelector('#doc-zoom-readout');
    const zoomOutBtn = container.querySelector('#doc-zoom-out');
    const zoomInBtn = container.querySelector('#doc-zoom-in');
    const zoomFitBtn = container.querySelector('#doc-zoom-fit');
    const nativePdfSwitchBtn = container.querySelector('#doc-native-pdf-btn');
    const prevBtn = container.querySelector('#iiif-prev');
    const nextBtn = container.querySelector('#iiif-next');
    const annotHintEl = container.querySelector('#doc-annot-hint');
    const annotDelBtn = container.querySelector('#doc-annot-del');
    const annotUndoBtn = container.querySelector('#doc-annot-undo');
    const annotRedoBtn = container.querySelector('#doc-annot-redo');
    const annotClearBtn = container.querySelector('#doc-annot-clear');
    const pageLoaderEl = container.querySelector('#doc-page-loader');
    const pageLoaderTextEl = container.querySelector('#doc-page-loader-text');
    const neighborPrevWrap = container.querySelector('#doc-neighbor-prev');
    const neighborPrevSurf = container.querySelector('#doc-neighbor-prev-surface');
    const neighborPrevRot = neighborPrevSurf ? neighborPrevSurf.querySelector('.doc-page-rot') : null;
    let neighborPrevImg = container.querySelector('#doc-neighbor-prev-img');
    const neighborPrevCanvas = container.querySelector('#doc-neighbor-prev-canvas');
    const neighborPrevLabel = container.querySelector('#doc-neighbor-prev-label');
    const neighborNextWrap = container.querySelector('#doc-neighbor-next');
    const neighborNextSurf = container.querySelector('#doc-neighbor-next-surface');
    const neighborNextRot = neighborNextSurf ? neighborNextSurf.querySelector('.doc-page-rot') : null;
    let neighborNextImg = container.querySelector('#doc-neighbor-next-img');
    const neighborNextCanvas = container.querySelector('#doc-neighbor-next-canvas');
    const neighborNextLabel = container.querySelector('#doc-neighbor-next-label');
    const stageRowEl = container.querySelector('#doc-stage-row');
    const ocrToggleBtn = container.querySelector('#doc-ocr-toggle');
    const ocrFindToggleBtn = container.querySelector('#doc-ocr-find-toggle');
    const ocrSearchWrapEl = container.querySelector('#doc-ocr-search-wrap');
    const ocrSearchInputEl = container.querySelector('#doc-ocr-search-input');
    const ocrSearchClearEl = container.querySelector('#doc-ocr-search-clear');
    const ocrSearchCloseEl = container.querySelector('#doc-ocr-search-close');
    const ocrSearchSeqBtn = container.querySelector('#doc-ocr-search-seq');
    const ocrSearchMozhiBtn = container.querySelector('#doc-ocr-search-mozhi');
    const ocrSearchMetaEl = container.querySelector('#doc-ocr-search-meta');
    const ocrSearchNavEl = container.querySelector('#doc-ocr-search-nav');
    const ocrMatchPrevBtn = container.querySelector('#doc-ocr-match-prev');
    const ocrMatchNextBtn = container.querySelector('#doc-ocr-match-next');
    const ocrResizerEl = container.querySelector('#doc-ocr-resizer');
    const ocrPaneEl = container.querySelector('#doc-ocr-pane');
    const ocrSrcWrapEl = container.querySelector('#doc-ocr-src-wrap');
    const ocrSrcBtn = container.querySelector('#doc-ocr-src-btn');
    const ocrSrcBtnLabelEl = container.querySelector('#doc-ocr-src-btn-label');
    const ocrSrcPopEl = container.querySelector('#doc-ocr-src-pop');
    const ocrFileInputEl = container.querySelector('#doc-ocr-file-input');
    const ocrCopyBtn = container.querySelector('#doc-ocr-copy');
    const ocrScriptWrapEl = container.querySelector('#doc-script-wrap');
    const ocrScriptBtn = container.querySelector('#doc-script-btn');
    const ocrScriptBtnLabelEl = container.querySelector('#doc-script-btn-label');
    const ocrScriptPopEl = container.querySelector('#doc-script-pop');
    const ocrScriptReplaceEl = container.querySelector('#doc-script-replace');
    const ocrSizeDownBtn = container.querySelector('#doc-ocr-size-down');
    const ocrSizeResetBtn = container.querySelector('#doc-ocr-size-reset');
    const ocrSizeUpBtn = container.querySelector('#doc-ocr-size-up');
    const syncOcrScaleButtons = (pct) => {
      const val = Number.isFinite(Number(pct)) ? Number(pct) : ocrFontScalePct;
      if (ocrSizeResetBtn) {
        ocrSizeResetBtn.textContent = `${val}%`;
        ocrSizeResetBtn.classList.toggle('is-active', val !== 100);
      }
      if (ocrSizeDownBtn) ocrSizeDownBtn.disabled = val <= OCR_FONT_SCALE_MIN;
      if (ocrSizeUpBtn) ocrSizeUpBtn.disabled = val >= OCR_FONT_SCALE_MAX;
    };
    syncOcrScaleButtons(ocrFontScalePct);
    let ocrSeqAc = null;
    let ocrSearchStatusMsg = '';
    let ocrScriptMode = 'orig';
    let ocrScriptReplace = false;
    const setScriptMenuOpen = (open) => {
      if (!ocrScriptPopEl || !ocrScriptBtn) return;
      if (open && ocrSrcPopEl && !ocrSrcPopEl.classList.contains('is-hidden')) setOcrSrcMenuOpen(false);
      if (open && siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
      if (open && ocrSeqAc && ocrSeqAc.isOpen()) ocrSeqAc.close(false, { silentDismiss: true });
      ocrScriptPopEl.classList.toggle('is-hidden', !open);
      ocrScriptBtn.setAttribute('aria-expanded', String(Boolean(open)));
    };
    let renderOcrSrcPopover = () => {};
    const setOcrSrcMenuOpen = (open) => {
      if (!ocrSrcPopEl || !ocrSrcBtn) return;
      if (open) {
        if (ocrScriptPopEl && !ocrScriptPopEl.classList.contains('is-hidden')) setScriptMenuOpen(false);
        if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
        if (ocrSeqAc && ocrSeqAc.isOpen()) ocrSeqAc.close(false, { silentDismiss: true });
        renderOcrSrcPopover();
      }
      ocrSrcPopEl.classList.toggle('is-hidden', !open);
      ocrSrcBtn.setAttribute('aria-expanded', String(Boolean(open)));
    };
    const getOcrFontContext = () => {
      const cur = getItemById(itemId);
      const joined =
        ocrPageData && ocrPageData.lines && ocrPageData.lines.length
          ? ocrPageData.lines.map((l) => l.text).join('\n')
          : '';
      return {
        text: joined,
        translitMode: getEffectiveOcrScriptMode(ocrPageData),
        itemLang: (cur && cur.lang) || '',
      };
    };
    const syncOcrFontControl = () => {
      syncSiteFontTriggers();
    };
    const getEffectiveOcrScriptMode = (data) => {
      if (!ScriptTranslit || ocrScriptMode === 'orig' || !data || !data.lines || !data.lines.length) {
        return 'orig';
      }
      const joined = data.lines.map((l) => l.text).join('\n');
      return ScriptTranslit.hasTransliterableScript(joined, ocrScriptMode) ? ocrScriptMode : 'orig';
    };
    const syncOcrScriptControl = () => {
      if (!ocrScriptWrapEl) return;
      const joined =
        ocrPageData && ocrPageData.lines && ocrPageData.lines.length
          ? ocrPageData.lines.map((l) => l.text).join('\n')
          : '';
      const canTranslit = Boolean(
        ScriptTranslit &&
          activeOcrProvider &&
          ocrPaneOpen &&
          joined &&
          ScriptTranslit.hasTransliterableScript(joined, 'iso')
      );
      ocrScriptWrapEl.classList.toggle('is-hidden', !canTranslit);
      if (!canTranslit) {
        setScriptMenuOpen(false);
        return;
      }
      const canMl = ScriptTranslit.hasTransliterableScript(joined, 'ml');
      const eff = canMl || ocrScriptMode !== 'ml' ? ocrScriptMode : 'orig';
      if (ocrScriptBtn) ocrScriptBtn.classList.toggle('is-active', eff !== 'orig');
      if (ocrScriptBtnLabelEl) {
        ocrScriptBtnLabelEl.textContent =
          eff === 'ml' ? 'Malayalam' : eff === 'iso' ? 'Roman' : 'Script';
      }
      if (ocrScriptPopEl) {
        ocrScriptPopEl.querySelectorAll('[data-ocr-script]').forEach((btn) => {
          const val = btn.dataset.ocrScript;
          if (val === 'ml') btn.classList.toggle('is-hidden', !canMl);
          const active = val === eff;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-checked', String(active));
        });
      }
      if (ocrScriptReplaceEl) {
        ocrScriptReplaceEl.checked = ocrScriptReplace;
        ocrScriptReplaceEl.disabled = eff === 'orig';
      }
    };
    const ocrScrollEl = container.querySelector('#doc-ocr-scroll');
    const ocrBodyEl = container.querySelector('#doc-ocr-body');
    const ocrSurfaceEl = container.querySelector('#doc-ocr-surface');
    const ocrLinesEl = container.querySelector('#doc-ocr-lines');
    const ocrAnnotSvg = container.querySelector('#doc-ocr-annot-svg');
    const bridgeAnnotSvg = container.querySelector('#doc-bridge-annot-svg');
    const charCardsLayerEl = container.querySelector('#doc-char-cards-layer');
    const ocrCharPopoverEl = container.querySelector('#ocr-char-popover');
    const ocrSourceLayer = container.querySelector('#doc-ocr-source-layer');
    const ocrHoverBox = container.querySelector('#doc-ocr-box-hover');
    const ocrSelectedBox = container.querySelector('#doc-ocr-box-selected');
    const ocrFilterBarEl = container.querySelector('#doc-ocr-filter-bar');

    let pageLoaderTimer = null;
    const showPageLoader = (msg, immediate = false) => {
      clearTimeout(pageLoaderTimer);
      const reveal = () => {
        pageLoaderTimer = null;
        if (destroyed) return;
        if (pageLoaderTextEl && msg) pageLoaderTextEl.textContent = msg;
        if (pageLoaderEl) pageLoaderEl.classList.remove('is-hidden');
        if (surfaceEl) surfaceEl.classList.add('is-page-loading');
      };
      if (immediate) reveal();
      else pageLoaderTimer = setTimeout(reveal, 90);
    };

    const hidePageLoader = () => {
      clearTimeout(pageLoaderTimer);
      pageLoaderTimer = null;
      if (pageLoaderEl) pageLoaderEl.classList.add('is-hidden');
      if (surfaceEl) surfaceEl.classList.remove('is-page-loading');
    };

    // Seamless 3-page continuous reading window: previous and next pages stay pre-loaded
    // and pre-rendered directly above and below `#doc-page-surface`, promoting atomically
    // with 0px scroll shift and zero loading banner as the reader scrolls across pages.
    let pendingOcrEntryScroll = null; // { page, edge: 'top'|'bottom' }
    let hasPositionedActivePage = false;
    let continuousPromoteLock = false;
    let continuousPromoteSuppressedUntil = 0;
    let expectedPromotedScrollTop = null;
    let neighborSyncSeq = 0;
    let neighborPdfLastW = 0;
    let dragState = null;
    let touchPinchState = null;
    let safariGestureStartZoom = null;
    let syncNeighborPages = () => {};
    let hideNeighborPages = () => {};
    let promoteNeighborPage = () => false;

    const suppressContinuousPromoteFor = (ms = 220) => {
      continuousPromoteSuppressedUntil = Math.max(
        continuousPromoteSuppressedUntil,
        performance.now() + ms
      );
    };

    const getStagePadTop = () => {
      if (!stageEl || typeof getComputedStyle !== 'function') return 12;
      const v = parseFloat(getComputedStyle(stageEl).paddingTop);
      return Number.isFinite(v) ? v : 12;
    };

    const getActivePageTopInStage = () => {
      if (!stageEl || !surfaceEl || surfaceEl.classList.contains('is-hidden')) return 0;
      const sRect = stageEl.getBoundingClientRect();
      const pRect = surfaceEl.getBoundingClientRect();
      if (!sRect.height || !pRect.height) return 0;
      return Math.max(0, Math.round(pRect.top - sRect.top + stageEl.scrollTop - getStagePadTop()));
    };

    const getActivePageScrollBounds = () => {
      const top = getActivePageTopInStage();
      const padT = getStagePadTop();
      const pH = surfaceEl ? surfaceEl.offsetHeight : 0;
      const bottom = Math.max(top, Math.round(top + pH + padT * 2 - stageEl.clientHeight));
      return { top, bottom };
    };

    const syncFsRevealPage = (pageNum, maxPages) => {
      if (!fsRevealPageEl) return;
      const p = Number(pageNum) || currentPageNum();
      const total = Number(maxPages) || (mode === 'iiif' ? iiifTotal : totalPages);
      fsRevealPageEl.textContent = total > 0 ? `${p} / ${total}` : `${p}`;
    };

    const syncNeighborSizes = () => {
      if (!surfaceEl) return;
      const w = surfaceEl.style.width || `${zoomPct}%`;
      if (neighborPrevSurf) neighborPrevSurf.style.width = w;
      if (neighborNextSurf) neighborNextSurf.style.width = w;
    };

    const scrollActivePageToTop = (preserveScrollLeft = false) => {
      if (destroyed || !stageEl) return;
      suppressContinuousPromoteFor(200);
      suppressScrollSyncFor(220);
      stageEl.scrollTop = getActivePageTopInStage();
      if (!preserveScrollLeft) {
        stageEl.scrollLeft = 0;
      } else {
        const maxLeft = Math.max(0, stageEl.scrollWidth - stageEl.clientWidth);
        if (stageEl.scrollLeft > maxLeft) stageEl.scrollLeft = maxLeft;
      }
    };

    const applyStageEntryScroll = (idx, resetScrollOnFinish) => {
      if (!resetScrollOnFinish && hasPositionedActivePage) return;
      hasPositionedActivePage = true;
      scrollActivePageToTop(false);
    };

    // Pending exact viewport center restore from shared permalink or remembered book view
    let pendingViewport =
      deepLink && deepLink.viewport
        ? { ...deepLink.viewport }
        : resumeView && resumeView.viewport
          ? { ...resumeView.viewport }
          : null;
    let charEditState = null; // Unified Text / U+ Chars window currently in edit mode
    let nextTextDefaultsToChars = false;
    let renderCharWindows = () => {};
    let positionCharWindows = () => {};
    let markDragState = null;
    let hideCharPopover = () => {};

    const currentPageNum = () => (displayedIdx >= 0 ? displayedIdx + 1 : activeIdx + 1);

    const isViewerFullscreen = () =>
      Boolean(
        viewerSection &&
          (viewerSection.classList.contains('is-fullscreen') ||
            document.fullscreenElement === viewerSection)
      );

    let fsToastTimer = null;
    const showViewerToast = (msg) => {
      if (!isViewerFullscreen()) {
        showToast(msg);
        return;
      }
      if (!fsToastEl) return;
      fsToastEl.textContent = msg;
      fsToastEl.classList.add('is-visible');
      clearTimeout(fsToastTimer);
      fsToastTimer = setTimeout(() => {
        fsToastEl.classList.remove('is-visible');
      }, 2400);
    };

    const syncMoreWrapVisibility = () => {
      if (!moreWrap || !moreMenu) return;
      const inFs = isViewerFullscreen();
      if (fsContentsBtn) {
        fsContentsBtn.classList.toggle('is-hidden', !document.getElementById('btn-modal-contents'));
      }
      const hasVisibleItem = Array.from(moreMenu.querySelectorAll('.doc-more-item')).some((el) => {
        if (el.classList.contains('is-hidden')) return false;
        if (el.classList.contains('is-fs-only') && !inFs) return false;
        return true;
      });
      moreWrap.classList.toggle('is-hidden', !hasVisibleItem);
      if (!hasVisibleItem && !moreMenu.classList.contains('is-hidden')) {
        moreMenu.classList.add('is-hidden');
        if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
      }
    };

    const setMoreMenuOpen = (open) => {
      if (!moreMenu || !moreBtn) return;
      if (open && siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
      if (open && ocrSeqAc && ocrSeqAc.isOpen()) ocrSeqAc.close(false, { silentDismiss: true });
      syncMoreWrapVisibility();
      if (moreWrap && moreWrap.classList.contains('is-hidden')) return;
      moreMenu.classList.toggle('is-hidden', !open);
      moreBtn.setAttribute('aria-expanded', String(open));
    };

    const setAnnotDrawerOpen = (open) => {
      annotDrawerOpen = Boolean(open);
      if (annotBarEl) annotBarEl.classList.toggle('is-hidden', !annotDrawerOpen);
      if (zoomBarEl) zoomBarEl.classList.toggle('is-annot-open', annotDrawerOpen);
      if (annotToggleBtn) {
        annotToggleBtn.classList.toggle('is-active', annotDrawerOpen);
        annotToggleBtn.setAttribute('aria-expanded', String(annotDrawerOpen));
      }
    };

    const setOcrSearchOpen = (open, focusInput = false) => {
      ocrSearchOpen = Boolean(open);
      if (!ocrSearchOpen && ocrSeqAc && ocrSeqAc.isOpen()) {
        ocrSeqAc.close(false, { revertAutoColon: true, silentDismiss: true });
      }
      if (!ocrSearchOpen && ocrSearchWrapEl && ocrSearchWrapEl.contains(document.activeElement)) {
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      }
      if (ocrSearchWrapEl) ocrSearchWrapEl.classList.toggle('is-hidden', !ocrSearchOpen);
      if (ocrFindToggleBtn) {
        ocrFindToggleBtn.classList.toggle('is-active', ocrSearchOpen);
        ocrFindToggleBtn.setAttribute('aria-expanded', String(ocrSearchOpen));
      }
      if (ocrSearchOpen && focusInput && ocrSearchInputEl) {
        requestAnimationFrame(() => {
          if (!destroyed) {
            ocrSearchInputEl.focus();
            ocrSearchInputEl.select();
          }
        });
      }
    };

    // ---- Page rotation (quarter turns, clockwise; see src/viewer/scan_geometry.js) ----
    // Only the picture turns. Annotation and OCR coordinates stay in the page's own, unrotated
    // space (0..1000 across, 0..1000 down), so every conversion between that space and the
    // screen goes through the two helpers below. `rect` is the box the turned page occupies on
    // screen, i.e. surfaceEl.getBoundingClientRect() (the surface itself is never transformed;
    // the turn happens on its child #doc-page-rot).
    const pageRotations = new Map(); // 0-based page index -> 90 | 180 | 270 (unturned pages are absent)
    let pageRotation = 0; // rotation of the page now on screen
    const isQuarterTurn = () => pageRotation === 90 || pageRotation === 270;
    // Page point -> client point. Example: at 90 degrees the page's top-left (0, 0) maps to the
    // top-right corner of `rect`.
    const scanNormToRectPoint = (nx, ny, rect) => {
      const p = ScanGeo.unitToView(pageRotation, nx / 1000, ny / 1000);
      return { x: rect.left + p[0] * rect.width, y: rect.top + p[1] * rect.height };
    };
    // Client point -> page point (unclamped, may fall outside 0..1000 beyond the page edge).
    const rectPointToScanNorm = (clientX, clientY, rect) => {
      const p = ScanGeo.viewToUnit(
        pageRotation,
        (clientX - rect.left) / Math.max(1, rect.width),
        (clientY - rect.top) / Math.max(1, rect.height)
      );
      return { nx: p[0] * 1000, ny: p[1] * 1000 };
    };
    // Rendered size (CSS px) of the page in its own, unrotated orientation.
    const getPageRenderSize = () => {
      const r = surfaceEl.getBoundingClientRect();
      return isQuarterTurn() ? { w: r.height, h: r.width } : { w: r.width, h: r.height };
    };

    // Restore remembered turns: this reader's per-page turns for the book, then the linked page's.
    if (savedView && savedView.rot && typeof savedView.rot === 'object') {
      Object.keys(savedView.rot).forEach((pg) => {
        const idx = Number(pg) - 1;
        const deg = ScanGeo.normalizeRotation(savedView.rot[pg]);
        if (deg && Number.isInteger(idx) && idx >= 0) pageRotations.set(idx, deg);
      });
    }
    // A link always states how its own page is turned (no `rot` means upright).
    const setLinkedPageRotation = (dl) => {
      if (!dl || !dl.page) return;
      const deg = ScanGeo.normalizeRotation(dl.rotation);
      if (deg) pageRotations.set(dl.page - 1, deg);
      else pageRotations.delete(dl.page - 1);
    };
    setLinkedPageRotation(deepLink);

    // Mirrors the on-screen page's turn into the DOM: #doc-page-surface[data-rot] drives the CSS
    // that turns #doc-page-rot and gives the surface the turned page's shape.
    const syncRotationUi = () => {
      surfaceEl.dataset.rot = String(pageRotation);
      surfaceEl.style.setProperty('--page-aspect-h', String(Math.max(100, aspectH || 1414)));
      const turned = pageRotation !== 0;
      if (rotateLeftBtn) rotateLeftBtn.classList.toggle('is-rotated', turned);
      if (rotateRightBtn) rotateRightBtn.classList.toggle('is-rotated', turned);
    };

    // Adopts the remembered turn of the page that has just been put on screen.
    const adoptRotationForPage = (idx) => {
      pageRotation = pageRotations.get(idx) || 0;
      syncRotationUi();
    };

    // Adopts the remembered adjustment (per-page override, book-wide setting, or default) for `idx`.
    const adoptAdjustForPage = (idx) => {
      scanAdjust = effectiveAdjustForPage(idx);
      syncAdjustPanel();
    };

    // Turns the page on screen to `nextDeg`, keeping the same spot of the page in the middle of
    // the view, and remembers the turn for that page.
    const setDisplayedPageRotation = (nextDeg, syncUrl) => {
      if (destroyed || pdfUseNative || displayedIdx < 0) return;
      const next = ScanGeo.normalizeRotation(nextDeg);
      if (next === pageRotation) return;
      const center = getViewportCenterNorm();
      closeAnyTextEditor(true);
      pageRotation = next;
      if (next) pageRotations.set(displayedIdx, next);
      else pageRotations.delete(displayedIdx);
      syncRotationUi();
      pendingViewport = null;
      if (fitMode === 'height') {
        applyFitHeight();
      } else {
        renderAnnotations();
        syncOcrFontSize();
        if (mode === 'pdf' && pdfDoc) {
          clearTimeout(pdfCanvasRenderTimer);
          pdfCanvasRenderTimer = setTimeout(() => renderPdfCanvasPage(displayedIdx, false), 60);
        }
        suppressScrollSyncFor(200);
        if (center) {
          scrollToViewportNorm(center);
        } else {
          scrollActivePageToTop(false);
        }
      }
      scheduleScanFilterUpdate();
      scheduleIiifTileUpdate(60);
      if (syncUrl) syncLiveViewerUrl({ push: false });
    };
    const rotatePageBy = (deltaDeg) => setDisplayedPageRotation(ScanGeo.rotateBy(pageRotation, deltaDeg), true);

    // ---- Scan display filters (sharpening, contrast and the other "Adjust" sliders) ----
    // Two SVG filters live in index.html: one for the page image / PDF page, one for the
    // deep-zoom tile layer. They are rebuilt whenever the sliders or the magnification change.
    const scanFilterEls = [
      document.getElementById('doc-scan-filter-base'),
      document.getElementById('doc-scan-filter-tiles'),
    ];
    const scanFilterMarkup = ['', ''];
    let scanCompareOriginal = false; // true while "Hold for original" is pressed
    let scanFilterTimer = null;

    // Device pixels per real scan pixel, for the page image (or PDF page) and for the tile layer.
    // Above 1 the picture is being enlarged; sharpening then follows that scale (see sharpenPlan).
    const scanMagnifications = () => {
      const dpr = window.devicePixelRatio || 1;
      const pageW = getPageRenderSize().w;
      const pageObj = mode === 'iiif' && displayedIdx >= 0 && typeof pageBases[displayedIdx] === 'object' ? pageBases[displayedIdx] : null;
      let baseRealW = mode === 'pdf' ? pdfCanvas.width || 0 : zoomImg.naturalWidth || 0;
      const realW = pageObj ? pageRealWidth(pageObj) : 0;
      if (realW > 0) baseRealW = Math.min(baseRealW, realW);
      const nativeW = pageObj ? Number(pageObj.width) || 0 : 0;
      const tileRealW =
        nativeW > 0 && iiifTileState.scale > 0 ? nativeW / Math.max(iiifTileState.scale, pageReplFactor(pageObj)) : 0;
      return {
        dpr,
        base: baseRealW > 0 && pageW > 0 ? (pageW * dpr) / baseRealW : 1,
        tiles: tileRealW > 0 && pageW > 0 ? (pageW * dpr) / tileRealW : 1,
      };
    };

    const applyScanFilters = () => {
      scanFilterTimer = null;
      if (destroyed) return;
      const neutral = ScanFilters.isNeutralAdjust(scanAdjust);
      if (viewerSection) {
        if (neutral || scanCompareOriginal) viewerSection.dataset.scanFilter = 'off';
        else delete viewerSection.dataset.scanFilter;
      }
      const hasCustomAdj = !ScanFilters.isDefaultAdjust(scanAdjust);
      if (adjustDotEl) adjustDotEl.classList.toggle('is-on', hasCustomAdj);
      if (mobAdjustDotEl) mobAdjustDotEl.classList.toggle('is-on', hasCustomAdj);
      if (neutral) return;
      const m = scanMagnifications();
      [m.base, m.tiles].forEach((magnification, i) => {
        const markup = ScanFilters.primitivesToMarkup(
          ScanFilters.buildScanFilterPrimitives(scanAdjust, { magnification, dpr: m.dpr })
        );
        if (scanFilterEls[i] && scanFilterMarkup[i] !== markup) {
          scanFilterMarkup[i] = markup;
          scanFilterEls[i].innerHTML = markup;
        }
      });
    };
    // Debounced: zooming and scrolling call this many times per second.
    const scheduleScanFilterUpdate = (delayMs = 90) => {
      if (scanFilterTimer) clearTimeout(scanFilterTimer);
      scanFilterTimer = setTimeout(applyScanFilters, delayMs);
    };

    // Captures the exact normalized (0..1000) page point currently centered in the stage viewport
    const getViewportCenterNorm = () => {
      if (pdfUseNative || displayedIdx < 0) return null;
      const sRect = stageEl.getBoundingClientRect();
      const pRect = surfaceEl.getBoundingClientRect();
      if (!pRect.width || !pRect.height || !stageEl.clientWidth || !stageEl.clientHeight) return null;
      if (zoomPct === 100 && Math.abs(stageEl.scrollTop - getActivePageTopInStage()) <= 4 && stageEl.scrollLeft <= 2) {
        return null;
      }
      const centerX = sRect.left + stageEl.clientWidth / 2;
      const centerY = sRect.top + stageEl.clientHeight / 2;
      const pt = rectPointToScanNorm(centerX, centerY, pRect);
      const vx = Math.max(0, Math.min(1000, Math.round(pt.nx)));
      const vy = Math.max(0, Math.min(1000, Math.round(pt.ny)));
      return { vx, vy };
    };

    const scrollToViewportNorm = (vp, onDone) => {
      if (!vp || pdfUseNative) {
        if (onDone) onDone();
        return;
      }
      viewportRestoreInFlight = true;
      const applyScroll = () => {
        if (destroyed || pdfUseNative) return false;
        const sRect = stageEl.getBoundingClientRect();
        const pRect = surfaceEl.getBoundingClientRect();
        if (pRect.width < 40 || pRect.height < 40 || sRect.width < 40 || sRect.height < 40) {
          return false;
        }
        const targetPt = scanNormToRectPoint(vp.vx, vp.vy, { left: 0, top: 0, width: pRect.width, height: pRect.height });
        const targetPageX = targetPt.x;
        const targetPageY = targetPt.y;
        const surfLeftInScroll = pRect.left - sRect.left + stageEl.scrollLeft;
        const surfTopInScroll = pRect.top - sRect.top + stageEl.scrollTop;
        stageEl.scrollLeft = Math.max(
          0,
          Math.round(surfLeftInScroll + targetPageX - stageEl.clientWidth / 2)
        );
        suppressScrollSyncFor(260);
        stageEl.scrollTop = Math.max(
          0,
          Math.round(surfTopInScroll + targetPageY - stageEl.clientHeight / 2)
        );
        return true;
      };
      applyScroll();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          applyScroll();
          viewportRestoreInFlight = false;
          if (!destroyed && onDone) onDone();
        });
      });
    };

    const consumePendingViewportRestore = (onDone) => {
      if (!pendingViewport) {
        if (onDone) onDone();
        return;
      }
      const vp = pendingViewport;
      pendingViewport = null;
      scrollToViewportNorm(vp, onDone);
    };

    const getSelectedOcrLineIdx = () => {
      const refPage = ocrPageRawData || ocrPageData;
      if (!ocrPaneOpen || !refPage || !ocrSelectedLineId || ocrPageCanvas !== currentPageNum()) {
        return -1;
      }
      for (let i = 0; i < refPage.lines.length; i++) {
        if (refPage.lines[i].id === ocrSelectedLineId) return i;
      }
      return -1;
    };

    let urlSyncTimer = null;
    let suppressUrlSyncUntil = Date.now() + 500;
    let lastPageFlipMs = 0;
    let lastPageFlipHistoryIdx = -1;

    const buildCurrentPermalinkQs = () => {
      const pageNum = activeIdx + 1;
      const ocrReady = Boolean(
        ocrPaneOpen && ocrPageData && ocrPageCanvas === pageNum && mode === 'iiif'
      );
      const activeCustomUrl =
        customMdProvider &&
        activeOcrProvider === customMdProvider &&
        customMdProvider.kind === 'url' &&
        customMdProvider.url
          ? customMdProvider.url
          : '';
      const activeCustomOffset =
        activeCustomUrl && typeof customMdProvider.getPageOffset === 'function'
          ? customMdProvider.getPageOffset()
          : 0;
      return buildDocumentPermalinkQs({
        itemId,
        mode: mode === 'iiif' ? 'iiif' : 'pdf',
        page: pageNum,
        zoomPct,
        viewport: displayedIdx === activeIdx ? getViewportCenterNorm() : pendingViewport,
        fullscreen: isViewerFullscreen(),
        annotations,
        rotation: pageRotations.get(activeIdx) || 0,
        ocrLineIdx: ocrReady ? getSelectedOcrLineIdx() : -1,
        ocrSel: ocrReady && activeOcrCharSel ? activeOcrCharSel : null,
        ocrMdUrl: activeCustomUrl,
        ocrMdOffset: activeCustomOffset,
      });
    };

    const syncLiveViewerUrl = (opts) => {
      if (destroyed || isRestoringFromPopstate) return;
      if (state.modalItemId !== itemId) return;
      const push = Boolean(opts && opts.push);
      const debounceMs = (opts && opts.debounceMs) || 0;
      const fromScroll = Boolean(opts && opts.fromScroll);
      if (fromScroll && Date.now() < suppressUrlSyncUntil) return;
      if (debounceMs > 0 && !push) {
        clearTimeout(urlSyncTimer);
        urlSyncTimer = setTimeout(() => {
          urlSyncTimer = null;
          if (destroyed || isRestoringFromPopstate || state.modalItemId !== itemId) return;
          if (fromScroll && Date.now() < suppressUrlSyncUntil) return;
          commitBrowserUrl(buildCurrentPermalinkQs(), { push: false, kind: 'doc' });
        }, debounceMs);
        return;
      }
      clearTimeout(urlSyncTimer);
      urlSyncTimer = null;
      commitBrowserUrl(buildCurrentPermalinkQs(), { push, kind: 'doc' });
    };

    const syncBrowserPermalinkIfAnnotated = () => {
      syncLiveViewerUrl({ push: false });
    };

    // ---- Annotation SVG rendering & interaction (shared across Scan & OCR panes) ----

    const getAnnotUnitPerPx = (svgEl) => {
      const targetSvg = svgEl || annotSvg;
      const rect = targetSvg.getBoundingClientRect();
      const renderedW =
        rect && rect.width > 40
          ? targetSvg === annotSvg && isQuarterTurn()
            ? rect.height
            : rect.width
          : targetSvg === ocrAnnotSvg
            ? Math.max(240, (ocrPaneEl && ocrPaneEl.clientWidth) || 360)
            : Math.max(320, (stageEl.clientWidth || 780) - 24) * (zoomPct / 100);
      return 1000 / Math.max(1, renderedW);
    };

    const computeOcrAspectH = () => {
      if (!ocrSurfaceEl) return ocrAspectH;
      const r = ocrSurfaceEl.getBoundingClientRect();
      if (r.width > 40 && r.height > 20) {
        ocrAspectH = Math.max(100, Math.round((1000 * r.height) / r.width));
      }
      return ocrAspectH;
    };

    const isOcrAnnotReady = () =>
      Boolean(
        ocrPaneOpen &&
          ocrPaneEl &&
          ocrSurfaceEl &&
          ocrPageData &&
          ocrPageCanvas === currentPageNum() &&
          mode === 'iiif'
      );

    const getMarkTarget1 = (m) => (m && m.target === 'ocr' ? 'ocr' : 'scan');
    const getMarkTarget2 = (m) =>
      m && (m.target2 === 'ocr' || m.target2 === 'scan') ? m.target2 : getMarkTarget1(m);
    const isCrossPaneMark = (m) => Boolean(m && getMarkTarget1(m) !== getMarkTarget2(m));
    const isCharCardMark = (m) => Boolean(m && m.type === 't' && m.chars);
    const isBridgeRenderedMark = (m, ocrReady) =>
      Boolean(ocrReady && m && !isCharCardMark(m) && (m.type === 't' || isCrossPaneMark(m)));

    const normalizeSpanTargets = (mark, t1, t2) => {
      if (t1 === t2) {
        delete mark.target2;
        if (t1 === 'ocr') mark.target = 'ocr';
        else delete mark.target;
      } else {
        mark.target = t1;
        mark.target2 = t2;
      }
    };

    const surfaceElForTarget = (target) => (target === 'ocr' ? ocrSurfaceEl : surfaceEl);
    let getOcrRangeClientBox = () => null;
    let refreshSelectedOcrBox = () => {};

    const OCR_RANGE_PAD_X = 2.5;
    const OCR_RANGE_PAD_Y = 1.5;

    const pickOcrRangeAnchor = (box, otherPt, curveVal, isEnd) => {
      const cx = (box.left + box.right) / 2;
      const cy = (box.top + box.bottom) / 2;
      const gap = OCR_RANGE_PAD_X + 2;
      const h = Math.max(1, box.bottom - box.top);
      const dx = otherPt.x - cx;
      const dy = otherPt.y - cy;
      if (Math.abs(dx) >= Math.abs(dy)) {
        const x = dx < 0 ? box.left - gap : box.right + gap;
        const dirX = isEnd ? -dx : dx;
        const arcY = (Number(curveVal) || 0) * (dirX >= 0 ? 1 : -1);
        const fracY = arcY < -10 ? 0.18 : arcY > 10 ? 0.82 : 0.5;
        return { x, y: box.top + h * fracY };
      }
      return { x: cx, y: dy < 0 ? box.top - OCR_RANGE_PAD_Y - 2 : box.bottom + OCR_RANGE_PAD_Y + 2 };
    };

    const resolveMarkClientPoints = (m, ocrReady) => {
      const t1 = getMarkTarget1(m);
      const t2 = getMarkTarget2(m);
      if (m.type === 'b' && t1 === 'ocr' && t2 === 'ocr' && m.ocrRange) {
        if (!ocrReady) return null;
        const box = getOcrRangeClientBox(m.ocrRange);
        if (!box) return null;
        return {
          p1: { x: box.left - OCR_RANGE_PAD_X, y: box.top - OCR_RANGE_PAD_Y },
          p2: { x: box.right + OCR_RANGE_PAD_X, y: box.bottom + OCR_RANGE_PAD_Y },
        };
      }
      const b1 = t1 === 'ocr' && m.ocrRange ? (ocrReady ? getOcrRangeClientBox(m.ocrRange) : null) : undefined;
      const b2 = t2 === 'ocr' && m.ocrRange2 ? (ocrReady ? getOcrRangeClientBox(m.ocrRange2) : null) : undefined;
      if (b1 === null || b2 === null) return null;
      const rawP1 = b1 ? { x: (b1.left + b1.right) / 2, y: (b1.top + b1.bottom) / 2 } : targetNormToClient(m.x1, m.y1, t1);
      const rawP2 = b2 ? { x: (b2.left + b2.right) / 2, y: (b2.top + b2.bottom) / 2 } : targetNormToClient(m.x2, m.y2, t2);
      return {
        p1: b1 ? pickOcrRangeAnchor(b1, rawP2, m.c, false) : rawP1,
        p2: b2 ? pickOcrRangeAnchor(b2, rawP1, m.c, true) : rawP2,
      };
    };

    const toggleLineArrowEnd = (mark, endName) => {
      if (!mark || (mark.type !== 'u' && mark.type !== 'a')) return;
      let hasStart = mark.type === 'a' && Boolean(mark.a1);
      let hasEnd = mark.type === 'a';
      if (endName === 'p1') hasStart = !hasStart;
      else hasEnd = !hasEnd;
      if (!hasStart && !hasEnd) {
        mark.type = 'u';
        delete mark.a1;
      } else if (!hasStart && hasEnd) {
        mark.type = 'a';
        delete mark.a1;
      } else if (hasStart && hasEnd) {
        mark.type = 'a';
        mark.a1 = true;
      } else {
        // Canonicalize start-only arrow to end-only by reversing endpoints and curve sign.
        const t1 = getMarkTarget1(mark);
        const t2 = getMarkTarget2(mark);
        [mark.x1, mark.x2] = [mark.x2, mark.x1];
        [mark.y1, mark.y2] = [mark.y2, mark.y1];
        const r1 = mark.ocrRange;
        const r2 = mark.ocrRange2;
        if (r2) mark.ocrRange = r2;
        else delete mark.ocrRange;
        if (r1) mark.ocrRange2 = r1;
        else delete mark.ocrRange2;
        normalizeSpanTargets(mark, t2, t1);
        if (mark.c) mark.c = -mark.c;
        if (mark.ct) mark.ct = -mark.ct;
        mark.type = 'a';
        delete mark.a1;
      }
    };

    const targetNormToClient = (nx, ny, target) => {
      const surf = surfaceElForTarget(target);
      if (!surf) return { x: 0, y: 0 };
      const rect = surf.getBoundingClientRect();
      if (target !== 'ocr') return scanNormToRectPoint(nx, ny, rect);
      return {
        x: rect.left + (nx / 1000) * rect.width,
        y: rect.top + (ny / 1000) * rect.height,
      };
    };

    const clientToTargetNorm = (clientX, clientY, target) => {
      const surf = surfaceElForTarget(target);
      if (!surf) return { nx: 0, ny: 0 };
      const rect = surf.getBoundingClientRect();
      if (target !== 'ocr') {
        const pt = rectPointToScanNorm(clientX, clientY, rect);
        return {
          nx: Math.max(0, Math.min(1000, Math.round(pt.nx))),
          ny: Math.max(0, Math.min(1000, Math.round(pt.ny))),
        };
      }
      const nx = Math.max(
        0,
        Math.min(1000, Math.round(((clientX - rect.left) / Math.max(1, rect.width)) * 1000))
      );
      const ny = Math.max(
        0,
        Math.min(1000, Math.round(((clientY - rect.top) / Math.max(1, rect.height)) * 1000))
      );
      return { nx, ny };
    };

    // Resolves which pane (scan vs OCR) any annotation point lies in across the stage row.
    const resolvePanePoint = (clientX, clientY, fallbackTarget) => {
      if (!isOcrAnnotReady()) {
        const pt = clientToTargetNorm(clientX, clientY, 'scan');
        return { target: 'scan', nx: pt.nx, ny: pt.ny };
      }
      const sRect = stageEl.getBoundingClientRect();
      const oRect = ocrPaneEl.getBoundingClientRect();
      let target = fallbackTarget === 'ocr' ? 'ocr' : 'scan';
      const inScan =
        clientX >= sRect.left &&
        clientX <= sRect.right &&
        clientY >= sRect.top &&
        clientY <= sRect.bottom;
      const inOcr =
        clientX >= oRect.left &&
        clientX <= oRect.right &&
        clientY >= oRect.top &&
        clientY <= oRect.bottom;
      if (inOcr && !inScan) {
        target = 'ocr';
      } else if (inScan && !inOcr) {
        target = 'scan';
      } else if (!inScan && !inOcr) {
        const sideBySide = oRect.width > 0 && oRect.left >= sRect.right - 20;
        if (sideBySide) {
          target = clientX >= (sRect.right + oRect.left) / 2 ? 'ocr' : 'scan';
        } else {
          target = clientY >= (sRect.bottom + oRect.top) / 2 ? 'ocr' : 'scan';
        }
      }
      const pt = clientToTargetNorm(clientX, clientY, target);
      return { target, nx: pt.nx, ny: pt.ny };
    };

    const computeLineCurveGeom = (sx1, sy1, sx2, sy2, curveVal, curveShiftVal) => {
      const dx = sx2 - sx1;
      const dy = sy2 - sy1;
      const dist = Math.hypot(dx, dy);
      const midX = (sx1 + sx2) / 2;
      const midY = (sy1 + sy2) / 2;
      const c = Number(curveVal) || 0;
      const ct = c ? Number(curveShiftVal) || 0 : 0;
      if (!c || dist < 1e-3) {
        return {
          dist,
          curved: false,
          cx: midX,
          cy: midY,
          mx: midX,
          my: midY,
          startAng: Math.atan2(-dy, -dx),
          endAng: Math.atan2(dy, dx),
        };
      }
      const tx = dx / dist;
      const ty = dy / dist;
      const nx = -dy / dist;
      const ny = dx / dist;
      const sagitta = (c / 250) * dist;
      const shift = (ct / 250) * dist;
      const mx = midX + tx * shift + nx * sagitta;
      const my = midY + ty * shift + ny * sagitta;
      const cx = midX + 2 * tx * shift + 2 * nx * sagitta;
      const cy = midY + 2 * ty * shift + 2 * ny * sagitta;
      return {
        dist,
        curved: true,
        cx,
        cy,
        mx,
        my,
        startAng: Math.atan2(sy1 - cy, sx1 - cx),
        endAng: Math.atan2(sy2 - cy, sx2 - cx),
      };
    };

    // `uprightDeg`: rotation of the surrounding page, so a text note drawn inside the turned scan
    // layer is turned back about its anchor corner and reads upright.
    const renderGeometrySvg = (m, idx, isDraft, sx1, sy1, sx2, sy2, uPerPx, extraCls = '', uprightDeg = 0, toggleBounds = null) => {
      const colKey = m.color || 'r';
      const pal = ANNOT_PALETTE[colKey] || ANNOT_PALETTE.r;
      const isSel = !isDraft && idx === selectedAnnotIdx;
      const cls = `annot-mark${extraCls ? ' ' + extraCls : ''} annot-c-${colKey}${isSel ? ' is-selected' : ''}`;
      const dataAttr = isDraft ? 'data-draft="1"' : `data-annot-idx="${idx}"`;

      // Constant screen-pixel dimensions irrespective of page zoom (50% to 2000%) or modal width
      const handleR = (5.5 * uPerPx).toFixed(2);
      const handleSw = (1.8 * uPerPx).toFixed(2);
      const hitW = (15 * uPerPx).toFixed(2);
      const renderHandle = (hx, hy, name) =>
        `<circle class="annot-handle" data-annot-idx="${idx}" data-handle="${name}" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${handleR}" fill="#faf7f2" stroke="#1f7a8c" stroke-width="${handleSw}" />`;
      const midR = 5.6 * uPerPx;
      const midHitR = (10 * uPerPx).toFixed(2);
      const renderMidHandle = (hx, hy, isCurved) => {
        const dPts = `M ${hx.toFixed(1)} ${(hy - midR).toFixed(1)} L ${(hx + midR).toFixed(1)} ${hy.toFixed(1)} L ${hx.toFixed(1)} ${(hy + midR).toFixed(1)} L ${(hx - midR).toFixed(1)} ${hy.toFixed(1)} Z`;
        const fill = isCurved ? '#f59e0b' : '#fffbeb';
        return `<g class="annot-handle annot-handle-mid" data-annot-idx="${idx}" data-handle="mid"><title>Drag to curve · double-click to straighten</title><circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${midHitR}" fill="transparent" /><path class="annot-mid-diamond" d="${dPts}" fill="${fill}" stroke="#d97706" stroke-width="${handleSw}" stroke-linejoin="round" /></g>`;
      };

      if (m.type === 'b') {
        const rx = Math.min(sx1, sx2);
        const ry = Math.min(sy1, sy2);
        const rw = Math.max(1, Math.abs(sx2 - sx1));
        const rh = Math.max(1, Math.abs(sy2 - sy1));
        const cornerR = (3 * uPerPx).toFixed(2);
        const haloW = (5.2 * uPerPx).toFixed(2);
        const mainW = (2.6 * uPerPx).toFixed(2);
        const handles = isSel
          ? [
              renderHandle(rx, ry, 'nw'),
              renderHandle(rx + rw, ry, 'ne'),
              renderHandle(rx, ry + rh, 'sw'),
              renderHandle(rx + rw, ry + rh, 'se'),
            ].join('')
          : '';
        return `
          <g class="${cls} annot-box-mark" ${dataAttr}>
            <rect class="annot-hit-stroke" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${cornerR}" fill="none" stroke="transparent" stroke-width="${hitW}" />
            <rect class="annot-halo" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${cornerR}" fill="none" stroke="rgba(255,255,255,0.78)" stroke-width="${haloW}" />
            <rect class="annot-ink-box" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="${cornerR}" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="${mainW}" />
            ${handles}
          </g>
        `;
      }

      if (m.type === 't') {
        if (m.chars) return '';
        const lines = String(m.text || '')
          .split('\n')
          .filter((ln, li, arr) => ln.length > 0 || (li > 0 && li < arr.length - 1));
        const safeLines = lines.length ? lines : [' '];
        const fontSize = (13.5 * uPerPx).toFixed(2);
        const strokeW = (1.6 * uPerPx).toFixed(2);
        const rx = (4.5 * uPerPx).toFixed(2);
        const tspans = safeLines
          .map(
            (ln, li) =>
              `<tspan x="${sx1.toFixed(1)}" dy="${li === 0 ? '0' : '1.3em'}">${escapeHtml(ln)}</tspan>`
          )
          .join('');
        return `
          <g class="${cls} annot-text-mark" ${dataAttr} data-anchor-x="${sx1.toFixed(2)}" data-anchor-y="${sy1.toFixed(2)}"${
            uprightDeg ? ` transform="rotate(${-uprightDeg} ${sx1.toFixed(2)} ${sy1.toFixed(2)})"` : ''
          }>
            <rect class="annot-halo annot-text-bg annot-ink-stroke" x="${sx1.toFixed(1)}" y="${sy1.toFixed(1)}" width="${(80 * uPerPx).toFixed(1)}" height="${(24 * uPerPx).toFixed(1)}" rx="${rx}" fill="rgba(250, 247, 242, 0.94)" stroke="${pal.stroke}" stroke-width="${strokeW}" />
            <text class="annot-text-label annot-ink-fill" x="${sx1.toFixed(1)}" y="${sy1.toFixed(1)}" fill="${pal.stroke}" style="font-size:${fontSize}px">${tspans}</text>
          </g>
        `;
      }

      // Line ('u' or 'a'): straight or quadratic Bezier shaft with independent start/end arrowheads
      const hasStart = m.type === 'a' && Boolean(m.a1);
      const hasEnd = m.type === 'a';
      const cg = computeLineCurveGeom(sx1, sy1, sx2, sy2, m.c, m.ct);
      const dist = cg.dist;
      const headLen = Math.min(15 * uPerPx, Math.max(7 * uPerPx, dist * (hasStart && hasEnd ? 0.35 : 0.6)));
      const headW = headLen * 0.44;
      const headPolyPts = (tipX, tipY, ang) => {
        const lx = tipX - Math.cos(ang) * headLen - Math.sin(ang) * headW;
        const ly = tipY - Math.sin(ang) * headLen + Math.cos(ang) * headW;
        const rx = tipX - Math.cos(ang) * headLen + Math.sin(ang) * headW;
        const ry = tipY - Math.sin(ang) * headLen - Math.cos(ang) * headW;
        return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}`;
      };
      const renderArrowToggle = (hx, hy, ang, endName, active) => {
        const offset = 19 * uPerPx;
        let tx = hx + Math.cos(ang) * offset;
        let ty = hy + Math.sin(ang) * offset;
        if (toggleBounds) {
          tx = Math.max(toggleBounds.left, Math.min(toggleBounds.right, tx));
          ty = Math.max(toggleBounds.top, Math.min(toggleBounds.bottom, ty));
        }
        const r = 6.6 * uPerPx;
        const hitR = (10.5 * uPerPx).toFixed(2);
        const triTipX = tx + Math.cos(ang) * (r * 0.56);
        const triTipY = ty + Math.sin(ang) * (r * 0.56);
        const triBaseX = tx - Math.cos(ang) * (r * 0.42);
        const triBaseY = ty - Math.sin(ang) * (r * 0.42);
        const triHalfW = r * 0.48;
        const triPts = `${triTipX.toFixed(1)},${triTipY.toFixed(1)} ${(triBaseX - Math.sin(ang) * triHalfW).toFixed(1)},${(triBaseY + Math.cos(ang) * triHalfW).toFixed(1)} ${(triBaseX + Math.sin(ang) * triHalfW).toFixed(1)},${(triBaseY - Math.cos(ang) * triHalfW).toFixed(1)}`;
        const bgFill = active ? '#1f7a8c' : '#faf7f2';
        const fgFill = active ? '#faf7f2' : '#1f7a8c';
        const tip = active ? 'Remove arrowhead' : 'Add arrowhead';
        return `<g class="annot-arrow-toggle${active ? ' is-on' : ''}" data-annot-idx="${idx}" data-arrow-end="${endName}" role="button" aria-label="${tip}"><title>${tip}</title><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${hitR}" fill="transparent" /><circle class="annot-arrow-toggle-bg" cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${r.toFixed(2)}" fill="${bgFill}" stroke="#1f7a8c" stroke-width="${(1.4 * uPerPx).toFixed(2)}" /><polygon points="${triPts}" fill="${fgFill}" /></g>`;
      };
      const haloW = ((hasStart || hasEnd ? 5.2 : 5.6) * uPerPx).toFixed(2);
      const headHaloW = (2.4 * uPerPx).toFixed(2);
      const mainW = ((hasStart || hasEnd ? 2.6 : 2.8) * uPerPx).toFixed(2);
      const headPtsList = [];
      if (hasStart) headPtsList.push(headPolyPts(sx1, sy1, cg.startAng));
      if (hasEnd) headPtsList.push(headPolyPts(sx2, sy2, cg.endAng));
      const headHalos = headPtsList
        .map((pts) => `<polygon class="annot-halo" points="${pts}" fill="rgba(255,255,255,0.78)" stroke="rgba(255,255,255,0.78)" stroke-width="${headHaloW}" stroke-linejoin="round" />`)
        .join('');
      const headFills = headPtsList
        .map((pts) => `<polygon class="annot-ink-fill" points="${pts}" fill="${pal.stroke}" />`)
        .join('');
      const lineHandles = isSel
        ? renderHandle(sx1, sy1, 'p1') +
          renderMidHandle(cg.mx, cg.my, cg.curved) +
          renderHandle(sx2, sy2, 'p2') +
          renderArrowToggle(sx1, sy1, cg.startAng, 'p1', hasStart) +
          renderArrowToggle(sx2, sy2, cg.endAng, 'p2', hasEnd)
        : '';
      const markKindCls = hasStart || hasEnd ? 'annot-arrow-mark' : 'annot-underline-mark';
      if (cg.curved) {
        const evalB = (t, p0, c, p2) => (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * c + t * t * p2;
        const blossomB = (u, v, p0, c, p2) => (1 - u) * (1 - v) * p0 + ((1 - u) * v + u * (1 - v)) * c + u * v * p2;
        const startTangLen = 2 * Math.hypot(sx1 - cg.cx, sy1 - cg.cy);
        const endTangLen = 2 * Math.hypot(sx2 - cg.cx, sy2 - cg.cy);
        const t0 = hasStart ? Math.min(0.35, (headLen * 0.72) / Math.max(1e-3, startTangLen)) : 0;
        const t1 = hasEnd ? Math.max(t0 + 0.05, 1 - Math.min(0.35, (headLen * 0.72) / Math.max(1e-3, endTangLen))) : 1;
        const s0x = evalB(t0, sx1, cg.cx, sx2);
        const s0y = evalB(t0, sy1, cg.cy, sy2);
        const scx = blossomB(t0, t1, sx1, cg.cx, sx2);
        const scy = blossomB(t0, t1, sy1, cg.cy, sy2);
        const s1x = evalB(t1, sx1, cg.cx, sx2);
        const s1y = evalB(t1, sy1, cg.cy, sy2);
        const hitD = `M ${sx1.toFixed(1)} ${sy1.toFixed(1)} Q ${cg.cx.toFixed(1)} ${cg.cy.toFixed(1)} ${sx2.toFixed(1)} ${sy2.toFixed(1)}`;
        const shaftD = `M ${s0x.toFixed(1)} ${s0y.toFixed(1)} Q ${scx.toFixed(1)} ${scy.toFixed(1)} ${s1x.toFixed(1)} ${s1y.toFixed(1)}`;
        return `
          <g class="${cls} ${markKindCls}" ${dataAttr}>
            <path d="${hitD}" fill="none" stroke="transparent" stroke-width="${hitW}" stroke-linecap="round" />
            <path class="annot-halo" d="${shaftD}" fill="none" stroke="rgba(255,255,255,0.78)" stroke-width="${haloW}" stroke-linecap="round" />
            ${headHalos}
            <path class="annot-ink-stroke" d="${shaftD}" fill="none" stroke="${pal.stroke}" stroke-width="${mainW}" stroke-linecap="round" />
            ${headFills}
            ${lineHandles}
          </g>
        `;
      }
      const trimStart = hasStart ? Math.min(dist * 0.4, headLen * 0.72) : 0;
      const trimEnd = hasEnd ? Math.min(dist * 0.4, headLen * 0.72) : 0;
      const s0x = sx1 - Math.cos(cg.startAng) * trimStart;
      const s0y = sy1 - Math.sin(cg.startAng) * trimStart;
      const s1x = sx2 - Math.cos(cg.endAng) * trimEnd;
      const s1y = sy2 - Math.sin(cg.endAng) * trimEnd;
      return `
        <g class="${cls} ${markKindCls}" ${dataAttr}>
          <line x1="${sx1.toFixed(1)}" y1="${sy1.toFixed(1)}" x2="${sx2.toFixed(1)}" y2="${sy2.toFixed(1)}" stroke="transparent" stroke-width="${hitW}" stroke-linecap="round" />
          <line class="annot-halo" x1="${s0x.toFixed(1)}" y1="${s0y.toFixed(1)}" x2="${s1x.toFixed(1)}" y2="${s1y.toFixed(1)}" stroke="rgba(255,255,255,0.78)" stroke-width="${haloW}" stroke-linecap="round" />
          ${headHalos}
          <line class="annot-ink-stroke" x1="${s0x.toFixed(1)}" y1="${s0y.toFixed(1)}" x2="${s1x.toFixed(1)}" y2="${s1y.toFixed(1)}" stroke="${pal.stroke}" stroke-width="${mainW}" stroke-linecap="round" />
          ${headFills}
          ${lineHandles}
        </g>
      `;
    };

    const renderMarkSvg = (m, idx, isDraft, uPerPx, surfAspectH, uprightDeg = 0) => {
      const sx1 = m.x1;
      const sy1 = (m.y1 * surfAspectH) / 1000;
      const sx2 = m.x2;
      const sy2 = (m.y2 * surfAspectH) / 1000;
      return renderGeometrySvg(m, idx, isDraft, sx1, sy1, sx2, sy2, uPerPx, '', uprightDeg);
    };

    let bridgeScrollRaf = 0;

    const sizeTextPillsInSvg = (svgEl, uPerPx) => {
      if (!svgEl) return;
      svgEl.querySelectorAll('.annot-text-mark').forEach((g) => {
        const textEl = g.querySelector('.annot-text-label');
        const bgEl = g.querySelector('.annot-text-bg');
        if (!textEl || !bgEl) return;
        try {
          textEl.removeAttribute('transform');
          const bb = textEl.getBBox();
          if (bb.width > 0 && bb.height > 0) {
            const padX = 7 * uPerPx;
            const padY = 4 * uPerPx;
            const ax = parseFloat(g.dataset.anchorX);
            const ay = parseFloat(g.dataset.anchorY);
            if (Number.isFinite(ax) && Number.isFinite(ay)) {
              const tx = ax + padX - bb.x;
              const ty = ay + padY - bb.y;
              textEl.setAttribute('transform', `translate(${tx.toFixed(2)}, ${ty.toFixed(2)})`);
              bgEl.setAttribute('x', ax.toFixed(1));
              bgEl.setAttribute('y', ay.toFixed(1));
            } else {
              bgEl.setAttribute('x', (bb.x - padX).toFixed(1));
              bgEl.setAttribute('y', (bb.y - padY).toFixed(1));
            }
            bgEl.setAttribute('width', (bb.width + padX * 2).toFixed(1));
            bgEl.setAttribute('height', (bb.height + padY * 2).toFixed(1));
          }
        } catch (_) {}
      });
    };

    const renderBridgeMarks = () => {
      if (!bridgeAnnotSvg || !stageRowEl) return;
      const pg = currentPageNum();
      const ocrReady = isOcrAnnotReady();
      if (!ocrReady) {
        if (bridgeAnnotSvg.innerHTML) bridgeAnnotSvg.innerHTML = '';
        return;
      }
      const bridgeItems = [];
      for (let i = 0; i < annotations.length; i++) {
        const ann = annotations[i];
        if (ann.page === pg && isBridgeRenderedMark(ann, ocrReady)) {
          if (charEditState && charEditState.mode === 'edit' && charEditState.editIdx === i) {
            continue;
          }
          bridgeItems.push({ ann, idx: i, isDraft: false });
        }
      }
      if (draftAnnot && draftAnnot.page === pg && isBridgeRenderedMark(draftAnnot, ocrReady)) {
        bridgeItems.push({ ann: draftAnnot, idx: -1, isDraft: true });
      }
      if (bridgeItems.length === 0) {
        if (bridgeAnnotSvg.innerHTML) bridgeAnnotSvg.innerHTML = '';
        return;
      }
      const rowRect = stageRowEl.getBoundingClientRect();
      const stageRect = stageEl.getBoundingClientRect();
      const ocrPaneRect = ocrPaneEl.getBoundingClientRect();
      const scanRect = surfaceEl.getBoundingClientRect();
      const ocrRect = ocrSurfaceEl.getBoundingClientRect();
      if (
        rowRect.width < 20 ||
        rowRect.height < 20 ||
        scanRect.width < 20 ||
        ocrRect.width < 20
      ) {
        return;
      }
      const toRowPt = (nx, ny, target) => {
        if (target !== 'ocr') {
          const p = scanNormToRectPoint(nx, ny, scanRect);
          return { x: p.x - rowRect.left, y: p.y - rowRect.top };
        }
        return {
          x: ocrRect.left - rowRect.left + (nx / 1000) * ocrRect.width,
          y: ocrRect.top - rowRect.top + (ny / 1000) * ocrRect.height,
        };
      };
      const scanVisLeft = stageRect.left - rowRect.left;
      const scanVisRight = stageRect.right - rowRect.left;
      const ocrVisLeft = ocrPaneRect.left - rowRect.left;
      const ocrVisRight = ocrPaneRect.right - rowRect.left;
      const sideBySide = ocrPaneRect.width > 0 && ocrPaneRect.left >= stageRect.right - 20;
      const divX = (scanVisRight + ocrVisLeft) / 2;

      const toggleBounds = {
        left: 9,
        top: 9,
        right: Math.max(9, rowRect.width - 9),
        bottom: Math.max(9, rowRect.height - 9),
      };
      const parts = [];
      for (let i = 0; i < bridgeItems.length; i++) {
        const { ann, idx, isDraft } = bridgeItems[i];
        const t1 = getMarkTarget1(ann);
        if (ann.type === 't') {
          const p1 = toRowPt(ann.x1, ann.y1, t1);
          // Hide zoomed-out-of-view text notes whose anchor scrolled horizontally out of their own pane
          if (t1 === 'scan' && (p1.x < scanVisLeft - 8 || p1.x > scanVisRight + 12)) continue;
          if (t1 === 'ocr' && (p1.x < ocrVisLeft - 12 || p1.x > ocrVisRight + 8)) continue;
          parts.push(renderGeometrySvg(ann, idx, isDraft, p1.x, p1.y, p1.x, p1.y, 1, 'annot-bridge-mark'));
        } else if (ann.ocrRange || ann.ocrRange2) {
          const resolved = resolveMarkClientPoints(ann, ocrReady);
          if (!resolved) continue;
          parts.push(
            renderGeometrySvg(
              ann,
              idx,
              isDraft,
              resolved.p1.x - rowRect.left,
              resolved.p1.y - rowRect.top,
              resolved.p2.x - rowRect.left,
              resolved.p2.y - rowRect.top,
              1,
              'annot-bridge-mark',
              0,
              toggleBounds
            )
          );
        } else {
          const p1 = toRowPt(ann.x1, ann.y1, t1);
          const p2 = toRowPt(ann.x2, ann.y2, getMarkTarget2(ann));
          parts.push(renderGeometrySvg(ann, idx, isDraft, p1.x, p1.y, p2.x, p2.y, 1, 'annot-bridge-mark', 0, toggleBounds));
        }
      }
      bridgeAnnotSvg.setAttribute(
        'viewBox',
        `0 0 ${Math.round(rowRect.width)} ${Math.round(rowRect.height)}`
      );
      bridgeAnnotSvg.innerHTML = parts.join('');
      sizeTextPillsInSvg(bridgeAnnotSvg, 1);

      // Automatically tag Text marks whose rendered pill crosses the Scan/OCR divider so permalinks preserve OCR+Expanded view
      if (sideBySide) {
        bridgeAnnotSvg.querySelectorAll('.annot-text-mark[data-annot-idx]').forEach((g) => {
          const idx = Number(g.dataset.annotIdx);
          const ann = annotations[idx];
          const bgEl = g.querySelector('.annot-text-bg');
          if (!ann || !bgEl) return;
          const bx = parseFloat(bgEl.getAttribute('x') || '0');
          const bw = parseFloat(bgEl.getAttribute('width') || '0');
          const t1 = getMarkTarget1(ann);
          if (bw > 0 && bx < divX && bx + bw > divX) {
            ann.target = t1;
            ann.target2 = t1 === 'scan' ? 'ocr' : 'scan';
          } else {
            delete ann.target2;
            if (t1 === 'ocr') ann.target = 'ocr';
            else delete ann.target;
          }
        });
      }
    };

    const scheduleBridgeRender = () => {
      if (destroyed || bridgeScrollRaf) return;
      const pg = currentPageNum();
      const ocrReady = isOcrAnnotReady();
      const hasCharCards = Boolean(
        charEditState || annotations.some((a) => a.page === pg && isCharCardMark(a))
      );
      const hasBridge =
        ocrReady &&
        ((draftAnnot && draftAnnot.page === pg && isBridgeRenderedMark(draftAnnot, ocrReady)) ||
          annotations.some((a) => a.page === pg && isBridgeRenderedMark(a, ocrReady)));
      if (!hasBridge && !hasCharCards) return;
      bridgeScrollRaf = requestAnimationFrame(() => {
        bridgeScrollRaf = 0;
        if (!destroyed) {
          if (hasBridge) renderBridgeMarks();
          if (hasCharCards) positionCharWindows();
        }
      });
    };

    const syncThumbAnnotBadges = () => {
      if (!stripEl) return;
      const annotatedPages = new Set(annotations.map((a) => a.page));
      stripEl.querySelectorAll('.iiif-thumb-btn').forEach((b) => {
        const pg = Number(b.dataset.pageIdx) + 1;
        b.classList.toggle('has-annot', annotatedPages.has(pg));
      });
    };

    const syncUndoRedoButtons = () => {
      const canUndo = Boolean(annotHistory && annotHistory.canUndo());
      const canRedo = Boolean(annotHistory && annotHistory.canRedo());
      if (annotUndoBtn) {
        annotUndoBtn.disabled = !canUndo;
        const n = annotHistory ? annotHistory.undoCount() : 0;
        annotUndoBtn.title =
          n > 0 ? `Undo (Ctrl/⌘+Z) · ${n} ${n === 1 ? 'step' : 'steps'}` : 'Undo (Ctrl/⌘+Z)';
      }
      if (annotRedoBtn) {
        annotRedoBtn.disabled = !canRedo;
        const n = annotHistory ? annotHistory.redoCount() : 0;
        annotRedoBtn.title =
          n > 0
            ? `Redo (Ctrl/⌘+Shift+Z) · ${n} ${n === 1 ? 'step' : 'steps'}`
            : 'Redo (Ctrl/⌘+Shift+Z)';
      }
    };

    const recordAnnotHistory = () => {
      if (!annotHistory) return false;
      const changed = annotHistory.commit(annotations, currentPageNum());
      syncUndoRedoButtons();
      return changed;
    };

    const renderAnnotations = () => {
      const pg = currentPageNum();
      const scanUPerPx = getAnnotUnitPerPx(annotSvg);
      const ocrReady = isOcrAnnotReady();
      const curOcrAspectH = ocrReady ? computeOcrAspectH() : ocrAspectH;
      const ocrUPerPx = ocrReady ? getAnnotUnitPerPx(ocrAnnotSvg) : 1;
      const scanParts = [];
      const ocrParts = [];
      let pageCount = 0;

      for (let i = 0; i < annotations.length; i++) {
        const ann = annotations[i];
        if (ann.page !== pg) continue;
        pageCount++;
        if (isCharCardMark(ann)) continue;
        if (charEditState && charEditState.mode === 'edit' && charEditState.editIdx === i) {
          continue;
        }
        if (isBridgeRenderedMark(ann, ocrReady)) continue;
        if (isCrossPaneMark(ann)) continue;
        if (ann.target === 'ocr') {
          if (ocrReady) {
            if (ann.ocrRange || ann.ocrRange2) {
              const ocrRect = ocrSurfaceEl.getBoundingClientRect();
              const resolved = ocrRect.width > 1 && ocrRect.height > 1 ? resolveMarkClientPoints(ann, true) : null;
              if (resolved) {
                const sx1 = ((resolved.p1.x - ocrRect.left) / ocrRect.width) * 1000;
                const sy1 = ((resolved.p1.y - ocrRect.top) / ocrRect.height) * curOcrAspectH;
                const sx2 = ((resolved.p2.x - ocrRect.left) / ocrRect.width) * 1000;
                const sy2 = ((resolved.p2.y - ocrRect.top) / ocrRect.height) * curOcrAspectH;
                ocrParts.push(renderGeometrySvg(ann, i, false, sx1, sy1, sx2, sy2, ocrUPerPx));
              }
            } else {
              ocrParts.push(renderMarkSvg(ann, i, false, ocrUPerPx, curOcrAspectH));
            }
          }
        } else {
          scanParts.push(renderMarkSvg(ann, i, false, scanUPerPx, aspectH, pageRotation));
        }
      }
      if (draftAnnot && draftAnnot.page === pg && !isBridgeRenderedMark(draftAnnot, ocrReady)) {
        if (draftAnnot.target === 'ocr') {
          if (ocrReady) ocrParts.push(renderMarkSvg(draftAnnot, -1, true, ocrUPerPx, curOcrAspectH));
        } else {
          scanParts.push(renderMarkSvg(draftAnnot, -1, true, scanUPerPx, aspectH, pageRotation));
        }
      }

      annotSvg.setAttribute('viewBox', `0 0 1000 ${aspectH}`);
      annotSvg.innerHTML = scanParts.join('');
      sizeTextPillsInSvg(annotSvg, scanUPerPx);

      if (ocrAnnotSvg) {
        ocrAnnotSvg.setAttribute('viewBox', `0 0 1000 ${curOcrAspectH}`);
        ocrAnnotSvg.innerHTML = ocrReady ? ocrParts.join('') : '';
        if (ocrReady) sizeTextPillsInSvg(ocrAnnotSvg, ocrUPerPx);
      }
      renderBridgeMarks();
      renderCharWindows();

      if (selectedAnnotIdx >= 0 && (!annotations[selectedAnnotIdx] || annotations[selectedAnnotIdx].page !== pg)) {
        selectedAnnotIdx = -1;
      }
      annotDelBtn.disabled = selectedAnnotIdx < 0;
      annotDelBtn.classList.toggle('is-hidden', selectedAnnotIdx < 0);
      syncUndoRedoButtons();
      annotClearBtn.disabled = pageCount === 0;
      annotClearBtn.classList.toggle('is-hidden', pageCount === 0);

      if (annotBadgeEl) {
        if (annotations.length > 0) {
          annotBadgeEl.textContent = String(annotations.length);
          annotBadgeEl.classList.remove('is-hidden');
        } else {
          annotBadgeEl.classList.add('is-hidden');
        }
      }

      if (selectedAnnotIdx >= 0) {
        const selMark = annotations[selectedAnnotIdx];
        if (selMark && selMark.type === 't') {
          annotHintEl.textContent = selMark.chars
            ? 'Click to edit · drag to move / resize'
            : 'Click to edit · drag to move';
        } else if (selMark && (selMark.type === 'a' || selMark.type === 'u')) {
          annotHintEl.textContent = 'Drag ends to move · click arrow tips to toggle heads · drag ◆ to curve';
        } else {
          annotHintEl.textContent = 'Drag to move · handles resize';
        }
      } else if (activeTool === 't') {
        annotHintEl.textContent = nextTextDefaultsToChars
          ? ocrPaneOpen
            ? 'Click scan or OCR to place U+ Chars'
            : 'Click scan to place U+ Chars'
          : ocrPaneOpen
            ? 'Click scan or OCR to add text / U+ Chars'
            : 'Click scan to add text / U+ Chars';
      } else if (activeTool !== 'pan') {
        const names = { b: 'box', u: 'line' };
        annotHintEl.textContent = `Drag to draw ${names[activeTool] || 'mark'}`;
      } else if (pageCount > 0) {
        annotHintEl.textContent =
          annotations.length > pageCount
            ? `${pageCount} on p. ${pg} · ${annotations.length} total`
            : `${pageCount} ${pageCount === 1 ? 'mark' : 'marks'} on p. ${pg}`;
      } else if (annotations.length > 0) {
        annotHintEl.textContent = `${annotations.length} total across book`;
      } else {
        annotHintEl.textContent = 'Pick a tool (B/L/T)';
      }

      syncThumbAnnotBadges();
    };

    let applyFitHeight = () => {};
    const setSurfaceAspect = (natW, natH, opts) => {
      if (!natW || !natH) return;
      const nextH = Math.max(100, Math.round((1000 * natH) / natW));
      if (nextH !== aspectH) {
        aspectH = nextH;
        syncRotationUi();
        refreshSelectedOcrBox();
        if (fitMode === 'height') {
          applyFitHeight(opts);
        } else {
          renderAnnotations();
        }
      } else if (fitMode === 'height') {
        applyFitHeight(opts);
      }
    };

    let suppressStageClickUntil = 0;

    // Collects visible bounding boxes of the active selected OCR line (scan highlight & OCR line)
    // in #doc-stage-row coordinates so floating annotation boxes never obscure the selected line.
    const getSelectedLineRectsInRow = () => {
      if (!stageRowEl) return [];
      const rowRect = stageRowEl.getBoundingClientRect();
      if (rowRect.width < 20 || rowRect.height < 20) return [];
      const out = [];
      const addRect = (r) => {
        if (!r || r.width < 2 || r.height < 2) return;
        const left = Math.max(0, r.left - rowRect.left);
        const right = Math.min(rowRect.width, r.right - rowRect.left);
        const top = Math.max(0, r.top - rowRect.top);
        const bottom = Math.min(rowRect.height, r.bottom - rowRect.top);
        if (right > left + 1 && bottom > top + 1) out.push({ left, right, top, bottom });
      };
      if (ocrSelectedBox && ocrSelectedBox.classList.contains('is-shown')) {
        addRect(ocrSelectedBox.getBoundingClientRect());
      }
      if (ocrPaneOpen && ocrLinesEl) {
        const selEl = ocrLinesEl.querySelector('.ocr-line.is-selected');
        if (selEl) addRect(selEl.getBoundingClientRect());
      }
      return out;
    };

    const targetNormToRow = (nx, ny, target) => {
      if (!stageRowEl) return null;
      const surf = surfaceElForTarget(target);
      if (!surf) return null;
      const rowRect = stageRowEl.getBoundingClientRect();
      const sr = surf.getBoundingClientRect();
      if (rowRect.width < 20 || rowRect.height < 20 || sr.width < 20 || sr.height < 20) return null;
      if (target !== 'ocr') {
        const p = scanNormToRectPoint(nx, ny, sr);
        return { x: p.x - rowRect.left, y: p.y - rowRect.top };
      }
      return {
        x: sr.left - rowRect.left + (nx / 1000) * sr.width,
        y: sr.top - rowRect.top + (ny / 1000) * sr.height,
      };
    };

    const findRenderedTextPillBg = (idx) => {
      const svgs = [bridgeAnnotSvg, annotSvg, ocrAnnotSvg];
      for (let i = 0; i < svgs.length; i++) {
        const s = svgs[i];
        if (!s) continue;
        const bg = s.querySelector(`.annot-text-mark[data-annot-idx="${idx}"] .annot-text-bg`);
        if (bg) return bg;
      }
      return null;
    };

    // Returns visible placement bounds { minX, maxX, minY, maxY } in #doc-stage-row px
    // for the clicked scan/OCR pane so near-edge clicks flip cleanly to right/bottom corners.
    const getAnchorPaneBounds = (target, ax, ay) => {
      const pad = 6;
      if (!stageRowEl) {
        return { minX: pad, maxX: 800, minY: pad, maxY: 600 };
      }
      const rowRect = stageRowEl.getBoundingClientRect();
      const rowW = Math.max(200, rowRect.width);
      const rowH = Math.max(140, rowRect.height);
      const ocrReady = isOcrAnnotReady();
      if (target === 'ocr' && ocrReady && ocrPaneEl) {
        const oRect = ocrScrollEl ? ocrScrollEl.getBoundingClientRect() : ocrPaneEl.getBoundingClientRect();
        return {
          minX: Math.max(pad, Math.round(oRect.left - rowRect.left + pad)),
          maxX: Math.min(rowW - pad, Math.round(oRect.right - rowRect.left - pad)),
          minY: Math.max(pad, Math.round(oRect.top - rowRect.top + pad)),
          maxY: Math.min(rowH - pad, Math.round(oRect.bottom - rowRect.top - pad)),
        };
      }
      const stRect = stageEl ? stageEl.getBoundingClientRect() : rowRect;
      const scRect = surfaceEl ? surfaceEl.getBoundingClientRect() : stRect;
      const stageLeft = Math.max(pad, Math.round(stRect.left - rowRect.left + pad));
      const stageRight = Math.min(rowW - pad, Math.round(stRect.right - rowRect.left - pad));
      const stageTop = Math.max(pad, Math.round(stRect.top - rowRect.top + pad));
      const stageBottom = Math.min(rowH - pad, Math.round(stRect.bottom - rowRect.top - pad));
      const scanRight = Math.round(scRect.right - rowRect.left);
      const scanBottom = Math.round(scRect.bottom - rowRect.top);
      const maxX =
        scRect.width > 120 && ax <= scanRight + 6
          ? Math.min(stageRight, Math.max(stageLeft + 180, scanRight))
          : stageRight;
      const maxY =
        scRect.height > 160 && ay <= scanBottom + 6
          ? Math.min(stageBottom, Math.max(stageTop + 120, scanBottom))
          : stageBottom;
      return { minX: stageLeft, maxX, minY: stageTop, maxY };
    };

    // Chooses which corner of the box locks onto the click point (ax, ay):
    // top-left by default, top-right near the right edge, bottom-left near the bottom,
    // and bottom-right near the bottom-right corner (growing upward from the click).
    const computeCornerAnchor = (ax, ay, cardW, cardH, bounds) => {
      const spaceRight = bounds.maxX - ax;
      const spaceLeft = ax - bounds.minX;
      const spaceBelow = bounds.maxY - ay;
      const spaceAbove = ay - bounds.minY;
      const anchorX = spaceRight >= cardW || spaceRight >= spaceLeft ? 'left' : 'right';
      const anchorY = spaceBelow >= cardH || spaceBelow >= spaceAbove ? 'top' : 'bottom';
      return { anchorX, anchorY };
    };

    // Places a floating annotation box strictly inside the visible stage area, never hiding the
    // clicked line (or any selected line). Strongly prefers appearing just BELOW the clicked line,
    // flipping ABOVE the line only when there is not enough space below.
    const computeSafeCardPlacement = ({ desiredLeft, desiredTop, cardW, cardH, minH = 110, anchorLine = null }) => {
      const pad = 8;
      const gap = 6;
      if (!stageRowEl) {
        return {
          left: Math.max(pad, desiredLeft),
          top: Math.max(pad, desiredTop),
          maxCardH: cardH,
          placement: 'below',
          anchorBottom: null,
        };
      }
      const rowRect = stageRowEl.getBoundingClientRect();
      const rowW = Math.max(200, rowRect.width);
      const rowH = Math.max(140, rowRect.height);
      const w = Math.min(cardW, Math.max(180, rowW - pad * 2));
      const left = Math.max(pad, Math.min(rowW - w - pad, Math.round(desiredLeft)));
      const visTop = pad;
      const visBottom = Math.max(pad + minH, rowH - pad);

      const selRects = getSelectedLineRectsInRow().filter(
        (f) => f.right > left && f.left < left + w && f.bottom > visTop && f.top < visBottom
      );

      // Anchor on the clicked line (merging with any overlapping selected line)
      let band = anchorLine ? { top: anchorLine.top, bottom: anchorLine.bottom } : null;
      const otherSel = [];
      for (const f of selRects) {
        if (band && f.top <= band.bottom + gap && f.bottom >= band.top - gap) {
          band.top = Math.min(band.top, f.top);
          band.bottom = Math.max(band.bottom, f.bottom);
        } else {
          otherSel.push(f);
        }
      }
      if (!band && otherSel.length) {
        band = {
          top: Math.min(...otherSel.map((f) => f.top)),
          bottom: Math.max(...otherSel.map((f) => f.bottom)),
        };
        otherSel.length = 0;
      }

      if (!band) {
        const maxAvail = Math.max(minH, visBottom - visTop);
        const useH = Math.min(cardH, maxAvail);
        const top = Math.max(visTop, Math.min(visBottom - useH, Math.round(desiredTop)));
        return {
          left,
          top,
          maxCardH: Math.max(minH, visBottom - top),
          placement: 'below',
          anchorBottom: null,
        };
      }

      const belowTop = Math.max(visTop, Math.round(band.bottom + gap));
      const aboveBottom = Math.min(visBottom, Math.round(band.top - gap));

      let belowLimit = visBottom;
      let aboveLimit = visTop;
      for (const f of otherSel) {
        if (f.top - gap >= belowTop) belowLimit = Math.min(belowLimit, Math.round(f.top - gap));
        if (f.bottom + gap <= aboveBottom) aboveLimit = Math.max(aboveLimit, Math.round(f.bottom + gap));
      }

      const availBelow = Math.max(0, belowLimit - belowTop);
      const availAbove = Math.max(0, aboveBottom - aboveLimit);

      // 1. Prefer appearing directly BELOW the clicked line whenever it fits
      if (availBelow >= cardH) {
        return {
          left,
          top: belowTop,
          maxCardH: Math.max(minH, availBelow),
          placement: 'below',
          anchorBottom: null,
        };
      }
      // 2. Otherwise appear directly ABOVE the clicked line if there is space above
      if (availAbove >= cardH) {
        return {
          left,
          top: Math.max(aboveLimit, Math.round(aboveBottom - cardH)),
          maxCardH: Math.max(minH, availAbove),
          placement: 'above',
          anchorBottom: aboveBottom,
        };
      }
      // 3. Tight viewport fallback: prefer below if >= minH & at least as tall as above, else above
      if (availBelow >= minH && availBelow >= availAbove) {
        return {
          left,
          top: belowTop,
          maxCardH: Math.max(minH, availBelow),
          placement: 'below',
          anchorBottom: null,
        };
      }
      if (availAbove >= availBelow) {
        const capped = Math.max(minH, availAbove);
        return {
          left,
          top: Math.max(aboveLimit, Math.round(aboveBottom - capped)),
          maxCardH: capped,
          placement: 'above',
          anchorBottom: aboveBottom,
        };
      }
      return {
        left,
        top: belowTop,
        maxCardH: Math.max(minH, availBelow),
        placement: 'below',
        anchorBottom: null,
      };
    };

    const renderCharRowsData = (rawText) => {
      const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
      const items = P.describeUnicodeChars(clean);
      const total = items.length;
      const samplePts = Array.from(clean.replace(/\s+/g, ' ').trim());
      const sampleStr =
        samplePts.length > 14 ? `${samplePts.slice(0, 14).join('')}…` : samplePts.join('');
      const countLabel = total > 0 ? `${total} ${total === 1 ? 'char' : 'chars'}` : '';
      const scriptLabel = total > 0 && P.summarizeUnicodeScripts ? P.summarizeUnicodeScripts(items) : '';
      const metaHtml = scriptLabel
        ? `<span class="doc-char-script">${escapeHtml(scriptLabel)}</span><span aria-hidden="true"> · </span>${escapeHtml(countLabel)}`
        : escapeHtml(countLabel);
      const rowsHtml = total
        ? items
            .map((c) => {
              const glyphCell = c.isFormat
                ? `<span class="ocr-char-badge">${escapeHtml(c.badge)}</span>`
                : `<span class="ocr-char-glyph${c.isCombining ? ' is-combining' : ''}">${escapeHtml(c.display)}</span>`;
              return `
                <div class="ocr-char-row${c.isFormat ? ' is-format' : ''}">
                  ${glyphCell}
                  <span class="ocr-char-hex">U+${c.hex}</span>
                  <span class="ocr-char-name">${escapeHtml(c.name)}</span>
                </div>
              `;
            })
            .join('')
        : '<div class="doc-text-char-empty">Type or paste text to inspect characters, codepoints, and short names</div>';
      return { items, total, sampleStr, countLabel, scriptLabel, metaHtml, rowsHtml };
    };

    const setCharWinColorClass = (el, colKey) => {
      if (!el) return;
      el.classList.remove(...Object.keys(ANNOT_PALETTE).map((k) => `annot-c-${k}`));
      el.classList.add(`annot-c-${colKey || 'r'}`);
    };

    const syncCharWinContent = (el, rawText) => {
      if (!el) return;
      const data = renderCharRowsData(rawText);
      const sampleEl = el.querySelector('.doc-char-win-sample');
      const countEl = el.querySelector('.doc-char-win-count');
      const listEl = el.querySelector('.doc-char-win-list');
      if (sampleEl) sampleEl.textContent = data.sampleStr;
      if (countEl) {
        countEl.innerHTML = data.metaHtml;
        countEl.classList.toggle('is-hidden', !data.countLabel);
      }
      if (listEl) listEl.innerHTML = data.rowsHtml;
      return data;
    };

    const syncCharWinInputMeta = (el, isChars, forcedMozhiOn) => {
      if (!el) return;
      el.classList.toggle('is-note-mode', !isChars);
      const charsBtn = el.querySelector('[data-char-win-action="toggle-chars"]');
      if (charsBtn) {
        charsBtn.classList.toggle('is-active', isChars);
        charsBtn.setAttribute('aria-pressed', String(isChars));
      }
      const inputEl = el.querySelector('.doc-char-win-input');
      const mozhiBtn = el.querySelector('[data-char-win-mozhi]');
      if (inputEl) {
        const mozhiOn =
          typeof forcedMozhiOn === 'boolean'
            ? forcedMozhiOn
            : mozhiBtn?.getAttribute('aria-pressed') === 'true';
        inputEl.rows = isChars ? 1 : 2;
        if (mozhiOn) {
          inputEl.placeholder = isChars
            ? 'Type Manglish (e.g. ente → എൻ്റെ, \\word for English)…'
            : 'Type Manglish for മലയാളം (\\word for English)…';
        } else {
          inputEl.placeholder = isChars
            ? 'Type characters (e.g. ൻെറ or ന്റെ)…'
            : 'Add note (English or മലയാളം)…';
        }
      }
    };

    const syncDraftAnchorFromEl = (el, draft, preferredTarget) => {
      if (!el || !draft || !stageRowEl) return;
      const rowRect = stageRowEl.getBoundingClientRect();
      const winLeft = parseFloat(el.style.left || '0') || 0;
      const winTop = parseFloat(el.style.top || '0') || 0;
      const target = preferredTarget || getMarkTarget1(draft);
      const pt = clientToTargetNorm(rowRect.left + winLeft, rowRect.top + winTop, target);
      draft.x1 = pt.nx;
      draft.y1 = pt.ny;
      if (target === 'ocr') draft.target = 'ocr';
      else delete draft.target;
    };

    // Keeps an active editing window pinned by its (anchorX, anchorY) corner onto the click point
    // (anchorNormX, anchorNormY), flipping cleanly if expanding past right/bottom edges and growing
    // upward whenever bottom-anchored.
    const positionAnchoredEditWin = (el, st, opts = {}) => {
      if (!el || !st || !stageRowEl) return;
      const rowRect = stageRowEl.getBoundingClientRect();
      if (rowRect.width < 20 || rowRect.height < 20) return;
      const pt = targetNormToRow(st.anchorNormX, st.anchorNormY, st.anchorTarget);
      if (!pt) return;
      const ax = pt.x;
      const ay = pt.y;
      const pad = 6;
      const bounds = getAnchorPaneBounds(st.anchorTarget, ax, ay);
      const isNoteMode = el.classList.contains('is-note-mode');
      const listEl = el.querySelector('.doc-char-win-list');
      const ann = getCharWinMark(el);

      // Measure natural width without right-edge shrink-wrap distortion
      el.style.left = '0px';
      const naturalW = el.offsetWidth || (isNoteMode ? 256 : 286);

      if (opts.recheckAnchors) {
        const targetH = isNoteMode ? Math.max(el.offsetHeight || 108, 108) : Math.max(el.offsetHeight || 210, 210);
        const spaceRight = bounds.maxX - ax;
        const spaceLeft = ax - bounds.minX;
        const spaceBelow = bounds.maxY - ay;
        const spaceAbove = ay - bounds.minY;
        st.anchorX =
          st.origAnchorX === 'right' || (spaceRight < naturalW && spaceLeft > spaceRight)
            ? 'right'
            : 'left';
        st.anchorY =
          st.origAnchorY === 'bottom' || (spaceBelow < targetH && spaceAbove > spaceBelow)
            ? 'bottom'
            : 'top';
      } else {
        // Dynamic growth sticky flip: if typing widens/lengthens past right/bottom edge, flip inward
        if (st.anchorX === 'left' && ax + naturalW > bounds.maxX + 2 && ax - bounds.minX > bounds.maxX - ax) {
          st.anchorX = 'right';
        }
        if (st.anchorY === 'top') {
          if (!isNoteMode && listEl) {
            const chromeH = Math.max(76, el.offsetHeight - listEl.offsetHeight);
            const availListBelow = Math.floor(bounds.maxY - ay - chromeH);
            if (availListBelow < 78 && ay - bounds.minY > bounds.maxY - ay) {
              st.anchorY = 'bottom';
            }
          } else if (ay + (el.offsetHeight || 108) > bounds.maxY + 2 && ay - bounds.minY > bounds.maxY - ay) {
            st.anchorY = 'bottom';
          }
        }
      }

      if (!isNoteMode && listEl) {
        const chromeH = Math.max(76, el.offsetHeight - listEl.offsetHeight);
        const availH =
          st.anchorY === 'bottom'
            ? Math.floor(ay - bounds.minY - chromeH)
            : Math.floor(bounds.maxY - ay - chromeH);
        const safeMaxListH = Math.max(46, availH);
        if (ann && Number(ann.listH) > 0) {
          const clampedH = Math.max(46, Math.min(Math.round(ann.listH), safeMaxListH));
          listEl.style.height = `${clampedH}px`;
          listEl.style.maxHeight = `${clampedH}px`;
        } else {
          listEl.style.height = '';
          listEl.style.maxHeight = `${Math.min(220, safeMaxListH)}px`;
        }
      }

      const winW = el.offsetWidth || naturalW;
      const winH = el.offsetHeight || (isNoteMode ? 108 : 200);
      let left = st.anchorX === 'right' ? ax - winW : ax;
      let top = st.anchorY === 'bottom' ? ay - winH : ay;
      left = Math.max(pad, Math.min(Math.max(pad, rowRect.width - winW - pad), Math.round(left)));
      top = Math.max(pad, Math.min(Math.max(pad, rowRect.height - winH - pad), Math.round(top)));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      if (st.mode === 'new' && st.draft) {
        syncDraftAnchorFromEl(el, st.draft, st.anchorTarget);
      }
    };

    // Sizes a placed (non-editing) U+ Chars card list height without shifting its anchored top-left.
    const fitPlacedCharWinHeight = (el, ann) => {
      if (!el || !stageRowEl) return;
      const listEl = el.querySelector('.doc-char-win-list');
      if (!listEl || el.classList.contains('is-note-mode')) return;
      const rowRect = stageRowEl.getBoundingClientRect();
      if (rowRect.width < 20 || rowRect.height < 20) return;
      if (ann && Number(ann.listH) > 0) {
        const clampedH = Math.max(46, Math.min(Math.round(ann.listH), Math.max(46, rowRect.height - 80)));
        listEl.style.height = `${clampedH}px`;
        listEl.style.maxHeight = `${clampedH}px`;
      } else {
        listEl.style.height = '';
        listEl.style.maxHeight = `${Math.min(220, Math.max(46, rowRect.height - 80))}px`;
      }
    };

    const getCharWinMark = (el) => {
      if (!el) return null;
      if (el.dataset.draft === '1') {
        return charEditState && charEditState.draft ? charEditState.draft : null;
      }
      const idx = Number(el.dataset.annotIdx);
      return Number.isInteger(idx) && idx >= 0 && annotations[idx] ? annotations[idx] : null;
    };

    // Clicking [×] on the Text / U+ Chars box ALWAYS removes that box (both new draft and existing mark)
    const removeActiveCharWin = () => {
      if (!charEditState) return;
      const st = charEditState;
      charEditState = null;
      if (st.mozhiCtrl) {
        try {
          st.mozhiCtrl.detach();
        } catch (_) {}
      }
      const inputEl = st.el ? st.el.querySelector('.doc-char-win-input') : null;
      if (inputEl && document.activeElement === inputEl) inputEl.blur();
      if (st.el && st.el.parentNode) st.el.parentNode.removeChild(st.el);
      if (st.mode === 'edit' && st.editIdx >= 0 && annotations[st.editIdx]) {
        annotations.splice(st.editIdx, 1);
        selectedAnnotIdx = -1;
        recordAnnotHistory();
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
      }
    };

    // Esc / cancel discards unsaved edits on existing marks without deleting them (or drops a new draft)
    const closeCharWinEdit = (skipRender = false) => {
      if (!charEditState) return;
      const st = charEditState;
      charEditState = null;
      if (st.mozhiCtrl) {
        try {
          st.mozhiCtrl.detach();
        } catch (_) {}
      }
      const inputEl = st.el ? st.el.querySelector('.doc-char-win-input') : null;
      if (inputEl && document.activeElement === inputEl) inputEl.blur();
      if (st.mode === 'new' || !st.origChars) {
        if (st.el && st.el.parentNode) st.el.parentNode.removeChild(st.el);
        if (st.mode === 'edit' && st.editIdx >= 0 && annotations[st.editIdx]) {
          annotations[st.editIdx].color = st.origColor;
        }
      } else if (st.editIdx >= 0 && annotations[st.editIdx]) {
        annotations[st.editIdx].color = st.origColor;
        if (st.el) {
          st.el.classList.remove('is-editing', 'is-note-mode');
          setCharWinColorClass(st.el, st.origColor);
          syncCharWinContent(st.el, st.origText);
        }
      }
      if (!skipRender) {
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
      }
    };

    const closeAnyTextEditor = (skipRender = false) => {
      closeCharWinEdit(skipRender);
    };

    const commitCharWinEdit = () => {
      if (!charEditState) return;
      const st = charEditState;
      const inputEl = st.el ? st.el.querySelector('.doc-char-win-input') : null;
      const val = inputEl ? inputEl.value.replace(/\r\n/g, '\n').trim().slice(0, 160) : '';
      const useChars = Boolean(st.chars);
      const anchorX = st.anchorX || 'left';
      const anchorY = st.anchorY || 'top';
      const anchorTarget = st.anchorTarget || (st.draft ? getMarkTarget1(st.draft) : 'scan');
      const anchorNormX = Number.isFinite(st.anchorNormX) ? st.anchorNormX : st.draft ? st.draft.x1 : 0;
      const anchorNormY = Number.isFinite(st.anchorNormY) ? st.anchorNormY : st.draft ? st.draft.y1 : 0;
      charEditState = null;
      if (st.mozhiCtrl) {
        try {
          st.mozhiCtrl.detach();
        } catch (_) {}
      }
      if (inputEl && document.activeElement === inputEl) inputEl.blur();

      if (!val) {
        if (st.el && st.el.parentNode) st.el.parentNode.removeChild(st.el);
        if (st.mode === 'edit' && st.editIdx >= 0 && annotations[st.editIdx]) {
          annotations.splice(st.editIdx, 1);
          selectedAnnotIdx = -1;
          recordAnnotHistory();
          renderAnnotations();
          syncBrowserPermalinkIfAnnotated();
        }
        return;
      }

      const rowRect = stageRowEl ? stageRowEl.getBoundingClientRect() : null;
      let targetMark = null;
      let savedIdx = -1;

      if (st.mode === 'edit' && st.editIdx >= 0 && annotations[st.editIdx]) {
        savedIdx = st.editIdx;
        targetMark = annotations[savedIdx];
        targetMark.text = val;
        targetMark.color = st.color || activeColor;
        if (useChars) {
          targetMark.chars = true;
        } else {
          delete targetMark.chars;
          delete targetMark.listH;
        }
      } else if (st.draft) {
        targetMark = {
          page: currentPageNum(),
          type: 't',
          x1: anchorNormX,
          y1: anchorNormY,
          color: st.color || st.draft.color || activeColor,
          text: val,
        };
        if (useChars) {
          targetMark.chars = true;
          if (st.draft.listH) targetMark.listH = st.draft.listH;
        }
        if (anchorTarget === 'ocr') targetMark.target = 'ocr';
        if (st.draft.target2) targetMark.target2 = st.draft.target2;
        annotations.push(targetMark);
        savedIdx = annotations.length - 1;
      }

      if (targetMark) {
        targetMark._ax = anchorX;
        targetMark._ay = anchorY;
        if (anchorTarget === 'ocr') targetMark.target = 'ocr';
        else delete targetMark.target;

        if (useChars && st.el && rowRect) {
          // Measure display-mode card dimensions and lock its (anchorX, anchorY) corner onto the click point
          st.el.classList.remove('is-editing', 'is-note-mode');
          syncCharWinContent(st.el, val);
          st.el.style.left = '0px';
          fitPlacedCharWinHeight(st.el, targetMark);
          const anchorRow = targetNormToRow(anchorNormX, anchorNormY, anchorTarget);
          if (anchorRow) {
            const dispW = st.el.offsetWidth || 260;
            const dispH = st.el.offsetHeight || 140;
            const pad = 6;
            let dispLeft = anchorX === 'right' ? anchorRow.x - dispW : anchorRow.x;
            let dispTop = anchorY === 'bottom' ? anchorRow.y - dispH : anchorRow.y;
            dispLeft = Math.max(pad, Math.min(Math.max(pad, rowRect.width - dispW - pad), Math.round(dispLeft)));
            dispTop = Math.max(pad, Math.min(Math.max(pad, rowRect.height - dispH - pad), Math.round(dispTop)));
            const pt = clientToTargetNorm(rowRect.left + dispLeft, rowRect.top + dispTop, anchorTarget);
            targetMark.x1 = pt.nx;
            targetMark.y1 = pt.ny;
          }
        } else if (!useChars) {
          targetMark.x1 = anchorNormX;
          targetMark.y1 = anchorNormY;
        }
      }

      if (st.el && st.el.parentNode) st.el.parentNode.removeChild(st.el);
      selectedAnnotIdx = -1;
      renderAnnotations();

      // For right- or bottom-anchored plain Text pills, align the pill's anchored corner exactly to the click point
      if (targetMark && !useChars && savedIdx >= 0 && (anchorX === 'right' || anchorY === 'bottom')) {
        const bgEl = findRenderedTextPillBg(savedIdx);
        if (bgEl) {
          const pillRect = bgEl.getBoundingClientRect();
          if (pillRect.width > 0 && pillRect.height > 0) {
            const anchorClient = targetNormToClient(anchorNormX, anchorNormY, anchorTarget);
            const pillLeft = anchorX === 'right' ? anchorClient.x - pillRect.width : anchorClient.x;
            const pillTop = anchorY === 'bottom' ? anchorClient.y - pillRect.height : anchorClient.y;
            const pt = clientToTargetNorm(pillLeft, pillTop, anchorTarget);
            targetMark.x1 = pt.nx;
            targetMark.y1 = pt.ny;
            renderAnnotations();
          }
        }
      }

      recordAnnotHistory();
      syncBrowserPermalinkIfAnnotated();
    };

    const commitAnyTextEditor = () => {
      if (charEditState) commitCharWinEdit();
    };

    const bindCharWinEvents = (el) => {
      const headEl = el.querySelector('.doc-char-win-head');
      const listEl = el.querySelector('.doc-char-win-list');
      const copyBtn = el.querySelector('[data-char-win-action="copy"]');
      const removeBtn = el.querySelector('[data-char-win-action="remove"]');
      const toggleCharsBtn = el.querySelector('[data-char-win-action="toggle-chars"]');
      const resizerEl = el.querySelector('.doc-char-win-resizer');
      const inputEl = el.querySelector('.doc-char-win-input');

      if (copyBtn) {
        copyBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        copyBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const mark = getCharWinMark(el);
          const raw = el.classList.contains('is-editing') && inputEl ? inputEl.value : mark ? mark.text : '';
          const items = P.describeUnicodeChars(String(raw || '').trim());
          const payload = items.map((c) => `${c.display || c.badge} [U+${c.hex}] ${c.name}`).join('\n');
          if (payload) {
            copyTextToClipboard(payload);
            showViewerToast('Copied Unicode character list');
          }
        });
      }

      if (removeBtn) {
        removeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        removeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          removeActiveCharWin();
        });
      }

      if (toggleCharsBtn) {
        toggleCharsBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        toggleCharsBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!charEditState || charEditState.el !== el) return;
          const nextChars = !charEditState.chars;
          charEditState.chars = nextChars;
          if (charEditState.draft) {
            if (nextChars) charEditState.draft.chars = true;
            else delete charEditState.draft.chars;
          }
          syncCharWinInputMeta(el, nextChars);
          if (nextChars && inputEl) syncCharWinContent(el, inputEl.value);
          positionAnchoredEditWin(el, charEditState, { recheckAnchors: true });
          if (inputEl) inputEl.focus();
        });
      }

      if (listEl) {
        listEl.addEventListener(
          'wheel',
          (e) => {
            if (e.ctrlKey || e.metaKey) return;
            if (listEl.scrollHeight > listEl.clientHeight + 1) {
              e.stopPropagation();
            }
          },
          { passive: true }
        );
      }

      if (resizerEl && listEl) {
        resizerEl.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          e.preventDefault();
          e.stopPropagation();
          // Dragging the bottom resize bar anchors the top edge so resizing follows the pointer cleanly
          const resizeMark = getCharWinMark(el);
          if (resizeMark) delete resizeMark._ay;
          if (charEditState && charEditState.el === el && charEditState.anchorY === 'bottom' && stageRowEl) {
            const rowRect = stageRowEl.getBoundingClientRect();
            const curTop = parseFloat(el.style.top || '0') || 0;
            const topPt = clientToTargetNorm(rowRect.left, rowRect.top + curTop, charEditState.anchorTarget);
            charEditState.anchorY = 'top';
            charEditState.origAnchorY = 'top';
            charEditState.anchorNormY = topPt.ny;
          }
          const listRect = listEl.getBoundingClientRect();
          const drag = {
            pointerId: e.pointerId,
            startY: e.clientY,
            startH: listRect.height,
            listTop: listRect.top,
          };
          el.classList.add('is-resizing');
          if (resizerEl.setPointerCapture) {
            try {
              resizerEl.setPointerCapture(e.pointerId);
            } catch (_) {}
          }
          const onMove = (me) => {
            if (me.pointerId !== drag.pointerId) return;
            me.preventDefault();
            const rowRect = stageRowEl ? stageRowEl.getBoundingClientRect() : null;
            const resizerH = resizerEl.offsetHeight || 10;
            const maxH = rowRect
              ? Math.max(56, Math.floor(rowRect.bottom - drag.listTop - resizerH - 8))
              : 420;
            const nextH = Math.max(
              46,
              Math.min(maxH, Math.round(drag.startH + (me.clientY - drag.startY)))
            );
            listEl.style.height = `${nextH}px`;
            listEl.style.maxHeight = `${nextH}px`;
            const mark = getCharWinMark(el);
            if (mark) mark.listH = nextH;
          };
          const finishResize = (ue) => {
            if (ue && ue.pointerId !== drag.pointerId) return;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', finishResize);
            window.removeEventListener('pointercancel', finishResize);
            el.classList.remove('is-resizing');
            suppressStageClickUntil = performance.now() + 350;
            if (el.dataset.draft !== '1') {
              recordAnnotHistory();
              syncLiveViewerUrl({ push: false });
            }
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', finishResize);
          window.addEventListener('pointercancel', finishResize);
        });
        resizerEl.addEventListener('dblclick', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const mark = getCharWinMark(el);
          if (mark) delete mark.listH;
          if (el.classList.contains('is-editing') && charEditState && charEditState.el === el) {
            positionAnchoredEditWin(el, charEditState);
          } else {
            fitPlacedCharWinHeight(el, mark);
          }
          if (el.dataset.draft !== '1') {
            recordAnnotHistory();
            syncLiveViewerUrl({ push: false });
          }
        });
      }

      if (inputEl) {
        inputEl.addEventListener('input', () => {
          if (!el.classList.contains('is-note-mode')) {
            syncCharWinContent(el, inputEl.value);
          }
          if (charEditState && charEditState.el === el) {
            if (charEditState.draft) charEditState.draft.text = inputEl.value;
            positionAnchoredEditWin(el, charEditState);
          }
        });
        inputEl.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeCharWinEdit(false);
          } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            e.stopPropagation();
            commitCharWinEdit();
          }
        });
      }

      // Unified drag-to-move (header in Display & Edit, body in Display) + single-click-to-edit
      const startDrag = (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target.closest('button, textarea, input, .doc-char-win-resizer')) return;
        const isEditing = el.classList.contains('is-editing');
        if (isEditing && !e.target.closest('.doc-char-win-head')) return;
        // Let the user drag the native scrollbar on tall scrollable lists
        if (
          listEl &&
          listEl.contains(e.target) &&
          listEl.scrollHeight > listEl.clientHeight + 1 &&
          e.clientX >= listEl.getBoundingClientRect().right - 16
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const mark = getCharWinMark(el);
        if (!mark) return;
        const origLeft = parseFloat(el.style.left || '0') || 0;
        const origTop = parseFloat(el.style.top || '0') || 0;
        const drag = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft,
          origTop,
          moved: false,
          wasEditing: isEditing,
        };
        const onMove = (me) => {
          if (me.pointerId !== drag.pointerId) return;
          const dx = me.clientX - drag.startX;
          const dy = me.clientY - drag.startY;
          if (!drag.moved && Math.hypot(dx, dy) < 4) return;
          drag.moved = true;
          me.preventDefault();
          if (!stageRowEl) return;
          const rowRect = stageRowEl.getBoundingClientRect();
          const winW = el.offsetWidth || 268;
          const winH = el.offsetHeight || 120;
          const nextLeft = Math.max(4, Math.min(Math.max(4, rowRect.width - winW - 4), Math.round(drag.origLeft + dx)));
          const nextTop = Math.max(4, Math.min(Math.max(4, rowRect.height - winH - 4), Math.round(drag.origTop + dy)));
          el.style.left = `${nextLeft}px`;
          el.style.top = `${nextTop}px`;
          const curMark = getCharWinMark(el);
          const dragPt = resolvePanePoint(
            rowRect.left + nextLeft,
            rowRect.top + nextTop,
            curMark ? getMarkTarget1(curMark) : 'scan'
          );
          // Once manually dragged, anchor cleanly at the new top-left drop position
          if (charEditState && charEditState.el === el) {
            charEditState.anchorX = 'left';
            charEditState.anchorY = 'top';
            charEditState.origAnchorX = 'left';
            charEditState.origAnchorY = 'top';
            charEditState.anchorNormX = dragPt.nx;
            charEditState.anchorNormY = dragPt.ny;
            charEditState.anchorTarget = dragPt.target;
          }
          if (curMark) {
            curMark.x1 = dragPt.nx;
            curMark.y1 = dragPt.ny;
            delete curMark.ocrRange;
            delete curMark._ax;
            delete curMark._ay;
            delete curMark.target2;
            if (dragPt.target === 'ocr') curMark.target = 'ocr';
            else delete curMark.target;
          }
        };
        const finishDrag = (isCancel) => (ue) => {
          if (ue && ue.pointerId !== drag.pointerId) return;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          suppressStageClickUntil = performance.now() + 450;
          if (drag.moved) {
            positionCharWindows();
            if (el.dataset.draft !== '1') {
              recordAnnotHistory();
              syncBrowserPermalinkIfAnnotated();
            }
            return;
          }
          if (!isCancel && !drag.wasEditing && el.dataset.draft !== '1') {
            const idx = Number(el.dataset.annotIdx);
            if (Number.isInteger(idx) && idx >= 0 && annotations[idx]) {
              openCharWinEditForIdx(idx);
            }
          }
        };
        const onUp = finishDrag(false);
        const onCancel = finishDrag(true);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
      };

      el.addEventListener('pointerdown', startDrag);
      if (headEl) {
        headEl.addEventListener('dblclick', (e) => e.stopPropagation());
      }
    };

    const createCharWinElement = (ann, idx, isEditing) => {
      const colKey = ann.color || 'r';
      const isChars = Boolean(ann.chars);
      const el = document.createElement('div');
      el.className = `doc-char-win annot-char-card annot-c-${colKey}${isEditing ? ' is-editing' : ''}${!isChars ? ' is-note-mode' : ''}${idx >= 0 && idx === selectedAnnotIdx ? ' is-selected' : ''}`;
      if (idx >= 0) el.dataset.annotIdx = String(idx);
      else el.dataset.draft = '1';
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', isChars ? 'Unicode character card' : 'Text annotation');
      el.innerHTML = `
        <div class="doc-char-win-head" title="Click to edit · drag to move">
          <div class="doc-char-win-head-left">
            <button type="button" class="doc-text-mozhi-btn doc-char-win-chars-btn doc-char-win-edit-only${isChars ? ' is-active' : ''}" data-char-win-action="toggle-chars" aria-pressed="${String(isChars)}" title="Show Unicode codepoints &amp; character names"><span class="doc-tool-mono" aria-hidden="true">U+</span> Chars</button>
            <button type="button" class="doc-text-mozhi-btn doc-char-win-edit-only" data-char-win-mozhi aria-pressed="false" title="Mozhi 2 Malayalam typing (type Manglish, e.g. ente → എൻ്റെ, \\word for English)">മൊഴി</button>
            <span class="doc-char-win-sample doc-char-win-view-only"></span>
            <span class="doc-char-win-count"></span>
          </div>
          <div class="doc-char-win-head-right">
            <button type="button" class="doc-tool-btn doc-char-win-copy doc-char-win-view-only" data-char-win-action="copy" title="Copy character breakdown">Copy</button>
            <button type="button" class="doc-tool-btn doc-text-close-btn doc-char-win-edit-only" data-char-win-action="remove" aria-label="Remove box" title="Remove box">×</button>
          </div>
        </div>
        <div class="doc-char-win-input-wrap doc-char-win-edit-only">
          <textarea class="doc-text-input doc-char-win-input" rows="${isChars ? '1' : '2'}" maxlength="160" placeholder="Add note (English or മലയാളം)…"></textarea>
        </div>
        <div class="doc-char-win-list" aria-live="polite"></div>
        <div class="doc-char-win-resizer" role="separator" aria-orientation="horizontal" aria-label="Resize character card height" title="Drag to resize height (double-click to reset)">
          <span class="doc-char-win-grip" aria-hidden="true"></span>
        </div>
      `;
      syncCharWinContent(el, ann.text || '');
      bindCharWinEvents(el);
      return el;
    };

    const attachCharWinMozhi = (el) => {
      const inputEl = el.querySelector('.doc-char-win-input');
      const mozhiBtn = el.querySelector('[data-char-win-mozhi]');
      const ctrl = bindMozhiToggle({
        input: inputEl,
        btn: mozhiBtn,
        storageKey: STORAGE_KEY_MOZHI_ANNOT,
        eagerIfEnabled: false,
        onToggle: (on) => syncCharWinInputMeta(el, !el.classList.contains('is-note-mode'), on),
        onError: (err) => showViewerToast((err && err.message) || 'Could not load Mozhi 2 typing'),
      });
      if (ctrl.isEnabled()) ctrl.ensureLoaded();
      return ctrl;
    };

    positionCharWindows = () => {
      if (!charCardsLayerEl || !stageRowEl) return;
      const cards = charCardsLayerEl.querySelectorAll('.doc-char-win');
      if (!cards.length) return;
      const rowRect = stageRowEl.getBoundingClientRect();
      const stageRect = stageEl.getBoundingClientRect();
      const scanRect = surfaceEl.getBoundingClientRect();
      if (rowRect.width < 20 || rowRect.height < 20 || scanRect.width < 20) return;
      const ocrReady = isOcrAnnotReady();
      const ocrPaneRect = ocrReady && ocrPaneEl ? ocrPaneEl.getBoundingClientRect() : null;
      const ocrRect = ocrReady && ocrSurfaceEl ? ocrSurfaceEl.getBoundingClientRect() : null;
      const scanVisLeft = stageRect.left - rowRect.left;
      const scanVisRight = stageRect.right - rowRect.left;
      const ocrVisLeft = ocrPaneRect ? ocrPaneRect.left - rowRect.left : 0;
      const ocrVisRight = ocrPaneRect ? ocrPaneRect.right - rowRect.left : 0;
      const sideBySide = Boolean(ocrReady && ocrPaneRect && ocrPaneRect.width > 0 && ocrPaneRect.left >= stageRect.right - 20);
      const divX = sideBySide ? (scanVisRight + ocrVisLeft) / 2 : -1;

      cards.forEach((el) => {
        const isActiveEdit = Boolean(charEditState && charEditState.el === el);
        const ann = getCharWinMark(el);
        if (!ann) return;
        const t1 = isActiveEdit ? charEditState.anchorTarget || getMarkTarget1(ann) : getMarkTarget1(ann);
        if (t1 === 'ocr' && (!ocrReady || !ocrRect || ocrRect.width < 20)) {
          el.classList.add('is-offpane');
          return;
        }
        const sr = t1 === 'ocr' ? ocrRect : scanRect;
        if (isActiveEdit) {
          const ax =
            t1 === 'ocr'
              ? sr.left - rowRect.left + (charEditState.anchorNormX / 1000) * sr.width
              : scanNormToRectPoint(charEditState.anchorNormX, charEditState.anchorNormY || 0, sr).x - rowRect.left;
          const offPane =
            (t1 === 'scan' && (ax < scanVisLeft - 24 || ax > scanVisRight + 24)) ||
            (t1 === 'ocr' && (ax < ocrVisLeft - 24 || ax > ocrVisRight + 24));
          el.classList.toggle('is-offpane', offPane);
          if (offPane) return;
          positionAnchoredEditWin(el, charEditState);
          return;
        }
        let px;
        let py;
        let w;
        if (t1 === 'ocr' && ann.ocrRange) {
          const box = getOcrRangeClientBox(ann.ocrRange);
          if (!box) {
            el.classList.add('is-offpane');
            return;
          }
          el.classList.remove('is-offpane');
          fitPlacedCharWinHeight(el, ann);
          w = el.offsetWidth || 240;
          const h = el.offsetHeight || 140;
          px = box.right + 12 - rowRect.left;
          py = box.top - 4 - rowRect.top;
          if (px + w > rowRect.width - 6) {
            px = Math.max(ocrVisLeft + 6, Math.min(rowRect.width - w - 6, box.left - rowRect.left));
            py = box.bottom + 8 - rowRect.top;
          }
          if (py + h > rowRect.height - 6) {
            py = Math.max(4, box.top - rowRect.top - h - 8);
          }
          py = Math.max(4, Math.min(Math.max(4, rowRect.height - h - 4), py));
        } else {
          const pinPt =
            t1 === 'ocr'
              ? { x: sr.left + (ann.x1 / 1000) * sr.width, y: sr.top + (ann.y1 / 1000) * sr.height }
              : scanNormToRectPoint(ann.x1, ann.y1, sr);
          px = pinPt.x - rowRect.left;
          py = pinPt.y - rowRect.top;
          w = el.offsetWidth || 268;
          const offPane =
            (t1 === 'scan' && (px + w < scanVisLeft - 8 || px > scanVisRight + 12)) ||
            (t1 === 'ocr' && (px + w < ocrVisLeft - 12 || px > ocrVisRight + 8));
          el.classList.toggle('is-offpane', offPane);
          if (offPane) return;
        }
        el.style.left = `${Math.round(px)}px`;
        el.style.top = `${Math.round(py)}px`;
        if (!(t1 === 'ocr' && ann.ocrRange)) fitPlacedCharWinHeight(el, ann);

        if (sideBySide && el.dataset.draft !== '1' && !ann.ocrRange) {
          if (w > 0 && px < divX && px + w > divX) {
            ann.target = t1;
            ann.target2 = t1 === 'scan' ? 'ocr' : 'scan';
          } else {
            delete ann.target2;
            if (t1 === 'ocr') ann.target = 'ocr';
            else delete ann.target;
          }
        }
      });
    };

    renderCharWindows = () => {
      if (!charCardsLayerEl) return;
      const pg = currentPageNum();
      const activeEl = charEditState && charEditState.el && charCardsLayerEl.contains(charEditState.el)
        ? charEditState.el
        : null;

      // Remove stale non-editing cards while preserving the live editing window untouched
      Array.from(charCardsLayerEl.children).forEach((child) => {
        if (child !== activeEl) child.remove();
      });

      const ocrReady = isOcrAnnotReady();
      for (let i = 0; i < annotations.length; i++) {
        const ann = annotations[i];
        if (ann.page !== pg || !isCharCardMark(ann)) continue;
        if (ann.target === 'ocr' && !ocrReady) continue;
        if (activeEl && charEditState.mode === 'edit' && charEditState.editIdx === i) {
          activeEl.dataset.annotIdx = String(i);
          setCharWinColorClass(activeEl, ann.color || 'r');
          activeEl.classList.toggle('is-selected', i === selectedAnnotIdx);
          continue;
        }
        const el = createCharWinElement(ann, i, false);
        charCardsLayerEl.appendChild(el);
      }

      if (activeEl && charEditState && charEditState.mode === 'new' && charEditState.draft) {
        setCharWinColorClass(activeEl, charEditState.color || charEditState.draft.color || 'r');
      }

      positionCharWindows();
    };

    const openCharWinEditForIdx = (idx) => {
      const mark = annotations[idx];
      if (!mark || mark.type !== 't') return false;
      if (charEditState) {
        if (charEditState.mode === 'edit' && charEditState.editIdx === idx) return true;
        commitCharWinEdit();
      }
      const isChars = Boolean(mark.chars);
      const anchorTarget = getMarkTarget1(mark);

      // Measure placed mark rect BEFORE hiding SVG pill or toggling edit chrome so the exact corner stays locked
      let placedRect = null;
      let el = isChars && charCardsLayerEl
        ? charCardsLayerEl.querySelector(`.doc-char-win[data-annot-idx="${idx}"]`)
        : null;
      if (el) {
        placedRect = el.getBoundingClientRect();
      } else if (!isChars) {
        const bgEl = findRenderedTextPillBg(idx);
        if (bgEl) placedRect = bgEl.getBoundingClientRect();
      }

      let anchorX = mark._ax === 'right' ? 'right' : 'left';
      let anchorY = mark._ay === 'bottom' ? 'bottom' : 'top';
      let cornerClient = null;
      if (placedRect && placedRect.width > 0 && placedRect.height > 0) {
        cornerClient = {
          x: anchorX === 'right' ? placedRect.right : placedRect.left,
          y: anchorY === 'bottom' ? placedRect.bottom : placedRect.top,
        };
      } else {
        cornerClient = targetNormToClient(mark.x1, mark.y1, anchorTarget);
      }

      // If page was scrolled since placement so the edit box would overflow, flip cleanly onto the opposite corner
      const rowRect = stageRowEl ? stageRowEl.getBoundingClientRect() : null;
      if (rowRect && cornerClient) {
        const rowX = cornerClient.x - rowRect.left;
        const rowY = cornerClient.y - rowRect.top;
        const bounds = getAnchorPaneBounds(anchorTarget, rowX, rowY);
        const estW = isChars ? 286 : 256;
        const estH = isChars ? 224 : 112;
        if (anchorX === 'left' && rowX + estW > bounds.maxX + 2 && rowX - bounds.minX > bounds.maxX - rowX) {
          anchorX = 'right';
          if (placedRect && placedRect.width > 0) cornerClient.x = placedRect.right;
        }
        if (anchorY === 'top' && rowY + estH > bounds.maxY + 2 && rowY - bounds.minY > bounds.maxY - rowY) {
          anchorY = 'bottom';
          if (placedRect && placedRect.height > 0) cornerClient.y = placedRect.bottom;
        }
      }
      const anchorNorm = cornerClient
        ? clientToTargetNorm(cornerClient.x, cornerClient.y, anchorTarget)
        : { nx: mark.x1, ny: mark.y1 };

      selectedAnnotIdx = idx;
      if (!annotDrawerOpen) setAnnotDrawerOpen(true);
      activeColor = mark.color || activeColor;
      container.querySelectorAll('[data-annot-color]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.annotColor === activeColor);
      });
      if (!el && charCardsLayerEl) {
        el = createCharWinElement(mark, idx, true);
        charCardsLayerEl.appendChild(el);
      }
      if (!el) return false;
      el.classList.add('is-editing', 'is-selected');
      const inputEl = el.querySelector('.doc-char-win-input');
      if (inputEl) inputEl.value = mark.text || '';
      const mozhiCtrl = attachCharWinMozhi(el);
      syncCharWinInputMeta(el, isChars, mozhiCtrl.isEnabled());
      charEditState = {
        mode: 'edit',
        editIdx: idx,
        draft: null,
        chars: isChars,
        origChars: isChars,
        color: mark.color || activeColor,
        origText: mark.text || '',
        origColor: mark.color || activeColor,
        el,
        mozhiCtrl,
        openedAt: performance.now(),
        anchorX,
        anchorY,
        origAnchorX: anchorX,
        origAnchorY: anchorY,
        anchorNormX: anchorNorm.nx,
        anchorNormY: anchorNorm.ny,
        anchorTarget,
      };
      renderAnnotations();
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
      }
      requestAnimationFrame(() => {
        if (charEditState && charEditState.el === el && inputEl) {
          inputEl.focus();
          inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
        }
      });
      return true;
    };

    const openNewCharWin = ({
      target,
      x1,
      y1,
      color,
      chars = false,
      anchorX = 'left',
      anchorY = 'top',
    }) => {
      if (!charCardsLayerEl) return;
      if (charEditState) commitCharWinEdit();
      const isChars = Boolean(chars);
      const anchorTarget = target === 'ocr' ? 'ocr' : 'scan';
      const draft = {
        page: currentPageNum(),
        type: 't',
        x1,
        y1,
        color: color || activeColor,
        text: '',
      };
      if (isChars) draft.chars = true;
      if (anchorTarget === 'ocr') draft.target = 'ocr';
      const el = createCharWinElement(draft, -1, true);
      charCardsLayerEl.appendChild(el);
      const mozhiCtrl = attachCharWinMozhi(el);
      syncCharWinInputMeta(el, isChars, mozhiCtrl.isEnabled());
      charEditState = {
        mode: 'new',
        editIdx: -1,
        draft,
        chars: isChars,
        origChars: isChars,
        color: draft.color,
        origText: '',
        origColor: draft.color,
        el,
        mozhiCtrl,
        openedAt: performance.now(),
        anchorX,
        anchorY,
        origAnchorX: anchorX,
        origAnchorY: anchorY,
        anchorNormX: x1,
        anchorNormY: y1,
        anchorTarget,
      };
      positionCharWindows();
      const inputEl = el.querySelector('.doc-char-win-input');
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(0, 0);
      }
      requestAnimationFrame(() => {
        if (charEditState && charEditState.el === el && inputEl) {
          inputEl.focus();
          inputEl.setSelectionRange(0, 0);
        }
      });
    };

    const onTextEditorOutsidePointerDown = (e) => {
      suppressStageClickUntil = 0;
      if (!charEditState) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target;
      if (charEditState.el && target && charEditState.el.contains(target)) return;
      // Color swatches recolor the active box live without closing it
      if (target && target.closest && target.closest('[data-annot-color]')) return;
      // Destructive toolbar actions act directly without committing first
      if (target && target.closest && target.closest('#doc-annot-del, #doc-annot-undo, #doc-annot-clear')) {
        return;
      }
      const inStage = Boolean(stageRowEl && target && stageRowEl.contains(target));
      commitAnyTextEditor();
      if (inStage) {
        e.preventDefault();
        e.stopPropagation();
        suppressStageClickUntil = performance.now() + 450;
      }
    };

    const onStageClickSuppress = (e) => {
      if (!suppressStageClickUntil) return;
      if (performance.now() > suppressStageClickUntil) {
        suppressStageClickUntil = 0;
        return;
      }
      if (e.target && e.target.closest && e.target.closest('.doc-char-win')) return;
      if (stageRowEl && e.target && stageRowEl.contains(e.target)) {
        suppressStageClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('pointerdown', onTextEditorOutsidePointerDown, true);
    document.addEventListener('click', onStageClickSuppress, true);

    const setActiveTool = (tool, optsTool = {}) => {
      closeAnyTextEditor(true);
      if (tool === 'c') {
        nextTextDefaultsToChars = true;
        tool = 't';
      } else if (tool === 't') {
        nextTextDefaultsToChars = Boolean(optsTool.chars);
      } else {
        nextTextDefaultsToChars = false;
      }
      if (tool !== 'pan') {
        hideCharPopover();
        if (!annotDrawerOpen) setAnnotDrawerOpen(true);
      }
      activeTool = tool;
      if (tool !== 'pan') selectedAnnotIdx = -1;
      container.querySelectorAll('[data-annot-tool]').forEach((btn) => {
        const active = btn.dataset.annotTool === tool;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      const isText = tool === 't';
      const isDraw = tool !== 'pan' && !isText;
      annotSvg.classList.toggle('is-drawing', isDraw);
      annotSvg.classList.toggle('is-text-mode', isText);
      if (ocrAnnotSvg) {
        ocrAnnotSvg.classList.toggle('is-drawing', isDraw);
        ocrAnnotSvg.classList.toggle('is-text-mode', isText);
      }
      if (bridgeAnnotSvg) {
        bridgeAnnotSvg.classList.toggle('is-drawing', isDraw);
        bridgeAnnotSvg.classList.toggle('is-text-mode', isText);
      }
      if (stageRowEl) {
        stageRowEl.classList.toggle('is-annot-active', tool !== 'pan');
        stageRowEl.classList.toggle('is-annot-draw', isDraw);
        stageRowEl.classList.toggle('is-annot-text', isText);
      }
      stageEl.classList.toggle('is-zoomed', tool === 'pan' && zoomPct > 100);
      renderAnnotations();
    };

    const applyAnnotHistoryResult = (res) => {
      if (!res) return false;
      annotations.length = 0;
      for (let i = 0; i < res.annotations.length; i++) {
        annotations.push(res.annotations[i]);
      }
      selectedAnnotIdx = -1;
      const targetPg = res.targetPage;
      if (
        Number.isInteger(targetPg) &&
        targetPg >= 1 &&
        targetPg !== currentPageNum() &&
        totalPages > 0 &&
        targetPg <= totalPages
      ) {
        const targetIdx = targetPg - 1;
        if (mode === 'iiif') ensureStripCovers(targetIdx + 12);
        loadPage(targetIdx, false, 'replace');
      } else {
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
      }
      syncUndoRedoButtons();
      return true;
    };

    const undoPageAnnotation = () => {
      if (!annotHistory || !annotHistory.canUndo()) return false;
      closeAnyTextEditor(true);
      return applyAnnotHistoryResult(annotHistory.undo(currentPageNum()));
    };

    const redoPageAnnotation = () => {
      if (!annotHistory || !annotHistory.canRedo()) return false;
      closeAnyTextEditor(true);
      return applyAnnotHistoryResult(annotHistory.redo(currentPageNum()));
    };

    const deleteSelectedAnnotation = () => {
      closeAnyTextEditor(true);
      if (selectedAnnotIdx < 0 || selectedAnnotIdx >= annotations.length) return false;
      annotations.splice(selectedAnnotIdx, 1);
      selectedAnnotIdx = -1;
      recordAnnotHistory();
      renderAnnotations();
      syncBrowserPermalinkIfAnnotated();
      return true;
    };

    const clearPageAnnotations = () => {
      closeAnyTextEditor(true);
      const pg = currentPageNum();
      let removed = 0;
      for (let i = annotations.length - 1; i >= 0; i--) {
        if (annotations[i].page === pg) {
          annotations.splice(i, 1);
          removed++;
        }
      }
      if (removed > 0) {
        selectedAnnotIdx = -1;
        recordAnnotHistory();
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
        showViewerToast(`Cleared ${removed} ${removed === 1 ? 'mark' : 'marks'} on p. ${pg}`);
      }
    };

    container.querySelectorAll('[data-annot-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = btn.dataset.annotTool;
        setActiveTool(chosen === activeTool ? 'pan' : chosen);
      });
    });

    container.querySelectorAll('[data-annot-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeColor = btn.dataset.annotColor || 'r';
        container.querySelectorAll('[data-annot-color]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.annotColor === activeColor);
        });
        if (charEditState) {
          charEditState.color = activeColor;
          if (charEditState.draft) charEditState.draft.color = activeColor;
          setCharWinColorClass(charEditState.el, activeColor);
        }
        if (selectedAnnotIdx >= 0 && annotations[selectedAnnotIdx]) {
          annotations[selectedAnnotIdx].color = activeColor;
          if (!charEditState) recordAnnotHistory();
          renderAnnotations();
          syncBrowserPermalinkIfAnnotated();
        }
        if (charEditState && charEditState.el) {
          const inp = charEditState.el.querySelector('.doc-char-win-input');
          if (inp) inp.focus();
        }
      });
    });

    annotUndoBtn.addEventListener('click', undoPageAnnotation);
    if (annotRedoBtn) annotRedoBtn.addEventListener('click', redoPageAnnotation);
    annotDelBtn.addEventListener('click', deleteSelectedAnnotation);
    annotClearBtn.addEventListener('click', clearPageAnnotations);

    // Unified mark selection, drag-to-move, handle-resize/curve, Copy, and click-to-edit text/chars
    // Works across ALL 3 SVG layers (Scan, OCR, Bridge) and in ALL tool modes.
    let lastMidTap = null;

    const openTextEditForIdx = (idx) => openCharWinEditForIdx(idx);

    const tryResetCurveHandle = (e) => {
      const midEl = e.target.closest('.annot-handle[data-handle="mid"]');
      if (!midEl || midEl.dataset.annotIdx === undefined) return false;
      const idx = Number(midEl.dataset.annotIdx);
      const mark = annotations[idx];
      if (!mark || (mark.type !== 'a' && mark.type !== 'u')) return false;
      e.preventDefault();
      e.stopPropagation();
      lastMidTap = null;
      if (mark.c || mark.ct) {
        delete mark.c;
        delete mark.ct;
        recordAnnotHistory();
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
      }
      return true;
    };

    const tryStartMarkInteraction = (captureEl, captureKey, e) => {
      const arrowToggleG = e.target.closest('.annot-arrow-toggle');
      if (arrowToggleG && arrowToggleG.dataset.annotIdx !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        lastMidTap = null;
        const idx = Number(arrowToggleG.dataset.annotIdx);
        const mark = annotations[idx];
        if (mark) {
          toggleLineArrowEnd(mark, arrowToggleG.dataset.arrowEnd);
          recordAnnotHistory();
          renderAnnotations();
          syncBrowserPermalinkIfAnnotated();
        }
        return true;
      }
      const copyBtnG = e.target.closest('.annot-char-copy');
      if (copyBtnG && copyBtnG.dataset.annotIdx !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        lastMidTap = null;
        const idx = Number(copyBtnG.dataset.annotIdx);
        const mark = annotations[idx];
        if (mark && mark.text) {
          const items = P.describeUnicodeChars(mark.text);
          const payload = items
            .map((c) => `${c.display || c.badge} [U+${c.hex}] ${c.name}`)
            .join('\n');
          if (payload) {
            copyTextToClipboard(payload);
            showViewerToast('Copied Unicode character list');
          }
        }
        return true;
      }
      const handleEl = e.target.closest('.annot-handle');
      if (handleEl && handleEl.dataset.annotIdx !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(handleEl.dataset.annotIdx);
        const handleName = handleEl.dataset.handle;
        const mark = annotations[idx];
        if (!mark) return true;
        const now = Date.now();
        if (handleName === 'mid' && lastMidTap && lastMidTap.idx === idx && now - lastMidTap.time < 420) {
          lastMidTap = null;
          markDragState = null;
          if (mark.c || mark.ct) {
            delete mark.c;
            delete mark.ct;
            recordAnnotHistory();
            renderAnnotations();
            syncBrowserPermalinkIfAnnotated();
          }
          return true;
        }
        lastMidTap = handleName === 'mid' ? { idx, time: now } : null;
        const selChanged = selectedAnnotIdx !== idx;
        selectedAnnotIdx = idx;
        const origT1 = getMarkTarget1(mark);
        const origT2 = getMarkTarget2(mark);
        const resolvedOrig = resolveMarkClientPoints(mark, isOcrAnnotReady());
        const origP1 = resolvedOrig ? resolvedOrig.p1 : targetNormToClient(mark.x1, mark.y1, origT1);
        const origP2 = resolvedOrig ? resolvedOrig.p2 : targetNormToClient(mark.x2, mark.y2, origT2);
        // A box corner is named by where it sits on screen (it is drawn in page space, so on a
        // turned page the page's "nw" corner is no longer the top-left one).
        const grabbedHandle =
          mark.type === 'b' && /^(nw|ne|sw|se)$/.test(handleName)
            ? (e.clientY < (origP1.y + origP2.y) / 2 ? 'n' : 's') + (e.clientX < (origP1.x + origP2.x) / 2 ? 'w' : 'e')
            : handleName;
        markDragState = {
          mode: 'handle',
          captureKey,
          handle: grabbedHandle,
          idx,
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origT1,
          origT2,
          origP1,
          origP2,
          origLeft: Math.min(origP1.x, origP2.x),
          origRight: Math.max(origP1.x, origP2.x),
          origTop: Math.min(origP1.y, origP2.y),
          origBottom: Math.max(origP1.y, origP2.y),
          moved: false,
        };
        if (captureEl.setPointerCapture) captureEl.setPointerCapture(e.pointerId);
        if (selChanged) renderAnnotations();
        return true;
      }
      const markG = e.target.closest('.annot-mark');
      if (markG && markG.dataset.annotIdx !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        lastMidTap = null;
        const idx = Number(markG.dataset.annotIdx);
        const mark = annotations[idx];
        if (!mark) return true;
        const selChanged = selectedAnnotIdx !== idx;
        selectedAnnotIdx = idx;
        if (!annotDrawerOpen) setAnnotDrawerOpen(true);
        activeColor = mark.color || activeColor;
        container.querySelectorAll('[data-annot-color]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.annotColor === activeColor);
        });
        const origT1 = getMarkTarget1(mark);
        const origT2 = getMarkTarget2(mark);
        const resolvedOrig = mark.type === 't' ? null : resolveMarkClientPoints(mark, isOcrAnnotReady());
        const origP1 = resolvedOrig ? resolvedOrig.p1 : targetNormToClient(mark.x1, mark.y1, origT1);
        const origP2 = mark.type === 't' ? origP1 : (resolvedOrig ? resolvedOrig.p2 : targetNormToClient(mark.x2, mark.y2, origT2));
        markDragState = {
          mode: 'move',
          captureKey,
          idx,
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origT1,
          origT2,
          origP1,
          origP2,
          moved: false,
        };
        if (captureEl.setPointerCapture) captureEl.setPointerCapture(e.pointerId);
        if (selChanged) renderAnnotations();
        return true;
      }
      return false;
    };

    const handleMarkInteractionMove = (captureKey, e) => {
      if (!markDragState || markDragState.captureKey !== captureKey) return false;
      e.preventDefault();
      const dxPx = e.clientX - markDragState.startClientX;
      const dyPx = e.clientY - markDragState.startClientY;
      const dragThresh = markDragState.mode === 'move' ? 4 : 2;
      if (Math.hypot(dxPx, dyPx) >= dragThresh) {
        markDragState.moved = true;
        lastMidTap = null;
      }
      const mark = annotations[markDragState.idx];
      if (!mark || !markDragState.moved) return true;

      const ocrReady = isOcrAnnotReady();
      const boundsEl = ocrReady ? stageRowEl : surfaceElForTarget(markDragState.origT1);
      const bounds = boundsEl ? boundsEl.getBoundingClientRect() : null;

      if (markDragState.mode === 'move') {
        if (mark.type === 't') {
          let tx = markDragState.origP1.x + dxPx;
          let ty = markDragState.origP1.y + dyPx;
          if (bounds) {
            tx = Math.max(bounds.left + 4, Math.min(bounds.right - 24, tx));
            ty = Math.max(bounds.top + 4, Math.min(bounds.bottom - 24, ty));
          }
          const pt = resolvePanePoint(tx, ty, markDragState.origT1);
          mark.x1 = pt.nx;
          mark.y1 = pt.ny;
          delete mark._ax;
          delete mark._ay;
          delete mark.target2;
          if (pt.target === 'ocr') mark.target = 'ocr';
          else delete mark.target;
        } else {
          const minX = Math.min(markDragState.origP1.x, markDragState.origP2.x);
          const maxX = Math.max(markDragState.origP1.x, markDragState.origP2.x);
          const minY = Math.min(markDragState.origP1.y, markDragState.origP2.y);
          const maxY = Math.max(markDragState.origP1.y, markDragState.origP2.y);
          let cdx = dxPx;
          let cdy = dyPx;
          if (bounds) {
            cdx = Math.max(bounds.left - minX, Math.min(bounds.right - maxX, dxPx));
            cdy = Math.max(bounds.top - minY, Math.min(bounds.bottom - maxY, dyPx));
          }
          const pt1 = resolvePanePoint(
            markDragState.origP1.x + cdx,
            markDragState.origP1.y + cdy,
            markDragState.origT1
          );
          const pt2 = resolvePanePoint(
            markDragState.origP2.x + cdx,
            markDragState.origP2.y + cdy,
            markDragState.origT2
          );
          mark.x1 = pt1.nx;
          mark.y1 = pt1.ny;
          mark.x2 = pt2.nx;
          mark.y2 = pt2.ny;
          delete mark.ocrRange;
          delete mark.ocrRange2;
          normalizeSpanTargets(mark, pt1.target, pt2.target);
        }
        renderAnnotations();
        return true;
      }

      if (markDragState.mode === 'handle') {
        const h = markDragState.handle;
        if (mark.type === 'b') {
          let left = markDragState.origLeft;
          let right = markDragState.origRight;
          let top = markDragState.origTop;
          let bottom = markDragState.origBottom;
          if (h === 'nw' || h === 'sw') left = Math.min(right - 12, e.clientX);
          if (h === 'ne' || h === 'se') right = Math.max(left + 12, e.clientX);
          if (h === 'nw' || h === 'ne') top = Math.min(bottom - 12, e.clientY);
          if (h === 'sw' || h === 'se') bottom = Math.max(top + 12, e.clientY);
          const pt1 = resolvePanePoint(left, top, markDragState.origT1);
          const pt2 = resolvePanePoint(right, bottom, markDragState.origT2);
          mark.x1 = pt1.nx;
          mark.y1 = pt1.ny;
          mark.x2 = pt2.nx;
          mark.y2 = pt2.ny;
          delete mark.ocrRange;
          delete mark.ocrRange2;
          normalizeSpanTargets(mark, pt1.target, pt2.target);
        } else if (h === 'p1') {
          const otherT = getMarkTarget2(mark);
          const resolved = resolveMarkClientPoints(mark, ocrReady);
          const otherPt = resolved ? resolved.p2 : targetNormToClient(mark.x2, mark.y2, otherT);
          const snapFlat = mark.type === 'u' && !e.shiftKey && Math.abs(e.clientY - otherPt.y) < 14;
          const pt = resolvePanePoint(e.clientX, snapFlat ? otherPt.y : e.clientY, getMarkTarget1(mark));
          mark.x1 = pt.nx;
          mark.y1 = pt.ny;
          delete mark.ocrRange;
          if (snapFlat && pt.target === otherT && !mark.ocrRange2) {
            if (pt.target !== 'ocr' && isQuarterTurn()) mark.x1 = mark.x2;
            else mark.y1 = mark.y2;
          }
          normalizeSpanTargets(mark, pt.target, otherT);
        } else if (h === 'p2') {
          const otherT = getMarkTarget1(mark);
          const resolved = resolveMarkClientPoints(mark, ocrReady);
          const otherPt = resolved ? resolved.p1 : targetNormToClient(mark.x1, mark.y1, otherT);
          const snapFlat = mark.type === 'u' && !e.shiftKey && Math.abs(e.clientY - otherPt.y) < 14;
          const pt = resolvePanePoint(e.clientX, snapFlat ? otherPt.y : e.clientY, getMarkTarget2(mark));
          mark.x2 = pt.nx;
          mark.y2 = pt.ny;
          delete mark.ocrRange2;
          if (snapFlat && pt.target === otherT && !mark.ocrRange) {
            if (pt.target !== 'ocr' && isQuarterTurn()) mark.x2 = mark.x1;
            else mark.y2 = mark.y1;
          }
          normalizeSpanTargets(mark, otherT, pt.target);
        } else if (h === 'mid' && (mark.type === 'a' || mark.type === 'u')) {
          const resolved = resolveMarkClientPoints(mark, ocrReady);
          const p1 = resolved ? resolved.p1 : targetNormToClient(mark.x1, mark.y1, getMarkTarget1(mark));
          const p2 = resolved ? resolved.p2 : targetNormToClient(mark.x2, mark.y2, getMarkTarget2(mark));
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= 2) {
            const midX = (p1.x + p2.x) / 2;
            const midY = (p1.y + p2.y) / 2;
            const tx = dx / dist;
            const ty = dy / dist;
            const nx = -dy / dist;
            const ny = dx / dist;
            const sagitta = (e.clientX - midX) * nx + (e.clientY - midY) * ny;
            const along = (e.clientX - midX) * tx + (e.clientY - midY) * ty;
            let curve = Math.max(-250, Math.min(250, Math.round((sagitta / dist) * 250)));
            let curveT = Math.max(-250, Math.min(250, Math.round((along / dist) * 250)));
            if (Math.abs(sagitta) < 5 || Math.abs(curve) <= 4) {
              curve = 0;
              curveT = 0;
            } else if (Math.abs(along) < 5 || Math.abs(curveT) <= 4) {
              curveT = 0;
            }
            if (curve) {
              mark.c = curve;
              if (curveT) mark.ct = curveT;
              else delete mark.ct;
            } else {
              delete mark.c;
              delete mark.ct;
            }
          }
        }
        renderAnnotations();
        return true;
      }
      return true;
    };

    const handleMarkInteractionEnd = (captureKey, isCancel = false) => {
      if (!markDragState || markDragState.captureKey !== captureKey) return false;
      const { moved, mode: dragMode, idx: dragIdx } = markDragState;
      markDragState = null;
      suppressStageClickUntil = performance.now() + 450;
      if (moved) {
        recordAnnotHistory();
        syncBrowserPermalinkIfAnnotated();
      } else if (!isCancel && dragMode === 'move') {
        const mark = annotations[dragIdx];
        if (mark && mark.type === 't') {
          openTextEditForIdx(dragIdx);
        }
      }
      return true;
    };

    const tryOpenTextMarkEdit = (e) => {
      const markG = e.target.closest('.annot-text-mark');
      if (!markG || markG.dataset.annotIdx === undefined) return false;
      const idx = Number(markG.dataset.annotIdx);
      if (!annotations[idx] || annotations[idx].type !== 't') return false;
      e.preventDefault();
      e.stopPropagation();
      if (charEditState && charEditState.mode === 'edit' && charEditState.editIdx === idx) {
        return true;
      }
      return openTextEditForIdx(idx);
    };

    const startNewMarkAtPoint = (captureEl, captureKey, e, fallbackTarget) => {
      e.preventDefault();
      e.stopPropagation();
      selectedAnnotIdx = -1;
      const pt = resolvePanePoint(e.clientX, e.clientY, fallbackTarget);
      if (activeTool === 't') {
        const initialChars = Boolean(nextTextDefaultsToChars);
        const anchorRow = targetNormToRow(pt.nx, pt.ny, pt.target);
        const estW = initialChars ? 286 : 256;
        const estH = initialChars ? 224 : 112;
        const corner = anchorRow
          ? computeCornerAnchor(
              anchorRow.x,
              anchorRow.y,
              estW,
              estH,
              getAnchorPaneBounds(pt.target, anchorRow.x, anchorRow.y)
            )
          : { anchorX: 'left', anchorY: 'top' };
        openNewCharWin({
          target: pt.target,
          x1: pt.nx,
          y1: pt.ny,
          color: activeColor,
          chars: initialChars,
          anchorX: corner.anchorX,
          anchorY: corner.anchorY,
        });
        return;
      }
      draftAnnot = {
        page: currentPageNum(),
        type: activeTool,
        x1: pt.nx,
        y1: pt.ny,
        x2: pt.nx,
        y2: pt.ny,
        color: activeColor,
        _captureKey: captureKey,
        _startTarget: pt.target,
        _startClientY: e.clientY,
      };
      if (pt.target === 'ocr') draftAnnot.target = 'ocr';
      if (captureEl.setPointerCapture) captureEl.setPointerCapture(e.pointerId);
      renderAnnotations();
    };

    const handleDraftMove = (captureKey, e) => {
      if (!draftAnnot || draftAnnot._captureKey !== captureKey) return false;
      e.preventDefault();
      const snapFlat =
        draftAnnot.type === 'u' && !e.shiftKey && Math.abs(e.clientY - draftAnnot._startClientY) < 14;
      const pt = resolvePanePoint(
        e.clientX,
        snapFlat ? draftAnnot._startClientY : e.clientY,
        draftAnnot._startTarget
      );
      draftAnnot.x2 = pt.nx;
      draftAnnot.y2 = pt.ny;
      if (snapFlat && pt.target === draftAnnot._startTarget) {
        if (pt.target !== 'ocr' && isQuarterTurn()) draftAnnot.x2 = draftAnnot.x1;
        else draftAnnot.y2 = draftAnnot.y1;
      }
      normalizeSpanTargets(draftAnnot, draftAnnot._startTarget, pt.target);
      renderAnnotations();
      return true;
    };

    const handleDraftEnd = (captureKey) => {
      if (!draftAnnot || draftAnnot._captureKey !== captureKey) return false;
      const raw = draftAnnot;
      draftAnnot = null;
      const done = {
        page: raw.page,
        type: raw.type,
        x1: raw.x1,
        y1: raw.y1,
        x2: raw.x2,
        y2: raw.y2,
        color: raw.color,
      };
      if (raw.target) done.target = raw.target;
      if (raw.target2) done.target2 = raw.target2;
      if (isCrossPaneMark(done) || Math.hypot(done.x2 - done.x1, done.y2 - done.y1) >= 8) {
        annotations.push(done);
        if (done.type === 'a' || done.type === 'u') {
          selectedAnnotIdx = annotations.length - 1;
        }
        recordAnnotHistory();
        renderAnnotations();
        syncBrowserPermalinkIfAnnotated();
      } else {
        renderAnnotations();
      }
      return true;
    };

    const bindAnnotSvg = (svgEl, targetName) => {
      if (!svgEl) return;
      const isOcrTarget = targetName === 'ocr';
      svgEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || activeTool === 'pan') return;
        if (isOcrTarget && !isOcrAnnotReady()) return;
        e.preventDefault();
      });
      svgEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (isOcrTarget && !isOcrAnnotReady()) return;
        if (tryStartMarkInteraction(svgEl, targetName, e)) return;
        if (activeTool === 'pan') return;
        startNewMarkAtPoint(svgEl, targetName, e, targetName);
      });
      svgEl.addEventListener('dblclick', (e) => {
        if (tryResetCurveHandle(e)) return;
        tryOpenTextMarkEdit(e);
      });
      svgEl.addEventListener('pointermove', (e) => {
        if (handleMarkInteractionMove(targetName, e)) return;
        handleDraftMove(targetName, e);
      });
      const finish = (isCancel) => () => {
        if (handleMarkInteractionEnd(targetName, isCancel)) return;
        handleDraftEnd(targetName);
      };
      svgEl.addEventListener('pointerup', finish(false));
      svgEl.addEventListener('pointercancel', finish(true));
    };

    bindAnnotSvg(annotSvg, 'scan');
    bindAnnotSvg(ocrAnnotSvg, 'ocr');

    // Cross-pane & Text annotation interaction in ALL tool modes
    if (bridgeAnnotSvg) {
      bridgeAnnotSvg.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        tryStartMarkInteraction(bridgeAnnotSvg, 'bridge', e);
      });
      bridgeAnnotSvg.addEventListener('dblclick', (e) => {
        if (tryResetCurveHandle(e)) return;
        tryOpenTextMarkEdit(e);
      });
      bridgeAnnotSvg.addEventListener('pointermove', (e) => {
        handleMarkInteractionMove('bridge', e);
      });
      bridgeAnnotSvg.addEventListener('pointerup', () => handleMarkInteractionEnd('bridge', false));
      bridgeAnnotSvg.addEventListener('pointercancel', () => handleMarkInteractionEnd('bridge', true));
    }

    // Fallback on .doc-stage-row so clicking directly on the divider seam (or empty margin) in draw/text mode works too
    if (stageRowEl) {
      const STAGE_ROW_UI_IGNORE =
        '.doc-char-win, .annot-mark, .annot-handle, .doc-adjust-pop, .font-picker-popover, .doc-pane-header, .doc-script-pop, .doc-ocr-search-wrap, .doc-neighbor-page';
      stageRowEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || activeTool === 'pan') return;
        if (e.target.closest && e.target.closest(STAGE_ROW_UI_IGNORE)) return;
        e.preventDefault();
      });
      stageRowEl.addEventListener('pointerdown', (e) => {
        if (activeTool === 'pan') return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target.closest && e.target.closest(STAGE_ROW_UI_IGNORE)) return;
        startNewMarkAtPoint(stageRowEl, 'row', e, 'scan');
      });
      stageRowEl.addEventListener('pointermove', (e) => {
        handleDraftMove('row', e);
      });
      const finishRow = () => {
        handleDraftEnd('row');
      };
      stageRowEl.addEventListener('pointerup', finishRow);
      stageRowEl.addEventListener('pointercancel', finishRow);
    }

    const checkContinuousPromotion = () => {
      if (
        destroyed ||
        pdfUseNative ||
        !ScrollPageTurn ||
        continuousPromoteLock ||
        touchPinchState ||
        safariGestureStartZoom !== null ||
        viewportRestoreInFlight ||
        pendingViewport ||
        markDragState ||
        draftAnnot ||
        charEditState ||
        displayedIdx < 0 ||
        performance.now() < continuousPromoteSuppressedUntil
      ) {
        return false;
      }
      if (expectedPromotedScrollTop !== null) {
        const exp = expectedPromotedScrollTop;
        expectedPromotedScrollTop = null;
        if (Math.abs(stageEl.scrollTop - exp) <= 2) return false;
      }
      const hasPrev = Boolean(neighborPrevWrap && !neighborPrevWrap.classList.contains('is-hidden'));
      const hasNext = Boolean(neighborNextWrap && !neighborNextWrap.classList.contains('is-hidden'));
      if (!hasPrev && !hasNext) return false;
      const sRect = stageEl.getBoundingClientRect();
      if (sRect.height <= 0) return false;
      const prevBottom = hasPrev && neighborPrevSurf ? neighborPrevSurf.getBoundingClientRect().bottom : NaN;
      const nextTop = hasNext && neighborNextSurf ? neighborNextSurf.getBoundingClientRect().top : NaN;
      const dir = ScrollPageTurn.decideContinuousPromotion({
        stageTop: sRect.top,
        clientHeight: sRect.height,
        hasPrev,
        hasNext,
        prevBottom,
        nextTop,
      });
      if (dir === 1 || dir === -1) {
        return promoteNeighborPage(dir);
      }
      return false;
    };

    stageEl.addEventListener(
      'scroll',
      () => {
        if (checkContinuousPromotion()) return;
        syncPaneScroll('scan');
        scheduleBridgeRender();
        if (viewerMounted) syncLiveViewerUrl({ push: false, debounceMs: 260, fromScroll: true });
      },
      { passive: true }
    );

    // ---- Fullscreen, Annotate Drawer & Overflow Menu controls ----

    // Keep annotation strokes constant screen-pixel width across OCR split, Fullscreen & viewport resizes
    let surfaceResizeObserver = null;
    let lastObservedSvgW = 0;
    let lastObservedOcrW = 0;
    let lastObservedOcrH = 0;
    let lastObservedStageW = 0;
    let lastObservedStageH = 0;
    let annotResizeRaf = 0;
    if (typeof ResizeObserver !== 'undefined' && surfaceEl) {
      surfaceResizeObserver = new ResizeObserver(() => {
        if (destroyed) return;
        const w = Math.round(annotSvg.getBoundingClientRect().width);
        const ocrR = ocrSurfaceEl ? ocrSurfaceEl.getBoundingClientRect() : null;
        const ow = ocrR ? Math.round(ocrR.width) : 0;
        const oh = ocrR ? Math.round(ocrR.height) : 0;
        const stW = stageEl ? Math.round(stageEl.clientWidth) : 0;
        const stH = stageEl ? Math.round(stageEl.clientHeight) : 0;
        const stageChanged =
          fitMode === 'height' &&
          stW > 40 &&
          stH > 40 &&
          (Math.abs(stW - lastObservedStageW) >= 2 || Math.abs(stH - lastObservedStageH) >= 2);
        const scanChanged = w > 40 && Math.abs(w - lastObservedSvgW) >= 2;
        const ocrChanged =
          ow > 40 &&
          (Math.abs(ow - lastObservedOcrW) >= 2 || Math.abs(oh - lastObservedOcrH) >= 2);
        if (stageChanged || scanChanged || ocrChanged) {
          if (stageChanged) {
            lastObservedStageW = stW;
            lastObservedStageH = stH;
          }
          if (scanChanged) {
            lastObservedSvgW = w;
            scheduleScanFilterUpdate();
          }
          if (ocrChanged) {
            lastObservedOcrW = ow;
            lastObservedOcrH = oh;
          }
          if (!annotResizeRaf) {
            annotResizeRaf = requestAnimationFrame(() => {
              annotResizeRaf = 0;
              if (!destroyed) {
                if (stageChanged && fitMode === 'height') {
                  applyFitHeight();
                } else {
                  if (scanChanged) syncOcrFontSize();
                  renderAnnotations();
                }
              }
            });
          }
        }
      });
      surfaceResizeObserver.observe(surfaceEl);
      if (stageEl) surfaceResizeObserver.observe(stageEl);
      if (ocrSurfaceEl) surfaceResizeObserver.observe(ocrSurfaceEl);
    }

    if (annotToggleBtn) {
      annotToggleBtn.addEventListener('click', () => {
        const next = !annotDrawerOpen;
        setAnnotDrawerOpen(next);
        if (next && activeTool === 'pan') {
          setActiveTool('b');
        } else if (!next && activeTool !== 'pan') {
          setActiveTool('pan');
        }
      });
    }

    if (ocrFindToggleBtn) {
      ocrFindToggleBtn.addEventListener('click', () => {
        if (ocrSearchOpen) {
          if (ocrSearchQuery) clearOcrSearch({ focusInput: false });
          setOcrSearchOpen(false);
        } else {
          setOcrSearchOpen(true, true);
        }
      });
    }

    if (ocrSearchCloseEl) {
      ocrSearchCloseEl.addEventListener('click', () => {
        if (ocrSearchQuery) clearOcrSearch({ focusInput: false });
        setOcrSearchOpen(false);
      });
    }

    const onDocOutsideClick = (e) => {
      if (moreMenu && !moreMenu.classList.contains('is-hidden')) {
        if (!e.target.closest || !e.target.closest('.doc-more-wrap')) {
          setMoreMenuOpen(false);
        }
      }
      if (ocrScriptPopEl && !ocrScriptPopEl.classList.contains('is-hidden')) {
        if (!e.target.closest || !e.target.closest('.doc-script-wrap')) {
          setScriptMenuOpen(false);
        }
      }
      if (ocrSrcPopEl && !ocrSrcPopEl.classList.contains('is-hidden')) {
        if (!e.target.closest || !e.target.closest('.doc-ocr-src-wrap')) {
          setOcrSrcMenuOpen(false);
        }
      }
    };
    document.addEventListener('click', onDocOutsideClick);

    if (moreBtn) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = moreMenu && !moreMenu.classList.contains('is-hidden');
        setMoreMenuOpen(!open);
      });
    }

    if (stripToggleBtn) {
      stripToggleBtn.addEventListener('click', () => {
        stripUserHidden = !stripUserHidden;
        safeWriteStorage(STORAGE_KEY_STRIP_OPEN, stripUserHidden ? '0' : '1');
        if (stripEl) stripEl.classList.toggle('is-user-hidden', stripUserHidden);
        const open = !stripUserHidden;
        stripToggleBtn.classList.toggle('is-active', open);
        stripToggleBtn.setAttribute('aria-pressed', String(open));
        const tip = open ? 'Hide page thumbnails' : 'Show page thumbnails';
        stripToggleBtn.title = tip;
        stripToggleBtn.setAttribute('aria-label', tip);
        if (open) flushDeferredStrip();
        setMoreMenuOpen(false);
        requestAnimationFrame(() => {
          if (destroyed) return;
          if (fitMode === 'height') applyFitHeight();
          else renderAnnotations();
        });
      });
    }
    if (fsContentsBtn) {
      fsContentsBtn.addEventListener('click', () => {
        setMoreMenuOpen(false);
        if (isViewerFullscreen()) exitFullscreen();
        const contentsBtn = document.getElementById('btn-modal-contents');
        if (contentsBtn) contentsBtn.click();
      });
    }
    if (fsFontBtn) {
      fsFontBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setMoreMenuOpen(false);
        openSiteFontPicker(fsFontBtn || fsBtn);
      });
    }
    if (rawMsOcrBtn) {
      rawMsOcrBtn.addEventListener('click', () => {
        msAutoOcrSuppressed = false;
        setMoreMenuOpen(false);
        if (builtinOcrProvider) {
          activateOcrProvider(builtinOcrProvider, { openPane: true });
        } else {
          syncOcrToggle();
          ensureOcrBook();
          setOcrPaneOpen(true, false);
        }
      });
    }

    const syncFsBtn = () => {
      if (!fsBtn) return;
      const fs = isViewerFullscreen();
      fsBtn.innerHTML = fs
        ? `${ICO_FS_EXIT}<span class="doc-ribbon-label">Exit</span>`
        : `${ICO_FS_ENTER}<span class="doc-ribbon-label">Fullscreen</span>`;
      fsBtn.classList.toggle('is-active', fs);
      fsBtn.setAttribute('aria-pressed', String(fs));
      fsBtn.title = fs ? 'Exit fullscreen (Esc)' : 'Fullscreen';
      fsBtn.setAttribute('aria-label', fs ? 'Exit fullscreen' : 'Fullscreen');
      syncMoreWrapVisibility();
    };

    const captureActiveRelScroll = () => {
      if (!stageEl || !surfaceEl || !surfaceEl.offsetHeight) return 0;
      return (stageEl.scrollTop - getActivePageTopInStage()) / Math.max(1, surfaceEl.offsetHeight);
    };

    const restoreActiveRelScroll = (rel) => {
      suppressContinuousPromoteFor(260);
      requestAnimationFrame(() => {
        if (destroyed || !stageEl || !surfaceEl) return;
        if (fitMode === 'height') {
          applyFitHeight();
          return;
        }
        suppressScrollSyncFor(200);
        const top = getActivePageTopInStage();
        const target = Math.max(0, Math.round(top + rel * surfaceEl.offsetHeight));
        stageEl.scrollTop = target;
      });
    };

    const setFsChromeHidden = (hidden) => {
      if (!viewerSection) return;
      const on = Boolean(hidden) && isViewerFullscreen();
      const rel = captureActiveRelScroll();
      viewerSection.classList.toggle('is-fs-chrome-hidden', on);
      if (fsChromeBtn) fsChromeBtn.setAttribute('aria-pressed', String(on));
      if (fsRevealPillEl) fsRevealPillEl.setAttribute('aria-hidden', String(!on));
      if (on) {
        setAdjustPanelOpen(false);
        setMoreMenuOpen(false);
        syncFsRevealPage();
      }
      restoreActiveRelScroll(rel);
    };

    const setMobScanHdrOpen = (open) => {
      if (!viewerSection) return;
      const on = Boolean(open) && isViewerFullscreen();
      const rel = captureActiveRelScroll();
      viewerSection.classList.toggle('is-mob-scan-hdr-open', on);
      if (fsScanToolsBtn) {
        fsScanToolsBtn.classList.toggle('is-active', on);
        fsScanToolsBtn.setAttribute('aria-expanded', String(on));
      }
      if (!on) setAdjustPanelOpen(false);
      restoreActiveRelScroll(rel);
    };

    if (fsScanToolsBtn) {
      fsScanToolsBtn.addEventListener('click', () => {
        setMobScanHdrOpen(!viewerSection.classList.contains('is-mob-scan-hdr-open'));
      });
    }
    if (fsChromeBtn) {
      fsChromeBtn.addEventListener('click', () => setFsChromeHidden(true));
    }
    if (fsRevealBarBtn) {
      fsRevealBarBtn.addEventListener('click', () => setFsChromeHidden(false));
    }
    if (fsRevealExitBtn) {
      fsRevealExitBtn.addEventListener('click', () => exitFullscreen());
    }

    const enterFullscreen = (useNativeApi = true) => {
      if (!viewerSection) return;
      const rel = captureActiveRelScroll();
      suppressContinuousPromoteFor(320);
      viewerSection.classList.add('is-fullscreen');
      viewerSection.classList.remove('is-fs-chrome-hidden', 'is-mob-scan-hdr-open');
      if (fsScanToolsBtn) {
        fsScanToolsBtn.classList.remove('is-active');
        fsScanToolsBtn.setAttribute('aria-expanded', 'false');
      }
      if (fsChromeBtn) fsChromeBtn.setAttribute('aria-pressed', 'false');
      if (fsRevealPillEl) fsRevealPillEl.setAttribute('aria-hidden', 'true');
      syncFsRevealPage();
      syncFsBtn();
      restoreActiveRelScroll(rel);
      if (stageEl && stageEl.focus) {
        try {
          stageEl.focus({ preventScroll: true });
        } catch (_) {}
      }
      if (viewerMounted) syncLiveViewerUrl({ push: false });
      if (useNativeApi && viewerSection.requestFullscreen) {
        viewerSection.requestFullscreen().catch(() => {
          // Fixed-viewport overlay fallback remains active seamlessly.
        });
      }
    };

    const exitFullscreen = () => {
      if (!viewerSection) return;
      const rel = captureActiveRelScroll();
      suppressContinuousPromoteFor(320);
      viewerSection.classList.remove('is-fullscreen', 'is-fs-chrome-hidden', 'is-mob-scan-hdr-open');
      if (fsScanToolsBtn) {
        fsScanToolsBtn.classList.remove('is-active');
        fsScanToolsBtn.setAttribute('aria-expanded', 'false');
      }
      if (fsChromeBtn) fsChromeBtn.setAttribute('aria-pressed', 'false');
      if (fsRevealPillEl) fsRevealPillEl.setAttribute('aria-hidden', 'true');
      syncFsBtn();
      restoreActiveRelScroll(rel);
      if (viewerMounted && !destroyed) syncLiveViewerUrl({ push: false });
      if (document.fullscreenElement === viewerSection && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };

    if (fsBtn) {
      fsBtn.addEventListener('click', () => {
        if (isViewerFullscreen()) exitFullscreen();
        else enterFullscreen(true);
      });
    }

    const getViewerSuggestContext = () => {
      const curPageObj = mode === 'iiif' && pageBases[activeIdx] ? pageBases[activeIdx] : null;
      return {
        page: currentPageNum(),
        mode,
        iiifImageUrl: curPageObj ? iiifUrlForPage(curPageObj, 'max') : '',
        iiifManifest: iiifManifest || '',
        pdfUrl: pdfFile && pdfFile.url ? normalizeGpuraOrigin(pdfFile.url) : '',
        fromViewer: true,
      };
    };

    if (viewerSuggestBtn) {
      if (!isGpuraItem) {
        viewerSuggestBtn.classList.add('is-hidden');
      } else {
        viewerSuggestBtn.addEventListener('click', () => {
          setMoreMenuOpen(false);
          const currentItem = getItemById(itemId);
          if (currentItem) {
            openSuggestCorrectionDialog(currentItem, getViewerSuggestContext());
          }
        });
      }
    }

    const onFsChange = () => {
      if (!viewerSection) return;
      if (document.fullscreenElement === viewerSection) {
        viewerSection.classList.add('is-fullscreen');
      } else if (!document.fullscreenElement) {
        viewerSection.classList.remove('is-fullscreen');
      }
      syncFsBtn();
      if (viewerMounted && !destroyed) syncLiveViewerUrl({ push: false });
    };
    document.addEventListener('fullscreenchange', onFsChange);

    // ---- IIIF + PDF.js shared Zoom & Page engine ----

    // Blown-up masters: some archives store a small scan enlarged k times, every real pixel
    // repeated as a k x k block (e.g. IA in.gov.ignca.23290: 763px scan kept as a 4576px master).
    // `pageObj.repl` is that factor once a page has been probed; until then pages borrow the
    // factor of the last probed page of this book (`itemReplPrior`, 0 = nothing probed yet).
    let itemReplPrior = readStoredMasterRepl(itemId);
    const pageReplFactor = (pageObj) => (pageObj && pageObj.repl) || itemReplPrior || 1;
    const pageRealWidth = (pageObj) => {
      const nativeW = Number(pageObj && pageObj.width) || 0;
      const k = pageReplFactor(pageObj);
      return nativeW > 0 && k > 1 ? Math.max(1, Math.round(nativeW / k)) : 0;
    };

    const iiifUrlForPage = (pageObj, targetW) =>
      Iiif.buildPageImageUrl(pageObj, targetW, {
        isMobile: isMobileViewport(),
        realWidth: typeof pageObj === 'object' ? pageRealWidth(pageObj) : 0,
      });

    const viewerErrorState = {
      minimized: false,
      activeSeq: -1,
      dismissedSeq: -1,
      customPos: null, // { left, top } once dragged inside .doc-stage-wrap
      payload: null,
    };

    const applyViewerErrorPos = () => {
      if (!viewerErrorEl) return;
      if (viewerErrorState.customPos) {
        const parent = viewerErrorEl.offsetParent || viewerErrorEl.parentElement;
        const maxL = parent ? Math.max(8, parent.clientWidth - viewerErrorEl.offsetWidth - 8) : 9999;
        const maxT = parent ? Math.max(8, parent.clientHeight - viewerErrorEl.offsetHeight - 8) : 9999;
        const clampedL = Math.max(8, Math.min(maxL, viewerErrorState.customPos.left));
        const clampedT = Math.max(8, Math.min(maxT, viewerErrorState.customPos.top));
        viewerErrorState.customPos = { left: clampedL, top: clampedT };
        viewerErrorEl.style.left = `${clampedL}px`;
        viewerErrorEl.style.top = `${clampedT}px`;
        viewerErrorEl.style.right = 'auto';
        viewerErrorEl.style.bottom = 'auto';
      } else {
        viewerErrorEl.style.left = '';
        viewerErrorEl.style.top = '';
        viewerErrorEl.style.right = '';
        viewerErrorEl.style.bottom = '';
      }
    };

    const bindViewerErrorDrag = (handleEl) => {
      if (!handleEl || !viewerErrorEl) return;
      handleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target.closest('button, a, input, select')) return;
        const parent = viewerErrorEl.offsetParent || viewerErrorEl.parentElement;
        if (!parent) return;
        e.preventDefault();
        const pRect = parent.getBoundingClientRect();
        const eRect = viewerErrorEl.getBoundingClientRect();
        const offsetX = e.clientX - eRect.left;
        const offsetY = e.clientY - eRect.top;
        viewerErrorEl.classList.add('is-dragging');
        if (handleEl.setPointerCapture) {
          try {
            handleEl.setPointerCapture(e.pointerId);
          } catch (_) {}
        }
        const onMove = (mv) => {
          const maxL = Math.max(8, parent.clientWidth - viewerErrorEl.offsetWidth - 8);
          const maxT = Math.max(8, parent.clientHeight - viewerErrorEl.offsetHeight - 8);
          const nextL = Math.max(8, Math.min(maxL, Math.round(mv.clientX - pRect.left - offsetX)));
          const nextT = Math.max(8, Math.min(maxT, Math.round(mv.clientY - pRect.top - offsetY)));
          viewerErrorState.customPos = { left: nextL, top: nextT };
          applyViewerErrorPos();
        };
        const onUp = () => {
          viewerErrorEl.classList.remove('is-dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    };

    const hideViewerError = (opts = {}) => {
      if (!viewerErrorEl) return;
      viewerErrorEl.innerHTML = '';
      viewerErrorEl.classList.add('is-hidden');
      viewerErrorEl.classList.remove('is-minimized', 'is-dragging');
      viewerErrorState.payload = null;
      if (!opts.keepPos) {
        viewerErrorState.customPos = null;
        viewerErrorState.minimized = false;
        applyViewerErrorPos();
      }
    };

    const renderViewerErrorCard = () => {
      if (!viewerErrorEl || destroyed || !viewerErrorState.payload) return;
      const { source, url, message, onRetry, opts } = viewerErrorState.payload;
      const curItemForErr = getItemById(itemId);
      const diag = P.describeRetrievalError
        ? P.describeRetrievalError({
            source,
            url,
            message,
            page: opts.page || currentPageNum(),
            isResUpgrade: Boolean(opts.isResUpgrade),
            hasVisibleScan: Boolean(opts.hasVisibleScan),
            sourceNotice: getSourceNoticeText(curItemForErr && curItemForErr.source),
          })
        : {
            title: `${source} retrieval error`,
            pillLabel: `${source} error`,
            whatHappened: message,
            impact: 'Other pages or OCR text may still work normally.',
            code: 'Retrieval Error',
            host: '',
            url,
            copyText: formatRetrievalErrorLine({ source, url, message }),
          };
      const extLinkForErr = curItemForErr ? Sources.getArchiveLink(curItemForErr) : null;
      const isMin = viewerErrorState.minimized;
      viewerErrorEl.classList.toggle('is-minimized', isMin);

      if (isMin) {
        viewerErrorEl.innerHTML = `
          <div class="doc-err-pill doc-err-drag-handle" title="Drag to move notice">
            <span class="doc-err-grip" aria-hidden="true">⋮⋮</span>
            <span class="doc-err-pill-text">⚠ ${escapeHtml(diag.pillLabel)}</span>
            <div class="retrieval-error-actions">
              <button type="button" class="retrieval-error-btn" id="doc-err-expand" title="Show plain-English explanation and technical details">Details</button>
              ${onRetry ? '<button type="button" class="retrieval-error-btn" id="doc-err-retry">Retry</button>' : ''}
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="doc-err-close" title="Dismiss notice" aria-label="Dismiss notice">×</button>
            </div>
          </div>
        `;
      } else {
        viewerErrorEl.innerHTML = `
          <div class="retrieval-error-head doc-err-drag-handle" title="Drag to move notice">
            <span class="retrieval-error-title"><span class="doc-err-grip" aria-hidden="true">⋮⋮</span>⚠ ${escapeHtml(diag.title)}</span>
            <div class="retrieval-error-actions">
              ${onRetry ? '<button type="button" class="retrieval-error-btn" id="doc-err-retry">Retry</button>' : ''}
              <button type="button" class="retrieval-error-btn" id="doc-err-copy">Copy details</button>
              ${
                isGpuraItem
                  ? '<button type="button" class="retrieval-error-btn is-primary" id="doc-err-suggest">✎ Suggest</button>'
                  : extLinkForErr && extLinkForErr.url
                    ? `<a class="retrieval-error-btn is-primary" href="${escapeHtml(extLinkForErr.url)}" target="_blank" rel="noopener noreferrer">Open on ${escapeHtml(extLinkForErr.label)} ↗</a>`
                    : ''
              }
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="doc-err-minimize" title="Minimize to corner pill" aria-label="Minimize notice">−</button>
              <button type="button" class="retrieval-error-btn retrieval-error-icon-btn" id="doc-err-close" title="Dismiss notice" aria-label="Dismiss notice">×</button>
            </div>
          </div>
          <div class="retrieval-error-item">
            <div class="retrieval-error-plain"><strong>What happened:</strong> ${escapeHtml(diag.whatHappened)}</div>
            <div class="retrieval-error-impact"><strong>What is affected:</strong> ${escapeHtml(diag.impact)}</div>
            <div class="retrieval-error-tech">
              <span class="retrieval-error-code">${escapeHtml(diag.code)}</span>
              ${diag.host ? `<span class="retrieval-error-host">${escapeHtml(diag.host)}</span>` : ''}
            </div>
            ${diag.url ? `<a class="retrieval-error-url" href="${escapeHtml(diag.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(diag.url)}</a>` : ''}
          </div>
        `;
      }

      viewerErrorEl.classList.remove('is-hidden');
      requestAnimationFrame(applyViewerErrorPos);
      bindViewerErrorDrag(viewerErrorEl.querySelector('.doc-err-drag-handle'));

      const expandBtn = viewerErrorEl.querySelector('#doc-err-expand');
      if (expandBtn) {
        expandBtn.addEventListener('click', () => {
          viewerErrorState.minimized = false;
          renderViewerErrorCard();
        });
      }
      const minBtn = viewerErrorEl.querySelector('#doc-err-minimize');
      if (minBtn) {
        minBtn.addEventListener('click', () => {
          viewerErrorState.minimized = true;
          renderViewerErrorCard();
        });
      }
      const closeBtn = viewerErrorEl.querySelector('#doc-err-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          viewerErrorState.dismissedSeq = viewerErrorState.activeSeq;
          hideViewerError();
        });
      }
      const retryBtn = viewerErrorEl.querySelector('#doc-err-retry');
      if (retryBtn && onRetry) {
        retryBtn.addEventListener('click', () => {
          viewerErrorState.dismissedSeq = -1;
          hideViewerError();
          onRetry();
        });
      }
      const copyBtn = viewerErrorEl.querySelector('#doc-err-copy');
      if (copyBtn) {
        copyBtn.addEventListener('click', async () => {
          await copyTextToClipboard(diag.copyText);
          showViewerToast('Error details copied');
        });
      }
      const sugBtn = viewerErrorEl.querySelector('#doc-err-suggest');
      if (sugBtn) {
        sugBtn.addEventListener('click', () => {
          const currentItem = getItemById(itemId);
          if (currentItem) {
            const curPageObj = mode === 'iiif' && pageBases[activeIdx] ? pageBases[activeIdx] : null;
            openSuggestCorrectionDialog(currentItem, {
              page: currentPageNum(),
              mode,
              iiifImageUrl: curPageObj ? iiifUrlForPage(curPageObj, 'max') : '',
              iiifManifest: iiifManifest || '',
              pdfUrl: pdfFile && pdfFile.url ? normalizeGpuraOrigin(pdfFile.url) : '',
              fromViewer: true,
            });
          }
        });
      }
    };

    const showViewerError = (source, url, message, onRetry, opts = {}) => {
      if (!viewerErrorEl || destroyed) return;
      const seq = typeof opts.seq === 'number' ? opts.seq : iiifLoadSeq;
      if (seq === viewerErrorState.dismissedSeq) return;
      const isNewError = seq !== viewerErrorState.activeSeq || !viewerErrorState.payload;
      viewerErrorState.activeSeq = seq;
      if (isNewError) {
        viewerErrorState.minimized = Boolean(opts.startMinimized);
      }
      viewerErrorState.payload = { source, url, message, onRetry, opts };
      renderViewerErrorCard();
    };

    const loadNativePdfIframe = async (reasonNote, errorDetail) => {
      hideNeighborPages();
      pdfUseNative = true;
      if (viewerSection) viewerSection.classList.add('is-native-pdf');
      setAdjustPanelOpen(false);
      canvasPane.classList.add('is-hidden');
      pdfFallbackPane.classList.remove('is-hidden');
      if (rotateLeftBtn) rotateLeftBtn.classList.add('is-hidden');
      if (rotateRightBtn) rotateRightBtn.classList.add('is-hidden');
      if (nativePdfSwitchBtn) {
        nativePdfSwitchBtn.classList.remove('is-hidden');
        nativePdfSwitchBtn.textContent = 'Switch to annotatable PDF';
      }
      syncMoreWrapVisibility();
      if (nativePdfLoaded && !errorDetail) return;
      nativePdfLoaded = true;
      const activeId = state.modalItemId;
      const directUrl =
        resolvedDirectPdfUrl || (await resolveFramelessPdfUrl(pdfFile, itemSlug, itemId));
      resolvedDirectPdfUrl = directUrl;
      if (state.modalItemId !== activeId || destroyed) return;
      const rawPdfHref = pdfFile && pdfFile.url ? normalizeGpuraOrigin(pdfFile.url) : '';
      if (!directUrl) {
        const missingMsg =
          errorDetail ||
          'Embedded PDF preview is unavailable because gpura.org blocks cross-origin framing (X-Frame-Options: SAMEORIGIN) and the direct CDN PDF URL could not be resolved without CORS.';
        recordRetrievalError({
          itemId,
          source: 'PDF Viewer',
          url: rawPdfHref,
          message: missingMsg,
          page: currentPageNum(),
          scope: 'viewer',
        });
        pdfFallbackPane.innerHTML = `
          <div class="retrieval-error-banner" role="alert">
            <div class="retrieval-error-head">
              <span class="retrieval-error-title">⚠ Embedded PDF preview unavailable</span>
              <div class="retrieval-error-actions">
                <a class="retrieval-error-btn" href="${escapeHtml(rawPdfHref)}" target="_blank" rel="noopener noreferrer">Open / Download PDF ↗</a>
                <button type="button" class="retrieval-error-btn" id="doc-pdf-err-copy">Copy error</button>
                ${isGpuraItem ? '<button type="button" class="retrieval-error-btn is-primary" id="doc-pdf-err-suggest">✎ Suggest correction</button>' : ''}
              </div>
            </div>
            <div class="retrieval-error-item">
              <div class="retrieval-error-msg">${escapeHtml(missingMsg)}</div>
              <div class="retrieval-error-url">${escapeHtml(rawPdfHref)}</div>
            </div>
          </div>
        `;
        const cBtn = pdfFallbackPane.querySelector('#doc-pdf-err-copy');
        if (cBtn) {
          cBtn.addEventListener('click', async () => {
            await copyTextToClipboard(
              formatRetrievalErrorLine({
                source: 'PDF Viewer',
                url: rawPdfHref,
                message: missingMsg,
              })
            );
            showViewerToast('Error message copied');
          });
        }
        const sBtn = pdfFallbackPane.querySelector('#doc-pdf-err-suggest');
        if (sBtn) {
          sBtn.addEventListener('click', () => {
            const currentItem = getItemById(itemId);
            if (currentItem) {
              openSuggestCorrectionDialog(currentItem, {
                page: currentPageNum(),
                mode: 'pdf',
                pdfUrl: rawPdfHref,
                fromViewer: true,
              });
            }
          });
        }
        return;
      }
      const errSnippet = errorDetail
        ? `<span class="pdf-err-note">${escapeHtml(errorDetail)} · </span>`
        : '';
      const workingPdfLink = rawPdfHref || directUrl;
      pdfFallbackPane.innerHTML = `
        <iframe class="doc-pdf-frame" src="${escapeHtml(directUrl)}#page=${currentPageNum()}&toolbar=1&navpanes=0&view=FitH" allowfullscreen title="${escapeHtml(itemTitle)} PDF viewer"></iframe>
        <div class="doc-pdf-foot">
          <span>${errSnippet}${escapeHtml(reasonNote || 'Showing browser PDF viewer · if blank or AccessDenied, use the PDF link above')}</span>
          <span class="iiif-zoom-actions">
            ${errorDetail && isGpuraItem ? '<button type="button" class="doc-link-inline-btn" id="doc-pdf-foot-suggest">✎ Report error</button>' : ''}
            <a class="doc-pdf-open-fs-only" href="${escapeHtml(workingPdfLink)}" target="_blank" rel="noopener noreferrer">Open PDF ↗</a>
          </span>
        </div>
      `;
      const footSuggest = pdfFallbackPane.querySelector('#doc-pdf-foot-suggest');
      if (footSuggest) {
        footSuggest.addEventListener('click', () => {
          const currentItem = getItemById(itemId);
          if (currentItem) {
            openSuggestCorrectionDialog(currentItem, {
              page: currentPageNum(),
              mode: 'pdf',
              pdfUrl: directUrl || (pdfFile && pdfFile.url ? normalizeGpuraOrigin(pdfFile.url) : ''),
              fromViewer: true,
            });
          }
        });
      }
    };

    const ensurePdfDocument = async () => {
      if (pdfDoc) return pdfDoc;
      if (pdfLoadingPromise) return pdfLoadingPromise;
      pdfLoadingPromise = (async () => {
        const directUrl =
          resolvedDirectPdfUrl || (await resolveFramelessPdfUrl(pdfFile, itemSlug, itemId));
        resolvedDirectPdfUrl = directUrl;
        if (!directUrl) throw new Error('Could not resolve PDF URL');
        const pdfjsLib = await loadPdfJsLib();
        const fetchUrl = state.hasPdfProxy
          ? `/api/catalog/pdf-proxy?url=${encodeURIComponent(directUrl)}`
          : directUrl;
        const loadingTask = pdfjsLib.getDocument({
          url: fetchUrl,
          disableAutoFetch: true,
          disableStream: false,
          rangeChunkSize: 65536,
        });
        const doc = await loadingTask.promise;
        if (destroyed) {
          doc.destroy();
          return null;
        }
        pdfDoc = doc;
        return doc;
      })();
      try {
        return await pdfLoadingPromise;
      } catch (err) {
        pdfLoadingPromise = null;
        throw err;
      }
    };

    const getNetworkHints = () => {
      const conn =
        typeof navigator !== 'undefined' &&
        (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
      return {
        saveData: Boolean(conn && conn.saveData),
        effectiveType: (conn && conn.effectiveType) || '',
      };
    };

    const putPdfCanvasCache = (renderKey, entry) => {
      if (pdfCanvasCache.has(renderKey)) pdfCanvasCache.delete(renderKey);
      pdfCanvasCache.set(renderKey, entry);
      while (pdfCanvasCache.size > PDF_CACHE_MAX) {
        let farKey = null;
        let farDist = -1;
        pdfCanvasCache.forEach((val, k) => {
          const d = Math.abs(val.idx - activeIdx);
          if (d > farDist) {
            farDist = d;
            farKey = k;
          }
        });
        if (!farKey) break;
        const victim = pdfCanvasCache.get(farKey);
        if (victim && victim.canvas) {
          victim.canvas.width = 0;
          victim.canvas.height = 0;
        }
        pdfCanvasCache.delete(farKey);
      }
    };

    const cancelPdfPrefetch = () => {
      pdfPrefetchSeq++;
      clearTimeout(pdfPrefetchTimer);
      pdfPrefetchTimer = null;
      if (pdfPrefetchTask) {
        try {
          pdfPrefetchTask.cancel();
        } catch (_) {}
        pdfPrefetchTask = null;
      }
    };

    const findBestCachedPdf = (idx, desiredPxW) => {
      if (desiredPxW > 0) {
        const exact = pdfCanvasCache.get(`${idx}:${desiredPxW}`);
        if (exact && exact.canvas && exact.canvas.width > 0) return { entry: exact, exact: true };
      }
      let best = null;
      pdfCanvasCache.forEach((val) => {
        if (!val || val.idx !== idx || !val.canvas || !(val.canvas.width > 0)) return;
        if (!best || val.canvas.width > best.canvas.width) best = val;
      });
      return best ? { entry: best, exact: false } : null;
    };

    const renderPdfPageToCache = async (targetIdx, desiredPxW, seqGuard) => {
      if (destroyed || mode !== 'pdf' || pdfUseNative || !pdfDoc) return null;
      const cacheKey = `${targetIdx}:${desiredPxW}`;
      const existing = pdfCanvasCache.get(cacheKey);
      if (existing && existing.canvas && existing.canvas.width > 0) return existing;
      const page = await pdfDoc.getPage(targetIdx + 1);
      if (destroyed || !seqGuard() || mode !== 'pdf' || pdfUseNative) return null;
      const baseVp = page.getViewport({ scale: 1 });
      const renderScale = Math.max(0.75, desiredPxW / Math.max(1, baseVp.width));
      const vp = page.getViewport({ scale: renderScale });
      const offCanvas = document.createElement('canvas');
      offCanvas.width = Math.round(vp.width);
      offCanvas.height = Math.round(vp.height);
      const offCtx = offCanvas.getContext('2d', { alpha: false });
      pdfPrefetchTask = page.render({ canvasContext: offCtx, viewport: vp });
      await pdfPrefetchTask.promise;
      pdfPrefetchTask = null;
      if (destroyed || !seqGuard() || mode !== 'pdf' || pdfUseNative) {
        offCanvas.width = 0;
        offCanvas.height = 0;
        return null;
      }
      const entry = {
        idx: targetIdx,
        canvas: offCanvas,
        baseW: baseVp.width,
        baseH: baseVp.height,
        desiredPxW,
      };
      putPdfCanvasCache(cacheKey, entry);
      return entry;
    };

    const schedulePdfPrefetch = (desiredPxW, immediate = false) => {
      cancelPdfPrefetch();
      if (destroyed || mode !== 'pdf' || pdfUseNative || !pdfDoc || totalPages <= 1) return;
      neighborPdfLastW = desiredPxW || neighborPdfLastW;
      const net = getNetworkHints();
      const imm = ScrollPageTurn
        ? ScrollPageTurn.computeImmediateNeighbors(activeIdx, totalPages, browseDir)
        : [];
      const plan = P.computePrefetchPlan({
        activeIdx,
        totalPages,
        direction: browseDir,
        maxPages: 4,
        saveData: net.saveData,
        effectiveType: net.effectiveType,
      });
      const ordered = [];
      const seen = new Set([activeIdx]);
      const addIdx = (n) => {
        if (n >= 0 && n < totalPages && !seen.has(n)) {
          seen.add(n);
          ordered.push(n);
        }
      };
      imm.forEach(addIdx);
      plan.indices.forEach(addIdx);
      if (!ordered.length) return;
      const myPrefetchSeq = pdfPrefetchSeq;
      const start = () => {
        pdfPrefetchTimer = null;
        const runSequential = async () => {
          for (let i = 0; i < ordered.length; i++) {
            if (destroyed || myPrefetchSeq !== pdfPrefetchSeq || mode !== 'pdf' || pdfUseNative || !pdfDoc) return;
            const targetIdx = ordered[i];
            const cacheKey = `${targetIdx}:${desiredPxW}`;
            if (pdfCanvasCache.has(cacheKey)) continue;
            try {
              const entry = await renderPdfPageToCache(
                targetIdx,
                desiredPxW,
                () => myPrefetchSeq === pdfPrefetchSeq
              );
              if (entry && !destroyed && mode === 'pdf' && (targetIdx === activeIdx - 1 || targetIdx === activeIdx + 1)) {
                syncNeighborPages({ preserveAnchor: true });
              }
            } catch (err) {
              pdfPrefetchTask = null;
              if (err && err.name === 'RenderingCancelledException') return;
            }
          }
        };
        runSequential();
      };
      if (immediate) start();
      else pdfPrefetchTimer = setTimeout(start, 30);
    };

    const renderPdfCanvasPage = async (idx, resetScrollOnFinish = false, opts = null) => {
      if (destroyed || mode !== 'pdf' || pdfUseNative) return;
      const silent = Boolean(opts && opts.silent);
      const keepScroll = Boolean(opts && opts.keepScroll);
      cancelPdfPrefetch();
      hideViewerError();
      const mySeq = ++pdfRenderSeq;
      const hasExistingCanvas = displayedIdx >= 0 && pdfCanvas.width > 0 && !surfaceEl.classList.contains('is-hidden');
      const finishPdfCommit = (safeIdx, offCanvas, baseW, baseH, renderKey, desiredPxW) => {
        pdfCanvas.width = offCanvas.width;
        pdfCanvas.height = offCanvas.height;
        pdfCanvas.getContext('2d', { alpha: false }).drawImage(offCanvas, 0, 0);
        lastPdfRenderKey = renderKey;
        neighborPdfLastW = desiredPxW || neighborPdfLastW;
        displayedIdx = safeIdx;
        adoptRotationForPage(safeIdx);
        adoptAdjustForPage(safeIdx);
        scheduleScanFilterUpdate(0);
        pdfLoadingNote.classList.add('is-hidden');
        surfaceEl.classList.remove('is-hidden', 'is-scan-pending');
        hidePageLoader();
        hideViewerError();
        clearRetrievalError({ itemId, source: 'PDF Viewer' });
        setSurfaceAspect(baseW, baseH, { preserveScroll: keepScroll });
        renderAnnotations();
        syncNeighborPages({ preserveAnchor: keepScroll || (!resetScrollOnFinish && hasPositionedActivePage) });
        if (pendingViewport) {
          consumePendingViewportRestore(maybeApplyPendingDeepOcrState);
        } else {
          if (!keepScroll) {
            applyStageEntryScroll(safeIdx, resetScrollOnFinish);
          }
          maybeApplyPendingDeepOcrState();
        }
        schedulePdfPrefetch(desiredPxW, true);
      };
      // Synchronous fast path: if already rendered in pdfCanvasCache, commit immediately with zero loader!
      if (pdfDoc && totalPages > 0) {
        const safeQuickIdx = Math.max(0, Math.min(totalPages - 1, idx));
        const quickHit = findBestCachedPdf(safeQuickIdx, neighborPdfLastW);
        if (quickHit && quickHit.entry) {
          activeIdx = safeQuickIdx;
          pageInput.max = String(totalPages);
          pageInput.value = String(safeQuickIdx + 1);
          pageTotalEl.textContent = `/ ${totalPages}`;
          syncFsRevealPage(safeQuickIdx + 1, totalPages);
          prevBtn.disabled = safeQuickIdx === 0;
          nextBtn.disabled = safeQuickIdx === totalPages - 1;
          const q = quickHit.entry;
          const qW = q.desiredPxW || neighborPdfLastW || q.canvas.width;
          finishPdfCommit(safeQuickIdx, q.canvas, q.baseW, q.baseH, `${safeQuickIdx}:${qW}`, qW);
          return;
        }
      }
      if (!pdfDoc && !hasExistingCanvas) {
        pdfLoadingNote.textContent = 'Loading annotatable PDF viewer…';
        pdfLoadingNote.classList.remove('is-hidden');
        surfaceEl.classList.add('is-hidden');
      } else if (!silent) {
        showPageLoader(displayedIdx === idx ? 'Sharpening page…' : `Loading page ${idx + 1}…`);
      }
      try {
        const doc = await ensurePdfDocument();
        if (!doc || destroyed || mySeq !== pdfRenderSeq || mode !== 'pdf') return;
        totalPages = doc.numPages;
        if (countNoteEl && !hasIiif) {
          countNoteEl.textContent = `(${totalPages.toLocaleString()} ${totalPages === 1 ? 'page' : 'pages'} · PDF)`;
        }
        const safeIdx = Math.max(0, Math.min(totalPages - 1, idx));
        activeIdx = safeIdx;
        pageInput.max = String(totalPages);
        pageInput.value = String(safeIdx + 1);
        pageTotalEl.textContent = `/ ${totalPages}`;
        syncFsRevealPage(safeIdx + 1, totalPages);
        prevBtn.disabled = safeIdx === 0;
        nextBtn.disabled = safeIdx === totalPages - 1;

        const page = await doc.getPage(safeIdx + 1);
        if (destroyed || mySeq !== pdfRenderSeq || mode !== 'pdf') return;

        const baseVp = page.getViewport({ scale: 1 });
        const stageWidth = Math.max(420, (stageEl.clientWidth || 780) - 24);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pageAspect = Math.max(0.25, baseVp.height / Math.max(1, baseVp.width));
        const maxPxWByArea = Math.floor(Math.sqrt(16000000 / pageAspect));
        const maxPxWByHeight = Math.floor(4096 / pageAspect);
        const maxSafePxW = Math.max(1200, Math.min(4096, maxPxWByArea, maxPxWByHeight));
        // On a quarter-turned page the stage width is filled by the page's height.
        const turnFactor = ScanGeo.isQuarterTurn(pageRotations.get(safeIdx) || 0) ? 1 / pageAspect : 1;
        const desiredPxW = Math.min(maxSafePxW, Math.round(stageWidth * (zoomPct / 100) * dpr * turnFactor));
        const renderKey = `${safeIdx}:${desiredPxW}`;
        if (!resetScrollOnFinish && renderKey === lastPdfRenderKey && displayedIdx === safeIdx) {
          hidePageLoader();
          schedulePdfPrefetch(desiredPxW, true);
          return;
        }
        const cachedPdf = pdfCanvasCache.get(renderKey);
        if (cachedPdf && cachedPdf.canvas && cachedPdf.canvas.width > 0) {
          finishPdfCommit(safeIdx, cachedPdf.canvas, cachedPdf.baseW, cachedPdf.baseH, renderKey, desiredPxW);
          return;
        }
        const renderScale = Math.max(0.75, desiredPxW / Math.max(1, baseVp.width));
        const vp = page.getViewport({ scale: renderScale });

        if (pdfRenderTask) {
          try {
            pdfRenderTask.cancel();
          } catch (_) {}
          pdfRenderTask = null;
        }
        // Render off-screen so the currently displayed page stays undisturbed until ready
        const offCanvas = document.createElement('canvas');
        offCanvas.width = Math.round(vp.width);
        offCanvas.height = Math.round(vp.height);
        const offCtx = offCanvas.getContext('2d', { alpha: false });
        pdfRenderTask = page.render({ canvasContext: offCtx, viewport: vp });
        await pdfRenderTask.promise;
        pdfRenderTask = null;
        if (destroyed || mySeq !== pdfRenderSeq || mode !== 'pdf') return;

        putPdfCanvasCache(renderKey, {
          idx: safeIdx,
          canvas: offCanvas,
          baseW: baseVp.width,
          baseH: baseVp.height,
          desiredPxW,
        });
        finishPdfCommit(safeIdx, offCanvas, baseVp.width, baseVp.height, renderKey, desiredPxW);
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return;
        if (destroyed || mode !== 'pdf') return;
        hidePageLoader();
        pdfLoadingNote.classList.add('is-hidden');
        surfaceEl.classList.remove('is-hidden');
        const rawPdfUrl = pdfFile && pdfFile.url ? normalizeGpuraOrigin(pdfFile.url) : '';
        const pdfErrUrl = resolvedDirectPdfUrl || rawPdfUrl;
        const rawErrStr = String((err && err.message) || err || '');
        const isCorsBlocked =
          !state.hasPdfProxy &&
          Boolean(resolvedDirectPdfUrl) &&
          (!err || !err.status) &&
          /failed to fetch|load failed|network|unknownerrorexception|missingpdf|cors/i.test(
            `${(err && err.name) || ''} ${rawErrStr}`
          );
        const errDetail = isCorsBlocked
          ? 'Annotatable PDF viewer blocked by missing CORS header (Access-Control-Allow-Origin) on PDF host'
          : !resolvedDirectPdfUrl
            ? 'Embedded PDF unavailable: gpura.org blocks cross-origin framing (X-Frame-Options: SAMEORIGIN) and the direct CDN URL could not be resolved'
            : formatFetchNetworkError(err);
        recordRetrievalError({
          itemId,
          source: 'PDF Viewer',
          url: pdfErrUrl,
          message: errDetail,
          page: idx + 1,
          scope: 'viewer',
        });
        loadNativePdfIframe(
          hasIiif
            ? 'Showing browser PDF viewer (use Pages tab to annotate & share page marks)'
            : 'Showing browser PDF viewer · zoom, rotate, and search inside PDF',
          errDetail
        );
      }
    };

    const putIiifImgCache = (url, img, idx, res) => {
      if (!url || !img) return;
      if (iiifImgCache.has(url)) iiifImgCache.delete(url);
      iiifImgCache.set(url, { url, img, idx, res });
      while (iiifImgCache.size > IIIF_CACHE_MAX) {
        let farUrl = null;
        let farDist = -1;
        iiifImgCache.forEach((entry, k) => {
          const d = Math.abs(entry.idx - activeIdx);
          if (d > farDist) {
            farDist = d;
            farUrl = k;
          }
        });
        if (!farUrl) break;
        iiifImgCache.delete(farUrl);
      }
    };

    const findBestCachedIiif = (idx, targetRes) => {
      const pageObj = pageBases[idx];
      if (!pageObj) return null;
      const targetUrl = iiifUrlForPage(pageObj, targetRes);
      if (ScrollPageTurn && ScrollPageTurn.selectBestCachedIiif) {
        return ScrollPageTurn.selectBestCachedIiif(
          Array.from(iiifImgCache.values()),
          idx,
          targetUrl,
          targetRes
        );
      }
      const maxUrl = iiifUrlForPage(pageObj, 'max');
      const hit = iiifImgCache.get(targetUrl) || (targetUrl !== maxUrl ? iiifImgCache.get(maxUrl) : null);
      if (hit && hit.img && hit.img.complete && hit.img.naturalWidth > 0) {
        return { entry: hit, needsUpgrade: false };
      }
      return null;
    };

    const fetchIiifImage = (idx, targetRes, opts = {}) => {
      const pageObj = pageBases[idx];
      if (!pageObj) return Promise.reject(new Error('Invalid page index'));
      const targetUrl = iiifUrlForPage(pageObj, targetRes);
      const maxUrl = iiifUrlForPage(pageObj, 'max');
      const rawMaxUrl =
        Iiif && typeof Iiif.buildPageImageUrl === 'function'
          ? Iiif.buildPageImageUrl(pageObj, 'max', { isMobile: false })
          : maxUrl;
      const cached =
        iiifImgCache.get(targetUrl) ||
        (targetUrl !== maxUrl ? iiifImgCache.get(maxUrl) : null) ||
        (rawMaxUrl !== maxUrl && rawMaxUrl !== targetUrl ? iiifImgCache.get(rawMaxUrl) : null);
      if (cached && cached.img && cached.img.complete && cached.img.naturalWidth > 0) {
        putIiifImgCache(targetUrl, cached.img, idx, targetRes);
        return Promise.resolve(cached.img);
      }
      if (iiifInflight.has(targetUrl)) {
        return iiifInflight.get(targetUrl);
      }
      const fallbacks = [];
      if (maxUrl && maxUrl !== targetUrl) fallbacks.push(maxUrl);
      if (rawMaxUrl && rawMaxUrl !== targetUrl && rawMaxUrl !== maxUrl) fallbacks.push(rawMaxUrl);
      const p = new Promise((resolve, reject) => {
        const pre = new Image();
        pre.decoding = 'async';
        if ('fetchPriority' in pre) {
          try {
            pre.fetchPriority = opts.lowPriority ? 'low' : 'high';
          } catch (_) {}
        }
        let fallbackCursor = 0;
        let usedMaxFallback = targetUrl === maxUrl || targetUrl === rawMaxUrl;
        let settled = false;
        const finishLoad = () => {
          if (settled) return;
          settled = true;
          const settle = () => {
            iiifInflight.delete(targetUrl);
            if (!destroyed) {
              const effectiveRes = usedMaxFallback ? 'max' : targetRes;
              putIiifImgCache(targetUrl, pre, idx, effectiveRes);
              const loadedUrl = pre.currentSrc || pre.src;
              if (loadedUrl && loadedUrl !== targetUrl) {
                putIiifImgCache(loadedUrl, pre, idx, effectiveRes);
              }
            }
            resolve(pre);
          };
          if (typeof pre.decode === 'function') {
            pre.decode().then(settle, settle);
          } else {
            settle();
          }
        };
        pre.onload = finishLoad;
        pre.onerror = () => {
          if (fallbackCursor < fallbacks.length) {
            usedMaxFallback = true;
            pre.src = fallbacks[fallbackCursor++];
          } else {
            iiifInflight.delete(targetUrl);
            reject(new Error(`Failed to load page ${idx + 1} scan image`));
          }
        };
        pre.src = targetUrl;
        if (pre.complete && pre.naturalWidth > 0) {
          finishLoad();
        }
      });
      iiifInflight.set(targetUrl, p);
      return p;
    };

    const prefetchOcrForIdx = (idx) => {
      if (destroyed || !ocrPaneOpen || !ocrBook || !activeOcrProvider) return;
      const pageInfo = ocrBook.pagesByCanvas.get(idx + 1);
      if (!pageInfo || pageInfo.lines <= 0) return;
      activeOcrProvider.loadPage(idx + 1, pageInfo.id).catch(() => {});
    };

    const prefetchSingleIiifPage = (idx, resOverride) => {
      if (destroyed || mode !== 'iiif' || !hasIiif) return;
      if (idx < 0 || idx >= iiifTotal || !pageBases[idx]) return;
      const net = getNetworkHints();
      if (net.saveData) return;
      const res = resOverride !== undefined ? resOverride : desiredIiifRes(zoomPct) === Infinity ? 'max' : desiredIiifRes(zoomPct);
      const url = iiifUrlForPage(pageBases[idx], res);
      prefetchOcrForIdx(idx);
      if (iiifImgCache.has(url) || iiifInflight.has(url)) return;
      fetchIiifImage(idx, res, { lowPriority: true }).catch(() => {});
    };

    const scheduleIntelligentPrefetch = () => {
      clearTimeout(iiifPrefetchTimer);
      iiifPrefetchTimer = null;
      if (destroyed || mode !== 'iiif' || !hasIiif || iiifTotal <= 1) return;
      const net = getNetworkHints();
      if (net.saveData) return;
      const myPrefetchSeq = ++iiifPrefetchSeq;
      iiifPrefetchTimer = setTimeout(() => {
        iiifPrefetchTimer = null;
        if (destroyed || myPrefetchSeq !== iiifPrefetchSeq || mode !== 'iiif' || iiifLoadingActive) {
          return;
        }
        const resVal = desiredIiifRes(zoomPct);
        const targetRes = resVal === Infinity ? 'max' : resVal;
        const searchMatchIndices =
          ocrSearchFilterActive && ocrSearchResult && ocrSearchResult.matches.length > 0
            ? ocrSearchResult.matches.map((m) => m.canvas - 1)
            : [];
        const ocrNeighborIndices = [];
        if (ocrPaneOpen && ocrBook && ocrIsPartialBook()) {
          const nb = ocrNeighbourTextPages(activeIdx + 1);
          if (nb.next) ocrNeighborIndices.push(nb.next - 1);
          if (nb.prev) ocrNeighborIndices.push(nb.prev - 1);
        }
        const plan = P.computePrefetchPlan({
          activeIdx,
          totalPages: iiifTotal,
          direction: browseDir,
          searchMatchIndices,
          ocrNeighborIndices,
          saveData: net.saveData,
          effectiveType: net.effectiveType,
        });
        if (!plan.indices.length) return;

        // Warm OCR JSON in parallel for the top 3 prioritized pages
        for (let i = 0; i < Math.min(3, plan.indices.length); i++) {
          prefetchOcrForIdx(plan.indices[i]);
        }

        const queue = plan.indices.filter((idx) => {
          const pObj = pageBases[idx];
          if (!pObj) return false;
          const u = iiifUrlForPage(pObj, targetRes);
          return !iiifImgCache.has(u) && !iiifInflight.has(u);
        });
        if (!queue.length) return;

        let cursor = 0;
        const maxSourceConc = Math.min(
          plan.maxConcurrency,
          Sources ? Sources.getPrefetchConcurrency(itemSource) : plan.maxConcurrency
        );
        const pump = () => {
          while (
            !destroyed &&
            myPrefetchSeq === iiifPrefetchSeq &&
            mode === 'iiif' &&
            !iiifLoadingActive &&
            iiifPrefetchActiveCount < maxSourceConc &&
            cursor < queue.length
          ) {
            const nextIdx = queue[cursor++];
            const pObj = pageBases[nextIdx];
            if (!pObj) continue;
            const u = iiifUrlForPage(pObj, targetRes);
            if (iiifImgCache.has(u) || iiifInflight.has(u)) continue;
            iiifPrefetchActiveCount++;
            fetchIiifImage(nextIdx, targetRes, { lowPriority: true })
              .catch(() => {})
              .finally(() => {
                iiifPrefetchActiveCount = Math.max(0, iiifPrefetchActiveCount - 1);
                if (!destroyed && myPrefetchSeq === iiifPrefetchSeq) {
                  pump();
                }
              });
          }
        };
        pump();
      }, 40);
    };

    // ---- Seamless 3-page continuous reading window (prev / active / next) ----
    const estimateNeighborAspectH = (idx) => {
      const pageObj = mode === 'iiif' ? pageBases[idx] : null;
      if (pageObj && Number(pageObj.width) > 0 && Number(pageObj.height) > 0) {
        return Math.max(100, Math.round((1000 * Number(pageObj.height)) / Number(pageObj.width)));
      }
      return Math.max(100, aspectH || 1414);
    };

    const applyNeighborGeometry = (surfEl, idx, natW, natH) => {
      if (!surfEl) return;
      const rot = ScanGeo.normalizeRotation(pageRotations.get(idx) || 0);
      const h =
        natW > 0 && natH > 0
          ? Math.max(100, Math.round((1000 * natH) / natW))
          : estimateNeighborAspectH(idx);
      surfEl.dataset.rot = String(rot);
      surfEl.style.setProperty('--page-aspect-h', String(h));
      surfEl.style.width = surfaceEl.style.width || `${zoomPct}%`;
    };

    hideNeighborPages = () => {
      neighborSyncSeq++;
      if (neighborPrevWrap) neighborPrevWrap.classList.add('is-hidden');
      if (neighborNextWrap) neighborNextWrap.classList.add('is-hidden');
    };

    const updateNeighborSlot = (slot, targetIdx, seq, preservePrevAnchor) => {
      const isPrev = slot === 'prev';
      const wrapEl = isPrev ? neighborPrevWrap : neighborNextWrap;
      const surfEl = isPrev ? neighborPrevSurf : neighborNextSurf;
      const imgEl = isPrev ? neighborPrevImg : neighborNextImg;
      const cvsEl = isPrev ? neighborPrevCanvas : neighborNextCanvas;
      const labelEl = isPrev ? neighborPrevLabel : neighborNextLabel;
      if (!wrapEl || !surfEl || !imgEl || !cvsEl) return;

      const maxPages = mode === 'iiif' ? iiifTotal : totalPages;
      const show = !pdfUseNative && maxPages > 1 && targetIdx >= 0 && targetIdx < maxPages;
      const beforeTop = isPrev && preservePrevAnchor && surfaceEl ? surfaceEl.offsetTop : 0;
      const beforeScrollTop = isPrev && preservePrevAnchor && stageEl ? stageEl.scrollTop : 0;

      if (!show) {
        wrapEl.classList.add('is-hidden');
        surfEl.dataset.pageIdx = '';
        if (isPrev && preservePrevAnchor && surfaceEl) {
          const delta = surfaceEl.offsetTop - beforeTop;
          if (delta !== 0) {
            suppressContinuousPromoteFor(80);
            suppressScrollSyncFor(120);
            stageEl.scrollTop = Math.max(0, beforeScrollTop + delta);
          }
        }
        return;
      }

      wrapEl.classList.remove('is-hidden');
      const prevAssignedIdx = surfEl.dataset.pageIdx;
      surfEl.dataset.pageIdx = String(targetIdx);
      if (labelEl) {
        // Divider always sits immediately above the page it introduces
        const introducedPage = isPrev ? activeIdx + 1 : targetIdx + 1;
        labelEl.textContent = `Page ${introducedPage}`;
      }

      if (mode === 'iiif') {
        imgEl.classList.remove('is-hidden');
        cvsEl.classList.add('is-hidden');
        const resVal = desiredIiifRes(zoomPct);
        const targetRes = resVal === Infinity ? 'max' : resVal;
        const pageObj = pageBases[targetIdx];
        if (typeof pageObj === 'object') ensureIiifNativeDims(pageObj);
        prefetchOcrForIdx(targetIdx);

        const best = findBestCachedIiif(targetIdx, targetRes);
        if (best && best.entry && best.entry.img) {
          const imgObj = best.entry.img;
          applyNeighborGeometry(surfEl, targetIdx, imgObj.naturalWidth, imgObj.naturalHeight);
          const url = imgObj.currentSrc || imgObj.src || best.entry.url;
          if (imgEl.src !== url) {
            imgEl.decoding = 'async';
            imgEl.src = url;
          }
          surfEl.classList.remove('is-loading');
          if (best.needsUpgrade) {
            fetchIiifImage(targetIdx, targetRes, { lowPriority: false })
              .then((sharpImg) => {
                if (destroyed || seq !== neighborSyncSeq || mode !== 'iiif') return;
                if (Number(surfEl.dataset.pageIdx) !== targetIdx) return;
                const sharpUrl = sharpImg.currentSrc || sharpImg.src;
                if (imgEl.src !== sharpUrl) {
                  imgEl.decoding = 'async';
                  imgEl.src = sharpUrl;
                }
              })
              .catch(() => {});
          }
        } else {
          applyNeighborGeometry(surfEl, targetIdx, 0, 0);
          if (prevAssignedIdx !== String(targetIdx)) {
            surfEl.classList.add('is-loading');
          }
          fetchIiifImage(targetIdx, targetRes, { lowPriority: false })
            .then((loadedImg) => {
              if (destroyed || seq !== neighborSyncSeq || mode !== 'iiif') return;
              if (Number(surfEl.dataset.pageIdx) !== targetIdx) return;
              const topBefore = isPrev && surfaceEl ? surfaceEl.offsetTop : 0;
              const scrollBefore = isPrev && stageEl ? stageEl.scrollTop : 0;
              applyNeighborGeometry(surfEl, targetIdx, loadedImg.naturalWidth, loadedImg.naturalHeight);
              const loadedUrl = loadedImg.currentSrc || loadedImg.src;
              if (imgEl.src !== loadedUrl) {
                imgEl.decoding = 'async';
                imgEl.src = loadedUrl;
              }
              surfEl.classList.remove('is-loading');
              if (isPrev && surfaceEl) {
                const delta = surfaceEl.offsetTop - topBefore;
                if (delta !== 0) {
                  suppressContinuousPromoteFor(80);
                  suppressScrollSyncFor(120);
                  stageEl.scrollTop = Math.max(0, scrollBefore + delta);
                }
              }
            })
            .catch(() => {});
        }
      } else if (mode === 'pdf') {
        imgEl.classList.add('is-hidden');
        cvsEl.classList.remove('is-hidden');
        const hit = findBestCachedPdf(targetIdx, neighborPdfLastW);
        if (hit && hit.entry && hit.entry.canvas) {
          const c = hit.entry;
          applyNeighborGeometry(surfEl, targetIdx, c.baseW, c.baseH);
          if (cvsEl.width !== c.canvas.width || cvsEl.height !== c.canvas.height) {
            cvsEl.width = c.canvas.width;
            cvsEl.height = c.canvas.height;
          }
          cvsEl.getContext('2d', { alpha: false }).drawImage(c.canvas, 0, 0);
          surfEl.classList.remove('is-loading');
        } else {
          applyNeighborGeometry(surfEl, targetIdx, 0, 0);
          if (prevAssignedIdx !== String(targetIdx)) {
            surfEl.classList.add('is-loading');
          }
        }
      }

      if (isPrev && preservePrevAnchor && surfaceEl) {
        const delta = surfaceEl.offsetTop - beforeTop;
        if (delta !== 0) {
          suppressContinuousPromoteFor(80);
          suppressScrollSyncFor(120);
          stageEl.scrollTop = Math.max(0, beforeScrollTop + delta);
        }
      }
    };

    syncNeighborPages = (opts) => {
      if (destroyed || !stageEl || !surfaceEl) return;
      if (pdfUseNative) {
        hideNeighborPages();
        return;
      }
      const seq = ++neighborSyncSeq;
      const preserveAnchor = Boolean(opts && opts.preserveAnchor);
      const maxPages = mode === 'iiif' ? iiifTotal : totalPages;
      if (!maxPages || maxPages <= 1 || activeIdx < 0) {
        hideNeighborPages();
        return;
      }
      const prevIdx = activeIdx > 0 ? activeIdx - 1 : -1;
      const nextIdx = activeIdx < maxPages - 1 ? activeIdx + 1 : -1;
      // Warm reading direction first so the upcoming page wins network priority
      if (browseDir < 0) {
        updateNeighborSlot('prev', prevIdx, seq, preserveAnchor);
        updateNeighborSlot('next', nextIdx, seq, false);
      } else {
        updateNeighborSlot('next', nextIdx, seq, false);
        updateNeighborSlot('prev', prevIdx, seq, preserveAnchor);
      }
    };

    // Zero-copy DOM node rotation: moves the already-painted neighbor <img> into the active
    // page surface (and active into the opposite neighbor) without mutating .src on any visible
    // page, eliminating blank decode frames and redundant SVG filter rasterization.
    const rotateIiifImageSlots = (dir) => {
      if (!pageRotEl || !neighborPrevRot || !neighborNextRot) return;
      if (!zoomImg || !neighborPrevImg || !neighborNextImg) return;
      if (dir > 0) {
        const oldPrev = neighborPrevImg;
        const oldActive = zoomImg;
        const oldNext = neighborNextImg;
        oldNext.id = 'iiif-zoom-img';
        oldNext.className = 'iiif-zoom-img';
        pageRotEl.insertBefore(oldNext, iiifTileLayerEl);
        oldActive.id = 'doc-neighbor-prev-img';
        oldActive.className = 'doc-neighbor-img';
        neighborPrevRot.insertBefore(oldActive, neighborPrevCanvas);
        oldPrev.id = 'doc-neighbor-next-img';
        oldPrev.className = 'doc-neighbor-img';
        oldPrev.decoding = 'async';
        neighborNextRot.insertBefore(oldPrev, neighborNextCanvas);
        zoomImg = oldNext;
        neighborPrevImg = oldActive;
        neighborNextImg = oldPrev;
      } else if (dir < 0) {
        const oldPrev = neighborPrevImg;
        const oldActive = zoomImg;
        const oldNext = neighborNextImg;
        oldPrev.id = 'iiif-zoom-img';
        oldPrev.className = 'iiif-zoom-img';
        pageRotEl.insertBefore(oldPrev, iiifTileLayerEl);
        oldActive.id = 'doc-neighbor-next-img';
        oldActive.className = 'doc-neighbor-img';
        neighborNextRot.insertBefore(oldActive, neighborNextCanvas);
        oldNext.id = 'doc-neighbor-prev-img';
        oldNext.className = 'doc-neighbor-img';
        oldNext.decoding = 'async';
        neighborPrevRot.insertBefore(oldNext, neighborPrevCanvas);
        zoomImg = oldPrev;
        neighborNextImg = oldActive;
        neighborPrevImg = oldNext;
      }
    };

    promoteNeighborPage = (dir) => {
      if (destroyed || pdfUseNative || continuousPromoteLock) return false;
      const maxPages = mode === 'iiif' ? iiifTotal : totalPages;
      const targetIdx = activeIdx + dir;
      if (targetIdx < 0 || targetIdx >= maxPages) return false;
      const targetSurf = dir > 0 ? neighborNextSurf : neighborPrevSurf;
      if (!targetSurf || !stageEl || !surfaceEl) return false;

      const sRect = stageEl.getBoundingClientRect();
      const tRect = targetSurf.getBoundingClientRect();
      if (!sRect.height || !tRect.height) return false;
      const desiredClientDelta = tRect.top - sRect.top;

      continuousPromoteLock = true;
      suppressScrollSyncFor(260);
      try {
        closeAnyTextEditor(true);
        selectedAnnotIdx = -1;
        pendingViewport = null;
        pendingDeepOcrLineIdx = -1;
        pendingDeepOcrSel = null;
        activeOcrCharSel = null;
        browseDir = dir;
        activeIdx = targetIdx;
        pendingOcrEntryScroll = { page: targetIdx + 1, edge: dir > 0 ? 'top' : 'bottom' };

        commitPageHistory('coalesce');
        pageInput.value = String(targetIdx + 1);
        pageInput.max = String(maxPages);
        pageTotalEl.textContent = `/ ${maxPages}`;
        syncFsRevealPage(targetIdx + 1, maxPages);
        prevBtn.disabled = targetIdx === 0;
        nextBtn.disabled = targetIdx === maxPages - 1;

        if (mode === 'iiif') {
          if (!ocrSearchFilterActive && !initialStripDeferred) ensureStripCovers(targetIdx + 12);
          stripEl.querySelectorAll('.iiif-thumb-btn').forEach((b) => {
            const isAct = Number(b.dataset.pageIdx) === targetIdx;
            b.classList.toggle('is-active', isAct);
            if (isAct) {
              const bLeft = b.offsetLeft;
              const bRight = bLeft + b.offsetWidth;
              if (bLeft < stripEl.scrollLeft) {
                stripEl.scrollLeft = Math.max(0, bLeft - 8);
              } else if (bRight > stripEl.scrollLeft + stripEl.clientWidth) {
                stripEl.scrollLeft = bRight - stripEl.clientWidth + 8;
              }
            }
          });
          syncOcrSearchMeta();
          clearIiifTiles();
          iiifLoadSeq++;
          currentImgRes = desiredIiifRes(zoomPct);
          const targetRes = currentImgRes === Infinity ? 'max' : currentImgRes;
          const pageObj = pageBases[targetIdx];
          if (typeof pageObj === 'object') {
            ensureIiifNativeDims(pageObj);
            probePageReplication(pageObj);
          }
          displayedIdx = targetIdx;
          adoptRotationForPage(targetIdx);
          adoptAdjustForPage(targetIdx);
          scheduleScanFilterUpdate(0);
          hidePageLoader();
          hideViewerError();

          const best = findBestCachedIiif(targetIdx, targetRes);
          if (best && best.entry && best.entry.img) {
            const imgObj = best.entry.img;
            const finalSrc = imgObj.currentSrc || imgObj.src || best.entry.url;
            const promotedNode = dir > 0 ? neighborNextImg : neighborPrevImg;
            if (promotedNode && promotedNode.src === finalSrc && promotedNode.complete && promotedNode.naturalWidth > 0) {
              rotateIiifImageSlots(dir);
            } else {
              zoomImg.decoding = 'sync';
              if (zoomImg.src !== finalSrc) zoomImg.src = finalSrc;
            }
            zoomImg.alt = `${itemTitle}, page ${targetIdx + 1}`;
            surfaceEl.classList.remove('is-scan-pending');
            setSurfaceAspect(imgObj.naturalWidth, imgObj.naturalHeight, { preserveScroll: true });
            renderAnnotations();
            syncOcrFontSize();
            onScanImageReadyForCustomOcr(targetIdx, imgObj);
            if (best.needsUpgrade) {
              loadIiifPageImage(targetIdx, targetRes, false, { silent: true, keepScroll: true });
            }
          } else {
            const estH = estimateNeighborAspectH(targetIdx);
            surfaceEl.classList.add('is-scan-pending');
            setSurfaceAspect(1000, estH, { preserveScroll: true });
            renderAnnotations();
            loadIiifPageImage(targetIdx, targetRes, false, { silent: true, keepScroll: true });
          }
          syncNeighborPages({ preserveAnchor: false });
          syncOcrPage();
          flushDeferredStrip();
          scheduleIntelligentPrefetch();
          scheduleIiifTileUpdate(0);
        } else if (mode === 'pdf') {
          const hit = findBestCachedPdf(targetIdx, neighborPdfLastW);
          if (hit && hit.entry && hit.entry.canvas) {
            const c = hit.entry;
            pdfRenderSeq++;
            pdfCanvas.width = c.canvas.width;
            pdfCanvas.height = c.canvas.height;
            pdfCanvas.getContext('2d', { alpha: false }).drawImage(c.canvas, 0, 0);
            const qW = c.desiredPxW || neighborPdfLastW || c.canvas.width;
            lastPdfRenderKey = `${targetIdx}:${qW}`;
            displayedIdx = targetIdx;
            adoptRotationForPage(targetIdx);
            adoptAdjustForPage(targetIdx);
            scheduleScanFilterUpdate(0);
            pdfLoadingNote.classList.add('is-hidden');
            surfaceEl.classList.remove('is-hidden', 'is-scan-pending');
            hidePageLoader();
            hideViewerError();
            setSurfaceAspect(c.baseW, c.baseH, { preserveScroll: true });
            renderAnnotations();
            syncNeighborPages({ preserveAnchor: false });
            schedulePdfPrefetch(qW, true);
          } else {
            displayedIdx = targetIdx;
            surfaceEl.classList.add('is-scan-pending');
            syncNeighborPages({ preserveAnchor: false });
            renderPdfCanvasPage(targetIdx, false, { silent: true, keepScroll: true });
          }
        }

        // Anchor the newly promoted page to the exact same client pixel (0px shift!)
        const newSurfRect = surfaceEl.getBoundingClientRect();
        const nextScrollTop = ScrollPageTurn.computePromotedScrollTop({
          stageTop: sRect.top,
          desiredClientDelta,
          newSurfaceTop: newSurfRect.top,
          currentScrollTop: stageEl.scrollTop,
        });
        const scrollDelta = nextScrollTop - stageEl.scrollTop;
        expectedPromotedScrollTop = nextScrollTop;
        stageEl.scrollTop = nextScrollTop;
        if (dragState) dragState.scrollTop += scrollDelta;
        return true;
      } finally {
        continuousPromoteLock = false;
      }
    };

    if (neighborPrevSurf) {
      neighborPrevSurf.addEventListener('click', () => promoteNeighborPage(-1));
    }
    if (neighborNextSurf) {
      neighborNextSurf.addEventListener('click', () => promoteNeighborPage(1));
    }

    // ---- Native IIIF Deep-Zoom Tile Overlay Engine ----
    // Unlocks full native optical resolution (e.g. 4272px+ British Library EAP
    // palm-leaf scans) on IIIF servers whose `/full/` endpoint is capped at
    // 1000..1200px, loading only the 2..6 visible tiles over the base image.
    const iiifTileState = {
      pageIdx: -1,
      scale: 0,
      elems: new Map(), // tile.key -> { img, scale, loaded }
      timer: null,
      infoCache: new Map(), // baseUrl -> Promise<{ w, h, tileSize } | null>
      failedHostCounts: new Map(), // hostname -> failure count
    };

    const getUrlHost = (u) => {
      try {
        return new URL(String(u || '')).hostname.toLowerCase();
      } catch (_) {
        return '';
      }
    };

    const clearIiifTiles = () => {
      if (iiifTileState.timer) {
        clearTimeout(iiifTileState.timer);
        iiifTileState.timer = null;
      }
      iiifTileState.pageIdx = -1;
      iiifTileState.scale = 0;
      iiifTileState.elems.clear();
      if (iiifTileLayerEl) iiifTileLayerEl.innerHTML = '';
    };

    // The image server's info.json is the authority on a page's pixel size. Sizes declared in a
    // manifest are only a hint: Granthappura manifests, for one, say 2000 x 1500 for every page
    // (a 4923 x 1376 palm leaf included), and tiles cut with a wrong size show the wrong part of
    // the page. Returns the verified size, or null while it is still being fetched.
    const ensureIiifNativeDims = (pageObj) => {
      if (!pageObj || !pageObj.base) return null;
      if (pageObj.dimsVerified) return { w: pageObj.width, h: pageObj.height, tileSize: 1024 };
      const cleanBase = String(pageObj.base).replace(/\/+$/, '');
      if (!iiifTileState.infoCache.has(cleanBase)) {
        const p = fetch(`${cleanBase}/info.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
          .then((info) => {
            if (info && Number(info.width) >= 1 && Number(info.height) >= 1) {
              pageObj.width = Number(info.width);
              pageObj.height = Number(info.height);
              pageObj.dimsVerified = true;
            } else {
              pageObj.dimsInfoMissing = true;
            }
            if (!destroyed && mode === 'iiif') {
              probePageReplication(pageObj);
              if (pageBases[displayedIdx] === pageObj) scheduleIiifTileUpdate(0);
            }
            return pageObj.dimsVerified ? { w: pageObj.width, h: pageObj.height, tileSize: 1024 } : null;
          });
        iiifTileState.infoCache.set(cleanBase, p);
      }
      // No info.json: accept the manifest size only if it has the same shape as the loaded image.
      if (pageObj.dimsInfoMissing && pageBases[displayedIdx] === pageObj && zoomImg.naturalWidth > 0) {
        const hintW = Number(pageObj.width) || 0;
        const hintH = Number(pageObj.height) || 0;
        pageObj.dimsInfoMissing = false;
        if (hintW >= 600 && hintH >= 300) {
          const shapeRatio = hintW / hintH / (zoomImg.naturalWidth / Math.max(1, zoomImg.naturalHeight));
          if (Math.abs(shapeRatio - 1) < 0.02) {
            pageObj.dimsVerified = true;
            return { w: hintW, h: hintH, tileSize: 1024 };
          }
        }
      }
      return null;
    };

    // Reads a small strip of the master as luminance values. Needs CORS on the image host;
    // resolves with null when the pixels cannot be read.
    const loadGrayStrip = (url) =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
          try {
            const w = img.naturalWidth;
            const h = img.naturalHeight;
            const cv = document.createElement('canvas');
            cv.width = w;
            cv.height = h;
            const ctx = cv.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            const rgba = ctx.getImageData(0, 0, w, h).data;
            const gray = new Uint8ClampedArray(w * h);
            for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
              gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
            }
            resolve({ gray, width: w, height: h });
          } catch (_) {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });

    // How long the first page of a book holds back deep-zoom tiles while its master is probed.
    const REPL_GATE_MS = 5000;
    // Pixel grid (replication factor) that the image now on screen was requested for.
    let displayedReplAssumed = 1;

    // Runs once the probe of a page has answered: swaps the base image if it was fetched for
    // the wrong pixel grid, then re-plans the deep-zoom tiles.
    const onPageReplKnown = (pageObj) => {
      if (destroyed || mode !== 'iiif' || displayedIdx < 0 || pageBases[displayedIdx] !== pageObj) return;
      if (pageObj.repl !== displayedReplAssumed) {
        const res = currentImgRes === Infinity ? 'max' : currentImgRes;
        loadIiifPageImage(displayedIdx, res, false, { silent: true });
      }
      scheduleIiifTileUpdate(0);
    };

    // Checks whether a page's master is a blown-up copy (see Iiif.estimatePixelReplication) by
    // reading up to three thin strips of it. Sets `pageObj.repl` (1 = real scan) and resolves
    // with it; resolves with 0 while the page's native size is still unknown.
    const probePageReplication = (pageObj) => {
      if (!pageObj || !pageObj.base) return Promise.resolve(1);
      if (pageObj.repl) return Promise.resolve(pageObj.repl);
      if (pageObj.replPromise) return pageObj.replPromise;
      if (!pageObj.dimsVerified) return Promise.resolve(0);
      const nativeW = Number(pageObj.width) || 0;
      const nativeH = Number(pageObj.height) || 0;
      const regions =
        typeof Iiif.replicationProbeRegions === 'function' ? Iiif.replicationProbeRegions(nativeW, nativeH) : [];
      if (!regions.length) {
        pageObj.repl = 1;
        return Promise.resolve(1);
      }
      const cleanBase = String(pageObj.base).replace(/\/+$/, '');
      pageObj.replGateUntil = Date.now() + REPL_GATE_MS;
      const run = async () => {
        for (let i = 0; i < regions.length; i++) {
          const r = regions[i];
          const strip = await loadGrayStrip(`${cleanBase}/${r.x},${r.y},${r.w},${r.h}/${r.w},/0/default.jpg`);
          if (!strip) return 0; // pixels not readable from this host, or the request failed
          const est = Iiif.estimatePixelReplication(strip.gray, strip.width, strip.height);
          if (est.confident) return est.factor;
        }
        return 0; // every strip was blank paper
      };
      pageObj.replPromise = run()
        .catch(() => 0)
        .then((k) => {
          // No verdict (0): assume this page matches the rest of the book.
          pageObj.repl = k > 0 ? k : itemReplPrior || 1;
          if (k > 0 && k !== itemReplPrior) {
            itemReplPrior = k;
            writeStoredMasterRepl(itemId, k);
          }
          onPageReplKnown(pageObj);
          return pageObj.repl;
        });
      return pageObj.replPromise;
    };

    const pruneOldScaleTiles = (targetScale) => {
      // Drop lower-res tiles once all target-scale tiles currently in view have loaded
      let anyTargetPending = false;
      iiifTileState.elems.forEach((rec) => {
        if (rec.scale === targetScale && !rec.loaded) anyTargetPending = true;
      });
      if (anyTargetPending) return;
      for (const [k, rec] of iiifTileState.elems.entries()) {
        if (rec.scale !== targetScale) {
          if (rec.img && rec.img.parentNode) rec.img.parentNode.removeChild(rec.img);
          iiifTileState.elems.delete(k);
        }
      }
    };

    const updateIiifTileOverlay = () => {
      if (
        destroyed ||
        !iiifTileLayerEl ||
        !Iiif ||
        typeof Iiif.computeIiifTilePlan !== 'function' ||
        mode !== 'iiif' ||
        displayedIdx < 0
      ) {
        clearIiifTiles();
        return;
      }
      const pageObj = pageBases[displayedIdx];
      if (!pageObj || !pageObj.base || !zoomImg.complete || !zoomImg.naturalWidth) {
        clearIiifTiles();
        return;
      }
      const host = getUrlHost(pageObj.base);
      if (host && (iiifTileState.failedHostCounts.get(host) || 0) >= 3) {
        clearIiifTiles();
        return;
      }
      // Wait for an active base-image resolution upgrade unless base is already capped
      if (iiifLoadingActive && currentImgRes < 2400) return;

      const dims = ensureIiifNativeDims(pageObj);
      if (!dims) return;

      if (!pageObj.repl) {
        probePageReplication(pageObj);
        // First page of a book: hold tiles briefly until the probe says which pixel grid is real,
        // so a blown-up master never flashes its pixel blocks. Later pages borrow the book's factor.
        const gateLeft = (pageObj.replGateUntil || 0) - Date.now();
        if (!pageObj.repl && !itemReplPrior && gateLeft > 0) {
          scheduleIiifTileUpdate(gateLeft + 30);
          return;
        }
      }

      const stageRect = stageEl.getBoundingClientRect();
      const surfRect = surfaceEl.getBoundingClientRect();
      if (surfRect.width <= 0 || surfRect.height <= 0 || stageRect.width <= 0 || stageRect.height <= 0) {
        return;
      }

      // Visible part of the page, converted to the page's own (unrotated) pixel space.
      const pageW = isQuarterTurn() ? surfRect.height : surfRect.width;
      const pageH = isQuarterTurn() ? surfRect.width : surfRect.height;
      const frac = (v) => Math.max(0, Math.min(1, v));
      const vis = ScanGeo.viewRectToUnit(
        pageRotation,
        frac((stageRect.left - surfRect.left) / surfRect.width),
        frac((stageRect.top - surfRect.top) / surfRect.height),
        frac((stageRect.right - surfRect.left) / surfRect.width),
        frac((stageRect.bottom - surfRect.top) / surfRect.height)
      );
      const viewLeft = vis.u0 * pageW;
      const viewTop = vis.v0 * pageH;
      const viewRight = vis.u1 * pageW;
      const viewBottom = vis.v1 * pageH;

      const plan = Iiif.computeIiifTilePlan({
        base: pageObj.base,
        nativeW: dims.w,
        nativeH: dims.h,
        baseImgW: zoomImg.naturalWidth,
        surfaceW: pageW,
        surfaceH: pageH,
        dpr: window.devicePixelRatio || 1,
        tileSize: isMobileViewport() ? 512 : 1024,
        minScale: pageReplFactor(pageObj),
        viewLeft,
        viewTop,
        viewRight,
        viewBottom,
      });

      if (!plan.active) {
        if (iiifTileState.elems.size > 0) clearIiifTiles();
        return;
      }

      if (iiifTileState.pageIdx !== displayedIdx) {
        clearIiifTiles();
        iiifTileState.pageIdx = displayedIdx;
      }
      if (iiifTileState.scale !== plan.scale) scheduleScanFilterUpdate();
      iiifTileState.scale = plan.scale;

      const wantedKeys = new Set(plan.tiles.map((t) => t.key));
      // Remove out-of-viewport tiles at the current scale immediately
      for (const [k, rec] of iiifTileState.elems.entries()) {
        if (rec.scale === plan.scale && !wantedKeys.has(k)) {
          if (rec.img && rec.img.parentNode) rec.img.parentNode.removeChild(rec.img);
          iiifTileState.elems.delete(k);
        }
      }

      const tilePageIdx = displayedIdx;
      for (let i = 0; i < plan.tiles.length; i++) {
        const t = plan.tiles[i];
        if (iiifTileState.elems.has(t.key)) continue;
        const img = document.createElement('img');
        img.className = 'doc-iiif-tile';
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.style.left = `${t.leftPct}%`;
        img.style.top = `${t.topPct}%`;
        img.style.width = `${t.widthPct}%`;
        img.style.height = `${t.heightPct}%`;
        img.style.zIndex = String(Math.max(1, 10 - Math.round(Math.log2(Math.max(1, t.scale)))));
        const rec = { img, scale: t.scale, loaded: false };
        iiifTileState.elems.set(t.key, rec);
        iiifTileLayerEl.appendChild(img);

        const markLoaded = () => {
          if (destroyed || iiifTileState.pageIdx !== tilePageIdx || iiifTileState.elems.get(t.key) !== rec) {
            return;
          }
          rec.loaded = true;
          img.classList.add('is-loaded');
          pruneOldScaleTiles(iiifTileState.scale);
        };
        img.onload = () => {
          if (typeof img.decode === 'function') {
            img.decode().then(markLoaded, markLoaded);
          } else {
            markLoaded();
          }
        };
        img.onerror = () => {
          if (img.parentNode) img.parentNode.removeChild(img);
          if (iiifTileState.elems.get(t.key) === rec) iiifTileState.elems.delete(t.key);
          if (host) {
            iiifTileState.failedHostCounts.set(host, (iiifTileState.failedHostCounts.get(host) || 0) + 1);
          }
        };
        img.src = t.url;
        if (img.complete && img.naturalWidth > 0) {
          markLoaded();
        }
      }
      pruneOldScaleTiles(plan.scale);
    };

    const scheduleIiifTileUpdate = (delayMs = 85) => {
      if (destroyed || !iiifTileLayerEl) return;
      if (iiifTileState.timer) {
        clearTimeout(iiifTileState.timer);
        iiifTileState.timer = null;
      }
      if (delayMs <= 0) {
        requestAnimationFrame(() => {
          if (!destroyed) updateIiifTileOverlay();
        });
      } else {
        iiifTileState.timer = setTimeout(() => {
          iiifTileState.timer = null;
          if (!destroyed) updateIiifTileOverlay();
        }, delayMs);
      }
    };

    // `opts.silent` marks a background swap (or silent sharpness upgrade):
    // no loader badge, and a failed swap simply keeps the image already on screen.
    // `opts.keepScroll` keeps the current scroll position intact during promotion/upgrade.
    const loadIiifPageImage = (idx, targetRes, resetScrollOnFinish, opts) => {
      const pageObj = pageBases[idx];
      if (!pageObj) return;
      const silent = Boolean(opts && opts.silent);
      const keepScroll = Boolean(opts && opts.keepScroll);
      hideViewerError();
      const mySeq = ++iiifLoadSeq;
      if (typeof pageObj === 'object') {
        // Start the size check and the master probe now, alongside the image request.
        ensureIiifNativeDims(pageObj);
        probePageReplication(pageObj);
      }
      const replAtRequest = typeof pageObj === 'object' ? pageReplFactor(pageObj) : 1;
      const targetUrl = iiifUrlForPage(pageObj, targetRes);
      const maxUrl = iiifUrlForPage(pageObj, 'max');
      const pageSource = `Page ${idx + 1} scan`;
      const isResUpgrade = displayedIdx === idx;
      if (!isResUpgrade) clearIiifTiles();

      const commitLoaded = (imgEl) => {
        if (destroyed || mySeq !== iiifLoadSeq || mode !== 'iiif') return;
        iiifLoadingActive = false;
        const finalSrc = imgEl.currentSrc || imgEl.src;
        zoomImg.decoding = 'sync';
        if (zoomImg.src !== finalSrc) zoomImg.src = finalSrc;
        zoomImg.alt = `${itemTitle}, page ${idx + 1}`;
        surfaceEl.classList.remove('is-scan-pending');
        displayedIdx = idx;
        adoptRotationForPage(idx);
        adoptAdjustForPage(idx);
        scheduleScanFilterUpdate(0);
        displayedReplAssumed = replAtRequest;
        if (typeof pageObj === 'object') {
          if (!pageObj.repl) {
            probePageReplication(pageObj);
          } else if (pageObj.repl !== displayedReplAssumed) {
            // The probe answered while this image was still on its way: swap it once it is shown.
            setTimeout(() => onPageReplKnown(pageObj), 0);
          }
        }
        hidePageLoader();
        hideViewerError();
        clearRetrievalError({ itemId, source: pageSource });
        setSurfaceAspect(imgEl.naturalWidth, imgEl.naturalHeight, { preserveScroll: keepScroll });
        renderAnnotations();
        syncOcrFontSize();
        onScanImageReadyForCustomOcr(idx, imgEl);
        const keepCurrentPos = keepScroll || (isResUpgrade && hasPositionedActivePage);
        syncNeighborPages({ preserveAnchor: keepCurrentPos });
        if (pendingOcrRestore && pendingOcrRestore.page === idx + 1 && ocrPageCanvas === idx + 1 && ocrPageData) {
          const restore = pendingOcrRestore;
          pendingOcrRestore = null;
          requestAnimationFrame(() => {
            if (destroyed || ocrPageCanvas !== idx + 1) return;
            syncOcrFontSize();
            suppressScrollSyncFor(260);
            setOcrAlignPads(restore.padTop, restore.padBottom);
            ocrScrollEl.scrollTop = restore.scrollTop;
            renderAnnotations();
          });
        }
        if (pendingViewport) {
          consumePendingViewportRestore(maybeApplyPendingDeepOcrState);
        } else {
          if (
            pendingOcrSearchAlignCanvas === idx + 1 &&
            ocrPaneOpen &&
            ocrSelectedLineId &&
            ocrPageCanvas === idx + 1 &&
            ocrPageData
          ) {
            pendingOcrSearchAlignCanvas = 0;
            const selLine = ocrLineById(ocrSelectedLineId);
            const selEl = ocrLineEl(ocrSelectedLineId);
            placeOcrBox(ocrSelectedBox, selLine);
            if (selLine) alignSearchMatchPair(selLine, selEl);
          } else if (!keepCurrentPos) {
            applyStageEntryScroll(idx, resetScrollOnFinish);
          }
          maybeApplyPendingDeepOcrState();
        }
        flushDeferredStrip();
        scheduleIntelligentPrefetch();
        scheduleIiifTileUpdate(0);
      };

      // Fast path 1: already displayed at this exact URL
      if (zoomImg.src === targetUrl && zoomImg.complete && zoomImg.naturalWidth > 0) {
        commitLoaded(zoomImg);
        return;
      }

      // Fast path 2: instant pre-decoded hit from cache across resolution tiers (0ms, zero loader!)
      const bestCached = findBestCachedIiif(idx, targetRes);
      if (bestCached && bestCached.entry && bestCached.entry.img) {
        const hitImg = bestCached.entry.img;
        putIiifImgCache(bestCached.entry.url || targetUrl, hitImg, idx, bestCached.entry.res);
        commitLoaded(hitImg);
        if (bestCached.needsUpgrade) {
          // Silently upgrade to the sharper zoom tier without showing a loader badge
          fetchIiifImage(idx, targetRes, { lowPriority: false })
            .then((sharpImg) => {
              if (destroyed || mySeq !== iiifLoadSeq || mode !== 'iiif' || displayedIdx !== idx) return;
              const sharpUrl = sharpImg.currentSrc || sharpImg.src;
              zoomImg.decoding = 'sync';
              if (zoomImg.src !== sharpUrl) zoomImg.src = sharpUrl;
              scheduleScanFilterUpdate(0);
              scheduleIiifTileUpdate(0);
            })
            .catch(() => {});
        }
        return;
      }

      // Pause new background prefetch launches while active page loads
      iiifLoadingActive = true;
      clearTimeout(iiifPrefetchTimer);
      iiifPrefetchTimer = null;

      if (!silent) showPageLoader(isResUpgrade ? 'Sharpening scan…' : `Loading page ${idx + 1}…`);

      // Reuse already-in-flight background prefetch promise if present, else start fresh
      fetchIiifImage(idx, targetRes, { lowPriority: false }).then(
        (imgEl) => {
          if (imgEl && imgEl.src === maxUrl && targetUrl !== maxUrl) {
            currentImgRes = Infinity;
          }
          commitLoaded(imgEl);
        },
        () => {
          if (destroyed || mySeq !== iiifLoadSeq || mode !== 'iiif') return;
          iiifLoadingActive = false;
          hidePageLoader();
          if (silent) {
            // The host would not serve the real-pixel-grid size: treat this page as a normal scan.
            if (typeof pageObj === 'object') pageObj.repl = displayedReplAssumed;
            scheduleIiifTileUpdate(0);
            return;
          }
          const failedUrl = targetUrl || maxUrl;
          const hasVisibleScan = Boolean(isResUpgrade && zoomImg.complete && zoomImg.naturalWidth > 0);
          const retryThisPage = () => loadIiifPageImage(idx, targetRes, resetScrollOnFinish);
          const initialMsg = `Failed to load page ${idx + 1} scan image`;
          const errOpts = {
            page: idx + 1,
            isResUpgrade,
            hasVisibleScan,
            seq: mySeq,
            startMinimized: hasVisibleScan,
          };
          recordRetrievalError({
            itemId,
            source: pageSource,
            url: failedUrl,
            message: initialMsg,
            page: idx + 1,
            scope: 'viewer',
          });
          showViewerError(pageSource, failedUrl, `${initialMsg}: checking status…`, retryThisPage, errOpts);
          probeUrlErrorDetail(failedUrl).then((detail) => {
            if (destroyed || mySeq !== iiifLoadSeq || mode !== 'iiif') return;
            recordRetrievalError({
              itemId,
              source: pageSource,
              url: failedUrl,
              message: detail,
              page: idx + 1,
              scope: 'viewer',
            });
            showViewerError(pageSource, failedUrl, detail, retryThisPage, errOpts);
          });
        }
      );
    };

    const syncFitBtn = () => {
      if (!zoomFitBtn) return;
      const isVertical = fitMode === 'height';
      zoomFitBtn.dataset.fitMode = fitMode || 'custom';
      zoomFitBtn.classList.toggle('is-vertical', isVertical);
      zoomFitBtn.innerHTML = isVertical
        ? `${ICO_FIT_V}<span class="doc-ribbon-label">Fit</span>`
        : `${ICO_FIT_H}<span class="doc-ribbon-label">Fit</span>`;
      if (isVertical) {
        zoomFitBtn.title = 'Fit page (0): click for fit width';
        zoomFitBtn.setAttribute('aria-label', 'Fit page active, click for fit width');
      } else if (fitMode === 'width') {
        zoomFitBtn.title = 'Fit width (0): click for full page';
        zoomFitBtn.setAttribute('aria-label', 'Fit width active, click for full page');
      } else {
        zoomFitBtn.title = 'Fit width (0)';
        zoomFitBtn.setAttribute('aria-label', 'Reset zoom to fit width');
      }
    };

    applyFitHeight = (opts) => {
      if (destroyed || !stageEl || !surfaceEl) return;
      const preserveScroll = Boolean(opts && opts.preserveScroll);
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(stageEl) : null;
      const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 24;
      const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 24;
      const availW = Math.max(120, stageEl.clientWidth - padX);
      const availH = Math.max(140, stageEl.clientHeight - padY);
      const aspect = Math.max(100, ScanGeo.viewAspectH(pageRotation, aspectH || 1414));
      // Size surface width in exact pixels so the full page height fits cleanly inside the stage
      const rawW = Math.floor((availH * 1000) / aspect);
      const targetW = Math.max(120, Math.min(availW, rawW));
      const pct = Math.max(15, Math.min(DOC_ZOOM_MAX, Math.round((targetW / availW) * 100)));

      pendingViewport = null;
      fitMode = 'height';
      zoomPct = pct;
      zoomReadout.textContent = `${zoomPct}%`;
      zoomOutBtn.disabled = zoomPct <= DOC_ZOOM_MIN;
      zoomInBtn.disabled = zoomPct >= DOC_ZOOM_MAX;
      surfaceEl.style.width = `${targetW}px`;
      syncNeighborSizes();
      stageEl.classList.toggle('is-zoomed', false);
      syncFitBtn();
      renderAnnotations();
      syncOcrFontSize();

      if (mode === 'pdf' && !pdfUseNative && pdfDoc) {
        clearTimeout(pdfCanvasRenderTimer);
        pdfCanvasRenderTimer = setTimeout(() => {
          renderPdfCanvasPage(displayedIdx >= 0 ? displayedIdx : activeIdx, false);
        }, 120);
      }

      if (!preserveScroll) {
        suppressContinuousPromoteFor(200);
        requestAnimationFrame(() => {
          if (!destroyed && stageEl) {
            scrollActivePageToTop(false);
            scheduleIiifTileUpdate(0);
          }
        });
      } else {
        scheduleIiifTileUpdate(0);
      }
      scheduleScanFilterUpdate();
    };

    const toggleFitMode = () => {
      if (fitMode === 'width') {
        applyFitHeight();
      } else {
        fitMode = 'width';
        applyZoom(100, undefined, undefined, false, undefined, undefined, 'width');
      }
    };

    const applyZoom = (
      nextPct,
      anchorRatioX,
      anchorRatioY,
      preservePending,
      viewOffsetX,
      viewOffsetY,
      explicitFitMode
    ) => {
      if (!preservePending) pendingViewport = null;
      suppressContinuousPromoteFor(220);
      const clamped = Math.max(DOC_ZOOM_MIN, Math.min(DOC_ZOOM_MAX, Math.round(nextPct / 5) * 5));
      const sRect0 = stageEl.getBoundingClientRect();
      const pRect0 = surfaceEl.getBoundingClientRect();
      const vxOff = viewOffsetX !== undefined ? viewOffsetX : stageEl.clientWidth / 2;
      const vyOff = viewOffsetY !== undefined ? viewOffsetY : stageEl.clientHeight / 2;
      const relX =
        anchorRatioX !== undefined
          ? anchorRatioX
          : pRect0.width > 0
            ? (sRect0.left + vxOff - pRect0.left) / pRect0.width
            : 0.5;
      const relY =
        anchorRatioY !== undefined
          ? anchorRatioY
          : pRect0.height > 0
            ? (sRect0.top + vyOff - pRect0.top) / pRect0.height
            : 0;

      fitMode = explicitFitMode !== undefined ? explicitFitMode : clamped === 100 ? 'width' : null;
      zoomPct = clamped;
      zoomReadout.textContent = `${zoomPct}%`;
      zoomOutBtn.disabled = zoomPct <= DOC_ZOOM_MIN;
      zoomInBtn.disabled = zoomPct >= DOC_ZOOM_MAX;
      surfaceEl.style.width = `${zoomPct}%`;
      syncNeighborSizes();
      stageEl.classList.toggle('is-zoomed', activeTool === 'pan' && zoomPct > 100);
      syncFitBtn();
      renderAnnotations();
      syncOcrFontSize();

      if (mode === 'iiif') {
        const targetRes = desiredIiifRes(zoomPct);
        if (targetRes !== currentImgRes && displayedIdx >= 0) {
          const prevRes = currentImgRes;
          currentImgRes = targetRes;
          if (targetRes > prevRes) {
            loadIiifPageImage(displayedIdx, targetRes === Infinity ? 'max' : targetRes, false, {
              silent: true,
              keepScroll: true,
            });
          }
          // Proactively upgrade cached prev/next pages to the new zoom tier
          syncNeighborPages({ preserveAnchor: true });
          scheduleIntelligentPrefetch();
        }
        scheduleIiifTileUpdate(90);
      } else if (mode === 'pdf' && !pdfUseNative && pdfDoc) {
        clearTimeout(pdfCanvasRenderTimer);
        pdfCanvasRenderTimer = setTimeout(() => {
          renderPdfCanvasPage(displayedIdx >= 0 ? displayedIdx : activeIdx, false, { keepScroll: true });
        }, 160);
      }

      if (!preservePending) {
        if (zoomScrollRaf) {
          cancelAnimationFrame(zoomScrollRaf);
          zoomScrollRaf = 0;
        }
        suppressScrollSyncFor(140);
        const resetToPageTop = explicitFitMode === 'width' && anchorRatioY === undefined;
        const applyScrollAnchor = () => {
          if (destroyed || !stageEl || !surfaceEl) return;
          if (resetToPageTop) {
            stageEl.scrollLeft = 0;
            stageEl.scrollTop = getActivePageTopInStage();
            return;
          }
          const sR = stageEl.getBoundingClientRect();
          const pR = surfaceEl.getBoundingClientRect();
          const surfLeft = pR.left - sR.left + stageEl.scrollLeft;
          const surfTop = pR.top - sR.top + stageEl.scrollTop;
          stageEl.scrollLeft =
            zoomPct > 100 ? Math.max(0, Math.round(surfLeft + relX * pR.width - vxOff)) : 0;
          stageEl.scrollTop = Math.max(0, Math.round(surfTop + relY * pR.height - vyOff));
        };
        // Update synchronously so rapid 60Hz/120Hz trackpad pinch frames read exact scroll coords
        applyScrollAnchor();
        zoomScrollRaf = requestAnimationFrame(() => {
          zoomScrollRaf = 0;
          applyScrollAnchor();
        });
      }
      scheduleScanFilterUpdate();
      if (viewerMounted) {
        syncLiveViewerUrl({ push: false, debounceMs: 180 });
      }
    };

    const commitPageHistory = (historyMode) => {
      if (historyMode === 'none') return;
      suppressUrlSyncUntil = Date.now() + 350;
      if (historyMode === 'coalesce') {
        const now = Date.now();
        const isRapidFlip =
          currentHistoryIdx === lastPageFlipHistoryIdx && now - lastPageFlipMs <= 650;
        syncLiveViewerUrl({ push: !isRapidFlip });
        lastPageFlipHistoryIdx = currentHistoryIdx;
        lastPageFlipMs = now;
      } else {
        lastPageFlipHistoryIdx = -1;
        lastPageFlipMs = 0;
        syncLiveViewerUrl({ push: true });
      }
    };

    const loadPage = (idx, isInitialMount = false, historyMode = 'push') => {
      closeAnyTextEditor(true);
      selectedAnnotIdx = -1;
      pendingOcrEntryScroll = null;
      suppressContinuousPromoteFor(260);
      if (!isInitialMount) {
        pendingViewport = null;
        pendingDeepOcrLineIdx = -1;
        pendingDeepOcrSel = null;
        activeOcrCharSel = null;
      }
      if (mode === 'pdf') {
        const maxIdx = totalPages > 0 ? totalPages - 1 : idx;
        const clampedIdx = Math.max(0, Math.min(maxIdx, idx));
        const prevIdx = activeIdx;
        const pageChanged = clampedIdx !== displayedIdx;
        if (!isInitialMount && clampedIdx !== activeIdx) {
          browseDir = clampedIdx > activeIdx ? 1 : -1;
        }
        activeIdx = clampedIdx;
        if (!isInitialMount && clampedIdx !== prevIdx) {
          commitPageHistory(historyMode);
        }
        if (!pdfUseNative) {
          renderPdfCanvasPage(clampedIdx, !isInitialMount && pageChanged);
        }
        return;
      }
      if (!hasIiif || idx < 0 || idx >= iiifTotal) return;
      const prevIdx = activeIdx;
      const pageChanged = idx !== displayedIdx;
      if (!isInitialMount && idx !== activeIdx) {
        browseDir = idx > activeIdx ? 1 : -1;
      }
      activeIdx = idx;
      if (!isInitialMount && idx !== prevIdx) {
        commitPageHistory(historyMode);
      }
      syncOcrPage();
      const pageObj = pageBases[idx];
      currentImgRes = desiredIiifRes(zoomPct);
      pageInput.value = String(idx + 1);
      pageInput.max = String(iiifTotal);
      pageTotalEl.textContent = `/ ${iiifTotal}`;
      syncFsRevealPage(idx + 1, iiifTotal);
      prevBtn.disabled = idx === 0;
      nextBtn.disabled = idx === iiifTotal - 1;
      if (!ocrSearchFilterActive && !initialStripDeferred) ensureStripCovers(idx + 12);
      stripEl.querySelectorAll('.iiif-thumb-btn').forEach((b) => {
        const isAct = Number(b.dataset.pageIdx) === idx;
        b.classList.toggle('is-active', isAct);
        if (isAct) {
          const bLeft = b.offsetLeft;
          const bRight = bLeft + b.offsetWidth;
          if (bLeft < stripEl.scrollLeft) {
            stripEl.scrollLeft = Math.max(0, bLeft - 8);
          } else if (bRight > stripEl.scrollLeft + stripEl.clientWidth) {
            stripEl.scrollLeft = bRight - stripEl.clientWidth + 8;
          }
        }
      });
      syncOcrSearchMeta();
      loadIiifPageImage(idx, currentImgRes === Infinity ? 'max' : currentImgRes, !isInitialMount && pageChanged);
    };

    let renderedThumbs = 0;
    let stripObserver = null;
    let stripMoreBtn = null;
    let ocrSearchFilterActive = false;
    let ocrSearchQuery = '';
    let ocrSearchState = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
    let ocrSearchResult = { query: '', matches: [], totalHits: 0, pageMap: new Map() };
    let ocrSearchSeq = 0;
    let ocrSearchTimer = null;
    let pendingOcrSearchFocusCanvas = 0;
    let pendingOcrSearchAlignCanvas = 0;
    let syncOcrSearchMeta = () => {};
    let clearOcrSearch = () => {};

    const createStripThumbBtn = (i, annotatedPages, matchInfo) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const thumbHasOcr = ocrThumbHasText(i + 1);
      btn.className = `iiif-thumb-btn${i === activeIdx ? ' is-active' : ''}${
        annotatedPages.has(i + 1) ? ' has-annot' : ''
      }${thumbHasOcr ? ' has-ocr' : ''}${matchInfo ? ' is-search-match' : ''}`;
      btn.dataset.pageIdx = String(i);
      if (matchInfo) {
        const hitLbl = matchInfo.hits === 1 ? '1 match' : `${matchInfo.hits} matches`;
        btn.title = `Page ${i + 1} · ${hitLbl}${matchInfo.snippet ? ': ' + matchInfo.snippet : ''}`;
      } else {
        btn.title = thumbHasOcr ? `View page ${i + 1} (OCR text available)` : `View page ${i + 1}`;
      }

      const img = document.createElement('img');
      img.className = 'iiif-thumb-img';
      img.src = iiifUrlForPage(pageBases[i], 180);
      img.alt = `Page ${i + 1}`;
      img.loading = 'lazy';
      img.decoding = 'async';
      if ('fetchPriority' in img) {
        try {
          img.fetchPriority = 'low';
        } catch (_) {}
      }
      img.addEventListener('error', () => btn.remove());

      const num = document.createElement('span');
      num.className = 'iiif-thumb-num';
      num.textContent = `p. ${i + 1}`;

      btn.appendChild(img);
      if (matchInfo) {
        const badge = document.createElement('span');
        badge.className = 'iiif-thumb-hits';
        badge.textContent = `${matchInfo.hits}×`;
        badge.setAttribute('aria-label', `${matchInfo.hits} OCR matches`);
        btn.appendChild(badge);
      }
      btn.appendChild(num);
      return btn;
    };

    const ensureStripCovers = (targetCount) => {
      if (!hasIiif || !stripEl || ocrSearchFilterActive) return;
      const end = Math.min(iiifTotal, Math.max(renderedThumbs, targetCount));
      if (end > renderedThumbs) {
        const annotatedPages = new Set(annotations.map((a) => a.page));
        const frag = document.createDocumentFragment();
        for (let i = renderedThumbs; i < end; i++) {
          frag.appendChild(createStripThumbBtn(i, annotatedPages, null));
        }
        if (stripMoreBtn && stripMoreBtn.parentNode === stripEl) {
          stripEl.insertBefore(frag, stripMoreBtn);
        } else {
          stripEl.appendChild(frag);
        }
        renderedThumbs = end;
        shownThumbs = end;
      }

      if (renderedThumbs < iiifTotal) {
        const rem = iiifTotal - renderedThumbs;
        const step = Math.min(24, rem);
        if (!stripMoreBtn) {
          stripMoreBtn = document.createElement('button');
          stripMoreBtn.type = 'button';
          stripMoreBtn.className = 'iiif-more-btn';
          stripMoreBtn.id = 'iiif-more-btn';
          stripEl.appendChild(stripMoreBtn);
        }
        stripMoreBtn.innerHTML = `+${step} more<br/><span>(${rem.toLocaleString()} left)</span>`;
        if (stripObserver) {
          stripObserver.unobserve(stripMoreBtn);
          stripObserver.observe(stripMoreBtn);
        }
      } else if (stripMoreBtn) {
        if (stripObserver) stripObserver.unobserve(stripMoreBtn);
        stripMoreBtn.remove();
        stripMoreBtn = null;
      }
    };

    const renderFilteredStrip = (matches, queryStr) => {
      if (!hasIiif || !stripEl) return;
      if (stripMoreBtn && stripObserver) stripObserver.unobserve(stripMoreBtn);
      stripMoreBtn = null;
      ocrSearchFilterActive = true;
      stripEl.classList.add('is-filtered');
      if (matches.length > 0) {
        stripEl.classList.remove('is-user-hidden');
        if (stripToggleBtn) {
          stripToggleBtn.classList.add('is-active');
          stripToggleBtn.setAttribute('aria-pressed', 'true');
        }
      }
      stripEl.innerHTML = '';
      if (!matches.length) {
        stripEl.innerHTML = `<div class="iiif-strip-empty"><span>No pages match “${escapeHtml(queryStr)}” in this document's OCR text.</span><button type="button" class="iiif-strip-clear-btn" data-ocr-strip-clear="1">Clear search</button></div>`;
        return;
      }
      const annotatedPages = new Set(annotations.map((a) => a.page));
      const frag = document.createDocumentFragment();
      for (let m = 0; m < matches.length; m++) {
        const rec = matches[m];
        const idx = rec.canvas - 1;
        if (idx < 0 || idx >= iiifTotal) continue;
        frag.appendChild(createStripThumbBtn(idx, annotatedPages, rec));
      }
      stripEl.appendChild(frag);
      const activeBtn = stripEl.querySelector(`.iiif-thumb-btn[data-page-idx="${activeIdx}"]`);
      if (activeBtn) {
        stripEl.scrollLeft = Math.max(0, activeBtn.offsetLeft - 8);
      } else {
        stripEl.scrollLeft = 0;
      }
      scheduleIntelligentPrefetch();
    };

    const restoreFullStrip = () => {
      if (!hasIiif || !stripEl || !ocrSearchFilterActive) return;
      ocrSearchFilterActive = false;
      stripEl.classList.remove('is-filtered');
      stripEl.classList.toggle('is-user-hidden', stripUserHidden);
      if (stripToggleBtn) {
        stripToggleBtn.classList.toggle('is-active', !stripUserHidden);
        stripToggleBtn.setAttribute('aria-pressed', String(!stripUserHidden));
      }
      stripEl.innerHTML = '';
      renderedThumbs = 0;
      stripMoreBtn = null;
      ensureStripCovers(Math.max(shownThumbs, activeIdx + 12));
      const activeBtn = stripEl.querySelector(`.iiif-thumb-btn[data-page-idx="${activeIdx}"]`);
      if (activeBtn) {
        stripEl.scrollLeft = Math.max(0, activeBtn.offsetLeft - 8);
      }
    };

    const initInfiniteStrip = () => {
      if (!hasIiif || !stripEl) return;
      stripEl.innerHTML = '';
      renderedThumbs = 0;
      stripMoreBtn = null;

      stripEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-ocr-strip-clear]')) {
          clearOcrSearch({ focusInput: false });
          return;
        }
        const thumbBtn = e.target.closest('.iiif-thumb-btn');
        if (thumbBtn) {
          const targetIdx = Number(thumbBtn.dataset.pageIdx);
          if (ocrSearchQuery && ocrSearchResult.pageMap.has(targetIdx + 1)) {
            pendingOcrSearchFocusCanvas = targetIdx + 1;
            if (!ocrPaneOpen) setOcrPaneOpen(true, false);
          }
          loadPage(targetIdx);
          return;
        }
        if (e.target.closest('#iiif-more-btn')) {
          ensureStripCovers(renderedThumbs + 24);
        }
      });

      // Intent-based filmstrip prefetch: brief 90ms hover dwell pre-warms that page
      stripEl.addEventListener('pointerover', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const thumbBtn = e.target.closest('.iiif-thumb-btn');
        if (!thumbBtn) return;
        const targetIdx = Number(thumbBtn.dataset.pageIdx);
        if (!Number.isFinite(targetIdx) || targetIdx === activeIdx) return;
        clearTimeout(thumbHoverTimer);
        thumbHoverTimer = setTimeout(() => {
          thumbHoverTimer = null;
          prefetchSingleIiifPage(targetIdx);
        }, 90);
      });
      stripEl.addEventListener('pointerout', (e) => {
        if (e.target.closest('.iiif-thumb-btn')) {
          clearTimeout(thumbHoverTimer);
          thumbHoverTimer = null;
        }
      });

      // Vertical mouse wheel over the filmstrip smoothly scrolls thumbnails horizontally
      stripEl.addEventListener(
        'wheel',
        (e) => {
          if (stripEl.scrollWidth <= stripEl.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            stripEl.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );

      // Horizontal infinite scroll: auto-append next 24 thumbnails before user hits the end
      const maybeLoadMoreThumbs = () => {
        if (destroyed || ocrSearchFilterActive || renderedThumbs >= iiifTotal) return;
        if (stripEl.scrollLeft + stripEl.clientWidth >= stripEl.scrollWidth - 380) {
          ensureStripCovers(renderedThumbs + 24);
        }
      };
      stripEl.addEventListener('scroll', maybeLoadMoreThumbs, { passive: true });

      if (typeof IntersectionObserver !== 'undefined') {
        stripObserver = new IntersectionObserver(
          (entries) => {
            if (destroyed || ocrSearchFilterActive || renderedThumbs >= iiifTotal) return;
            if (entries.some((en) => en.isIntersecting)) {
              ensureStripCovers(renderedThumbs + 24);
            }
          },
          { root: stripEl, rootMargin: '0px 380px 0px 0px', threshold: 0.01 }
        );
      }

      flushDeferredStrip = () => {
        if (destroyed || !initialStripDeferred) return;
        initialStripDeferred = false;
        clearTimeout(stripDeferTimer);
        stripDeferTimer = null;
        if (mode !== 'iiif' || ocrSearchFilterActive) return;
        ensureStripCovers(Math.max(shownThumbs, activeIdx + 12));
        stripEl.querySelectorAll('.iiif-thumb-btn').forEach((b) => {
          const isAct = Number(b.dataset.pageIdx) === activeIdx;
          b.classList.toggle('is-active', isAct);
          if (isAct) {
            stripEl.scrollLeft = Math.max(0, b.offsetLeft - 8);
          }
        });
      };
    };

    const activateMode = (nextMode, isInitialMount = false) => {
      closeAnyTextEditor(true);
      iiifLoadSeq++;
      displayedIdx = -1;
      hasPositionedActivePage = false;
      hideNeighborPages();
      surfaceEl.classList.remove('is-scan-pending');
      lastPdfRenderKey = '';
      hidePageLoader();
      mode = nextMode;
      clearIiifTiles();
      scheduleScanFilterUpdate();
      pdfUseNative = false;
      if (viewerSection) viewerSection.classList.remove('is-native-pdf');
      pdfFallbackPane.classList.add('is-hidden');
      canvasPane.classList.remove('is-hidden');
      zoomImg.classList.toggle('is-hidden', mode !== 'iiif');
      pdfCanvas.classList.toggle('is-hidden', mode !== 'pdf');
      stripEl.classList.toggle('is-hidden', mode !== 'iiif' || !hasIiif);
      if (stripToggleBtn) stripToggleBtn.classList.toggle('is-hidden', mode !== 'iiif' || !hasIiif);
      if (modeToggleBtn) {
        const toPdf = mode === 'iiif';
        modeToggleBtn.innerHTML = `${toPdf ? ICO_PDF : ICO_PAGES}<span class="doc-ribbon-label">${toPdf ? 'PDF' : 'Pages'}</span>`;
        const tip = toPdf ? 'Switch to PDF view' : 'Switch to Pages view';
        modeToggleBtn.title = tip;
        modeToggleBtn.setAttribute('aria-label', tip);
      }
      if (rotateLeftBtn) rotateLeftBtn.classList.remove('is-hidden');
      if (rotateRightBtn) rotateRightBtn.classList.remove('is-hidden');
      if (nativePdfSwitchBtn) {
        nativePdfSwitchBtn.classList.toggle('is-hidden', mode !== 'pdf');
        nativePdfSwitchBtn.textContent = 'Switch to browser PDF';
      }
      syncMoreWrapVisibility();

      if (mode === 'iiif') {
        pdfLoadingNote.classList.add('is-hidden');
        surfaceEl.classList.remove('is-hidden');
        totalPages = iiifTotal;
        loadPage(Math.min(activeIdx, Math.max(0, iiifTotal - 1)), isInitialMount, 'none');
      } else {
        if (pdfDoc) totalPages = pdfDoc.numPages;
        loadPage(activeIdx, isInitialMount, 'none');
      }
      // The OCR text pane belongs to the Pages (scan) view only
      syncOcrForMode();
      if (!isInitialMount) {
        syncLiveViewerUrl({ push: true });
      }
    };

    if (modeToggleBtn) {
      modeToggleBtn.addEventListener('click', () => {
        setMoreMenuOpen(false);
        activateMode(mode === 'iiif' ? 'pdf' : 'iiif');
      });
    }

    if (nativePdfSwitchBtn) {
      nativePdfSwitchBtn.addEventListener('click', () => {
        setMoreMenuOpen(false);
        if (pdfUseNative) {
          activateMode('pdf');
        } else {
          loadNativePdfIframe('Browser PDF viewer · zoom, rotate, and text search inside PDF');
        }
      });
    }

    prevBtn.addEventListener('click', () => loadPage(activeIdx - 1, false, 'coalesce'));
    nextBtn.addEventListener('click', () => loadPage(activeIdx + 1, false, 'coalesce'));
    const commitPageInputJump = () => {
      const p = parseInt(pageInput.value, 10);
      if (!Number.isNaN(p) && totalPages > 0) {
        const target = Math.max(0, Math.min(totalPages - 1, p - 1));
        if (mode === 'iiif') ensureStripCovers(target + 12);
        loadPage(target);
      } else {
        pageInput.value = String(activeIdx + 1);
      }
      if (document.activeElement === pageInput) pageInput.blur();
    };
    pageInput.addEventListener('change', commitPageInputJump);
    pageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitPageInputJump();
      }
    });

    zoomOutBtn.addEventListener('click', () => applyZoom(stepZoomPct(zoomPct, -1)));
    zoomInBtn.addEventListener('click', () => applyZoom(stepZoomPct(zoomPct, 1)));
    zoomFitBtn.addEventListener('click', toggleFitMode);
    if (rotateLeftBtn) rotateLeftBtn.addEventListener('click', () => rotatePageBy(-90));
    if (rotateRightBtn) rotateRightBtn.addEventListener('click', () => rotatePageBy(90));

    // ---- "Adjust scan" panel: nine sliders (5 core + 4 fine tone), per-page / book-wide scope, and Copy previous ----
    const adjustBookCheckbox = adjustPopEl ? adjustPopEl.querySelector('#doc-adjust-book') : null;
    const adjustScopeRow = adjustPopEl ? adjustPopEl.querySelector('#doc-adjust-scope') : null;
    const adjustCopyPrevBtn = adjustPopEl ? adjustPopEl.querySelector('#doc-adjust-copy-prev') : null;
    const currentAdjustPageIdx = () => (displayedIdx >= 0 ? displayedIdx : activeIdx);
    const formatHistoryOrigin = (entry) => {
      if (!entry) return '';
      if (entry.itemId && entry.itemId === String(itemId)) {
        return entry.page > 0 ? `from p. ${entry.page}` : 'from this book';
      }
      return entry.itemId ? 'from another book' : '';
    };
    syncAdjustPanel = () => {
      if (!adjustPopEl) return;
      adjustPopEl.querySelectorAll('[data-adjust-key]').forEach((inp) => {
        const v = scanAdjust[inp.dataset.adjustKey];
        if (Number(inp.value) !== v) inp.value = String(v);
      });
      adjustPopEl.querySelectorAll('[data-adjust-val]').forEach((out) => {
        const ctrl = ScanFilters.CONTROL_BY_KEY[out.dataset.adjustVal];
        out.textContent = fmtAdjustVal(ctrl, scanAdjust[ctrl.key]);
        out.classList.toggle('is-changed', scanAdjust[ctrl.key] !== ctrl.def);
      });
      if (adjustScopeRow) {
        const knownSinglePage = (mode === 'iiif' ? iiifTotal : totalPages) === 1;
        adjustScopeRow.classList.toggle('is-hidden', knownSinglePage);
      }
      if (adjustBookCheckbox) {
        adjustBookCheckbox.checked = Boolean(bookScanAdjust);
      }
      if (adjustCopyPrevBtn) {
        const prev = ScanFilters.pickCopyableAdjust(adjustHistory, scanAdjust);
        adjustCopyPrevBtn.disabled = !prev;
        adjustCopyPrevBtn.classList.toggle('is-hidden', !prev);
        if (prev) {
          const origin = formatHistoryOrigin(prev);
          const diff = ScanFilters.summarizeAdjustDiff(prev.adj);
          adjustCopyPrevBtn.title = `Copy previous adjustment${origin ? ' ' + origin : ''}${diff ? ' (' + diff + ')' : ''}`;
        } else {
          adjustCopyPrevBtn.title = 'Adjust any scan first to reuse its settings on another page';
        }
      }
      const resetBtn = adjustPopEl.querySelector('#doc-adjust-reset');
      if (resetBtn) resetBtn.disabled = ScanFilters.isDefaultAdjust(scanAdjust) && !bookScanAdjust;
    };
    let adjustSaveTimer = null;
    const persistScanAdjustNow = () => {
      clearTimeout(adjustSaveTimer);
      adjustSaveTimer = null;
      saveBookScanAdjust(itemId, bookScanAdjust, pageScanAdjusts, adjustHistory);
    };
    const schedulePersistScanAdjust = () => {
      clearTimeout(adjustSaveTimer);
      adjustSaveTimer = setTimeout(persistScanAdjustNow, 250);
    };
    const commitScanAdjust = (next, optsCommit) => {
      const idx = currentAdjustPageIdx();
      const norm = ScanFilters.normalizeAdjust(next);
      scanAdjust = norm;
      if (bookScanAdjust) {
        bookScanAdjust = { ...norm };
        pageScanAdjusts.clear();
      } else if (ScanFilters.isDefaultAdjust(norm)) {
        pageScanAdjusts.delete(idx);
      } else {
        pageScanAdjusts.set(idx, { ...norm });
      }
      if (!optsCommit || optsCommit.recordHistory !== false) {
        adjustHistory = ScanFilters.recordAdjustHistory(adjustHistory, norm, {
          itemId: String(itemId || ''),
          page: bookScanAdjust ? 0 : idx + 1,
        });
      }
      syncAdjustPanel();
      scheduleScanFilterUpdate(0);
      schedulePersistScanAdjust();
    };
    const isAdjustPanelOpen = () => Boolean(adjustPopEl && !adjustPopEl.classList.contains('is-hidden'));
    const setAdjustPanelOpen = (open) => {
      if (!adjustPopEl || !adjustToggleBtn) return;
      const isOpen = Boolean(open) && !pdfUseNative;
      if (isOpen) {
        if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
        // Refresh history from storage in case another tab or book updated it.
        const latestStore = readScanAdjustStore();
        if (latestStore.history.length) adjustHistory = latestStore.history;
        syncAdjustPanel();
      }
      adjustPopEl.classList.toggle('is-hidden', !isOpen);
      adjustToggleBtn.classList.toggle('is-active', isOpen);
      adjustToggleBtn.setAttribute('aria-expanded', String(isOpen));
      if (!isOpen && scanCompareOriginal) {
        scanCompareOriginal = false;
        scheduleScanFilterUpdate(0);
      }
    };
    const onAdjustOutsidePointerDown = (e) => {
      if (!isAdjustPanelOpen()) return;
      const target = e.target;
      if (adjustPopEl && target && adjustPopEl.contains(target)) return;
      if (adjustToggleBtn && target && adjustToggleBtn.contains(target)) return;
      setAdjustPanelOpen(false);
    };
    document.addEventListener('pointerdown', onAdjustOutsidePointerDown, true);
    if (adjustPopEl && adjustToggleBtn) {
      adjustToggleBtn.addEventListener('click', () => setAdjustPanelOpen(!isAdjustPanelOpen()));
      adjustPopEl.querySelector('#doc-adjust-close').addEventListener('click', () => setAdjustPanelOpen(false));
      adjustPopEl.addEventListener('input', (e) => {
        const inp = e.target.closest ? e.target.closest('[data-adjust-key]') : null;
        if (inp) commitScanAdjust({ ...scanAdjust, [inp.dataset.adjustKey]: Number(inp.value) });
      });
      if (adjustBookCheckbox) {
        adjustBookCheckbox.addEventListener('change', () => {
          const idx = currentAdjustPageIdx();
          if (adjustBookCheckbox.checked) {
            bookScanAdjust = { ...scanAdjust };
            pageScanAdjusts.clear();
            adjustHistory = ScanFilters.recordAdjustHistory(adjustHistory, scanAdjust, {
              itemId: String(itemId || ''),
              page: 0,
            });
          } else {
            bookScanAdjust = null;
            if (!ScanFilters.isDefaultAdjust(scanAdjust)) {
              pageScanAdjusts.set(idx, { ...scanAdjust });
            }
          }
          syncAdjustPanel();
          scheduleScanFilterUpdate(0);
          persistScanAdjustNow();
        });
      }
      if (adjustCopyPrevBtn) {
        adjustCopyPrevBtn.addEventListener('click', () => {
          const prev = ScanFilters.pickCopyableAdjust(adjustHistory, scanAdjust);
          if (!prev) return;
          commitScanAdjust(prev.adj, { recordHistory: false });
        });
      }
      // Double-click a row to put that one slider back to its starting value.
      adjustPopEl.addEventListener('dblclick', (e) => {
        const row = e.target.closest ? e.target.closest('.doc-adjust-row') : null;
        const inp = row ? row.querySelector('[data-adjust-key]') : null;
        if (!inp) return;
        e.preventDefault();
        const ctrl = ScanFilters.CONTROL_BY_KEY[inp.dataset.adjustKey];
        commitScanAdjust({ ...scanAdjust, [ctrl.key]: ctrl.def });
      });
      adjustPopEl.querySelector('#doc-adjust-reset').addEventListener('click', () => {
        bookScanAdjust = null;
        pageScanAdjusts.delete(currentAdjustPageIdx());
        commitScanAdjust(ScanFilters.defaultAdjust(), { recordHistory: false });
      });
      // "Hold for original": while pressed, the scan is shown with no adjustments at all.
      const compareBtn = adjustPopEl.querySelector('#doc-adjust-compare');
      const setCompare = (on) => {
        if (scanCompareOriginal === on) return;
        scanCompareOriginal = on;
        compareBtn.classList.toggle('is-active', on);
        scheduleScanFilterUpdate(0);
      };
      compareBtn.addEventListener('pointerdown', (e) => {
        try {
          // Keeps "pointerup" coming to the button even if the pointer slides off it.
          compareBtn.setPointerCapture(e.pointerId);
        } catch (_) {}
        setCompare(true);
      });
      ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((evt) => {
        compareBtn.addEventListener(evt, () => setCompare(false));
      });
      compareBtn.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          setCompare(true);
        }
      });
      compareBtn.addEventListener('keyup', (e) => {
        if (e.key === ' ' || e.key === 'Enter') setCompare(false);
      });
      syncAdjustPanel();
    }
    // The page image can finish decoding after its commit: re-measure the magnification then.
    [zoomImg, neighborPrevImg, neighborNextImg].forEach((el) => {
      if (el) {
        el.addEventListener('load', (e) => {
          if (e.currentTarget === zoomImg) scheduleScanFilterUpdate(0);
        });
      }
    });
    syncRotationUi();
    scheduleScanFilterUpdate(0);

    stageEl.addEventListener(
      'scroll',
      () => {
        if (!destroyed && mode === 'iiif') scheduleIiifTileUpdate(85);
      },
      { passive: true }
    );

    // Double-click cycles 100% -> 250% -> 600% -> 100% right where clicked (Pan mode only)
    stageEl.addEventListener('dblclick', (e) => {
      if (activeTool !== 'pan') return;
      if (
        e.target.closest('.doc-char-win') ||
        e.target.closest('.annot-mark') ||
        e.target.closest('.annot-handle')
      ) {
        return;
      }
      const pRect = surfaceEl.getBoundingClientRect();
      const rx = pRect.width > 0 ? (e.clientX - pRect.left) / pRect.width : 0.5;
      const ry = pRect.height > 0 ? (e.clientY - pRect.top) / pRect.height : 0.5;
      const target = zoomPct <= 115 ? 250 : zoomPct <= 350 ? 600 : 100;
      applyZoom(target, rx, ry);
    });

    // Universal scan pinch-zoom & Ctrl/Meta + scroll wheel:
    // Listen in capture phase on stageRowEl and hit-test geometrically against
    // stageEl's viewport rect so zooming works literally anywhere over the scan
    // (over OCR lines, hover/selected boxes, SVG/bridge annotations, or margins)
    // and is never dropped or hijacked by browser page zoom.
    const isClientPointInScan = (clientX, clientY) => {
      if (destroyed || !stageEl || (mode === 'pdf' && pdfUseNative)) return false;
      const r = stageEl.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        clientX >= r.left &&
        clientX <= r.right &&
        clientY >= r.top &&
        clientY <= r.bottom
      );
    };

    const zoomScanAtClientPoint = (nextPct, clientX, clientY) => {
      const rect = stageEl.getBoundingClientRect();
      const pRect = surfaceEl.getBoundingClientRect();
      const ptrX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const ptrY = Math.max(0, Math.min(rect.height, clientY - rect.top));
      const rx = pRect.width > 0 ? (clientX - pRect.left) / pRect.width : 0.5;
      const ry = pRect.height > 0 ? (clientY - pRect.top) / pRect.height : 0.5;
      applyZoom(nextPct, rx, ry, false, ptrX, ptrY);
    };

    let pinchZoomFloat = zoomPct;
    let lastPinchWheelMs = 0;

    const endDrag = () => {
      if (!dragState) return;
      dragState = null;
      stageEl.classList.remove('is-dragging');
    };

    const pinchHostEl = stageRowEl || stageEl;
    pinchHostEl.addEventListener(
      'wheel',
      (e) => {
        if (!isClientPointInScan(e.clientX, e.clientY)) return;
        if (!e.ctrlKey && !e.metaKey) {
          handoffScrollSyncTo('scan');
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const now = performance.now();
        if (now - lastPinchWheelMs > 220 || Math.abs(pinchZoomFloat - zoomPct) > 25) {
          pinchZoomFloat = zoomPct;
        }
        lastPinchWheelMs = now;
        const step = P.computePinchWheelZoom(
          pinchZoomFloat,
          zoomPct,
          e.deltaY,
          e.deltaMode,
          DOC_ZOOM_MIN,
          DOC_ZOOM_MAX
        );
        pinchZoomFloat = step.nextFloat;
        if (step.changed) {
          zoomScanAtClientPoint(step.nextPct, e.clientX, e.clientY);
        }
      },
      { passive: false, capture: true }
    );

    // Two-finger touchscreen pinch anywhere on the scan.
    // Locks onto the exact page and coordinates between the fingers at touchstart, keeps
    // neighbor page heights frozen while pinching so zooming can never push the active page
    // down into previous pages, and commits neighbor resize + sharp upgrades cleanly on touchend.
    const beginTouchPinch = (t0, t1) => {
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      if (!isClientPointInScan(midX, midY)) return false;
      const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (startDist < 8) return false;
      endDrag();
      if (zoomScrollRaf) {
        cancelAnimationFrame(zoomScrollRaf);
        zoomScrollRaf = 0;
      }
      // If both fingers landed on a visible neighbor page above or below, promote it first
      // so the pinch always anchors directly inside #doc-page-surface (never across a divider).
      let promotedOnStart = false;
      if (neighborNextWrap && !neighborNextWrap.classList.contains('is-hidden') && neighborNextSurf) {
        const nR = neighborNextSurf.getBoundingClientRect();
        if (midY >= nR.top && midY <= nR.bottom) {
          promotedOnStart = promoteNeighborPage(1);
        }
      }
      if (!promotedOnStart && neighborPrevWrap && !neighborPrevWrap.classList.contains('is-hidden') && neighborPrevSurf) {
        const pR = neighborPrevSurf.getBoundingClientRect();
        if (midY >= pR.top && midY <= pR.bottom) {
          promoteNeighborPage(-1);
        }
      }
      const surfRect = surfaceEl.getBoundingClientRect();
      const anchor = ScrollPageTurn
        ? ScrollPageTurn.computePinchAnchor(midX, midY, surfRect)
        : {
            rx: surfRect.width > 0 ? (midX - surfRect.left) / surfRect.width : 0.5,
            ry: surfRect.height > 0 ? (midY - surfRect.top) / surfRect.height : 0.5,
          };
      touchPinchState = {
        startDist,
        startZoom: zoomPct,
        anchorRx: anchor.rx,
        anchorRy: anchor.ry,
      };
      stageEl.classList.add('is-pinching');
      suppressContinuousPromoteFor(600);
      return true;
    };

    const applyActiveTouchPinchFrame = (t0, t1) => {
      if (!touchPinchState) return;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const nextPct = ScrollPageTurn
        ? ScrollPageTurn.computePinchZoomPct(
            touchPinchState.startZoom,
            touchPinchState.startDist,
            dist,
            DOC_ZOOM_MIN,
            DOC_ZOOM_MAX
          )
        : Math.max(
            DOC_ZOOM_MIN,
            Math.min(DOC_ZOOM_MAX, Math.round(touchPinchState.startZoom * (dist / touchPinchState.startDist)))
          );

      suppressContinuousPromoteFor(600);
      suppressScrollSyncFor(200);
      pendingViewport = null;

      if (nextPct !== zoomPct) {
        fitMode = nextPct === 100 ? 'width' : null;
        zoomPct = nextPct;
        pinchZoomFloat = nextPct;
        zoomReadout.textContent = `${zoomPct}%`;
        zoomOutBtn.disabled = zoomPct <= DOC_ZOOM_MIN;
        zoomInBtn.disabled = zoomPct >= DOC_ZOOM_MAX;
        // Scale ONLY the active surface while pinching; neighbor surfaces stay frozen until
        // touchend so #doc-neighbor-prev never pushes #doc-page-surface downward mid-gesture.
        surfaceEl.style.width = `${zoomPct}%`;
        stageEl.classList.toggle('is-zoomed', activeTool === 'pan' && zoomPct > 100);
        syncFitBtn();
      }

      const sR = stageEl.getBoundingClientRect();
      const pR = surfaceEl.getBoundingClientRect();
      const target = ScrollPageTurn
        ? ScrollPageTurn.computePinchScrollTarget({
            stageLeft: sR.left,
            stageTop: sR.top,
            surfaceLeft: pR.left,
            surfaceTop: pR.top,
            surfaceWidth: pR.width,
            surfaceHeight: pR.height,
            currentScrollLeft: stageEl.scrollLeft,
            currentScrollTop: stageEl.scrollTop,
            midX,
            midY,
            anchorRx: touchPinchState.anchorRx,
            anchorRy: touchPinchState.anchorRy,
          })
        : {
            scrollLeft: Math.max(
              0,
              Math.round(pR.left - sR.left + stageEl.scrollLeft + touchPinchState.anchorRx * pR.width - (midX - sR.left))
            ),
            scrollTop: Math.max(
              0,
              Math.round(pR.top - sR.top + stageEl.scrollTop + touchPinchState.anchorRy * pR.height - (midY - sR.top))
            ),
          };
      stageEl.scrollLeft = zoomPct > 100 ? target.scrollLeft : 0;
      stageEl.scrollTop = target.scrollTop;
    };

    const finishActiveTouchPinch = () => {
      if (!touchPinchState) return;
      touchPinchState = null;
      stageEl.classList.remove('is-pinching');
      suppressContinuousPromoteFor(450);
      suppressScrollSyncFor(240);
      // Now resize neighbors cleanly while compensating scrollTop so screen pixels do not budge
      // (capture scrollTop before resize so browser clamping on shrink cannot lose offset)
      const beforeScrollTop = stageEl.scrollTop;
      const beforeTop = surfaceEl ? surfaceEl.offsetTop : 0;
      syncNeighborSizes();
      if (surfaceEl) {
        const deltaTop = surfaceEl.offsetTop - beforeTop;
        if (deltaTop !== 0) {
          stageEl.scrollTop = Math.max(0, beforeScrollTop + deltaTop);
        }
      }
      renderAnnotations();
      syncOcrFontSize();
      scheduleScanFilterUpdate();
      if (mode === 'iiif') {
        const targetRes = desiredIiifRes(zoomPct);
        if (targetRes !== currentImgRes && displayedIdx >= 0) {
          const prevRes = currentImgRes;
          currentImgRes = targetRes;
          if (targetRes > prevRes) {
            loadIiifPageImage(displayedIdx, targetRes === Infinity ? 'max' : targetRes, false, {
              silent: true,
              keepScroll: true,
            });
          }
          syncNeighborPages({ preserveAnchor: true });
          scheduleIntelligentPrefetch();
        }
        scheduleIiifTileUpdate(0);
      } else if (mode === 'pdf' && !pdfUseNative && pdfDoc) {
        clearTimeout(pdfCanvasRenderTimer);
        pdfCanvasRenderTimer = setTimeout(() => {
          renderPdfCanvasPage(displayedIdx >= 0 ? displayedIdx : activeIdx, false, { keepScroll: true });
        }, 120);
      }
      if (viewerMounted) syncLiveViewerUrl({ push: false, debounceMs: 180 });
    };

    pinchHostEl.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 2) return;
        if (beginTouchPinch(e.touches[0], e.touches[1])) {
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
        }
      },
      { passive: false, capture: true }
    );
    pinchHostEl.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length !== 2) return;
        if (!touchPinchState && !beginTouchPinch(e.touches[0], e.touches[1])) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        applyActiveTouchPinchFrame(e.touches[0], e.touches[1]);
      },
      { passive: false, capture: true }
    );
    const endTouchPinch = (e) => {
      if (touchPinchState && (!e || !e.touches || e.touches.length < 2)) {
        finishActiveTouchPinch();
      }
    };
    pinchHostEl.addEventListener('touchend', endTouchPinch, { passive: true, capture: true });
    pinchHostEl.addEventListener('touchcancel', endTouchPinch, { passive: true, capture: true });

    // Safari macOS trackpad gesture pinch anywhere on the scan.
    // On iOS Safari, GestureEvent fires simultaneously with 2-finger TouchEvents and reports
    // clientX=0, clientY=0; block default Safari page zoom without double-zooming or drifting.
    pinchHostEl.addEventListener(
      'gesturestart',
      (e) => {
        if (touchPinchState) {
          e.preventDefault();
          return;
        }
        if ((e.clientX === 0 && e.clientY === 0) || !isClientPointInScan(e.clientX, e.clientY)) return;
        e.preventDefault();
        safariGestureStartZoom = zoomPct;
      },
      { passive: false, capture: true }
    );
    pinchHostEl.addEventListener(
      'gesturechange',
      (e) => {
        if (touchPinchState) {
          e.preventDefault();
          return;
        }
        if (safariGestureStartZoom === null) return;
        e.preventDefault();
        const scale = Number(e.scale) || 1;
        const nextPct = Math.max(
          DOC_ZOOM_MIN,
          Math.min(DOC_ZOOM_MAX, Math.round((safariGestureStartZoom * scale) / 5) * 5)
        );
        if (nextPct !== zoomPct) {
          pinchZoomFloat = nextPct;
          zoomScanAtClientPoint(nextPct, e.clientX, e.clientY);
        }
      },
      { passive: false, capture: true }
    );
    pinchHostEl.addEventListener(
      'gestureend',
      (e) => {
        if (touchPinchState) {
          e.preventDefault();
          return;
        }
        if (safariGestureStartZoom === null) return;
        e.preventDefault();
        safariGestureStartZoom = null;
        suppressContinuousPromoteFor(350);
      },
      { passive: false, capture: true }
    );

    // Click-and-drag panning when zoomed beyond 100% (desktop mouse in Pan mode only;
    // touchscreens use native 1-finger panning so JS pointer capture never fights touch pinch).
    stageEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || touchPinchState) {
        endDrag();
        return;
      }
      if (e.target.closest('.doc-char-win')) return;
      if (activeTool !== 'pan') return;
      if (selectedAnnotIdx >= 0 && !e.target.closest('.annot-mark, .doc-char-win')) {
        selectedAnnotIdx = -1;
        renderAnnotations();
      }
      if (zoomPct <= 100 || (e.button !== 0 && e.pointerType === 'mouse')) return;
      if (e.target.closest('.annot-mark')) return;
      dragState = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: stageEl.scrollLeft,
        scrollTop: stageEl.scrollTop,
      };
      stageEl.classList.add('is-dragging');
      stageEl.setPointerCapture(e.pointerId);
    });
    stageEl.addEventListener('pointermove', (e) => {
      if (!dragState || touchPinchState) return;
      stageEl.scrollLeft = dragState.scrollLeft - (e.clientX - dragState.startX);
      stageEl.scrollTop = dragState.scrollTop - (e.clientY - dragState.startY);
    });
    stageEl.addEventListener('pointerup', endDrag);
    stageEl.addEventListener('pointercancel', endDrag);

    // ---- OCR text pane: machine-read page text (Gpura Corpus) beside the scan ----
    // Text and scan are linked both ways: hover or click a line of text to find
    // it on the scan, or point at the scan to find its line of text.

    const ocrScrollBehavior =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth';

    // The pane opens by default for proofread/curated books (Gpura Corpus, Wikisource);
    // raw auto-OCR (Internet Archive) defaults collapsed unless the user toggled OCR open.
    const ocrPaneWanted = () => {
      const saved = safeReadStorage(STORAGE_KEY_OCR_PANE);
      if (saved === '0') return false;
      if (saved === '1') return true;
      return activeOcrProvider ? activeOcrProvider.defaultExpanded !== false : true;
    };

    // Books with scattered coverage (e.g. text for 25 of 67 pages) get thumbnail
    // markers and previous/next "page with text" buttons. Fully covered books do not.
    const ocrIsPartialBook = () =>
      Boolean(
        ocrBook &&
          ocrBook.textCanvases.length > 0 &&
          ocrBook.textCanvases.length < iiifTotal * 0.85
      );

    const ocrThumbHasText = (canvas) => ocrIsPartialBook() && ocrBook.textCanvasSet.has(canvas);

    const syncThumbOcrBadges = () => {
      if (!stripEl) return;
      stripEl.querySelectorAll('.iiif-thumb-btn').forEach((b) => {
        const canvas = Number(b.dataset.pageIdx) + 1;
        const has = ocrThumbHasText(canvas);
        b.classList.toggle('has-ocr', has);
        b.title = has ? `View page ${canvas} (OCR text available)` : `View page ${canvas}`;
      });
    };

    // Nearest pages before and after `canvas` that have text (0 when there is none)
    const ocrNeighbourTextPages = (canvas) => {
      let prev = 0;
      let next = 0;
      const list = ocrBook ? ocrBook.textCanvases : [];
      for (let i = 0; i < list.length; i++) {
        if (list[i] > iiifTotal) break;
        if (list[i] < canvas) {
          prev = list[i];
        } else if (list[i] > canvas) {
          next = list[i];
          break;
        }
      }
      return { prev, next };
    };

    // Text-level availability (works even for bbox-less IA & Wikisource OCR).
    const ocrTextUsable = () =>
      Boolean(ocrPaneOpen && ocrPageData && mode === 'iiif' && displayedIdx + 1 === ocrPageCanvas);

    // Corpus/hOCR line boxes are in scan pixels. They can be drawn only while the scan
    // on screen is the page the pane describes and has the same shape.
    const ocrBoxesUsable = () => {
      if (!ocrTextUsable()) return false;
      if (!ocrPageData.width || !ocrPageData.height) return false;
      const textAspectH = (1000 * ocrPageData.height) / ocrPageData.width;
      return Math.abs(textAspectH - aspectH) / textAspectH < 0.03;
    };

    const placeOcrBox = (boxEl, line) => {
      if (!line || !line.bbox || !ocrBoxesUsable()) {
        boxEl.classList.remove('is-shown');
        return;
      }
      const [x, y, w, h] = line.bbox;
      boxEl.style.left = `${((x / ocrPageData.width) * 100).toFixed(3)}%`;
      boxEl.style.top = `${((y / ocrPageData.height) * 100).toFixed(3)}%`;
      boxEl.style.width = `${((w / ocrPageData.width) * 100).toFixed(3)}%`;
      boxEl.style.height = `${((h / ocrPageData.height) * 100).toFixed(3)}%`;
      if (line.src) boxEl.dataset.ocrSrc = line.src;
      else delete boxEl.dataset.ocrSrc;
      boxEl.classList.add('is-shown');
    };
    const renderOcrSourceHighlight = () => {
      if (ocrSourceLayer) ocrSourceLayer.textContent = '';
      if (ocrLinesEl) {
        ocrLinesEl.querySelectorAll('.ocr-line.is-source-match').forEach((el) => {
          el.classList.remove('is-source-match');
        });
      }
      if (!ocrSourceHighlight || !ocrPageData) return;
      if (ocrLinesEl) {
        ocrLinesEl.querySelectorAll('.ocr-line').forEach((el) => {
          if (el.dataset.ocrSrc === ocrSourceHighlight) el.classList.add('is-source-match');
        });
      }
      if (!ocrSourceLayer || !ocrBoxesUsable()) return;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < ocrPageData.lines.length; i++) {
        const line = ocrPageData.lines[i];
        if (line.src !== ocrSourceHighlight || !line.bbox) continue;
        const box = document.createElement('div');
        box.className = 'doc-ocr-box is-source-match';
        placeOcrBox(box, line);
        frag.appendChild(box);
      }
      ocrSourceLayer.appendChild(frag);
    };
    const setOcrSourceHighlight = (src) => {
      const next = src || '';
      if (next === ocrSourceHighlight) return;
      ocrSourceHighlight = next;
      renderOcrSourceHighlight();
      syncModalOcrSourceButtons(ocrSourceHighlight);
    };
    const onDocClickClearOcrSource = (e) => {
      if (!ocrSourceHighlight) return;
      if (e.target && e.target.closest && e.target.closest('.meta-ocr-src')) return;
      setOcrSourceHighlight('');
    };
    document.addEventListener('click', onDocClickClearOcrSource, true);
    refreshSelectedOcrBox = () => {
      if (ocrSelectedLineId) placeOcrBox(ocrSelectedBox, ocrLineById(ocrSelectedLineId));
      if (ocrSourceHighlight) renderOcrSourceHighlight();
    };

    // Client-space bounding box of an OCR line on the scan as it is shown now (the line's page
    // box turns with the page). `pRect` is surfaceEl.getBoundingClientRect().
    const ocrLineClientBox = (line, pRect) => {
      const [x, y, w, h] = line.bbox;
      const v = ScanGeo.unitRectToView(
        pageRotation,
        x / ocrPageData.width,
        y / ocrPageData.height,
        w / ocrPageData.width,
        h / ocrPageData.height
      );
      return {
        left: pRect.left + v.a0 * pRect.width,
        right: pRect.left + v.a1 * pRect.width,
        top: pRect.top + v.b0 * pRect.height,
        bottom: pRect.top + v.b1 * pRect.height,
      };
    };

    const ocrLineById = (id) => {
      if (!id || !ocrPageData) return null;
      for (let i = 0; i < ocrPageData.lines.length; i++) {
        if (ocrPageData.lines[i].id === id) return ocrPageData.lines[i];
      }
      return null;
    };

    const ocrLineEl = (id) => {
      if (!id) return null;
      const els = ocrLinesEl.querySelectorAll('.ocr-line');
      for (let i = 0; i < els.length; i++) {
        if (els[i].dataset.line === id) return els[i];
      }
      return null;
    };

    const clearOcrLineState = () => {
      ocrHoverLineId = '';
      ocrSelectedLineId = '';
      ocrSourceHighlight = '';
      if (ocrSourceLayer) ocrSourceLayer.textContent = '';
      syncModalOcrSourceButtons('');
      ocrHoverBox.classList.remove('is-shown');
      ocrSelectedBox.classList.remove('is-shown');
      ocrLinesEl
        .querySelectorAll('.ocr-line.is-hover, .ocr-line.is-selected, .ocr-line.is-source-match')
        .forEach((el) => {
          el.classList.remove('is-hover', 'is-selected', 'is-source-match');
        });
    };

    const setOcrAlignPads = (topPx, bottomPx) => {
      const t = Math.max(0, Math.round(topPx || 0));
      const b = Math.max(0, Math.round(bottomPx || 0));
      if (t !== ocrAlignPadTop) {
        ocrAlignPadTop = t;
        ocrBodyEl.style.setProperty('--ocr-pad-top', `${t}px`);
      }
      if (b !== ocrAlignPadBottom) {
        ocrAlignPadBottom = b;
        ocrBodyEl.style.setProperty('--ocr-pad-bottom', `${b}px`);
      }
    };

    const ocrIsSideBySide = () => {
      if (!ocrPaneOpen) return false;
      const sRect = stageEl.getBoundingClientRect();
      const pRect = ocrPaneEl.getBoundingClientRect();
      return pRect.width > 0 && pRect.left >= sRect.right - 20;
    };

    // Scale OCR font size and line pitch so printed OCR lines visually match the
    // rendered scan text across modal widths, divider resizes, and zoom levels.
    syncOcrFontSize = () => {
      const typoPage = ocrPageRawData || ocrPageData;
      if (!ocrPaneOpen || !typoPage || !ocrBoxesUsable()) {
        ocrBodyEl.style.removeProperty('--ocr-font-size');
        ocrBodyEl.style.removeProperty('--ocr-line-height');
        return;
      }
      const pRect = surfaceEl.getBoundingClientRect();
      if (pRect.width < 40 || pRect.height < 40) return;
      const stacked = !ocrIsSideBySide();
      const pageSize = getPageRenderSize();
      const typo = P.estimateOcrTypography(typoPage, pageSize.w, pageSize.h, {
        minFontPx: stacked ? 12 : 11,
        maxFontPx: stacked ? 24 : 34,
      });
      ocrBodyEl.style.setProperty('--ocr-font-size', `${typo.fontSize}px`);
      ocrBodyEl.style.setProperty('--ocr-line-height', String(typo.lineHeight));
    };

    // Scrolls the scan so a selected line aligns horizontally with the clicked OCR
    // line (side-by-side desktop), or brings it cleanly into view (mobile / off-screen).
    const scrollScanToOcrLine = (line, anchorEl) => {
      if (!line.bbox || !ocrBoxesUsable()) return;
      const sRect = stageEl.getBoundingClientRect();
      const pRect = surfaceEl.getBoundingClientRect();
      if (!pRect.width || !pRect.height) return;
      const lineBox = ocrLineClientBox(line, pRect);
      const lineTop = lineBox.top - sRect.top;
      const lineBottom = lineBox.bottom - sRect.top;
      const lineCenterY = (lineTop + lineBottom) / 2;
      const lineLeft = lineBox.left - sRect.left;
      const lineRight = lineBox.right - sRect.left;
      const maxStageScroll = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
      const target = {};

      let hitClamp = false;
      if (ocrIsSideBySide() && anchorEl) {
        const aRect = anchorEl.getBoundingClientRect();
        const anchorOffsetInStage = aRect.top + aRect.height / 2 - sRect.top;
        if (anchorOffsetInStage >= 14 && anchorOffsetInStage <= stageEl.clientHeight - 14) {
          const rawDesiredTop = Math.round(stageEl.scrollTop + lineCenterY - anchorOffsetInStage);
          const desiredTop = Math.max(0, Math.min(maxStageScroll, rawDesiredTop));
          hitClamp = Math.abs(desiredTop - rawDesiredTop) > 2;
          if (Math.abs(desiredTop - stageEl.scrollTop) > 2) target.top = desiredTop;
        } else if (lineTop < 10 || lineBottom > stageEl.clientHeight - 10) {
          target.top = Math.max(0, Math.min(maxStageScroll, stageEl.scrollTop + lineCenterY - stageEl.clientHeight * 0.4));
          hitClamp = true;
        }
      } else if (lineTop < 10 || lineBottom > stageEl.clientHeight - 10) {
        target.top = Math.max(0, Math.min(maxStageScroll, stageEl.scrollTop + lineCenterY - stageEl.clientHeight * 0.4));
      }

      if (lineLeft < 0 || lineRight > stageEl.clientWidth) {
        // Zoomed in and wider than the view: start from the line's left edge
        target.left = Math.max(0, stageEl.scrollLeft + lineLeft - 16);
      }
      if (hitClamp && anchorEl) {
        if (target.top !== undefined) {
          markProgrammaticScroll('scan', target.top, 200);
          stageEl.scrollTop = target.top;
        }
        if (target.left !== undefined) stageEl.scrollLeft = target.left;
        // Scan hit its top/bottom scroll limit; shift OCR alignment pad so the pair stays level.
        alignOcrTextToScanLine(anchorEl, line, true);
        scheduleBridgeRender();
        return;
      }
      if (target.top === undefined && target.left === undefined) return;
      if (target.top !== undefined) markProgrammaticScroll('scan', target.top);
      target.behavior = ocrScrollBehavior;
      stageEl.scrollTo(target);
      scheduleBridgeRender();
    };

    // Aligns the matching OCR line horizontally right next to the clicked line on
    // the scan (using temporary top/bottom alignment padding when needed near the
    // top or bottom margin of a page). Falls back to centering on stacked mobile.
    const alignOcrTextToScanLine = (el, line, instant = false) => {
      syncOcrFontSize();
      const cRect = ocrScrollEl.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const runOcrScroll = (topVal, useSmooth) => {
        markProgrammaticScroll('ocr', topVal, useSmooth && ocrScrollBehavior === 'smooth' ? 1200 : 180);
        if (instant) {
          suppressPopoverHideOnScroll = true;
          ocrScrollEl.scrollTop = topVal;
          requestAnimationFrame(() => {
            suppressPopoverHideOnScroll = false;
          });
        } else if (useSmooth) {
          ocrScrollEl.scrollTo({ top: topVal, behavior: ocrScrollBehavior });
        } else {
          ocrScrollEl.scrollTop = topVal;
        }
        scheduleBridgeRender();
      };
      if (!ocrIsSideBySide() || !line || !line.bbox || !ocrBoxesUsable()) {
        setOcrAlignPads(0, 0);
        if (eRect.top >= cRect.top + 6 && eRect.bottom <= cRect.bottom - 6) return;
        runOcrScroll(
          Math.max(
            0,
            ocrScrollEl.scrollTop + (eRect.top - cRect.top) - ocrScrollEl.clientHeight * 0.35
          ),
          !instant
        );
        return;
      }

      const pRect = surfaceEl.getBoundingClientRect();
      if (!pRect.width || !pRect.height) return;
      const scanLineBox = ocrLineClientBox(line, pRect);
      const scanCenterY = (scanLineBox.top + scanLineBox.bottom) / 2;
      const halfH = Math.min(eRect.height / 2, cRect.height / 3);
      const targetClientY = Math.max(
        cRect.top + halfH + 4,
        Math.min(cRect.bottom - halfH - 4, scanCenterY)
      );

      const elCenterY = eRect.top + eRect.height / 2;
      const naturalCenterY = ocrScrollEl.scrollTop + (elCenterY - cRect.top) - ocrAlignPadTop;
      const naturalScrollH = Math.max(0, ocrScrollEl.scrollHeight - ocrAlignPadTop - ocrAlignPadBottom);
      const naturalMaxScroll = Math.max(0, naturalScrollH - ocrScrollEl.clientHeight);
      const desiredScroll = naturalCenterY - (targetClientY - cRect.top);
      const maxPad = Math.max(0, Math.round(cRect.height));

      let nextPadTop = 0;
      let nextPadBottom = 0;
      let nextScrollTop = 0;
      if (desiredScroll < 0) {
        nextPadTop = Math.min(maxPad, Math.round(-desiredScroll));
        nextScrollTop = 0;
      } else if (desiredScroll > naturalMaxScroll) {
        nextPadBottom = Math.min(maxPad, Math.round(desiredScroll - naturalMaxScroll));
        nextScrollTop = Math.round(desiredScroll);
      } else {
        nextScrollTop = Math.round(desiredScroll);
      }

      const padsChanged = nextPadTop !== ocrAlignPadTop || nextPadBottom !== ocrAlignPadBottom;
      setOcrAlignPads(nextPadTop, nextPadBottom);
      runOcrScroll(nextScrollTop, !padsChanged && !instant);
    };

    // Aligns BOTH panes for an automated search-hit jump (Find < >, filtered
    // thumbnail click, or TOC/inside-search link): first brings the scan box into
    // view when zoomed, then scrolls/pads the OCR pane so the matching OCR line
    // sits horizontally level right across from the scan box (works on unzoomed
    // 100% Fit pages and multi-column index pages where reading order wraps).
    const alignSearchMatchPair = (line, el) => {
      if (!line) return;
      suppressScrollSyncFor(280);
      if (line.bbox && ocrBoxesUsable()) {
        const sRect = stageEl.getBoundingClientRect();
        const pRect = surfaceEl.getBoundingClientRect();
        if (pRect.width > 0 && pRect.height > 0) {
          const lineBox = ocrLineClientBox(line, pRect);
          const lineTop = lineBox.top - sRect.top;
          const lineBottom = lineBox.bottom - sRect.top;
          const lineCenterY = (lineTop + lineBottom) / 2;
          const lineLeft = lineBox.left - sRect.left;
          const lineRight = lineBox.right - sRect.left;
          const maxStageScroll = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
          const marginY = Math.min(48, stageEl.clientHeight * 0.14);
          if (maxStageScroll > 2 && (lineTop < marginY || lineBottom > stageEl.clientHeight - marginY)) {
            const nextTop = Math.max(
              0,
              Math.min(maxStageScroll, Math.round(stageEl.scrollTop + lineCenterY - stageEl.clientHeight * 0.36))
            );
            markProgrammaticScroll('scan', nextTop, 200);
            stageEl.scrollTop = nextTop;
          }
          if (lineLeft < 0 || lineRight > stageEl.clientWidth) {
            stageEl.scrollLeft = Math.max(0, Math.round(stageEl.scrollLeft + lineLeft - 16));
          }
        }
      }
      if (el) {
        alignOcrTextToScanLine(el, line, true);
      }
      scheduleBridgeRender();
    };

    const setOcrHover = (id) => {
      const nextId = id || '';
      if (nextId === ocrHoverLineId) return;
      const prevEl = ocrLineEl(ocrHoverLineId);
      if (prevEl) prevEl.classList.remove('is-hover');
      ocrHoverLineId = nextId;
      const el = ocrLineEl(nextId);
      if (el) el.classList.add('is-hover');
      placeOcrBox(ocrHoverBox, ocrLineById(nextId));
    };

    // Selecting a line marks it in both places and aligns its counterpart right
    // next to it. Selecting the selected line again clears the mark.
    const selectOcrLine = (id, from) => {
      const prevEl = ocrLineEl(ocrSelectedLineId);
      if (prevEl) prevEl.classList.remove('is-selected');
      ocrSelectedLineId = id && id !== ocrSelectedLineId ? id : '';
      const line = ocrLineById(ocrSelectedLineId);
      const el = ocrLineEl(ocrSelectedLineId);
      if (el) el.classList.add('is-selected');
      placeOcrBox(ocrSelectedBox, line);
      if (line) {
        if (from === 'search') alignSearchMatchPair(line, el);
        else if (from === 'text') scrollScanToOcrLine(line, el);
        else if (el) alignOcrTextToScanLine(el, line);
      }
      syncBrowserPermalinkIfAnnotated();
    };

    const ocrLineAtClientPoint = (clientX, clientY) => {
      if (!ocrBoxesUsable()) return null;
      const r = surfaceEl.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const pt = rectPointToScanNorm(clientX, clientY, r);
      return P.findOcrLineAt(ocrPageData, (pt.nx / 1000) * ocrPageData.width, (pt.ny / 1000) * ocrPageData.height);
    };

    const syncOcrSourceControl = () => {
      if (!ocrSrcWrapEl || !ocrSrcBtn) return;
      const showSrc = Boolean(MarkdownOcr && mode === 'iiif' && ocrPaneOpen);
      ocrSrcWrapEl.classList.toggle('is-hidden', !showSrc);
      if (!showSrc) {
        setOcrSrcMenuOpen(false);
        return;
      }
      const isCustomActive = Boolean(customMdProvider && activeOcrProvider === customMdProvider);
      ocrSrcBtn.classList.toggle('is-active', isCustomActive);
      if (ocrSrcBtnLabelEl) {
        ocrSrcBtnLabelEl.textContent = isCustomActive
          ? '.md'
          : customMdProvider
            ? 'Built-in'
            : 'Load .md';
      }
      ocrSrcBtn.title = isCustomActive
        ? `Alternate OCR active (${customMdProvider.sourceLabel}): switch source, offset, or load another .md`
        : customMdProvider
          ? 'Switch between built-in OCR and loaded .md file'
          : 'Load alternate OCR from a local .md file or URL';
      if (ocrSrcPopEl && !ocrSrcPopEl.classList.contains('is-hidden')) {
        renderOcrSrcPopover();
      }
    };

    const syncOcrToggle = () => {
      const canUseOcrPane = mode === 'iiif' && (Boolean(ocrCorpusItem) || Boolean(MarkdownOcr));
      const hasActiveOcr = Boolean(ocrCorpusItem) && mode === 'iiif' && !msAutoOcrSuppressed;
      const pageInfo = ocrBook ? ocrBook.pagesByCanvas.get(activeIdx + 1) : null;
      const pageHasText = hasActiveOcr && (!ocrBook || Boolean(pageInfo && pageInfo.lines > 0));
      // Kept in the layout (invisible) when unavailable (e.g. PDF mode), so the toolbar never shifts
      ocrToggleBtn.classList.toggle('is-unavailable', !canUseOcrPane);
      const ocrGroupEl = container.querySelector('.doc-bar-ocr-group');
      if (ocrGroupEl) ocrGroupEl.classList.toggle('is-unavailable', !canUseOcrPane);
      const toolsSepEl = container.querySelector('.doc-tools-sep');
      if (toolsSepEl) toolsSepEl.classList.toggle('is-unavailable', !canUseOcrPane);
      ocrToggleBtn.setAttribute('aria-hidden', String(!canUseOcrPane));
      ocrToggleBtn.tabIndex = canUseOcrPane ? 0 : -1;
      ocrToggleBtn.classList.toggle('is-active', canUseOcrPane && ocrPaneOpen);
      ocrToggleBtn.setAttribute('aria-pressed', String(canUseOcrPane && ocrPaneOpen));
      ocrToggleBtn.classList.toggle('is-dim', canUseOcrPane && !ocrPaneOpen && !pageHasText);
      ocrToggleBtn.title = ocrPaneOpen
        ? 'Hide OCR text'
        : hasActiveOcr
          ? pageHasText
            ? 'OCR text: view text beside scan'
            : 'OCR text: no text on this page'
          : 'OCR text: load a local .md file or URL';
      if (ocrCopyBtn) ocrCopyBtn.classList.toggle('is-hidden', !(hasActiveOcr && ocrPaneOpen));
      syncOcrSourceControl();
      syncOcrScriptControl();
      syncOcrFontControl();
      if (ocrFindToggleBtn) ocrFindToggleBtn.classList.toggle('is-hidden', !hasActiveOcr);
      if (!hasActiveOcr && ocrSearchOpen) setOcrSearchOpen(false);
      if (ocrSearchWrapEl) ocrSearchWrapEl.classList.toggle('is-hidden', !(hasActiveOcr && ocrSearchOpen));
      if (rawMsOcrBtn) {
        rawMsOcrBtn.classList.toggle(
          'is-hidden',
          !(Boolean(builtinOcrProvider) && mode === 'iiif' && msAutoOcrSuppressed && activeOcrProvider !== customMdProvider)
        );
      }
      syncMoreWrapVisibility();
    };

    const syncOcrNav = () => {
      ocrPaneEl.classList.toggle('is-partial', ocrIsPartialBook());
    };

    // ---- Unicode Character & Short-Name Inspector for short OCR text selections ----
    const OCR_CHAR_POP_MAX = 32;
    let charPopTimer = null;
    let lastCharCopyText = '';
    let lastCharRawText = '';
    let popDragCancel = null;

    hideCharPopover = () => {
      clearTimeout(charPopTimer);
      charPopTimer = null;
      const hadSel = Boolean(activeOcrCharSel);
      activeOcrCharSel = null;
      if (ocrCharPopoverEl) ocrCharPopoverEl.classList.add('is-hidden');
      if (hadSel && viewerMounted && !destroyed) syncLiveViewerUrl({ push: false });
    };

    const extractOcrSelectionRange = (range) => {
      if (!range || !ocrPageData) return null;
      const findLineEl = (node) => {
        const el = node && node.nodeType === 1 ? node : node && node.parentElement;
        return el && el.closest ? el.closest('.ocr-line') : null;
      };
      const startLineEl = findLineEl(range.startContainer);
      const endLineEl = findLineEl(range.endContainer);
      if (!startLineEl || startLineEl !== endLineEl) return null;
      const lineId = startLineEl.dataset.line || '';
      const refPage = ocrPageRawData || ocrPageData;
      let lineIdx = -1;
      for (let i = 0; i < refPage.lines.length; i++) {
        if (refPage.lines[i].id === lineId) {
          lineIdx = i;
          break;
        }
      }
      if (lineIdx < 0) return null;
      try {
        const preStart = document.createRange();
        preStart.selectNodeContents(startLineEl);
        preStart.setEnd(range.startContainer, range.startOffset);
        let startOff = preStart.toString().length;

        const preEnd = document.createRange();
        preEnd.selectNodeContents(startLineEl);
        preEnd.setEnd(range.endContainer, range.endOffset);
        let endOff = preEnd.toString().length;

        const selectedFull = range.toString();
        const leadWs = (selectedFull.match(/^[ \t\r\n]+/) || [''])[0].length;
        const trailWs = (selectedFull.match(/[ \t\r\n]+$/) || [''])[0].length;
        startOff += leadWs;
        endOff -= trailWs;
        if (startOff >= 0 && endOff > startOff && startOff <= 255 && endOff - startOff <= 64) {
          return { lineIdx, start: startOff, end: endOff };
        }
      } catch (_) {}
      return null;
    };

    const resolveOcrLineByIdx = (idx) => {
      if (!(idx >= 0) || !ocrPageData) return null;
      const ref = ocrPageRawData || ocrPageData;
      const rawLn = ref && ref.lines[idx] ? ref.lines[idx] : null;
      if (rawLn) {
        const matched = ocrLineById(rawLn.id);
        if (matched) return matched;
      }
      return ocrPageData.lines[idx] || null;
    };

    const buildOcrTextRange = (lineEl, startOff, endOff) => {
      if (!lineEl || !(endOff > startOff)) return null;
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let pos = 0;
      let startNode = null;
      let startNodeOff = 0;
      let endNode = null;
      let endNodeOff = 0;
      let node;
      while ((node = walker.nextNode())) {
        const len = (node.nodeValue || '').length;
        if (!startNode && startOff >= pos && startOff <= pos + len) {
          if (startOff < pos + len || len === 0) {
            startNode = node;
            startNodeOff = startOff - pos;
          }
        }
        if (endOff >= pos && endOff <= pos + len) {
          endNode = node;
          endNodeOff = endOff - pos;
          break;
        }
        pos += len;
      }
      if (!startNode || !endNode) return null;
      try {
        const range = document.createRange();
        range.setStart(startNode, startNodeOff);
        range.setEnd(endNode, endNodeOff);
        return range;
      } catch (_) {
        return null;
      }
    };

    getOcrRangeClientBox = (spec) => {
      if (!spec) return null;
      const line = resolveOcrLineByIdx(spec.lineIdx);
      const lineEl = line ? ocrLineEl(line.id) : null;
      const range = buildOcrTextRange(lineEl, spec.start, spec.end);
      if (!range) return null;
      const rawRects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
      const rects = rawRects.length ? rawRects : [range.getBoundingClientRect()];
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (!(r.width > 0.5 && r.height > 0.5)) continue;
        if (r.left < left) left = r.left;
        if (r.top < top) top = r.top;
        if (r.right > right) right = r.right;
        if (r.bottom > bottom) bottom = r.bottom;
      }
      return right > left && bottom > top ? { left, top, right, bottom } : null;
    };

    const selectTextRangeInLine = (lineEl, startOff, endOff) => {
      if (!window.getSelection) return false;
      const range = buildOcrTextRange(lineEl, startOff, endOff);
      if (!range) return false;
      try {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      } catch (_) {
        return false;
      }
    };

    const positionCharPopover = (range) => {
      if (!ocrCharPopoverEl || !range || !ocrScrollEl) return;
      const selRect = range.getBoundingClientRect();
      if (!selRect || (selRect.width === 0 && selRect.height === 0)) {
        hideCharPopover();
        return;
      }
      const paneRect = ocrScrollEl.getBoundingClientRect();
      if (selRect.bottom < paneRect.top - 4 || selRect.top > paneRect.bottom + 4) {
        ocrCharPopoverEl.classList.add('is-hidden');
        return;
      }
      ocrCharPopoverEl.style.left = '-9999px';
      ocrCharPopoverEl.style.top = '-9999px';
      ocrCharPopoverEl.classList.remove('is-hidden');
      const popRect = ocrCharPopoverEl.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const minTop = Math.max(12, paneRect.top + 4);
      let left = selRect.left + selRect.width / 2 - popRect.width / 2;
      left = Math.max(12, Math.min(vw - popRect.width - 12, left));
      let top = selRect.top - popRect.height - 8;
      if (top < minTop && selRect.bottom + 8 + popRect.height <= vh - 12) {
        top = selRect.bottom + 8;
      }
      top = Math.max(12, Math.min(vh - popRect.height - 12, top));
      ocrCharPopoverEl.style.left = `${Math.round(left)}px`;
      ocrCharPopoverEl.style.top = `${Math.round(top)}px`;
    };

    const repositionCharPopoverIfOpen = () => {
      if (!ocrCharPopoverEl || ocrCharPopoverEl.classList.contains('is-hidden')) return;
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      if (!ocrLinesEl || !ocrLinesEl.contains(sel.anchorNode)) return;
      positionCharPopover(sel.getRangeAt(0));
    };

    const inspectOcrSelection = () => {
      if (destroyed || !ocrPaneOpen || activeTool !== 'pan' || !ocrCharPopoverEl || !ocrLinesEl) {
        hideCharPopover();
        return;
      }
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideCharPopover();
        return;
      }
      if (!ocrLinesEl.contains(sel.anchorNode) || !ocrLinesEl.contains(sel.focusNode)) {
        hideCharPopover();
        return;
      }
      const raw = sel.toString().replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
      const cps = Array.from(raw);
      // Plain printable ASCII needs no Unicode codepoint breakdown; keep the
      // inspector for Indic scripts, diacritics, and non-ASCII/control chars.
      if (
        cps.length === 0 ||
        cps.length > OCR_CHAR_POP_MAX ||
        /^[\x09\x0A\x0D\x20-\x7E]+$/.test(raw)
      ) {
        hideCharPopover();
        return;
      }
      const items = P.describeUnicodeChars(raw);
      if (!items.length) {
        hideCharPopover();
        return;
      }
      const range = sel.getRangeAt(0);
      activeOcrCharSel = extractOcrSelectionRange(range);
      lastCharRawText = raw;
      lastCharCopyText = items
        .map((c) => `${c.display || c.badge} [U+${c.hex}] ${c.name}`)
        .join('\n');

      const rowsHtml = items
        .map((c) => {
          const glyphCell = c.isFormat
            ? `<span class="ocr-char-badge">${escapeHtml(c.badge)}</span>`
            : `<span class="ocr-char-glyph${c.isCombining ? ' is-combining' : ''}">${escapeHtml(c.display)}</span>`;
          return `
            <div class="ocr-char-row${c.isFormat ? ' is-format' : ''}">
              ${glyphCell}
              <span class="ocr-char-hex">U+${c.hex}</span>
              <span class="ocr-char-name">${escapeHtml(c.name)}</span>
            </div>
          `;
        })
        .join('');

      ocrCharPopoverEl.innerHTML = `
        <div class="ocr-char-pop-head" title="Drag to pin as a U+ Chars annotation">
          <div class="ocr-char-pop-title">
            <span class="ocr-char-pop-grip" aria-hidden="true">⋮⋮</span>
            <span class="ocr-char-pop-sample">${formatScriptHtml(raw)}</span>
            <span class="ocr-char-pop-count">${(() => {
              const sc = P.summarizeUnicodeScripts ? P.summarizeUnicodeScripts(items) : '';
              const cnt = `${items.length} ${items.length === 1 ? 'char' : 'chars'}`;
              return sc
                ? `<span class="doc-char-script">${escapeHtml(sc)}</span><span aria-hidden="true"> · </span>${escapeHtml(cnt)}`
                : escapeHtml(cnt);
            })()}</span>
          </div>
          <div class="ocr-char-pop-actions">
            <button type="button" class="doc-tool-btn ocr-char-pop-btn" data-char-action="pin" title="Pin as persistent U+ Chars annotation">Pin</button>
            <button type="button" class="doc-tool-btn ocr-char-pop-btn" data-char-action="copy" title="Copy character list">Copy</button>
            <button type="button" class="doc-tool-btn ocr-char-pop-btn ocr-char-pop-close" data-char-action="close" aria-label="Close character list">×</button>
          </div>
        </div>
        <div class="ocr-char-list">${rowsHtml}</div>
      `;

      positionCharPopover(range);
      syncBrowserPermalinkIfAnnotated();
    };

    const onSelectionChange = () => {
      if (destroyed || !ocrPaneOpen || activeTool !== 'pan') return;
      clearTimeout(charPopTimer);
      charPopTimer = setTimeout(inspectOcrSelection, 70);
    };
    // Bidirectional synchronized scrolling between Scan and OCR panes.
    // When a line is selected, scrolling either side keeps the selected scan and
    // OCR lines horizontally locked together; otherwise both scroll proportionally.
    syncPaneScroll = (source) => {
      if (
        destroyed ||
        viewportRestoreInFlight ||
        pendingViewport ||
        pendingOcrRestore ||
        Date.now() < suppressScrollSyncUntil ||
        !ocrTextUsable() ||
        !ocrIsSideBySide()
      ) {
        return;
      }
      const srcEl = source === 'scan' ? stageEl : ocrScrollEl;
      if (programmaticScroll && programmaticScroll.target === source) {
        if (Date.now() < programmaticScroll.expiresAt) {
          if (Math.abs(srcEl.scrollTop - programmaticScroll.destTop) <= 2) {
            programmaticScroll = null;
          }
          return;
        }
        programmaticScroll = null;
      }
      const ign = ignoreNextScroll[source];
      if (ign) {
        ignoreNextScroll[source] = null;
        if (Date.now() < ign.expiresAt && Math.abs(srcEl.scrollTop - ign.top) <= 2) {
          return;
        }
      }

      const selLine = ocrSelectedLineId ? ocrLineById(ocrSelectedLineId) : null;
      const selEl = selLine ? ocrLineEl(ocrSelectedLineId) : null;

      if (source === 'scan') {
        if (selLine && selLine.bbox && selEl) {
          const pRect = surfaceEl.getBoundingClientRect();
          const cRect = ocrScrollEl.getBoundingClientRect();
          const eRect = selEl.getBoundingClientRect();
          if (!pRect.width || !pRect.height || !cRect.height) return;
          const selLineBox = ocrLineClientBox(selLine, pRect);
          const scanClientY = (selLineBox.top + selLineBox.bottom) / 2;
          const ocrClientY = eRect.top + eRect.height / 2;
          const naturalCenterY = ocrScrollEl.scrollTop + (ocrClientY - cRect.top) - ocrAlignPadTop;
          const naturalScrollH = Math.max(
            0,
            ocrScrollEl.scrollHeight - ocrAlignPadTop - ocrAlignPadBottom
          );
          const naturalMaxScroll = Math.max(0, naturalScrollH - ocrScrollEl.clientHeight);
          const desiredNaturalScroll = naturalCenterY - (scanClientY - cRect.top);
          const lineVisible = scanClientY >= cRect.top - 24 && scanClientY <= cRect.bottom + 24;
          const maxPad = Math.max(0, Math.round(cRect.height));

          let nextPadTop = ocrAlignPadTop;
          let nextPadBottom = ocrAlignPadBottom;
          let nextScrollTop = Math.round(desiredNaturalScroll + ocrAlignPadTop);

          if (desiredNaturalScroll < -ocrAlignPadTop) {
            if (lineVisible) {
              nextPadTop = Math.min(maxPad, Math.round(-desiredNaturalScroll));
              nextScrollTop = 0;
            } else {
              nextScrollTop = 0;
            }
          } else if (desiredNaturalScroll > naturalMaxScroll + ocrAlignPadBottom) {
            if (lineVisible) {
              nextPadBottom = Math.min(
                maxPad,
                Math.round(desiredNaturalScroll - naturalMaxScroll)
              );
              nextScrollTop = Math.round(desiredNaturalScroll + nextPadTop);
            } else {
              nextScrollTop = Math.max(0, ocrScrollEl.scrollHeight - ocrScrollEl.clientHeight);
            }
          }

          const padsChanged = nextPadTop !== ocrAlignPadTop || nextPadBottom !== ocrAlignPadBottom;
          const curMax = Math.max(
            0,
            naturalScrollH + nextPadTop + nextPadBottom - ocrScrollEl.clientHeight
          );
          nextScrollTop = Math.max(0, Math.min(curMax, nextScrollTop));
          if (padsChanged || Math.abs(ocrScrollEl.scrollTop - nextScrollTop) >= 2) {
            if (programmaticScroll && programmaticScroll.target === 'ocr') programmaticScroll = null;
            if (padsChanged) setOcrAlignPads(nextPadTop, nextPadBottom);
            ocrScrollEl.scrollTo({ top: nextScrollTop, behavior: 'auto' });
            markIgnoredScroll('ocr', ocrScrollEl.scrollTop);
            scheduleBridgeRender();
          }
          return;
        }

        const bounds = getActivePageScrollBounds();
        const srcMax = Math.max(0, bounds.bottom - bounds.top);
        const dstMax = ocrScrollEl.scrollHeight - ocrScrollEl.clientHeight;
        if (srcMax > 0 && dstMax > 0) {
          const relScroll = Math.max(0, Math.min(srcMax, stageEl.scrollTop - bounds.top));
          const nextTop = Math.max(
            0,
            Math.min(dstMax, Math.round((relScroll / srcMax) * dstMax))
          );
          if (Math.abs(ocrScrollEl.scrollTop - nextTop) >= 2) {
            if (programmaticScroll && programmaticScroll.target === 'ocr') programmaticScroll = null;
            ocrScrollEl.scrollTo({ top: nextTop, behavior: 'auto' });
            markIgnoredScroll('ocr', ocrScrollEl.scrollTop);
            scheduleBridgeRender();
          }
        }
        return;
      }

      if (selLine && selLine.bbox && selEl) {
        const pRect = surfaceEl.getBoundingClientRect();
        const eRect = selEl.getBoundingClientRect();
        if (!pRect.width || !pRect.height) return;
        const selLineBox = ocrLineClientBox(selLine, pRect);
        const scanClientY = (selLineBox.top + selLineBox.bottom) / 2;
        const ocrClientY = eRect.top + eRect.height / 2;
        const maxStageScroll = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
        const nextStageTop = Math.max(
          0,
          Math.min(maxStageScroll, Math.round(stageEl.scrollTop + (scanClientY - ocrClientY)))
        );
        if (Math.abs(stageEl.scrollTop - nextStageTop) >= 2) {
          if (programmaticScroll && programmaticScroll.target === 'scan') programmaticScroll = null;
          stageEl.scrollTo({ top: nextStageTop, behavior: 'auto' });
          markIgnoredScroll('scan', stageEl.scrollTop);
          scheduleBridgeRender();
        }
        return;
      }

      const srcMax = ocrScrollEl.scrollHeight - ocrScrollEl.clientHeight;
      const bounds = getActivePageScrollBounds();
      const dstMax = Math.max(0, bounds.bottom - bounds.top);
      if (srcMax > 0 && dstMax > 0) {
        const nextTop = Math.max(
          bounds.top,
          Math.min(bounds.bottom, Math.round(bounds.top + (ocrScrollEl.scrollTop / srcMax) * dstMax))
        );
        if (Math.abs(stageEl.scrollTop - nextTop) >= 2) {
          if (programmaticScroll && programmaticScroll.target === 'scan') programmaticScroll = null;
          stageEl.scrollTo({ top: nextTop, behavior: 'auto' });
          markIgnoredScroll('scan', stageEl.scrollTop);
          scheduleBridgeRender();
        }
      }
    };

    const handoffScrollSyncTo = (pane) => {
      if (programmaticScroll && programmaticScroll.target === pane) {
        programmaticScroll = null;
      }
      ignoreNextScroll[pane] = null;
    };
    const clearProgrammaticIfTarget = (pane) => {
      if (programmaticScroll && programmaticScroll.target === pane) {
        programmaticScroll = null;
      }
    };
    stageEl.addEventListener('scrollend', () => clearProgrammaticIfTarget('scan'), { passive: true });
    ocrScrollEl.addEventListener('scrollend', () => clearProgrammaticIfTarget('ocr'), { passive: true });
    stageEl.addEventListener('pointerdown', () => handoffScrollSyncTo('scan'), { passive: true });
    stageEl.addEventListener('touchstart', () => handoffScrollSyncTo('scan'), { passive: true });
    ocrScrollEl.addEventListener('wheel', () => handoffScrollSyncTo('ocr'), { passive: true });
    ocrScrollEl.addEventListener('pointerdown', () => handoffScrollSyncTo('ocr'), { passive: true });
    ocrScrollEl.addEventListener('touchstart', () => handoffScrollSyncTo('ocr'), { passive: true });

    const onOcrScroll = () => {
      syncPaneScroll('ocr');
      scheduleBridgeRender();
      if (!suppressPopoverHideOnScroll) hideCharPopover();
    };
    const onModalScroll = () => {
      if (!destroyed) repositionCharPopoverIfOpen();
    };
    document.addEventListener('selectionchange', onSelectionChange);
    if (modalScrollEl) modalScrollEl.addEventListener('scroll', onModalScroll, { passive: true });
    ocrScrollEl.addEventListener('mouseup', () => {
      if (activeTool === 'pan') setTimeout(inspectOcrSelection, 0);
    });
    ocrScrollEl.addEventListener('keyup', () => {
      if (activeTool === 'pan') setTimeout(inspectOcrSelection, 0);
    });
    ocrScrollEl.addEventListener('scroll', onOcrScroll, { passive: true });

    // Restores selected OCR/scan line (with horizontal alignment) and short OCR text selection + Unicode popup from a permalink
    maybeApplyPendingDeepOcrState = () => {
      if (destroyed || viewportRestoreInFlight || pendingViewport) return;
      if (pendingDeepOcrLineIdx < 0 && !pendingDeepOcrSel) return;
      const targetPage = (activeDeepLink && activeDeepLink.page) || 1;
      if (
        !ocrPaneOpen ||
        mode !== 'iiif' ||
        !ocrPageData ||
        ocrPageCanvas !== targetPage ||
        displayedIdx + 1 !== targetPage ||
        !ocrTextUsable() ||
        (ocrPageData.width > 0 && ocrPageData.height > 0 && zoomImg && (!zoomImg.complete || !(zoomImg.naturalHeight > 0)))
      ) {
        return;
      }
      const lineIdx = pendingDeepOcrLineIdx;
      const selSpec = pendingDeepOcrSel;
      pendingDeepOcrLineIdx = -1;
      pendingDeepOcrSel = null;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (destroyed || !ocrPaneOpen || !ocrPageData || ocrPageCanvas !== targetPage) return;
          if (!isViewerFullscreen() && viewerSection) {
            const vRect = viewerSection.getBoundingClientRect();
            if (vRect.top > 120 || vRect.top < -80) {
              viewerSection.scrollIntoView({ block: 'start' });
            }
          }
          syncOcrFontSize();
          const deepLine = resolveOcrLineByIdx(lineIdx);
          const deepSelLine = selSpec ? resolveOcrLineByIdx(selSpec.lineIdx) : null;
          const alignLine = deepLine || deepSelLine;
          if (deepLine) {
            const el = ocrLineEl(deepLine.id);
            ocrSelectedLineId = deepLine.id;
            if (el) el.classList.add('is-selected');
            placeOcrBox(ocrSelectedBox, deepLine);
            alignSearchMatchPair(deepLine, el);
          } else if (alignLine) {
            const el = ocrLineEl(alignLine.id);
            alignSearchMatchPair(alignLine, el);
          }
          renderAnnotations();
          if (
            document.fonts &&
            document.fonts.ready &&
            annotations.some((a) => a.page === targetPage && (a.ocrRange || a.ocrRange2))
          ) {
            document.fonts.ready.then(() => {
              if (!destroyed && ocrPaneOpen && ocrPageCanvas === targetPage) renderAnnotations();
            });
          }

          if (selSpec && deepSelLine) {
            const selEl = ocrLineEl(deepSelLine.id);
            requestAnimationFrame(() => {
              if (destroyed || !ocrPaneOpen || ocrPageCanvas !== targetPage) return;
              if (selEl && selectTextRangeInLine(selEl, selSpec.start, selSpec.end)) {
                inspectOcrSelection();
              }
              renderAnnotations();
            });
          }
        });
      });
    };
    if (ocrCharPopoverEl) {
      ocrCharPopoverEl.addEventListener('mousedown', (e) => {
        // Keep the user's OCR text selection intact when clicking Copy or starting a drag
        e.preventDefault();
      });
      ocrCharPopoverEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target.closest && e.target.closest('button, [data-char-action]')) return;
        if (!lastCharRawText) return;
        e.preventDefault();
        e.stopPropagation();
        if (popDragCancel) popDragCancel();
        const popRect = ocrCharPopoverEl.getBoundingClientRect();
        const drag = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: popRect.left,
          origTop: popRect.top,
          rawText: lastCharRawText,
          promotedIdx: -1,
        };
        const clampToStage = (tx, ty) => {
          const boundsEl = stageRowEl || surfaceEl;
          const b = boundsEl ? boundsEl.getBoundingClientRect() : null;
          if (!b) return { tx, ty };
          const cardW = Math.min(280, Math.max(180, b.width - 16));
          const cardH = Math.min(200, Math.max(100, b.height - 16));
          return {
            tx: Math.max(b.left + 8, Math.min(b.right - cardW - 8, tx)),
            ty: Math.max(b.top + 8, Math.min(b.bottom - cardH - 8, ty)),
          };
        };
        const onMove = (me) => {
          if (me.pointerId !== drag.pointerId) return;
          const dx = me.clientX - drag.startX;
          const dy = me.clientY - drag.startY;
          if (drag.promotedIdx < 0) {
            if (Math.hypot(dx, dy) < 4) return;
            const { tx, ty } = clampToStage(drag.origLeft + dx, drag.origTop + dy);
            const pt = resolvePanePoint(tx, ty, 'ocr');
            const newMark = {
              page: currentPageNum(),
              type: 't',
              x1: pt.nx,
              y1: pt.ny,
              color: activeColor,
              text: drag.rawText,
              chars: true,
            };
            if (pt.target === 'ocr') newMark.target = 'ocr';
            annotations.push(newMark);
            drag.promotedIdx = annotations.length - 1;
            selectedAnnotIdx = drag.promotedIdx;
            if (!annotDrawerOpen) setAnnotDrawerOpen(true);
            hideCharPopover();
            try {
              const sel = window.getSelection ? window.getSelection() : null;
              if (sel && sel.removeAllRanges) sel.removeAllRanges();
            } catch (_) {}
            renderAnnotations();
            return;
          }
          const mark = annotations[drag.promotedIdx];
          if (!mark) return;
          me.preventDefault();
          const { tx, ty } = clampToStage(drag.origLeft + dx, drag.origTop + dy);
          const pt = resolvePanePoint(tx, ty, 'ocr');
          mark.x1 = pt.nx;
          mark.y1 = pt.ny;
          delete mark.target2;
          if (pt.target === 'ocr') mark.target = 'ocr';
          else delete mark.target;
          renderAnnotations();
        };
        const finish = (ue) => {
          if (ue && ue.pointerId !== drag.pointerId) return;
          if (popDragCancel) popDragCancel();
          if (drag.promotedIdx >= 0) {
            recordAnnotHistory();
            syncBrowserPermalinkIfAnnotated();
            showViewerToast('Pinned as U+ Chars annotation');
          }
        };
        popDragCancel = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', finish);
          window.removeEventListener('pointercancel', finish);
          popDragCancel = null;
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', finish);
        window.addEventListener('pointercancel', finish);
      });
      ocrCharPopoverEl.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-char-action]');
        if (!btn) return;
        if (btn.dataset.charAction === 'pin' && lastCharRawText) {
          const popRect = ocrCharPopoverEl.getBoundingClientRect();
          const rowRect = stageRowEl ? stageRowEl.getBoundingClientRect() : null;
          let pt;
          if (rowRect) {
            const sel = window.getSelection ? window.getSelection() : null;
            let anchorLine = null;
            if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
              const sr = sel.getRangeAt(0).getBoundingClientRect();
              if (sr && sr.height > 1) {
                anchorLine = {
                  top: Math.max(0, sr.top - rowRect.top),
                  bottom: Math.min(rowRect.height, sr.bottom - rowRect.top),
                };
              }
            }
            const placed = computeSafeCardPlacement({
              desiredLeft: popRect.left - rowRect.left,
              desiredTop: anchorLine ? anchorLine.bottom + 6 : popRect.top - rowRect.top,
              cardW: Math.max(240, Math.min(300, Math.round(popRect.width || 268))),
              cardH: Math.max(110, Math.min(260, Math.round(popRect.height || 180))),
              minH: 96,
              anchorLine,
            });
            pt = resolvePanePoint(rowRect.left + placed.left, rowRect.top + placed.top, 'ocr');
          } else {
            pt = resolvePanePoint(popRect.left, popRect.top, 'ocr');
          }
          const newMark = {
            page: currentPageNum(),
            type: 't',
            x1: pt.nx,
            y1: pt.ny,
            color: activeColor,
            text: lastCharRawText,
            chars: true,
          };
          if (pt.target === 'ocr') newMark.target = 'ocr';
          annotations.push(newMark);
          selectedAnnotIdx = annotations.length - 1;
          if (!annotDrawerOpen) setAnnotDrawerOpen(true);
          hideCharPopover();
          try {
            const sel = window.getSelection ? window.getSelection() : null;
            if (sel && sel.removeAllRanges) sel.removeAllRanges();
          } catch (_) {}
          recordAnnotHistory();
          renderAnnotations();
          syncBrowserPermalinkIfAnnotated();
          showViewerToast('Pinned as U+ Chars annotation');
        } else if (btn.dataset.charAction === 'copy' && lastCharCopyText) {
          await copyTextToClipboard(lastCharCopyText);
          showViewerToast('Character list copied');
        } else if (btn.dataset.charAction === 'close') {
          hideCharPopover();
        }
      });
    }

    // Resizable split between the scan stage and the OCR text pane
    const OCR_SPLIT_DEFAULT = 46;
    const readSavedOcrSplit = () => {
      const raw = Number(safeReadStorage(STORAGE_KEY_OCR_SPLIT));
      return Number.isFinite(raw) && raw >= 20 && raw <= 75 ? raw : OCR_SPLIT_DEFAULT;
    };
    let ocrSplitPct = readSavedOcrSplit();

    const applyOcrSplitPct = (pct, persist) => {
      const rowW = stageRowEl ? stageRowEl.getBoundingClientRect().width : 0;
      let minPct = 20;
      let maxPct = 75;
      if (rowW > 300) {
        minPct = Math.max(20, Math.min(45, (210 / rowW) * 100));
        maxPct = Math.min(75, Math.max(55, ((rowW - 230) / rowW) * 100));
      }
      ocrSplitPct = Math.max(minPct, Math.min(maxPct, Number(pct) || OCR_SPLIT_DEFAULT));
      ocrPaneEl.style.flexBasis = `${ocrSplitPct.toFixed(2)}%`;
      if (ocrResizerEl) ocrResizerEl.setAttribute('aria-valuenow', String(Math.round(ocrSplitPct)));
      if (persist) safeWriteStorage(STORAGE_KEY_OCR_SPLIT, ocrSplitPct.toFixed(1));
    };

    if (ocrResizerEl && stageRowEl) {
      let splitDragPointerId = null;
      const stopSplitDrag = (e) => {
        if (splitDragPointerId === null) return;
        if (e && e.pointerId !== undefined && e.pointerId !== splitDragPointerId) return;
        splitDragPointerId = null;
        stageRowEl.classList.remove('is-resizing');
        applyOcrSplitPct(ocrSplitPct, true);
        syncOcrFontSize();
        renderAnnotations();
      };
      ocrResizerEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !ocrPaneOpen) return;
        e.preventDefault();
        hideCharPopover();
        splitDragPointerId = e.pointerId;
        if (ocrResizerEl.setPointerCapture) ocrResizerEl.setPointerCapture(e.pointerId);
        stageRowEl.classList.add('is-resizing');
      });
      ocrResizerEl.addEventListener('pointermove', (e) => {
        if (splitDragPointerId === null || e.pointerId !== splitDragPointerId) return;
        const rowRect = stageRowEl.getBoundingClientRect();
        if (!rowRect.width) return;
        const nextPct = ((rowRect.right - e.clientX) / rowRect.width) * 100;
        applyOcrSplitPct(nextPct, false);
        syncOcrFontSize();
        renderAnnotations();
      });
      ocrResizerEl.addEventListener('pointerup', stopSplitDrag);
      ocrResizerEl.addEventListener('pointercancel', stopSplitDrag);
      ocrResizerEl.addEventListener('dblclick', () => {
        applyOcrSplitPct(OCR_SPLIT_DEFAULT, true);
        syncOcrFontSize();
        renderAnnotations();
      });
      ocrResizerEl.addEventListener('keydown', (e) => {
        if (!ocrPaneOpen) return;
        const step = e.shiftKey ? 8 : 3;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          applyOcrSplitPct(ocrSplitPct + step, true);
          syncOcrFontSize();
          renderAnnotations();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          applyOcrSplitPct(ocrSplitPct - step, true);
          syncOcrFontSize();
          renderAnnotations();
        } else if (e.key === 'Home' || e.key === 'End' || e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          applyOcrSplitPct(OCR_SPLIT_DEFAULT, true);
          syncOcrFontSize();
          renderAnnotations();
        }
      });
    }

    const isAutoOcrProvider = () =>
      Boolean(
        activeOcrProvider &&
          (activeOcrProvider.trustTier === 'auto' || activeOcrProvider.trustTier === 'ocr')
      );

    const syncOcrFilterBar = () => {
      if (!ocrFilterBarEl) return;
      const isCustomMd = Boolean(customMdProvider && activeOcrProvider === customMdProvider);
      if (isCustomMd) {
        const isLoading = ocrPaneEl && ocrPaneEl.classList.contains('is-loading');
        const hasLines = Boolean(ocrPageData && ocrPageData.lines && ocrPageData.lines.length > 0);
        const modeText = isLoading
          ? 'Aligning…'
          : hasLines
            ? formatCustomAlignStatus(ocrPageData)
            : `No text on p. ${activeIdx + 1}`;
        const label = customMdProvider.shortLabel || 'Custom .md';
        const off = customMdProvider.getPageOffset();
        const offNote = !customMdProvider.isSinglePage() && off !== 0 ? ` · offset ${off > 0 ? `+${off}` : off}` : '';
        ocrFilterBarEl.innerHTML = `
          <span class="doc-ocr-filter-msg" title="${escapeHtml(`${customMdProvider.sourceLabel} (${modeText})`)}">${escapeHtml(`${label} · ${modeText}${offNote}`)}</span>
          <button type="button" class="doc-ocr-filter-btn" data-ocr-action="open-src" title="Switch OCR source, adjust page offset, or load another .md file">Source</button>
        `;
        ocrFilterBarEl.classList.remove('is-hidden');
        return;
      }
      const stats = ocrPageFilterStats;
      if (!stats || (stats.hiddenLines === 0 && stats.trimmedLines === 0)) {
        ocrFilterBarEl.classList.add('is-hidden');
        ocrFilterBarEl.innerHTML = '';
        return;
      }
      const parts = [];
      if (stats.hiddenLines > 0) {
        parts.push(
          `${stats.hiddenLines} unreadable ${stats.hiddenLines === 1 ? 'line' : 'lines'} hidden`
        );
      }
      if (stats.trimmedLines > 0) {
        parts.push(
          `${stats.trimmedLines} ${stats.trimmedLines === 1 ? 'line' : 'lines'} cleaned`
        );
      }
      const msg = ocrShowRaw
        ? `Showing raw auto-OCR (${stats.hiddenLines + stats.trimmedLines} garbled)`
        : `Auto-OCR: ${parts.join(', ')}`;
      const btnLabel = ocrShowRaw ? 'Hide garbled' : 'Show raw OCR';
      const tip = ocrShowRaw
        ? 'Hide unreadable auto-OCR noise again'
        : 'Show raw auto-OCR text (including unreadable text from a mismatched OCR model)';
      ocrFilterBarEl.innerHTML = `
        <span class="doc-ocr-filter-msg" title="${escapeHtml(tip)}">${escapeHtml(msg)}</span>
        <button type="button" class="doc-ocr-filter-btn" data-ocr-action="toggle-raw" title="${escapeHtml(tip)}">${escapeHtml(btnLabel)}</button>
      `;
      ocrFilterBarEl.classList.remove('is-hidden');
    };

    // While new text loads, the previous page's text stays (dimmed) so the pane
    // does not flicker. A slow load replaces it with a note instead.
    const showOcrLoading = () => {
      hideCharPopover();
      ocrPaneEl.classList.add('is-loading');
      ocrCopyBtn.disabled = true;
      clearTimeout(ocrLoadingTimer);
      ocrLoadingTimer = setTimeout(
        () => {
          if (destroyed || !ocrPaneEl.classList.contains('is-loading')) return;
          ocrPageData = null;
          ocrPageRawData = null;
          ocrPageFilterStats = null;
          syncOcrFilterBar();
          clearOcrLineState();
          setOcrAlignPads(0, 0);
          syncOcrFontSize();
          ocrLinesEl.innerHTML = '<div class="doc-ocr-note"><p>Loading OCR text…</p></div>';
          renderAnnotations();
        },
        ocrLinesEl.firstChild ? 450 : 0
      );
    };

    const endOcrLoading = () => {
      clearTimeout(ocrLoadingTimer);
      ocrPaneEl.classList.remove('is-loading');
    };

    const formatOcrLineWithSearch = (lineText, ranges) => {
      if (!ranges || !ranges.length) return formatScriptHtml(lineText);
      let out = '';
      let pos = 0;
      for (let i = 0; i < ranges.length; i++) {
        const start = ranges[i][0];
        const end = ranges[i][1];
        if (start > pos) out += formatScriptHtml(lineText.slice(pos, start));
        const seg = lineText.slice(start, end);
        if (/^[\u200B-\u200F\uFEFF]+$/.test(seg) && P.formatInvisibleCharLabel) {
          const fmtTag = Array.from(seg)
            .map((ch) => P.formatInvisibleCharLabel(ch).replace(/\s*\[U\+[0-9A-F]+\]$/, ''))
            .join('+');
          out += `<mark class="ocr-search-hit is-fmt" data-fmt="${escapeHtml(fmtTag)}">${formatScriptHtml(seg)}</mark>`;
        } else {
          out += `<mark class="ocr-search-hit">${formatScriptHtml(seg)}</mark>`;
        }
        pos = end;
      }
      if (pos < lineText.length) out += formatScriptHtml(lineText.slice(pos));
      return out;
    };

    const formatOcrLineHtml = (line, displayText, ranges) => {
      if (!line || !line.cells || !line.cells.length) {
        return formatOcrLineWithSearch(displayText, ranges);
      }
      // Split displayText by `\t` to preserve cell alignment while mapping UTF-16 search ranges
      const rawCells = String(displayText || '').split('\t');
      const cellCount = line.cells.length;
      let offset = 0;
      let out = '';
      for (let c = 0; c < cellCount; c++) {
        const cellMeta = line.cells[c] || {};
        const cellText = c < rawCells.length ? rawCells[c] : '';
        const cellStart = offset;
        const cellEnd = cellStart + cellText.length;
        let subRanges = null;
        if (ranges && ranges.length) {
          for (let r = 0; r < ranges.length; r++) {
            const rs = Math.max(cellStart, ranges[r][0]);
            const re = Math.min(cellEnd, ranges[r][1]);
            if (re > rs) {
              if (!subRanges) subRanges = [];
              subRanges.push([rs - cellStart, re - cellStart]);
            }
          }
        }
        const spanStyle =
          cellMeta.colspan && cellMeta.colspan > 1 ? ` style="grid-column: span ${cellMeta.colspan}"` : '';
        const cellClass = `ocr-td${cellMeta.isHeader ? ' is-th' : ''}`;
        const sepHtml = c < cellCount - 1 ? '<span class="ocr-cell-tab">\t</span>' : '';
        out += `<span class="${cellClass}"${spanStyle}>${formatOcrLineWithSearch(cellText, subRanges)}${sepHtml}</span>`;
        offset = cellEnd + 1; // +1 for `\t`
      }
      return out;
    };

    const applyOcrSearchHighlightsToPage = (autoFocusFirst = false) => {
      if (!ocrPageData || !ocrLinesEl) return;
      // If a query matches only in raw auto-OCR lines (not in the cleaned subset),
      // temporarily surface the raw page so Find never lands on zero highlights.
      const activeHighlightQuery =
        ocrSearchState === 'seq-error' || ocrSearchState === 'unsupported' ? '' : ocrSearchQuery;
      if (activeHighlightQuery && ocrPageRawData && ocrPageData !== ocrPageRawData && !ocrShowRaw) {
        const cleanHit = P.findOcrLineMatchRanges(ocrPageData.lines, activeHighlightQuery);
        if (cleanHit.hitCount === 0) {
          const rawHit = P.findOcrLineMatchRanges(ocrPageRawData.lines, activeHighlightQuery);
          if (rawHit.hitCount > 0) {
            ocrShowRaw = true;
            renderOcrPage(ocrPageRawData, ocrPageCanvas, { preserveSelection: true });
            return;
          }
        }
      }
      const effScript = getEffectiveOcrScriptMode(ocrPageData);
      const hitInfo = activeHighlightQuery
        ? P.findOcrLineMatchRanges(ocrPageData.lines, activeHighlightQuery)
        : { byLineId: new Map(), firstLineId: '', hitCount: 0 };
      const lineById = new Map();
      for (let i = 0; i < ocrPageData.lines.length; i++) {
        lineById.set(ocrPageData.lines[i].id, ocrPageData.lines[i]);
      }
      ocrLinesEl.querySelectorAll('.ocr-line').forEach((el) => {
        const lid = el.dataset.line || '';
        const ln = lineById.get(lid);
        if (!ln) return;
        const translit =
          effScript !== 'orig' && ScriptTranslit
            ? ScriptTranslit.transliterateText(ln.text, effScript)
            : '';
        const hasTranslit = Boolean(translit && translit !== ln.text);
        const displayText = hasTranslit && ocrScriptReplace ? translit : ln.text;
        const ranges =
          hasTranslit && ocrScriptReplace && activeHighlightQuery
            ? P.findOcrLineMatchRanges([{ id: ln.id, text: displayText }], activeHighlightQuery).byLineId.get(ln.id) ||
              null
            : hitInfo.byLineId.get(lid) || null;
        el.classList.toggle('has-search-hit', Boolean(ranges && ranges.length));
        el.innerHTML = formatOcrLineHtml(ln, displayText, ranges);
      });
      if (
        autoFocusFirst &&
        hitInfo.firstLineId &&
        pendingDeepOcrLineIdx < 0 &&
        !(pendingDeepOcrSel && pendingDeepOcrSel.lineIdx >= 0)
      ) {
        if (ocrSelectedLineId !== hitInfo.firstLineId) {
          selectOcrLine(hitInfo.firstLineId, 'search');
        } else {
          const selEl = ocrLineEl(hitInfo.firstLineId);
          const selLn = ocrLineById(hitInfo.firstLineId);
          if (selEl && selLn) alignSearchMatchPair(selLn, selEl);
        }
      }
    };

    const renderOcrPage = (rawData, canvas, opts = {}) => {
      const prevSelectedId = opts.preserveSelection ? ocrSelectedLineId : '';
      const prevScrollTop = opts.preserveScroll ? ocrScrollEl.scrollTop : 0;
      endOcrLoading();
      hideCharPopover();
      clearOcrLineState();
      if (!opts.preserveScroll) setOcrAlignPads(0, 0);

      ocrPageRawData = rawData;
      ocrPageCanvas = canvas;
      let data = rawData;
      ocrPageFilterStats = null;

      if (isAutoOcrProvider() && P.cleanGarbledOcrPage && rawData && rawData.lines.length > 0) {
        const cleaned = P.cleanGarbledOcrPage(rawData);
        ocrPageFilterStats = {
          hiddenLines: cleaned.hiddenLines,
          trimmedLines: cleaned.trimmedLines,
          totalRawLines: cleaned.totalRawLines,
        };
        if (!ocrShowRaw) {
          // If an active search query only matches inside raw text, fall back to raw so Find hits stay highlighted
          const searchOnlyInRaw =
            Boolean(ocrSearchQuery) &&
            P.findOcrLineMatchRanges(cleaned.page.lines, ocrSearchQuery).hitCount === 0 &&
            P.findOcrLineMatchRanges(rawData.lines, ocrSearchQuery).hitCount > 0;
          if (searchOnlyInRaw) {
            ocrShowRaw = true;
            data = rawData;
          } else {
            data = cleaned.page;
          }
        }
      }

      ocrPageData = data;
      syncOcrFilterBar();
      clearRetrievalError({ itemId, source: OCR_ERROR_SOURCE });
      const effScript = getEffectiveOcrScriptMode(data);
      const searchHits = ocrSearchQuery
        ? P.findOcrLineMatchRanges(data.lines, ocrSearchQuery)
        : { byLineId: new Map(), firstLineId: '', hitCount: 0 };
      let html = '';
      for (let r = 0; r < data.regions.length; r++) {
        const reg = data.regions[r];
        html += `<div class="ocr-region ${OCR_REGION_CLASSES[reg.type] || 'ocr-paragraph'}">`;
        if (reg.handwritten) html += '<span class="ocr-tag">handwritten</span>';
        for (let l = 0; l < reg.lines.length; l++) {
          const line = reg.lines[l];
          const tip = `${OCR_SOURCE_LABELS[line.src] || line.src || 'Machine-read text'}${
            line.uncertain ? ' · uncertain reading' : ''
          }`;
          const translit =
            effScript !== 'orig' && ScriptTranslit
              ? ScriptTranslit.transliterateText(line.text, effScript)
              : '';
          const hasTranslit = Boolean(translit && translit !== line.text);
          const showInterlinear = hasTranslit && !ocrScriptReplace;
          const displayText = hasTranslit && ocrScriptReplace ? translit : line.text;
          const ranges =
            hasTranslit && ocrScriptReplace && ocrSearchQuery
              ? P.findOcrLineMatchRanges([{ id: line.id, text: displayText }], ocrSearchQuery).byLineId.get(line.id) || null
              : searchHits.byLineId.get(line.id) || null;
          const tableAttr =
            line.cells && line.cells.length
              ? ` style="--ocr-cols: ${Math.max(1, Number(line.maxCols) || line.cells.length)}"`
              : '';
          html += `<span class="ocr-line${line.cells && line.cells.length ? ' ocr-table-row' : ''}${
            showInterlinear ? ' has-translit' : ''
          }${line.uncertain ? ' is-uncertain' : ''}${
            ranges && ranges.length ? ' has-search-hit' : ''
          }" dir="auto" data-line="${escapeHtml(line.id)}"${
            line.src ? ` data-ocr-src="${escapeHtml(line.src)}"` : ''
          }${tableAttr} title="${escapeHtml(tip)}">${formatOcrLineHtml(
            line,
            displayText,
            ranges
          )}</span>`;
          if (showInterlinear) {
            const langAttr = effScript === 'ml' ? 'ml' : 'und-Latn';
            html += `<span class="ocr-line-translit" lang="${langAttr}">${escapeHtml(
              translit.replace(/\t/g, ' · ')
            )}</span>`;
          }
        }
        html += '</div>';
      }
      if (!html && ocrPageFilterStats && ocrPageFilterStats.hiddenLines > 0 && !ocrShowRaw) {
        ocrLinesEl.innerHTML = `
          <div class="doc-ocr-note">
            <p class="doc-ocr-note-lead">No readable auto-OCR text on page ${canvas}.</p>
            <p>The upstream OCR text for this page (${ocrPageFilterStats.hiddenLines} ${ocrPageFilterStats.hiddenLines === 1 ? 'line' : 'lines'}) appears garbled, usually because the page was read with the wrong script or language OCR model.</p>
            <p class="doc-ocr-note-actions">
              <button type="button" class="doc-tool-btn" data-ocr-action="toggle-raw">Show raw OCR</button>
            </p>
          </div>
        `;
      } else {
        ocrLinesEl.innerHTML =
          html || `<div class="doc-ocr-note"><p>No text lines on page ${canvas}.</p></div>`;
      }
      suppressScrollSyncFor(200);
      if (opts.preserveScroll) {
        ocrScrollEl.scrollTop = prevScrollTop;
      } else if (pendingOcrEntryScroll && pendingOcrEntryScroll.page === canvas) {
        const ocrEdge = pendingOcrEntryScroll.edge;
        pendingOcrEntryScroll = null;
        if (ocrEdge === 'bottom') {
          ocrScrollEl.scrollTop = Math.max(0, ocrScrollEl.scrollHeight - ocrScrollEl.clientHeight);
          requestAnimationFrame(() => {
            if (!destroyed && ocrPageCanvas === canvas) {
              suppressScrollSyncFor(200);
              ocrScrollEl.scrollTop = Math.max(0, ocrScrollEl.scrollHeight - ocrScrollEl.clientHeight);
            }
          });
        } else {
          ocrScrollEl.scrollTop = 0;
        }
      } else {
        ocrScrollEl.scrollTop = 0;
      }
      ocrCopyBtn.disabled = data.lines.length === 0;
      syncOcrScriptControl();
      syncOcrFontControl();
      syncOcrFontSize();
      updateModalOcrSourceCell(itemId, {
        providerLabel: activeOcrProvider ? activeOcrProvider.sourceLabel : '',
        corpusId: activeOcrProvider && activeOcrProvider.sourceLabel === 'Gpura Corpus' ? ocrCorpusItem : '',
        pageSourceCounts: rawData && rawData.sourceCounts,
      });
      if (prevSelectedId) {
        const restoredLine = ocrLineById(prevSelectedId);
        const restoredEl = ocrLineEl(prevSelectedId);
        if (restoredLine && restoredEl) {
          ocrSelectedLineId = prevSelectedId;
          restoredEl.classList.add('is-selected');
          placeOcrBox(ocrSelectedBox, restoredLine);
        }
      }
      if (!opts.preserveScroll && pendingOcrRestore && pendingOcrRestore.page === canvas) {
        const restore = pendingOcrRestore;
        const scanReady = displayedIdx + 1 === canvas;
        if (scanReady) pendingOcrRestore = null;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (destroyed || ocrPageCanvas !== canvas) return;
            syncOcrFontSize();
            suppressScrollSyncFor(260);
            setOcrAlignPads(restore.padTop, restore.padBottom);
            ocrScrollEl.scrollTop = restore.scrollTop;
            renderAnnotations();
          });
        });
      }
      const shouldFocusSearchHit =
        !opts.preserveSelection &&
        Boolean(ocrSearchQuery) &&
        Boolean(searchHits.firstLineId) &&
        (pendingOcrSearchFocusCanvas === canvas ||
          !(pendingOcrRestore && pendingOcrRestore.page === canvas));
      if (pendingOcrSearchFocusCanvas === canvas) pendingOcrSearchFocusCanvas = 0;
      requestAnimationFrame(() => {
        if (!destroyed) {
          renderAnnotations();
          maybeApplyPendingDeepOcrState();
          if (
            shouldFocusSearchHit &&
            ocrPageCanvas === canvas &&
            pendingDeepOcrLineIdx < 0 &&
            !(pendingDeepOcrSel && pendingDeepOcrSel.lineIdx >= 0) &&
            ocrSelectedLineId !== searchHits.firstLineId
          ) {
            if (displayedIdx + 1 !== canvas) pendingOcrSearchAlignCanvas = canvas;
            selectOcrLine(searchHits.firstLineId, 'search');
          }
        }
      });
    };

    // A page the corpus has no text for: say so, and offer the nearest pages that do
    const renderOcrEmpty = (canvas, pageInfo) => {
      endOcrLoading();
      hideCharPopover();
      clearOcrLineState();
      setOcrAlignPads(0, 0);
      ocrPageData = null;
      ocrPageRawData = null;
      ocrPageFilterStats = null;
      syncOcrFilterBar();
      ocrPageCanvas = canvas;
      ocrCopyBtn.disabled = true;
      syncOcrScriptControl();
      syncOcrFontControl();
      clearRetrievalError({ itemId, source: OCR_ERROR_SOURCE });
      syncOcrFontSize();
      updateModalOcrSourceCell(itemId, {
        providerLabel: activeOcrProvider ? activeOcrProvider.sourceLabel : '',
        corpusId: activeOcrProvider && activeOcrProvider.sourceLabel === 'Gpura Corpus' ? ocrCorpusItem : '',
      });
      const { prev, next } = ocrNeighbourTextPages(canvas);
      let textPageCount = 0;
      for (let i = 0; i < ocrBook.textCanvases.length; i++) {
        if (ocrBook.textCanvases[i] <= iiifTotal) textPageCount++;
      }
      const lead = pageInfo
        ? `Page ${canvas} has no text lines (a blank or pictorial page).`
        : `No OCR text for page ${canvas} yet.`;
      const jumpBtns =
        (prev
          ? `<button type="button" class="doc-tool-btn" data-ocr-jump="${prev}">‹ Page ${prev}</button>`
          : '') +
        (next
          ? `<button type="button" class="doc-tool-btn" data-ocr-jump="${next}">Page ${next} ›</button>`
          : '');
      const providerLabel =
        (activeOcrProvider && activeOcrProvider.sourceLabel) ||
        (ocrBook && ocrBook.sourceLabel) ||
        'This text source';
      ocrLinesEl.innerHTML = `
        <div class="doc-ocr-note">
          <p class="doc-ocr-note-lead">${escapeHtml(lead)}</p>
          <p>${escapeHtml(providerLabel)} has text for ${textPageCount.toLocaleString()} of the ${iiifTotal.toLocaleString()} pages of this document.</p>
          ${jumpBtns ? `<p class="doc-ocr-note-actions"><span>Nearest pages with text:</span>${jumpBtns}</p>` : ''}
        </div>
      `;
      ocrScrollEl.scrollTop = 0;
      renderAnnotations();
    };

    // The error stays in the page area (no banner at the top of the modal) and is
    // also picked up by Suggest correction, like other viewer errors.
    const renderOcrError = (err, canvas, retry) => {
      endOcrLoading();
      hideCharPopover();
      clearOcrLineState();
      setOcrAlignPads(0, 0);
      ocrPageData = null;
      ocrPageRawData = null;
      ocrPageFilterStats = null;
      syncOcrFilterBar();
      ocrPageCanvas = canvas;
      ocrCopyBtn.disabled = true;
      syncOcrFontSize();
      const message = String((err && err.message) || 'Could not load the OCR text');
      const url = String((err && err.url) || '');
      recordRetrievalError({
        itemId,
        source: OCR_ERROR_SOURCE,
        url,
        message,
        page: canvas,
        scope: 'viewer',
      });
      ocrErrorRetry = retry;
      ocrErrorLine = formatRetrievalErrorLine({ source: OCR_ERROR_SOURCE, url, message });
      ocrLinesEl.innerHTML = `
        <div class="retrieval-error-banner doc-ocr-error" role="alert">
          <div class="retrieval-error-head">
            <span class="retrieval-error-title">⚠ OCR text retrieval error</span>
            <div class="retrieval-error-actions">
              <button type="button" class="retrieval-error-btn" data-ocr-action="retry">Retry</button>
              <button type="button" class="retrieval-error-btn" data-ocr-action="copy-error">Copy error</button>
            </div>
          </div>
          <div class="retrieval-error-item">
            <div class="retrieval-error-msg">${escapeHtml(message)}</div>
            ${url ? `<div class="retrieval-error-url">${escapeHtml(url)}</div>` : ''}
          </div>
        </div>
      `;
      ocrScrollEl.scrollTop = 0;
      renderAnnotations();
    };

    const ensureOcrBook = () => {
      if (ocrBook || ocrBookLoading || !activeOcrProvider) return;
      ocrBookLoading = true;
      activeOcrProvider.loadBook().then(
        (book) => {
          ocrBookLoading = false;
          if (destroyed) return;
          ocrBook = book;
          ocrBookError = null;
          syncThumbOcrBadges();
          syncOcrPage();
          if (ocrPaneOpen) scheduleIntelligentPrefetch();
        },
        (err) => {
          ocrBookLoading = false;
          if (destroyed) return;
          ocrBookError = err;
          syncOcrPage();
        }
      );
    };

    // ---- Custom Markdown (.md) alternate OCR loader & 3-tier scan alignment ----

    const formatCustomAlignStatus = (pageData) => {
      if (!pageData || !pageData.alignMode) return 'Aligned to scan';
      const st = pageData.alignStats || {};
      if (pageData.alignMode === 'ocr-boxes') {
        return st.total
          ? `Aligned to scan boxes (${st.matched}/${st.total})`
          : 'Aligned to scan boxes';
      }
      if (pageData.alignMode === 'scan-lines') {
        const colTag = st.layout === 'two-column' ? ', 2-col' : '';
        return st.bands
          ? `Aligned to scan lines (${st.bands} bands${colTag})`
          : 'Aligned to scan lines';
      }
      return 'Proportional alignment';
    };

    const loadScanGrayForPage = (pageIdx) => {
      if (pageIdx < 0 || pageIdx >= pageBases.length) return Promise.resolve(null);
      if (scanGrayCache.has(pageIdx)) return scanGrayCache.get(pageIdx);
      const pageObj = pageBases[pageIdx];
      if (!pageObj) return Promise.resolve(null);
      const url = iiifUrlForPage(pageObj, 640);
      if (!url) return Promise.resolve(null);
      const prom = new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
          try {
            const natW = img.naturalWidth || 0;
            const natH = img.naturalHeight || 0;
            if (natW < 32 || natH < 32) {
              resolve(null);
              return;
            }
            const maxW = 640;
            const scale = natW > maxW ? maxW / natW : 1;
            const w = Math.max(32, Math.round(natW * scale));
            const h = Math.max(32, Math.round(natH * scale));
            const cv = document.createElement('canvas');
            cv.width = w;
            cv.height = h;
            const ctx = cv.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);
            const rgba = ctx.getImageData(0, 0, w, h).data;
            const gray = new Uint8ClampedArray(w * h);
            for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
              gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
            }
            resolve({ gray, width: w, height: h, naturalWidth: natW, naturalHeight: natH });
          } catch (_) {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });
      scanGrayCache.set(pageIdx, prom);
      if (scanGrayCache.size > 24) {
        scanGrayCache.delete(scanGrayCache.keys().next().value);
      }
      return prom;
    };

    const raceWithTimeout = (promise, ms) =>
      new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ timedOut: true, value: null });
          }
        }, ms);
        Promise.resolve(promise).then(
          (value) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve({ timedOut: false, value });
            }
          },
          () => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve({ timedOut: false, value: null });
            }
          }
        );
      });

    const refreshCustomAlignmentInBackground = (canvas) => {
      if (
        destroyed ||
        !customMdProvider ||
        activeOcrProvider !== customMdProvider ||
        !ocrPaneOpen ||
        ocrPageCanvas !== canvas
      ) {
        return;
      }
      customMdProvider.invalidateAlignment(canvas);
      const mySeq = ++ocrLoadSeq;
      customMdProvider.loadPage(canvas).then(
        (data) => {
          if (destroyed || mySeq !== ocrLoadSeq || activeOcrProvider !== customMdProvider || ocrPageCanvas !== canvas) {
            return;
          }
          if (data && data.lines && data.lines.length > 0) {
            renderOcrPage(data, canvas, { preserveSelection: true, preserveScroll: true });
          }
        },
        () => {}
      );
    };

    const getReferenceOcrPageForAlignment = async (canvas) => {
      if (!builtinOcrProvider) return null;
      const num = Number(canvas);
      let run = refOcrPageCache.get(num);
      if (!run) {
        run = (async () => {
          if (!refOcrBookPromise) {
            refOcrBookPromise = builtinOcrProvider.loadBook().catch(() => null);
          }
          const refBook = await refOcrBookPromise;
          if (!refBook || !refBook.pagesByCanvas) return null;
          const pageInfo = refBook.pagesByCanvas.get(num);
          if (!pageInfo || pageInfo.lines <= 0) return null;
          const refPage = await builtinOcrProvider.loadPage(num, pageInfo.id).catch(() => null);
          if (
            !refPage ||
            !(refPage.width > 0) ||
            !(refPage.height > 0) ||
            !Array.isArray(refPage.lines) ||
            !refPage.lines.some((l) => l && l.bbox)
          ) {
            return null;
          }
          return refPage;
        })();
        refOcrPageCache.set(num, run);
        if (refOcrPageCache.size > 48) {
          refOcrPageCache.delete(refOcrPageCache.keys().next().value);
        }
      }
      // Never block rendering local .md text on a slow upstream OCR server; upgrade silently when ready
      const res = await raceWithTimeout(run, 1200);
      if (res.timedOut) {
        run.then((lateRef) => {
          if (lateRef) refreshCustomAlignmentInBackground(num);
        });
        return null;
      }
      return res.value;
    };

    const getScanInfoForAlignment = async (canvas, opts) => {
      const idx = Number(canvas) - 1;
      const pageObj = idx >= 0 && idx < pageBases.length ? pageBases[idx] : null;
      let scanWidth = 0;
      let scanHeight = 0;
      const scanAlreadyShown = Boolean(
        displayedIdx === idx && zoomImg && zoomImg.complete && zoomImg.naturalWidth > 0
      );
      if (scanAlreadyShown) {
        scanWidth = zoomImg.naturalWidth;
        scanHeight = zoomImg.naturalHeight;
      } else if (pageObj && typeof pageObj === 'object' && pageObj.width > 0 && pageObj.height > 0) {
        scanWidth = Number(pageObj.width);
        scanHeight = Number(pageObj.height);
      }
      let scanBands = null;
      if (opts && opts.needBands && MarkdownOcr) {
        const grayProm = loadScanGrayForPage(idx);
        // If scan is already on screen wait briefly (up to 1500ms); otherwise render immediately
        // and upgrade silently when either the CORS gray image or zoomImg finishes loading.
        const waitMs = scanAlreadyShown ? 1500 : 350;
        const grayRes = await raceWithTimeout(grayProm, waitMs);
        const grayData = grayRes.value;
        if (grayRes.timedOut) {
          grayProm.then((lateGray) => {
            if (lateGray) refreshCustomAlignmentInBackground(Number(canvas));
          });
        } else if (grayData) {
          if (!scanWidth || !scanHeight) {
            scanWidth = grayData.naturalWidth || grayData.width;
            scanHeight = grayData.naturalHeight || grayData.height;
          }
          scanBands = MarkdownOcr.detectScanTextBandsFromGray(
            grayData.gray,
            grayData.width,
            grayData.height,
            { excludeRects: opts.excludeRects || [] }
          );
        }
      }
      if (!scanWidth || !scanHeight) {
        scanWidth = 1000;
        scanHeight = aspectH || 1414;
      }
      return { scanWidth, scanHeight, scanBands };
    };

    const onScanImageReadyForCustomOcr = (idx, imgEl) => {
      if (
        destroyed ||
        !customMdProvider ||
        activeOcrProvider !== customMdProvider ||
        !ocrPaneOpen ||
        ocrPageCanvas !== idx + 1 ||
        !ocrPageData ||
        !imgEl ||
        !(imgEl.naturalWidth > 0)
      ) {
        return;
      }
      const needUpgrade =
        ocrPageData.alignMode === 'proportional' ||
        Math.abs((ocrPageData.height / Math.max(1, ocrPageData.width)) - imgEl.naturalHeight / imgEl.naturalWidth) >
          0.025;
      if (!needUpgrade) return;
      customMdProvider.invalidateAlignment(idx + 1);
      const canvas = idx + 1;
      const mySeq = ++ocrLoadSeq;
      customMdProvider.loadPage(canvas).then(
        (data) => {
          if (destroyed || mySeq !== ocrLoadSeq || activeOcrProvider !== customMdProvider || ocrPageCanvas !== canvas) {
            return;
          }
          if (data && data.lines && data.lines.length > 0) {
            renderOcrPage(data, canvas, { preserveSelection: true, preserveScroll: true });
          }
        },
        () => {}
      );
    };

    const renderOcrCustomLoader = () => {
      endOcrLoading();
      hideCharPopover();
      clearOcrLineState();
      setOcrAlignPads(0, 0);
      ocrPageData = null;
      ocrPageRawData = null;
      ocrPageFilterStats = null;
      syncOcrFilterBar();
      ocrPageCanvas = activeIdx + 1;
      ocrCopyBtn.disabled = true;
      syncOcrSourceControl();
      syncOcrScriptControl();
      syncOcrFontControl();
      const statusHtml = customMdLoading
        ? '<p class="doc-ocr-custom-status">Loading Markdown OCR…</p>'
        : customMdError
          ? `<p class="doc-ocr-custom-err" role="alert">${escapeHtml(customMdError)}</p>`
          : '';
      const rawBtnHtml =
        builtinOcrProvider && msAutoOcrSuppressed
          ? `<p class="doc-ocr-note-actions"><button type="button" class="doc-tool-btn" data-ocr-action="show-raw-ms">View hidden auto-OCR</button></p>`
          : '';
      ocrLinesEl.innerHTML = `
        <div class="doc-ocr-custom-empty">
          <p class="doc-ocr-note-lead">Load alternate OCR (.md)</p>
          <p class="doc-ocr-custom-desc">Choose a local Markdown file, drop one onto this pane, or paste a URL (including GitHub file links). Lines are aligned to the scan automatically.</p>
          <div class="doc-ocr-dropzone" data-ocr-action="pick-md-file" role="button" tabindex="0">
            ${ICO_MD_FILE}
            <span>Choose a .md file or drop it here</span>
          </div>
          <form class="doc-ocr-url-form" data-ocr-url-form="inline">
            <input type="url" class="doc-ocr-url-input" placeholder="https://…/book.md" value="${escapeHtml(customMdLastUrl)}" aria-label="Markdown OCR URL" />
            <button type="submit" class="doc-tool-btn doc-ocr-url-submit"${customMdLoading ? ' disabled' : ''}>${customMdLoading ? 'Loading…' : 'Load'}</button>
          </form>
          ${statusHtml}
          ${rawBtnHtml}
        </div>
      `;
      ocrScrollEl.scrollTop = 0;
      renderAnnotations();
    };

    const activateOcrProvider = (nextProvider, opts) => {
      const cfg = opts || {};
      if (nextProvider && nextProvider.isCustomMarkdown) {
        ocrBookFullTextCache.delete(nextProvider.id);
      }
      activeOcrProvider = nextProvider || null;
      ocrCorpusItem = activeOcrProvider ? activeOcrProvider.id : '';
      ocrBook = null;
      ocrBookLoading = false;
      ocrBookError = null;
      ocrPageData = null;
      ocrPageRawData = null;
      ocrPageFilterStats = null;
      ocrPageCanvas = 0;
      ocrShowRaw = false;
      clearOcrLineState();
      if (ocrSearchQuery) {
        ocrSearchResult = { matches: [], totalHits: 0 };
        ocrSearchState = 'idle';
      }
      if (activeOcrProvider) {
        updateModalOcrSourceCell(itemId, {
          providerLabel: activeOcrProvider.sourceLabel,
          corpusId: activeOcrProvider.sourceLabel === 'Gpura Corpus' ? ocrCorpusItem : '',
        });
      }
      syncThumbOcrBadges();
      syncOcrToggle();
      if (cfg.openPane && !ocrPaneOpen) {
        setOcrPaneOpen(true, false);
      } else if (ocrPaneOpen) {
        syncOcrPage();
      }
      if (ocrSearchQuery && activeOcrProvider) {
        runOcrBookSearch(ocrSearchQuery, { jumpIfOffMatch: false });
      }
      if (viewerMounted && !destroyed) syncLiveViewerUrl({ push: false });
      if (ocrSrcPopEl && !ocrSrcPopEl.classList.contains('is-hidden')) {
        renderOcrSrcPopover();
      }
    };

    const loadCustomMarkdownFromText = (rawText, meta) => {
      if (!MarkdownOcr) return;
      const m = meta || {};
      const parsed = MarkdownOcr.parseMarkdownOcr(rawText, {
        fileName: m.fileName || '',
        matchSlug: itemSlug || '',
        matchTitle: itemTitle || '',
      });
      const firstBook = parsed.books && parsed.books[parsed.defaultBookIdx || 0];
      if (!firstBook || firstBook.totalLineCount === 0) {
        customMdError = 'That Markdown file contains no readable text lines.';
        if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
        renderOcrSrcPopover();
        return;
      }
      customMdError = '';
      customMdLoading = false;
      const curCanvas = activeIdx + 1;
      customMdProvider = MarkdownOcr.createMarkdownOcrProvider(parsed, {
        kind: m.kind || 'file',
        fileName: m.fileName || '',
        url: m.url || '',
        pageOffset: Number.isFinite(Number(m.pageOffset)) ? Math.round(Number(m.pageOffset)) : 0,
        singlePageCanvas: curCanvas,
        getReferenceOcrPage: getReferenceOcrPageForAlignment,
        getScanInfo: getScanInfoForAlignment,
      });
      msAutoOcrSuppressed = false;
      setOcrSrcMenuOpen(false);
      activateOcrProvider(customMdProvider, { openPane: m.openPane !== false });
      const b = customMdProvider.getActiveBook();
      const pgSummary = b.isSinglePage
        ? `page ${curCanvas}`
        : `${b.nonEmptyPageCount} ${b.nonEmptyPageCount === 1 ? 'page' : 'pages'}`;
      if (!m.silent) {
        showViewerToast(`Loaded ${customMdProvider.shortLabel} (${pgSummary})`);
      }
    };

    const loadCustomMarkdownFromFile = (file) => {
      if (!file || !MarkdownOcr) return;
      customMdLoading = true;
      customMdError = '';
      if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
      renderOcrSrcPopover();
      const reader = new FileReader();
      reader.onload = () => {
        if (destroyed) return;
        customMdLoading = false;
        loadCustomMarkdownFromText(String(reader.result || ''), {
          kind: 'file',
          fileName: file.name || 'custom.md',
          openPane: true,
        });
      };
      reader.onerror = () => {
        if (destroyed) return;
        customMdLoading = false;
        customMdError = `Could not read local file "${file.name || 'file'}".`;
        if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
        renderOcrSrcPopover();
      };
      reader.readAsText(file, 'utf-8');
    };

    const loadCustomMarkdownFromUrl = async (rawUrl, opts) => {
      if (!MarkdownOcr) return;
      const cfg = opts || {};
      const norm = MarkdownOcr.normalizeMarkdownUrl(rawUrl);
      customMdLastUrl = String(rawUrl || '').trim();
      if (norm.error) {
        customMdError = norm.error;
        if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
        renderOcrSrcPopover();
        return;
      }
      customMdLoading = true;
      customMdError = '';
      if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
      renderOcrSrcPopover();
      try {
        const resp = await fetch(norm.url, { mode: 'cors' });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ${resp.statusText || ''}`.trim());
        }
        const text = await resp.text();
        if (destroyed) return;
        customMdLoading = false;
        loadCustomMarkdownFromText(text, {
          kind: 'url',
          fileName: norm.label,
          url: norm.url,
          pageOffset: cfg.pageOffset || 0,
          openPane: cfg.openPane !== false,
          silent: Boolean(cfg.silent),
        });
      } catch (err) {
        if (destroyed) return;
        customMdLoading = false;
        const msg = (err && err.message) || 'Network error';
        customMdError = /failed to fetch|networkerror|load failed/i.test(msg)
          ? 'Could not fetch URL (check CORS access or use a raw GitHub link).'
          : `Could not load URL (${msg}).`;
        if (cfg.openPane && !ocrPaneOpen) setOcrPaneOpen(true, false);
        if (!activeOcrProvider && ocrPaneOpen) renderOcrCustomLoader();
        renderOcrSrcPopover();
      }
    };

    const removeCustomMarkdown = () => {
      customMdProvider = null;
      customMdError = '';
      customMdLoading = false;
      setOcrSrcMenuOpen(false);
      if (builtinOcrProvider && !msAutoOcrSuppressed) {
        activateOcrProvider(builtinOcrProvider, { openPane: ocrPaneOpen });
      } else {
        activateOcrProvider(null, { openPane: ocrPaneOpen });
        if (ocrPaneOpen) renderOcrCustomLoader();
      }
      showViewerToast('Alternate OCR removed');
    };

    renderOcrSrcPopover = () => {
      if (!ocrSrcPopEl) return;
      const hasBuiltin = Boolean(builtinOcrProvider);
      const hasCustom = Boolean(customMdProvider);
      const isCustomActive = Boolean(hasCustom && activeOcrProvider === customMdProvider);
      const parts = [];

      if (hasBuiltin || hasCustom) {
        parts.push('<div class="doc-ocr-src-sec-title">Active source</div>');
        parts.push('<div role="radiogroup" aria-label="OCR text source">');
        if (hasBuiltin) {
          const on = !isCustomActive && !msAutoOcrSuppressed;
          parts.push(
            `<button type="button" class="doc-more-item${on ? ' is-active' : ''}" role="radio" aria-checked="${on}" data-ocr-src-pick="builtin">${escapeHtml(builtinOcrProvider.sourceLabel || 'Built-in OCR')}</button>`
          );
        }
        if (hasCustom) {
          parts.push(`
            <div class="doc-ocr-src-custom-row">
              <button type="button" class="doc-more-item${isCustomActive ? ' is-active' : ''}" role="radio" aria-checked="${isCustomActive}" data-ocr-src-pick="custom" title="${escapeHtml(customMdProvider.sourceLabel)}">${escapeHtml(customMdProvider.shortLabel)}</button>
              <button type="button" class="doc-ocr-src-rm" data-ocr-src-action="remove" title="Remove alternate .md OCR" aria-label="Remove alternate .md OCR">×</button>
            </div>
          `);
        }
        parts.push('</div>');
      }

      if (isCustomActive) {
        const books = customMdProvider.books || [];
        if (books.length > 1) {
          const selIdx = customMdProvider.getActiveBookIdx();
          const optsHtml = books
            .map(
              (b, idx) =>
                `<option value="${idx}"${idx === selIdx ? ' selected' : ''}>${escapeHtml(b.title)} (${b.nonEmptyPageCount} pp.)</option>`
            )
            .join('');
          parts.push(`
            <div class="doc-script-sep" role="separator"></div>
            <label class="doc-ocr-src-field">
              <span>Book in file</span>
              <select class="doc-ocr-src-select" data-ocr-src-action="book">${optsHtml}</select>
            </label>
          `);
        }
        parts.push('<div class="doc-script-sep" role="separator"></div>');
        if (customMdProvider.isSinglePage()) {
          const pinned = customMdProvider.getSinglePageCanvas();
          const cur = activeIdx + 1;
          parts.push(`
            <div class="doc-ocr-src-offset">
              <span class="doc-ocr-src-meta">Single-page text on p. ${pinned}</span>
              ${
                pinned !== cur
                  ? `<button type="button" class="doc-tool-btn doc-ocr-src-mini" data-ocr-src-action="pin-here">Move to p. ${cur}</button>`
                  : ''
              }
            </div>
          `);
        } else {
          const off = customMdProvider.getPageOffset();
          const offStr = off > 0 ? `+${off}` : String(off);
          const cur = activeIdx + 1;
          parts.push(`
            <div class="doc-ocr-src-offset">
              <span class="doc-ocr-src-meta">Page offset</span>
              <span class="doc-ocr-src-step">
                <button type="button" class="doc-tool-btn doc-ocr-src-step-btn" data-ocr-src-action="off-dec" title="Shift Markdown pages 1 earlier">−</button>
                <span class="doc-ocr-src-off-val">${escapeHtml(offStr)}</span>
                <button type="button" class="doc-tool-btn doc-ocr-src-step-btn" data-ocr-src-action="off-inc" title="Shift Markdown pages 1 later">+</button>
                <button type="button" class="doc-tool-btn doc-ocr-src-mini" data-ocr-src-action="off-here" title="Align Markdown Page 1 with current scan page (p. ${cur})">${off === cur - 1 && cur > 1 ? 'Reset 0' : `p.1 → ${cur}`}</button>
              </span>
            </div>
          `);
        }
        if (ocrPageData && ocrPageData.alignMode) {
          parts.push(
            `<div class="doc-ocr-src-align-note">${escapeHtml(formatCustomAlignStatus(ocrPageData))}</div>`
          );
        }
      }

      if (parts.length) {
        parts.push('<div class="doc-script-sep" role="separator"></div>');
      }
      parts.push(`
        <div class="doc-ocr-src-sec-title">${hasCustom ? 'Load another .md file' : 'Load alternate OCR (.md)'}</div>
        <button type="button" class="doc-more-item doc-ocr-src-file-btn" data-ocr-src-action="pick-file">
          ${ICO_MD_FILE}<span>Choose local .md file…</span>
        </button>
        <form class="doc-ocr-url-form doc-ocr-src-url-form" data-ocr-url-form="pop">
          <input type="url" class="doc-ocr-url-input" placeholder="https://…/book.md" value="${escapeHtml(customMdLastUrl)}" aria-label="Markdown OCR URL" />
          <button type="submit" class="doc-tool-btn doc-ocr-url-submit"${customMdLoading ? ' disabled' : ''}>${customMdLoading ? '…' : 'Load'}</button>
        </form>
        <div class="doc-ocr-src-hint">Supports GitHub file URLs or drag-and-drop onto the OCR pane.</div>
        ${customMdError ? `<div class="doc-ocr-custom-err" role="alert">${escapeHtml(customMdError)}</div>` : ''}
      `);
      ocrSrcPopEl.innerHTML = parts.join('');
    };

    // Brings the pane in line with the page being viewed (called on every page change)
    const syncOcrPage = () => {
      syncOcrToggle();
      if (!ocrPaneOpen || mode !== 'iiif') return;
      if (!activeOcrProvider || (msAutoOcrSuppressed && activeOcrProvider !== customMdProvider)) {
        renderOcrCustomLoader();
        return;
      }
      const canvas = activeIdx + 1;
      const mySeq = ++ocrLoadSeq;
      syncOcrNav(canvas);
      if (canvas !== ocrPageCanvas) clearOcrLineState();

      if (!ocrBook) {
        if (ocrBookError) {
          renderOcrError(ocrBookError, canvas, () => {
            ocrBookError = null;
            syncOcrPage();
          });
        } else {
          showOcrLoading();
          ensureOcrBook();
        }
        return;
      }
      const pageInfo = ocrBook.pagesByCanvas.get(canvas) || null;
      if (!pageInfo || pageInfo.lines <= 0) {
        renderOcrEmpty(canvas, pageInfo);
        return;
      }
      if (ocrPageData && ocrPageCanvas === canvas) {
        // Already showing this page (e.g. the pane was hidden and shown again)
        endOcrLoading();
        ocrCopyBtn.disabled = ocrPageData.lines.length === 0;
        syncOcrFontSize();
        renderAnnotations();
        return;
      }
      showOcrLoading();
      activeOcrProvider.loadPage(canvas, pageInfo.id).then(
        (data) => {
          if (destroyed || mySeq !== ocrLoadSeq) return;
          if (!data || data.lines.length === 0) {
            renderOcrEmpty(canvas, pageInfo);
            return;
          }
          renderOcrPage(data, canvas);
        },
        (err) => {
          if (destroyed || mySeq !== ocrLoadSeq) return;
          renderOcrError(err, canvas, syncOcrPage);
        }
      );
    };

    const setOcrPaneOpen = (open, persist) => {
      const hasActiveOcr = Boolean(ocrCorpusItem) && !msAutoOcrSuppressed;
      if (persist && hasActiveOcr) {
        safeWriteStorage(STORAGE_KEY_OCR_PANE, open ? '1' : '0');
      }
      const next = Boolean(open) && mode === 'iiif' && (Boolean(ocrCorpusItem) || Boolean(MarkdownOcr));
      if (next !== ocrPaneOpen) {
        // Keep the same spot of the page centred while the scan area changes width
        const vp = pendingViewport ? null : getViewportCenterNorm();
        ocrPaneOpen = next;
        ocrPaneEl.classList.toggle('is-hidden', !next);
        if (ocrResizerEl) ocrResizerEl.classList.toggle('is-hidden', !next);

        // Automatically widen modal when side-by-side OCR opens (instant layout, no transition race)
        let modalSizeChanged = false;
        if (modalCard) {
          const wasExpanded = isExpanded();
          if (wasExpanded !== next) {
            modalCard.classList.toggle('is-expanded', next);
            modalSizeChanged = true;
          }
        }
        if (next) {
          applyOcrSplitPct(ocrSplitPct, false);
        } else {
          hideCharPopover();
          clearOcrLineState();
          setOcrAlignPads(0, 0);
        }
        if (modalSizeChanged) {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (destroyed) return;
              syncOcrFontSize();
              const finishResync = () => {
                if (destroyed) return;
                if (ocrPaneOpen && ocrSelectedLineId) {
                  const selLine = ocrLineById(ocrSelectedLineId);
                  const selEl = ocrLineEl(ocrSelectedLineId);
                  placeOcrBox(ocrSelectedBox, selLine);
                  if (selLine) alignSearchMatchPair(selLine, selEl);
                }
                renderAnnotations();
                repositionCharPopoverIfOpen();
              };
              if (vp) scrollToViewportNorm(vp, finishResync);
              else finishResync();
            });
          });
        } else if (vp) {
          scrollToViewportNorm(vp);
        }
      }
      syncOcrToggle();
      if (ocrPaneOpen) {
        syncOcrPage();
        scheduleIntelligentPrefetch();
        requestAnimationFrame(() => {
          if (!destroyed) {
            syncOcrFontSize();
            renderAnnotations();
          }
        });
      } else {
        renderAnnotations();
      }
    };

    const syncOcrForMode = () => {
      if (!ocrCorpusItem || msAutoOcrSuppressed) return;
      const shouldOpen =
        mode === 'iiif' &&
        (deepLinkHasOcrAnns ||
          (resumeView && typeof resumeView.ocrOpen === 'boolean'
            ? resumeView.ocrOpen
            : ocrPaneWanted()));
      setOcrPaneOpen(shouldOpen, false);
    };

    const jumpToOcrPage = (canvas) => {
      if (!(canvas >= 1) || canvas > iiifTotal) return;
      ensureStripCovers(canvas + 11);
      loadPage(canvas - 1);
    };

    // Finds out whether an OCR provider covers this item (external provider passed
    // in directly, or Gpura Corpus lookup for gpura.org items).
    const applyInitialOcrHighlight = () => {
      if (!initialOcrHighlight || !activeOcrProvider || mode !== 'iiif') return;
      if (!ocrPaneOpen) setOcrPaneOpen(true, false);
      ocrSearchQuery = initialOcrHighlight;
      pendingOcrSearchFocusCanvas = activeIdx + 1;
      setOcrSearchOpen(true, false);
      if (ocrSearchInputEl) ocrSearchInputEl.value = initialOcrHighlight;
      if (ocrSearchClearEl) ocrSearchClearEl.classList.remove('is-hidden');
      runOcrBookSearch(initialOcrHighlight, { jumpIfOffMatch: false });
    };

    const initOcrTextPane = () => {
      if (!hasIiif) return;
      if (deepLinkOcrMdUrl && MarkdownOcr) {
        loadCustomMarkdownFromUrl(deepLinkOcrMdUrl, {
          pageOffset: deepLinkOcrMdOffset,
          openPane: true,
          silent: true,
        });
      }
      if (builtinOcrProvider) {
        if (!customMdProvider) {
          activeOcrProvider = builtinOcrProvider;
          ocrCorpusItem = activeOcrProvider.id;
        }
        msAutoOcrSuppressed = Boolean(
          suppressAutoOcr &&
            builtinOcrProvider.trustTier === 'auto' &&
            !deepLinkHasOcrAnns &&
            !initialOcrHighlight &&
            !deepLinkOcrMdUrl
        );
        if (!customMdProvider) {
          updateModalOcrSourceCell(itemId, {
            providerLabel: msAutoOcrSuppressed
              ? `${builtinOcrProvider.sourceLabel} (hidden by default)`
              : builtinOcrProvider.sourceLabel,
            corpusId: builtinOcrProvider.sourceLabel === 'Gpura Corpus' ? ocrCorpusItem : '',
          });
        }
        syncOcrToggle();
        // Auto-load book index in background for Wikisource/BSB; only auto-open
        // when trust tier, search-hit highlight, or saved preference requests it.
        if (
          !customMdProvider &&
          !deepLinkOcrMdUrl &&
          !msAutoOcrSuppressed &&
          (builtinOcrProvider.defaultExpanded || deepLinkHasOcrAnns || ocrPaneWanted())
        ) {
          ensureOcrBook();
          syncOcrForMode();
        }
        if (!customMdProvider && !deepLinkOcrMdUrl && !msAutoOcrSuppressed && initialOcrHighlight) {
          applyInitialOcrHighlight();
        }
        return;
      }
      syncOcrToggle();
      if (!isGpuraItem || !itemSlug) return;
      const adopt = () => {
        if (destroyed) return;
        const corpusId = lookupOcrCorpusItem(itemSlug);
        if (!corpusId) return;
        const gpuraProvider = {
          id: corpusId,
          sourceLabel: 'Gpura Corpus',
          trustTier: 'curated',
          defaultExpanded: true,
          supportsExactSeq: true,
          loadBook: () => loadOcrBook(corpusId),
          loadPage: (_canvas, pageId) => loadOcrPage(corpusId, pageId),
          loadFullText: (book) => loadOcrBookFullText(corpusId, book),
        };
        builtinOcrProvider = gpuraProvider;
        refOcrBookPromise = null;
        refOcrPageCache.clear();
        if (customMdProvider && activeOcrProvider === customMdProvider) {
          // Built-in Gpura Corpus arrived while custom .md is active: upgrade alignment to Tier 1 boxes
          customMdProvider.invalidateAlignment();
          if (ocrPaneOpen && ocrPageCanvas > 0) {
            const curC = ocrPageCanvas;
            const mySeq = ++ocrLoadSeq;
            customMdProvider.loadPage(curC).then(
              (data) => {
                if (destroyed || mySeq !== ocrLoadSeq || activeOcrProvider !== customMdProvider || ocrPageCanvas !== curC) {
                  return;
                }
                if (data && data.lines && data.lines.length > 0) {
                  renderOcrPage(data, curC, { preserveSelection: true, preserveScroll: true });
                }
              },
              () => {}
            );
          }
          syncOcrSourceControl();
          return;
        }
        ocrCorpusItem = corpusId;
        activeOcrProvider = gpuraProvider;
        ensureOcrBook();
        updateModalOcrSourceCell(itemId, {
          providerLabel: activeOcrProvider.sourceLabel,
          corpusId,
        });
        syncOcrForMode();
        if (initialOcrHighlight) applyInitialOcrHighlight();
      };
      if (ocrIndexReady) {
        adopt();
        return;
      }
      loadOcrCorpusIndex().then(adopt, () => {});
    };

    if (ocrSrcBtn && ocrSrcPopEl) {
      ocrSrcBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setOcrSrcMenuOpen(ocrSrcPopEl.classList.contains('is-hidden'));
      });
      ocrSrcPopEl.addEventListener('click', (e) => {
        const pick = e.target.closest('[data-ocr-src-pick]');
        if (pick) {
          const which = pick.dataset.ocrSrcPick;
          if (which === 'builtin' && builtinOcrProvider) {
            msAutoOcrSuppressed = false;
            setOcrSrcMenuOpen(false);
            activateOcrProvider(builtinOcrProvider, { openPane: true });
          } else if (which === 'custom' && customMdProvider) {
            setOcrSrcMenuOpen(false);
            activateOcrProvider(customMdProvider, { openPane: true });
          }
          return;
        }
        const actBtn = e.target.closest('[data-ocr-src-action]');
        if (!actBtn) return;
        const act = actBtn.dataset.ocrSrcAction;
        if (act === 'pick-file' && ocrFileInputEl) {
          ocrFileInputEl.value = '';
          ocrFileInputEl.click();
        } else if (act === 'remove') {
          removeCustomMarkdown();
        } else if (act === 'off-dec' && customMdProvider) {
          customMdProvider.setPageOffset(customMdProvider.getPageOffset() - 1);
          activateOcrProvider(customMdProvider, { openPane: true });
        } else if (act === 'off-inc' && customMdProvider) {
          customMdProvider.setPageOffset(customMdProvider.getPageOffset() + 1);
          activateOcrProvider(customMdProvider, { openPane: true });
        } else if (act === 'off-here' && customMdProvider) {
          const cur = activeIdx + 1;
          const targetOff = customMdProvider.getPageOffset() === cur - 1 && cur > 1 ? 0 : cur - 1;
          customMdProvider.setPageOffset(targetOff);
          activateOcrProvider(customMdProvider, { openPane: true });
        } else if (act === 'pin-here' && customMdProvider) {
          customMdProvider.setSinglePageCanvas(activeIdx + 1);
          activateOcrProvider(customMdProvider, { openPane: true });
        }
      });
      ocrSrcPopEl.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-ocr-src-action="book"]');
        if (sel && customMdProvider) {
          customMdProvider.setActiveBookIdx(parseInt(sel.value, 10) || 0);
          activateOcrProvider(customMdProvider, { openPane: true });
        }
      });
      ocrSrcPopEl.addEventListener('submit', (e) => {
        const form = e.target.closest('[data-ocr-url-form]');
        if (!form) return;
        e.preventDefault();
        const inp = form.querySelector('.doc-ocr-url-input');
        loadCustomMarkdownFromUrl(inp ? inp.value : '', { openPane: true });
      });
    }
    if (ocrFileInputEl) {
      ocrFileInputEl.addEventListener('change', () => {
        const file = ocrFileInputEl.files && ocrFileInputEl.files[0];
        if (file) loadCustomMarkdownFromFile(file);
      });
    }
    if (ocrPaneEl) {
      let ocrDragDepth = 0;
      const isFileDrag = (e) =>
        Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
      ocrPaneEl.addEventListener('dragenter', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        ocrDragDepth += 1;
        ocrPaneEl.classList.add('is-drag-over');
      });
      ocrPaneEl.addEventListener('dragover', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      });
      ocrPaneEl.addEventListener('dragleave', () => {
        if (ocrDragDepth > 0) ocrDragDepth -= 1;
        if (ocrDragDepth === 0) ocrPaneEl.classList.remove('is-drag-over');
      });
      ocrPaneEl.addEventListener('drop', (e) => {
        if (!isFileDrag(e)) return;
        e.preventDefault();
        ocrDragDepth = 0;
        ocrPaneEl.classList.remove('is-drag-over');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) loadCustomMarkdownFromFile(file);
      });
    }

    ocrToggleBtn.addEventListener('click', () => setOcrPaneOpen(!ocrPaneOpen, true));
    ocrCopyBtn.addEventListener('click', async () => {
      if (!ocrPageData || ocrPageData.lines.length === 0) return;
      const effScript = getEffectiveOcrScriptMode(ocrPageData);
      const paragraphs = [];
      for (let r = 0; r < ocrPageData.regions.length; r++) {
        const outLines = [];
        for (let i = 0; i < ocrPageData.regions[r].lines.length; i++) {
          const orig = ocrPageData.regions[r].lines[i].text;
          if (effScript !== 'orig' && ScriptTranslit) {
            const xl = ScriptTranslit.transliterateText(orig, effScript);
            if (xl && xl !== orig) {
              if (ocrScriptReplace) {
                outLines.push(xl);
              } else {
                outLines.push(orig, xl);
              }
              continue;
            }
          }
          outLines.push(orig);
        }
        paragraphs.push(outLines.join('\n'));
      }
      await copyTextToClipboard(paragraphs.join('\n\n'));
      showViewerToast(`Text of page ${ocrPageCanvas} copied`);
    });

    if (ocrSizeDownBtn) {
      ocrSizeDownBtn.addEventListener('click', () => applyOcrFontScale(ocrFontScalePct - OCR_FONT_SCALE_STEP));
    }
    if (ocrSizeUpBtn) {
      ocrSizeUpBtn.addEventListener('click', () => applyOcrFontScale(ocrFontScalePct + OCR_FONT_SCALE_STEP));
    }
    if (ocrSizeResetBtn) {
      ocrSizeResetBtn.addEventListener('click', () => applyOcrFontScale(100));
    }

    if (ocrScriptBtn && ocrScriptPopEl) {
      ocrScriptBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setScriptMenuOpen(ocrScriptPopEl.classList.contains('is-hidden'));
      });
      ocrScriptPopEl.addEventListener('click', (e) => {
        const itemBtn = e.target.closest('[data-ocr-script]');
        if (!itemBtn) return;
        const nextMode = itemBtn.dataset.ocrScript || 'orig';
        ocrScriptMode = nextMode === 'ml' || nextMode === 'iso' ? nextMode : 'orig';
        setScriptMenuOpen(false);
        if (ocrPageRawData) {
          renderOcrPage(ocrPageRawData, ocrPageCanvas, { preserveSelection: true, preserveScroll: true });
        } else {
          syncOcrScriptControl();
        }
      });
    }
    if (ocrScriptReplaceEl) {
      ocrScriptReplaceEl.addEventListener('change', () => {
        ocrScriptReplace = Boolean(ocrScriptReplaceEl.checked);
        if (ocrPageRawData) {
          renderOcrPage(ocrPageRawData, ocrPageCanvas, { preserveSelection: true, preserveScroll: true });
        } else {
          syncOcrScriptControl();
        }
      });
    }

    // ---- Whole-document OCR search (with Mozhi 2 input + filtered carousel) ----
    let ocrSearchMozhi = null;
    const syncOcrSearchPlaceholder = (forcedMozhiOn) => {
      if (!ocrSearchInputEl) return;
      const mozhiOn =
        typeof forcedMozhiOn === 'boolean'
          ? forcedMozhiOn
          : Boolean(ocrSearchMozhi && ocrSearchMozhi.isEnabled());
      ocrSearchInputEl.placeholder = mozhiOn
        ? 'Search OCR (Mozhi 2: nyuuttan → ന്യൂട്ടൻ)…'
        : 'Search document OCR…';
    };

    ocrSearchMozhi = bindMozhiToggle({
      input: ocrSearchInputEl,
      btn: ocrSearchMozhiBtn,
      storageKey: STORAGE_KEY_MOZHI_OCR_SEARCH,
      eagerIfEnabled: false,
      onToggle: (on) => syncOcrSearchPlaceholder(on),
      onError: () => showViewerToast('Could not load Mozhi 2 engine (check internet connection)'),
    });
    syncOcrSearchPlaceholder();

    syncOcrSearchMeta = () => {
      if (!ocrSearchMetaEl || !ocrSearchNavEl) return;
      if (ocrSearchClearEl) {
        ocrSearchClearEl.classList.toggle('is-hidden', !(ocrSearchInputEl && ocrSearchInputEl.value));
      }
      if (!ocrSearchQuery) {
        ocrSearchMetaEl.classList.add('is-hidden');
        ocrSearchMetaEl.classList.remove('is-empty');
        ocrSearchMetaEl.textContent = '';
        ocrSearchNavEl.classList.add('is-hidden');
        if (ocrMatchPrevBtn) ocrMatchPrevBtn.disabled = true;
        if (ocrMatchNextBtn) ocrMatchNextBtn.disabled = true;
        return;
      }
      if (ocrSearchState === 'loading') {
        ocrSearchMetaEl.classList.remove('is-hidden', 'is-empty');
        ocrSearchMetaEl.textContent = 'Searching OCR…';
        ocrSearchNavEl.classList.add('is-hidden');
        return;
      }
      if (ocrSearchState === 'seq-error' || ocrSearchState === 'unsupported') {
        ocrSearchMetaEl.classList.remove('is-hidden');
        ocrSearchMetaEl.classList.add('is-empty');
        ocrSearchMetaEl.textContent = ocrSearchStatusMsg || 'Exact sequence search unavailable';
        ocrSearchNavEl.classList.add('is-hidden');
        if (ocrMatchPrevBtn) ocrMatchPrevBtn.disabled = true;
        if (ocrMatchNextBtn) ocrMatchNextBtn.disabled = true;
        return;
      }
      if (ocrSearchState === 'error') {
        ocrSearchMetaEl.classList.remove('is-hidden');
        ocrSearchMetaEl.classList.add('is-empty');
        ocrSearchMetaEl.textContent = 'OCR search failed';
        ocrSearchNavEl.classList.add('is-hidden');
        return;
      }
      const matches = ocrSearchResult.matches || [];
      const curCanvas = activeIdx + 1;
      const posIdx = matches.findIndex((m) => m.canvas === curCanvas);
      ocrSearchMetaEl.classList.remove('is-hidden');
      ocrSearchMetaEl.classList.toggle('is-empty', matches.length === 0);
      if (!matches.length) {
        ocrSearchMetaEl.textContent = '0 matches';
        ocrSearchNavEl.classList.add('is-hidden');
        if (ocrMatchPrevBtn) ocrMatchPrevBtn.disabled = true;
        if (ocrMatchNextBtn) ocrMatchNextBtn.disabled = true;
      } else {
        const pgLbl = matches.length === 1 ? '1 p' : `${matches.length} pp`;
        const hitLbl = ocrSearchResult.totalHits === 1 ? '1 hit' : `${ocrSearchResult.totalHits} hits`;
        ocrSearchMetaEl.textContent =
          posIdx >= 0 ? `${posIdx + 1}/${matches.length} pp · ${hitLbl}` : `${pgLbl} · ${hitLbl}`;
        ocrSearchNavEl.classList.toggle('is-hidden', matches.length <= 1);
        if (ocrMatchPrevBtn) ocrMatchPrevBtn.disabled = matches.length <= 1;
        if (ocrMatchNextBtn) ocrMatchNextBtn.disabled = matches.length <= 1;
      }
    };

    const jumpToOcrMatchCanvas = (canvas) => {
      if (!(canvas >= 1) || canvas > iiifTotal) return;
      pendingOcrSearchFocusCanvas = canvas;
      if (!ocrPaneOpen) setOcrPaneOpen(true, false);
      if (activeIdx === canvas - 1) {
        if (ocrPageData && ocrPageCanvas === canvas) {
          pendingOcrSearchFocusCanvas = 0;
          applyOcrSearchHighlightsToPage(true);
        } else {
          syncOcrPage();
        }
      } else {
        loadPage(canvas - 1);
      }
    };

    const stepOcrMatchPage = (delta) => {
      const matches = ocrSearchResult.matches || [];
      if (!matches.length) return;
      const curCanvas = activeIdx + 1;
      let pos = matches.findIndex((m) => m.canvas === curCanvas);
      if (pos < 0) {
        if (delta >= 0) {
          pos = matches.findIndex((m) => m.canvas > curCanvas);
          if (pos < 0) pos = 0;
        } else {
          for (let i = matches.length - 1; i >= 0; i--) {
            if (matches[i].canvas < curCanvas) {
              pos = i;
              break;
            }
          }
          if (pos < 0) pos = matches.length - 1;
        }
      } else {
        pos = (pos + delta + matches.length) % matches.length;
      }
      jumpToOcrMatchCanvas(matches[pos].canvas);
    };

    clearOcrSearch = ({ focusInput = false } = {}) => {
      clearTimeout(ocrSearchTimer);
      ocrSearchSeq++;
      ocrSearchQuery = '';
      ocrSearchState = 'idle';
      ocrSearchStatusMsg = '';
      ocrSearchResult = { query: '', matches: [], totalHits: 0, pageMap: new Map() };
      pendingOcrSearchFocusCanvas = 0;
      pendingOcrSearchAlignCanvas = 0;
      if (ocrSearchInputEl) ocrSearchInputEl.value = '';
      if (ocrSeqAc) ocrSeqAc.close(false, { silentDismiss: true });
      if (ocrSearchMozhi) ocrSearchMozhi.reset();
      restoreFullStrip();
      applyOcrSearchHighlightsToPage(false);
      syncOcrSearchMeta();
      if (focusInput && ocrSearchInputEl) ocrSearchInputEl.focus();
    };

    const runOcrBookSearch = async (rawVal, { jumpIfOffMatch = true } = {}) => {
      const cleaned = String(rawVal || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) {
        clearOcrSearch({ focusInput: false });
        return;
      }
      if (!activeOcrProvider || mode !== 'iiif') return;
      const mySeq = ++ocrSearchSeq;
      ocrSearchQuery = cleaned;
      ocrSearchStatusMsg = '';
      const failClosedFind = (nextState, msg) => {
        ocrSearchState = nextState;
        ocrSearchStatusMsg = msg;
        ocrSearchResult = { query: cleaned, matches: [], totalHits: 0, pageMap: new Map() };
        restoreFullStrip();
        applyOcrSearchHighlightsToPage(false);
        syncOcrSearchMeta();
      };
      const seqParsed = P.parseSeqExpression && /^seq:/i.test(cleaned) ? P.parseSeqExpression(cleaned) : null;
      if (seqParsed && !seqParsed.ok) {
        const msg = seqParsed.unknownScript
          ? `Unknown script "${seqParsed.unknownScript}"`
          : seqParsed.isEmpty
            ? 'Add token names after seq:'
            : `Unknown: ${seqParsed.unknown.join(', ')}`;
        failClosedFind('seq-error', msg);
        return;
      }
      if (cleaned.startsWith(':') && cleaned.length > 1 && !(P.matchOcrCharSpec && P.matchOcrCharSpec(cleaned))) {
        failClosedFind('seq-error', `Unknown preset ${cleaned}`);
        return;
      }
      const needsExactSeq = Boolean(P.isExactSeqQuery && P.isExactSeqQuery(cleaned));
      if (!ocrBookFullTextCache.has(activeOcrProvider.id)) {
        ocrSearchState = 'loading';
        syncOcrSearchMeta();
      }
      try {
        if (needsExactSeq) {
          const canExact =
            typeof activeOcrProvider.canSearchExactSeq === 'function'
              ? await activeOcrProvider.canSearchExactSeq()
              : activeOcrProvider.supportsExactSeq !== false && typeof activeOcrProvider.searchBook !== 'function';
          if (destroyed || mySeq !== ocrSearchSeq) return;
          if (!canExact) {
            failClosedFind('unsupported', 'Exact sequence search unavailable for remote-indexed IA text');
            return;
          }
        }
        const book = ocrBook || (await activeOcrProvider.loadBook());
        if (destroyed || mySeq !== ocrSearchSeq) return;
        if (!ocrBook) {
          ocrBook = book;
          syncThumbOcrBadges();
        }
        let rawRes;
        if (typeof activeOcrProvider.searchBook === 'function') {
          rawRes = await activeOcrProvider.searchBook(cleaned);
        } else {
          let fullPagesPromise = ocrBookFullTextCache.get(activeOcrProvider.id);
          if (!fullPagesPromise) {
            fullPagesPromise = Promise.resolve(activeOcrProvider.loadFullText(book));
            fullPagesPromise.catch(() => ocrBookFullTextCache.delete(activeOcrProvider.id));
            ocrBookFullTextCache.set(activeOcrProvider.id, fullPagesPromise);
          }
          const fullPages = await fullPagesPromise;
          if (destroyed || mySeq !== ocrSearchSeq) return;
          rawRes = P.searchOcrBookPages(fullPages, cleaned);
        }
        if (destroyed || mySeq !== ocrSearchSeq) return;
        // Restrict matches to valid IIIF canvases of this viewer
        const validMatches = rawRes.matches.filter((m) => m.canvas >= 1 && m.canvas <= iiifTotal);
        const pageMap = new Map();
        let totalHits = 0;
        for (let i = 0; i < validMatches.length; i++) {
          pageMap.set(validMatches[i].canvas, validMatches[i]);
          totalHits += validMatches[i].hits;
        }
        ocrSearchResult = { query: cleaned, matches: validMatches, totalHits, pageMap };
        ocrSearchState = 'ready';
        renderFilteredStrip(validMatches, cleaned);
        syncOcrSearchMeta();

        const curCanvas = activeIdx + 1;
        if (validMatches.length > 0) {
          if (pageMap.has(curCanvas)) {
            pendingOcrSearchFocusCanvas = curCanvas;
            if (!ocrPaneOpen) setOcrPaneOpen(true, false);
            if (ocrPageData && ocrPageCanvas === curCanvas) {
              pendingOcrSearchFocusCanvas = 0;
              applyOcrSearchHighlightsToPage(true);
            }
          } else if (jumpIfOffMatch) {
            const nextMatch = validMatches.find((m) => m.canvas >= curCanvas) || validMatches[0];
            jumpToOcrMatchCanvas(nextMatch.canvas);
          }
        } else {
          applyOcrSearchHighlightsToPage(false);
        }
      } catch (_) {
        if (destroyed || mySeq !== ocrSearchSeq) return;
        ocrSearchState = 'error';
        syncOcrSearchMeta();
      }
    };

    if (ocrSearchInputEl) {
      const scheduleOcrSearch = () => {
        if (ocrSearchClearEl) {
          ocrSearchClearEl.classList.toggle('is-hidden', !ocrSearchInputEl.value);
        }
        clearTimeout(ocrSearchTimer);
        if (ocrSeqAc && ocrSeqAc.isDraftActive()) return;
        const rawVal = ocrSearchInputEl.value;
        if (!String(rawVal || '').trim()) {
          clearOcrSearch({ focusInput: false });
          return;
        }
        // Pre-warm Mozhi engine if enabled on first focus/typing
        if (ocrSearchMozhi && ocrSearchMozhi.isEnabled()) ocrSearchMozhi.ensureLoaded();
        ocrSearchTimer = setTimeout(() => {
          if (!destroyed) runOcrBookSearch(ocrSearchInputEl.value, { jumpIfOffMatch: true });
        }, 180);
      };
      ocrSearchInputEl.addEventListener('focus', () => {
        if (ocrSearchMozhi && ocrSearchMozhi.isEnabled()) ocrSearchMozhi.ensureLoaded();
        // Pre-warm Gpura Corpus TEI cache on focus so first search feels instantaneous
        if (
          activeOcrProvider &&
          activeOcrProvider.sourceLabel === 'Gpura Corpus' &&
          ocrCorpusItem &&
          !ocrBookFullTextCache.has(ocrCorpusItem)
        ) {
          loadOcrBookFullText(ocrCorpusItem, ocrBook).catch(() => {});
        }
      });
      if (SeqAutocomplete) {
        ocrSeqAc = SeqAutocomplete.createSeqAutocomplete({
          input: ocrSearchInputEl,
          button: ocrSearchSeqBtn,
          mountEl: viewerSection || document.body,
          P,
          isMainBar: false,
          getAnchorEl: () => (ocrSearchWrapEl && ocrSearchWrapEl.querySelector('.doc-ocr-search-box')) || ocrSearchInputEl,
          mozhiCtrl: ocrSearchMozhi,
          onBeforeOpen: () => {
            setMoreMenuOpen(false);
            setScriptMenuOpen(false);
            setOcrSrcMenuOpen(false);
            if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
          },
          onDraftUpdate: (val) => {
            if (ocrSearchClearEl) ocrSearchClearEl.classList.toggle('is-hidden', !val);
          },
          onCommit: (val) => {
            clearTimeout(ocrSearchTimer);
            runOcrBookSearch(val, { jumpIfOffMatch: true });
          },
          onDismiss: (val) => {
            if (ocrSearchClearEl) ocrSearchClearEl.classList.toggle('is-hidden', !val);
            if (String(val || '').replace(/\s+/g, ' ').trim() !== ocrSearchQuery) {
              scheduleOcrSearch();
            }
          },
        });
      }
      ocrSearchInputEl.addEventListener('input', scheduleOcrSearch);
      ocrSearchInputEl.addEventListener('compositionend', scheduleOcrSearch);
      ocrSearchInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          clearTimeout(ocrSearchTimer);
          const curVal = String(ocrSearchInputEl.value || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!curVal) {
            clearOcrSearch({ focusInput: false });
            return;
          }
          if (ocrSearchState === 'ready' && ocrSearchQuery === curVal && ocrSearchResult.matches.length) {
            stepOcrMatchPage(e.shiftKey ? -1 : 1);
          } else {
            runOcrBookSearch(curVal, { jumpIfOffMatch: true });
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (ocrSearchInputEl.value || ocrSearchQuery) {
            clearOcrSearch({ focusInput: false });
          } else {
            setOcrSearchOpen(false);
          }
          ocrSearchInputEl.blur();
        }
      });
    }
    if (ocrSearchClearEl) {
      ocrSearchClearEl.addEventListener('click', () => clearOcrSearch({ focusInput: true }));
    }
    if (ocrMatchPrevBtn) {
      ocrMatchPrevBtn.addEventListener('click', () => stepOcrMatchPage(-1));
    }
    if (ocrMatchNextBtn) {
      ocrMatchNextBtn.addEventListener('click', () => stepOcrMatchPage(1));
    }

    ocrBodyEl.addEventListener('pointerdown', (e) => {
      if (activeTool !== 'pan') return;
      if (selectedAnnotIdx >= 0 && !(e.target.closest && e.target.closest('.annot-mark, .annot-handle, .doc-char-win'))) {
        selectedAnnotIdx = -1;
        renderAnnotations();
      }
    });
    ocrBodyEl.addEventListener('click', async (e) => {
      if (e.target.closest && e.target.closest('.annot-mark, .annot-handle, .doc-char-win')) return;
      const jumpBtn = e.target.closest('[data-ocr-jump]');
      if (jumpBtn) {
        jumpToOcrPage(Number(jumpBtn.dataset.ocrJump));
        return;
      }
      const actionBtn = e.target.closest('[data-ocr-action]');
      if (actionBtn) {
        if (actionBtn.dataset.ocrAction === 'retry' && ocrErrorRetry) {
          const retry = ocrErrorRetry;
          ocrErrorRetry = null;
          retry();
        } else if (actionBtn.dataset.ocrAction === 'copy-error') {
          await copyTextToClipboard(ocrErrorLine);
          showViewerToast('Error message copied');
        } else if (actionBtn.dataset.ocrAction === 'toggle-raw' && ocrPageRawData) {
          ocrShowRaw = !ocrShowRaw;
          renderOcrPage(ocrPageRawData, ocrPageCanvas, {
            preserveSelection: true,
            preserveScroll: true,
          });
        } else if (actionBtn.dataset.ocrAction === 'pick-md-file' && ocrFileInputEl) {
          ocrFileInputEl.value = '';
          ocrFileInputEl.click();
        } else if (actionBtn.dataset.ocrAction === 'show-raw-ms' && builtinOcrProvider) {
          msAutoOcrSuppressed = false;
          activateOcrProvider(builtinOcrProvider, { openPane: true });
        }
        return;
      }
      const lineEl = e.target.closest('.ocr-line');
      if (!lineEl) return;
      // Leave the selection alone when the reader is selecting text to copy or inspect
      if (window.getSelection && String(window.getSelection())) return;
      selectOcrLine(lineEl.dataset.line, 'text');
    });
    ocrBodyEl.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('[data-ocr-action="pick-md-file"]')) {
        e.preventDefault();
        if (ocrFileInputEl) {
          ocrFileInputEl.value = '';
          ocrFileInputEl.click();
        }
      }
    });
    ocrBodyEl.addEventListener('submit', (e) => {
      const form = e.target.closest('[data-ocr-url-form]');
      if (!form) return;
      e.preventDefault();
      const inp = form.querySelector('.doc-ocr-url-input');
      loadCustomMarkdownFromUrl(inp ? inp.value : '', { openPane: true });
    });
    if (ocrFilterBarEl) {
      ocrFilterBarEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ocr-action]');
        if (!btn) return;
        if (btn.dataset.ocrAction === 'open-src') {
          e.stopPropagation();
          setOcrSrcMenuOpen(true);
          return;
        }
        if (btn.dataset.ocrAction === 'toggle-raw' && ocrPageRawData) {
          ocrShowRaw = !ocrShowRaw;
          renderOcrPage(ocrPageRawData, ocrPageCanvas, {
            preserveSelection: true,
            preserveScroll: true,
          });
        }
      });
    }
    ocrBodyEl.addEventListener('mouseover', (e) => {
      if (activeTool !== 'pan') return;
      const lineEl = e.target.closest('.ocr-line');
      setOcrHover(lineEl ? lineEl.dataset.line : '');
    });
    ocrBodyEl.addEventListener('mouseleave', () => setOcrHover(''));

    // Scan side: find the line under the pointer from its position, so this works
    // whether the event lands on the image, the annotation layer, or the stage.
    const ocrScanPointActive = (e) =>
      ocrPaneOpen &&
      activeTool === 'pan' &&
      !dragState &&
      !(e.target.closest && e.target.closest('.annot-mark, .annot-handle, .doc-char-win'));

    stageEl.addEventListener('pointermove', (e) => {
      if (!ocrPaneOpen) return;
      ocrPointer = ocrScanPointActive(e) ? { x: e.clientX, y: e.clientY } : null;
      if (ocrHoverRaf) return;
      ocrHoverRaf = requestAnimationFrame(() => {
        ocrHoverRaf = 0;
        if (destroyed) return;
        const line = ocrPointer ? ocrLineAtClientPoint(ocrPointer.x, ocrPointer.y) : null;
        setOcrHover(line ? line.id : '');
      });
    });
    stageEl.addEventListener('pointerleave', () => {
      ocrPointer = null;
      setOcrHover('');
    });
    stageEl.addEventListener('pointerdown', (e) => {
      ocrDownPt = { x: e.clientX, y: e.clientY };
    });
    stageEl.addEventListener('click', (e) => {
      if (!ocrScanPointActive(e)) return;
      // A drag (panning the zoomed page) is not a click on a line
      if (ocrDownPt && Math.hypot(e.clientX - ocrDownPt.x, e.clientY - ocrDownPt.y) > 5) return;
      const line = ocrLineAtClientPoint(e.clientX, e.clientY);
      if (line) selectOcrLine(line.id, 'scan');
    });

    // Save the exact page, viewport, OCR scroll, and modal state whenever the user leaves this book
    const persistBookView = () => {
      if (destroyed) return;
      persistScanAdjustNow();
      saveBookViewState(itemId, {
        mode: mode === 'iiif' ? 'iiif' : 'pdf',
        page: currentPageNum(),
        zoom: zoomPct,
        viewport: getViewportCenterNorm(),
        ocrOpen: ocrPaneOpen,
        ocrScrollTop: ocrScrollEl ? Math.round(ocrScrollEl.scrollTop) : 0,
        ocrAlignPadTop,
        ocrAlignPadBottom,
        expanded: isExpanded(),
        modalScrollTop: modalScrollEl ? Math.round(modalScrollEl.scrollTop) : 0,
        // Turned pages, by 1-based page number: { "60": 90 }
        rot: pageRotations.size
          ? Object.fromEntries(Array.from(pageRotations, ([idx, deg]) => [String(idx + 1), deg]))
          : undefined,
      });
    };
    window.addEventListener('pagehide', persistBookView);

    activeViewerControls = {
      isFullscreen: isViewerFullscreen,
      exitFullscreen,
      getCurrentPage: currentPageNum,
      getViewState: () => ({
        page: activeIdx + 1,
        zoom: zoomPct,
        fullscreen: isViewerFullscreen(),
      }),
      getSuggestContext: getViewerSuggestContext,
      setOcrSourceHighlight: (src) => {
        if (!destroyed) setOcrSourceHighlight(src);
      },
      toggleOcrSourceHighlight: (src) => {
        if (!destroyed) setOcrSourceHighlight(src && src === ocrSourceHighlight ? '' : src);
      },
      getFontContext: () =>
        !destroyed && ocrCorpusItem && mode === 'iiif' && ocrPaneOpen ? getOcrFontContext() : null,
      getFontAnchorRects: () => ({
        resizerRect: !destroyed && ocrResizerEl ? ocrResizerEl.getBoundingClientRect() : null,
        sideBySide: !destroyed && ocrIsSideBySide(),
      }),
      closePopovers: () => {
        if (destroyed) return;
        setMoreMenuOpen(false);
        setScriptMenuOpen(false);
        setOcrSrcMenuOpen(false);
        setAdjustPanelOpen(false);
        if (ocrSeqAc && ocrSeqAc.isOpen()) ocrSeqAc.close(false, { silentDismiss: true });
      },
      showToast: showViewerToast,
      onOcrScaleChange: (pct) => {
        if (destroyed) return;
        syncOcrScaleButtons(pct);
        if (ocrPaneOpen) {
          requestAnimationFrame(() => {
            if (!destroyed) renderAnnotations();
          });
        }
      },
      onFontChange: () => {
        if (destroyed) return;
        syncOcrFontControl();
        requestAnimationFrame(() => {
          if (!destroyed) renderAnnotations();
        });
      },
      toggleAnnotTool: (tool) => {
        if (pdfUseNative) return false;
        const normalized = tool === 'l' ? 'u' : tool;
        if (normalized === 'c') {
          setActiveTool(activeTool === 't' && nextTextDefaultsToChars ? 'pan' : 'c');
          return true;
        }
        setActiveTool(normalized === activeTool && !nextTextDefaultsToChars ? 'pan' : normalized);
        return true;
      },
      stepPage: (delta) => {
        if (!pdfUseNative) loadPage(activeIdx + delta, false, 'coalesce');
      },
      scrollScanByKey: (dir, kind) => {
        if (destroyed || pdfUseNative || !stageEl) return false;
        handoffScrollSyncTo('scan');
        const stepPx =
          kind === 'page'
            ? Math.max(120, Math.round(stageEl.clientHeight * 0.85))
            : Math.max(64, Math.round(stageEl.clientHeight * 0.16));
        stageEl.scrollBy({ top: dir * stepPx, behavior: ocrScrollBehavior });
        return true;
      },
      isStageFocused: () => Boolean(!destroyed && stageEl && document.activeElement === stageEl),
      jumpToPage: (pageNum) => {
        if (destroyed) return false;
        const maxPages = mode === 'iiif' ? iiifTotal : totalPages || 99999;
        const targetIdx = Math.max(0, Math.min(Math.max(0, maxPages - 1), (Number(pageNum) || 1) - 1));
        if (pdfUseNative && hasIiif) {
          activeIdx = targetIdx;
          activateMode('iiif', true);
          return true;
        }
        if (pdfUseNative) return false;
        loadPage(targetIdx, false, 'none');
        return true;
      },
      applyDeepLinkState: (dl) => {
        if (destroyed || !dl) return;
        suppressUrlSyncUntil = Date.now() + 500;
        clearTimeout(urlSyncTimer);
        urlSyncTimer = null;
        closeAnyTextEditor(true);
        hideCharPopover();
        selectedAnnotIdx = -1;

        annotations.length = 0;
        if (Array.isArray(dl.annotations)) {
          const cloned = AnnotHistory
            ? AnnotHistory.cloneAnnotations(dl.annotations)
            : dl.annotations.map((a) => ({ ...a }));
          cloned.forEach((a) => annotations.push(a));
        }
        if (annotHistory) annotHistory.reset(annotations, dl.page || 1);
        syncUndoRedoButtons();
        setAnnotDrawerOpen(annotations.length > 0);

        const wantFs = Boolean(dl.fullscreen);
        if (wantFs !== isViewerFullscreen()) {
          if (wantFs) enterFullscreen(false);
          else exitFullscreen();
        }

        const nextMode =
          dl.viewMode === 'pdf' && hasPdf
            ? 'pdf'
            : hasIiif
              ? 'iiif'
              : hasPdf
                ? 'pdf'
                : mode;
        const maxPages = nextMode === 'iiif' ? iiifTotal : totalPages || 99999;
        const targetIdx = Math.max(0, Math.min(Math.max(0, maxPages - 1), (dl.page || 1) - 1));
        const targetZoom = Math.max(
          DOC_ZOOM_MIN,
          Math.min(DOC_ZOOM_MAX, Number(dl.zoom) || 100)
        );
        setLinkedPageRotation({ page: targetIdx + 1, rotation: dl.rotation });
        if (nextMode === mode && targetIdx === displayedIdx) {
          setDisplayedPageRotation(pageRotations.get(targetIdx) || 0, false);
        }
        pendingViewport = dl.viewport ? { ...dl.viewport } : null;
        pendingDeepOcrLineIdx = Number.isInteger(dl.ocrLineIdx) ? dl.ocrLineIdx : -1;
        pendingDeepOcrSel = dl.ocrSel ? { ...dl.ocrSel } : null;
        activeDeepLink = dl;
        if (dl.ocrMdUrl && MarkdownOcr) {
          const sameCustom =
            customMdProvider &&
            customMdProvider.kind === 'url' &&
            customMdProvider.url === MarkdownOcr.normalizeMarkdownUrl(dl.ocrMdUrl).url;
          if (!sameCustom) {
            loadCustomMarkdownFromUrl(dl.ocrMdUrl, {
              pageOffset: dl.ocrMdOffset || 0,
              openPane: true,
              silent: true,
            });
          } else if (activeOcrProvider !== customMdProvider) {
            activateOcrProvider(customMdProvider, { openPane: true });
          }
        }

        if (nextMode !== mode) {
          activeIdx = targetIdx;
          if (targetZoom !== zoomPct) {
            applyZoom(targetZoom, undefined, undefined, Boolean(pendingViewport));
          }
          activateMode(nextMode, true);
        } else {
          if (targetZoom !== zoomPct) {
            applyZoom(targetZoom, undefined, undefined, Boolean(pendingViewport));
          }
          if (targetIdx !== activeIdx) {
            loadPage(targetIdx, true, 'none');
          } else if (pendingViewport) {
            consumePendingViewportRestore(maybeApplyPendingDeepOcrState);
          } else {
            if (targetZoom === 100) {
              scrollActivePageToTop(false);
            }
            maybeApplyPendingDeepOcrState();
          }
        }
        renderAnnotations();
      },
      canStepPage: () =>
        !pdfUseNative && ((mode === 'iiif' && iiifTotal > 1) || (mode === 'pdf' && totalPages > 1)),
      zoomBy: (delta) => {
        if (!pdfUseNative) applyZoom(stepZoomPct(zoomPct, delta >= 0 ? 1 : -1));
      },
      resetZoom: () => {
        if (!pdfUseNative) toggleFitMode();
      },
      rotateBy: (deltaDeg) => {
        if (pdfUseNative) return false;
        rotatePageBy(deltaDeg);
        return true;
      },
      undoAnnotation: undoPageAnnotation,
      redoAnnotation: redoPageAnnotation,
      deleteSelectedAnnotation,
      closeTextEditorIfOpen: () => {
        if (ocrSeqAc && ocrSeqAc.isOpen()) {
          ocrSeqAc.close(true, { markDismissed: true, revertAutoColon: true });
          return true;
        }
        if (moreMenu && !moreMenu.classList.contains('is-hidden')) {
          setMoreMenuOpen(false);
          return true;
        }
        if (ocrScriptPopEl && !ocrScriptPopEl.classList.contains('is-hidden')) {
          setScriptMenuOpen(false);
          return true;
        }
        if (ocrSrcPopEl && !ocrSrcPopEl.classList.contains('is-hidden')) {
          setOcrSrcMenuOpen(false);
          return true;
        }
        if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) {
          siteFontPickerCtrl.close(true);
          return true;
        }
        if (isAdjustPanelOpen()) {
          setAdjustPanelOpen(false);
          return true;
        }
        if (charEditState) {
          closeCharWinEdit(false);
          return true;
        }
        if (ocrCharPopoverEl && !ocrCharPopoverEl.classList.contains('is-hidden')) {
          hideCharPopover();
          return true;
        }
        if (ocrSearchQuery) {
          clearOcrSearch({ focusInput: false });
          return true;
        }
        if (ocrSearchOpen) {
          setOcrSearchOpen(false);
          return true;
        }
        if (activeTool !== 'pan') {
          setActiveTool('pan');
          return true;
        }
        if (selectedAnnotIdx >= 0) {
          selectedAnnotIdx = -1;
          renderAnnotations();
          return true;
        }
        if (annotBarEl && !annotBarEl.classList.contains('is-hidden')) {
          setAnnotDrawerOpen(false);
          return true;
        }
        return false;
      },
      cleanup: () => {
        persistBookView();
        destroyed = true;
        clearTimeout(scanFilterTimer);
        persistScanAdjustNow();
        hideCharPopover();
        if (popDragCancel) popDragCancel();
        closeAnyTextEditor(true);
        if (charCardsLayerEl) charCardsLayerEl.innerHTML = '';
        if (ocrSeqAc) ocrSeqAc.destroy();
        if (ocrSearchMozhi) ocrSearchMozhi.detach();
        if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
        clearTimeout(ocrSearchTimer);
        window.removeEventListener('pagehide', persistBookView);
        document.removeEventListener('pointerdown', onAdjustOutsidePointerDown, true);
        document.removeEventListener('pointerdown', onTextEditorOutsidePointerDown, true);
        document.removeEventListener('click', onStageClickSuppress, true);
        document.removeEventListener('click', onDocClickClearOcrSource, true);
        document.removeEventListener('click', onDocOutsideClick);
        document.removeEventListener('selectionchange', onSelectionChange);
        if (modalScrollEl) modalScrollEl.removeEventListener('scroll', onModalScroll);
        clearTimeout(fsToastTimer);
        neighborSyncSeq++;
        clearTimeout(urlSyncTimer);
        clearTimeout(pdfCanvasRenderTimer);
        clearTimeout(ocrLoadingTimer);
        clearTimeout(charPopTimer);
        clearTimeout(pageLoaderTimer);
        clearTimeout(iiifPrefetchTimer);
        clearIiifTiles();
        clearTimeout(thumbHoverTimer);
        clearTimeout(stripDeferTimer);
        cancelPdfPrefetch();
        iiifImgCache.clear();
        iiifInflight.clear();
        pdfCanvasCache.forEach((entry) => {
          if (entry && entry.canvas) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
          }
        });
        pdfCanvasCache.clear();
        if (ocrHoverRaf) {
          cancelAnimationFrame(ocrHoverRaf);
          ocrHoverRaf = 0;
        }
        if (zoomScrollRaf) {
          cancelAnimationFrame(zoomScrollRaf);
          zoomScrollRaf = 0;
        }
        if (bridgeScrollRaf) {
          cancelAnimationFrame(bridgeScrollRaf);
          bridgeScrollRaf = 0;
        }
        if (annotResizeRaf) {
          cancelAnimationFrame(annotResizeRaf);
          annotResizeRaf = 0;
        }
        if (surfaceResizeObserver) {
          surfaceResizeObserver.disconnect();
          surfaceResizeObserver = null;
        }
        if (stripObserver) {
          stripObserver.disconnect();
          stripObserver = null;
        }
        if (pdfRenderTask) {
          try {
            pdfRenderTask.cancel();
          } catch (_) {}
          pdfRenderTask = null;
        }
        if (pdfDoc) {
          try {
            pdfDoc.destroy();
          } catch (_) {}
          pdfDoc = null;
        }
        document.removeEventListener('fullscreenchange', onFsChange);
        exitFullscreen();
      },
    };

    // Initial mount (honoring deep-link or remembered per-book reading position)
    const startPage =
      deepLink && deepLink.page
        ? deepLink.page
        : resumeView && resumeView.page
          ? resumeView.page
          : annotations.length > 0
            ? annotations[0].page
            : 1;
    const startIdx = Math.max(0, startPage - 1);
    if (annotations.length > 0) {
      setAnnotDrawerOpen(true);
    }
    if (hasIiif) {
      if (startIdx >= shownThumbs) {
        shownThumbs = Math.min(iiifTotal, startIdx + 12);
      }
      initInfiniteStrip();
    }
    if (deepLink && deepLink.fullscreen) {
      // Apply fullscreen layout BEFORE measuring/restoring stage scroll position
      enterFullscreen(false);
    } else if (
      deepLink &&
      !deepLink.silent &&
      (startPage > 1 ||
        zoomPct !== 100 ||
        pendingViewport ||
        annotations.length > 0 ||
        pendingDeepOcrLineIdx >= 0 ||
        pendingDeepOcrSel)
    ) {
      requestAnimationFrame(() => {
        if (!destroyed && viewerSection) {
          viewerSection.scrollIntoView({ block: 'start' });
        }
      });
    } else if (
      resumeView &&
      (resumeView.modalScrollTop > 40 || startPage > 1 || zoomPct !== 100 || pendingViewport)
    ) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (destroyed) return;
          if (modalScrollEl && resumeView.modalScrollTop > 40) {
            modalScrollEl.scrollTop = resumeView.modalScrollTop;
          } else if (viewerSection) {
            viewerSection.scrollIntoView({ block: 'start' });
          }
        });
      });
    }
    activeIdx = startIdx;
    applyZoom(zoomPct, undefined, undefined, Boolean(pendingViewport));
    initOcrTextPane();
    activateMode(mode, true);
    renderAnnotations();
    viewerMounted = true;
    suppressUrlSyncUntil = Date.now() + 500;
    if (!fromPopstate) {
      syncLiveViewerUrl({ push: false });
    }
    if (hasIiif && initialStripDeferred) {
      stripDeferTimer = setTimeout(flushDeferredStrip, 650);
    }

    if (
      deepLink &&
      !deepLink.silent &&
      (annotations.length > 0 ||
        zoomPct !== 100 ||
        pendingViewport ||
        pendingDeepOcrLineIdx >= 0 ||
        pendingDeepOcrSel)
    ) {
      const bits = [`p. ${startPage}`];
      if (zoomPct !== 100) bits.push(`${zoomPct}%`);
      if (annotations.length > 0) {
        bits.push(`${annotations.length} ${annotations.length === 1 ? 'annotation' : 'annotations'}`);
      }
      if (pendingDeepOcrSel) {
        bits.push('OCR highlight');
      } else if (pendingDeepOcrLineIdx >= 0) {
        bits.push('line aligned');
      }
      showViewerToast(`Shared link · ${bits.join(' · ')}`);
    }
  }

  function renderMetaCell(label, valueHtml, spanWide, extraClass) {
    const cls = `meta-cell${spanWide ? ' is-wide' : ''}${extraClass ? ' ' + extraClass : ''}`;
    return `<div class="${cls}"><div class="meta-k">${escapeHtml(label)}</div><div class="meta-v">${valueHtml}</div></div>`;
  }

  /**
   * Details cell for a copy of a UB Tübingen Hermann Gundert Portal object.
   * Links the original OpenDigi record by its shelfmark id, plus its DOI and
   * URN, so a scan mirrored on archive.org, Commons, Wikisource, or
   * Granthappura still credits the holding library and can be cited durably.
   */
  function renderHoldingLibraryCellHtml(it) {
    if (!it || !it.tueId) return '';
    const notice = getSourceNoticeText('tueb');
    const openDigiUrl = `https://opendigi.ub.uni-tuebingen.de/opendigi/${encodeURIComponent(it.tueId)}`;
    const openDigiTitle = notice
      ? `Original record at UB Tübingen OpenDigi. ${notice}`
      : 'Open the original record at UB Tübingen OpenDigi';
    const parts = [
      `<a class="modal-ext-inline" href="${escapeHtml(openDigiUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(openDigiTitle)}">UB Tübingen ${escapeHtml(it.tueId)} ↗</a>`,
    ];
    if (it.doi) {
      parts.push(
        `<a class="modal-ext-inline" href="https://doi.org/${escapeHtml(encodeURI(it.doi))}" target="_blank" rel="noopener noreferrer" title="Persistent DOI of the Tübingen original">doi:${escapeHtml(it.doi)} ↗</a>`
      );
    }
    if (it.urn) {
      parts.push(
        `<a class="modal-ext-inline" href="https://nbn-resolving.org/${escapeHtml(encodeURI(it.urn))}" target="_blank" rel="noopener noreferrer" title="Persistent URN of the Tübingen original: ${escapeHtml(it.urn)}">URN ↗</a>`
      );
    }
    return parts.join(' · ');
  }

  const OCR_SOURCE_SHORT_LABELS = {
    gpura: 'Granthappura OCR',
    sarvam: 'Sarvam Vision',
    ai: 'Vision LLM fallback',
    tesseract: 'Tesseract fallback',
    reviewed: 'AI-reviewed',
  };

  function formatOcrSourceCounts(counts, opts) {
    if (!counts || typeof counts !== 'object') return null;
    const entries = Object.entries(counts)
      .map(([key, n]) => [key, Number(n)])
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    const showPct = Boolean(opts && opts.showPct) && entries.length > 1;
    const interactive = Boolean(opts && opts.interactive);
    const providerLabel = String((opts && opts.providerLabel) || '').trim();
    const html = entries
      .map(([key, n]) => {
        const isGenericProviderKey =
          key === 'ia-ocr' || key === 'wikisource' || key === 'hocr' || key === 'custom-md';
        const label =
          (isGenericProviderKey && providerLabel) ||
          OCR_SOURCE_SHORT_LABELS[key] ||
          OCR_SOURCE_LABELS[key] ||
          key;
        const fullLabel = isGenericProviderKey ? '' : OCR_SOURCE_LABELS[key] || '';
        let text = label;
        if (entries.length > 1) {
          if (!showPct) {
            text = `${n.toLocaleString()} ${label}`;
          } else {
            const pct = (n * 100) / total;
            const pctStr = pct < 1 ? '<1%' : `${Math.round(pct)}%`;
            text = `${n.toLocaleString()} ${label} (${pctStr})`;
          }
        }
        const tipAttr = fullLabel ? ` title="${escapeHtml(fullLabel)}"` : '';
        if (!interactive) {
          return fullLabel && fullLabel !== label
            ? `<span${tipAttr}>${escapeHtml(text)}</span>`
            : escapeHtml(text);
        }
        const hasSwatch = Object.prototype.hasOwnProperty.call(OCR_SOURCE_SHORT_LABELS, key);
        const dot = hasSwatch ? '<span class="meta-ocr-dot" aria-hidden="true"></span>' : '';
        return `<button type="button" class="meta-ocr-src" aria-pressed="false" data-ocr-src="${escapeHtml(key)}"${tipAttr}>${dot}${escapeHtml(text)}</button>`;
      })
      .join(', ');
    return { total, html };
  }

  function syncModalOcrSourceButtons(activeSrc) {
    const cell = document.querySelector('#modal-meta-grid [data-meta-key="ocr-source"]');
    if (!cell) return;
    cell.querySelectorAll('.meta-ocr-src').forEach((btn) => {
      const on = Boolean(activeSrc) && btn.dataset.ocrSrc === activeSrc;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  }

  function updateModalOcrSourceCell(itemId, info) {
    if (state.modalItemId !== itemId || !info) return;
    const metaGrid = document.getElementById('modal-meta-grid');
    if (!metaGrid) return;
    const corpusEntry =
      info.corpusId && ocrIndexReady && ocrIndexReady.byId ? ocrIndexReady.byId.get(info.corpusId) : null;
    const pageInfo = formatOcrSourceCounts(info.pageSourceCounts, {
      interactive: Boolean(info.corpusId),
      providerLabel: info.providerLabel || '',
    });
    const bookInfo = corpusEntry ? formatOcrSourceCounts(corpusEntry.sources, { showPct: true }) : null;
    const fmtLines = (n) => `${n.toLocaleString()} ${n === 1 ? 'line' : 'lines'}`;

    const lines = [];
    if (pageInfo) {
      lines.push(
        `<div class="meta-v-line"><span class="meta-v-label">This page (${escapeHtml(fmtLines(pageInfo.total))}):</span> ${pageInfo.html}</div>`
      );
    }
    if (bookInfo) {
      const scope = [];
      if (corpusEntry.pages && corpusEntry.pages_total) {
        scope.push(`${corpusEntry.pages}/${corpusEntry.pages_total} pp.`);
      }
      scope.push(fmtLines(Number(corpusEntry.lines) || bookInfo.total));
      lines.push(
        `<div class="meta-v-line"><span class="meta-v-label">Whole book (${escapeHtml(scope.join(', '))}):</span> ${bookInfo.html}</div>`
      );
    } else if (!pageInfo && info.providerLabel) {
      lines.push(escapeHtml(info.providerLabel));
    }
    if (!lines.length) return;

    const headNotes = [];
    if (info.corpusId) {
      const corpusUrl = `${OCR_CORPUS_SITE}read/?b=${encodeURIComponent(info.corpusId)}`;
      headNotes.push(
        `via <a href="${escapeHtml(corpusUrl)}" target="_blank" rel="noopener noreferrer">Gpura Corpus ↗</a>`
      );
    }
    if (corpusEntry && corpusEntry.automatic) {
      headNotes.push('not human-reviewed');
    }
    const headHtml = headNotes.length
      ? `OCR text source <span class="meta-k-note">(${headNotes.join(' · ')})</span>`
      : 'OCR text source';

    let cell = metaGrid.querySelector('[data-meta-key="ocr-source"]');
    if (!cell) {
      cell = document.createElement('div');
      cell.className = 'meta-cell is-wide';
      cell.dataset.metaKey = 'ocr-source';
      cell.addEventListener('click', (e) => {
        const chip = e.target && e.target.closest ? e.target.closest('.meta-ocr-src') : null;
        if (!chip || !cell.contains(chip)) return;
        if (activeViewerControls && activeViewerControls.toggleOcrSourceHighlight) {
          activeViewerControls.toggleOcrSourceHighlight(chip.dataset.ocrSrc || '');
        }
      });
      metaGrid.appendChild(cell);
    }
    if (activeViewerControls && activeViewerControls.setOcrSourceHighlight) {
      activeViewerControls.setOcrSourceHighlight('');
    }
    cell.innerHTML = `<div class="meta-k">${headHtml}</div><div class="meta-v">${lines.join('')}</div>`;
  }

  /**
   * Converts archive abstracts and metadata values (which may contain HTML markup
   * such as Internet Archive `<p><b>...</b> <a href="...">...</a><br /></p>` or
   * HTML entities) into safe, cleanly formatted HTML with Malayalam typography.
   * Only `<strong>`, `<em>`, `<br>`, `<p>`, and safe `http(s)` `<a>` links are
   * preserved; all scripts, styles, event handlers, and unsafe schemes are dropped.
   */
  function sanitizeRichTextHtml(rawText, opts) {
    const inline = Boolean(opts && opts.inline);
    const raw = String(rawText || '').trim();
    if (!raw) return '';

    const hasMarkupOrEntity = /<[a-z!/][^>]*>|&(?:#\d+|#x[\da-f]+|[a-z]+);/i.test(raw);
    if (!hasMarkupOrEntity || typeof DOMParser === 'undefined') {
      const escaped = formatScriptHtml(raw);
      if (inline) return escaped.replace(/\s*\n+\s*/g, ' ');
      return escaped
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${p.replace(/\n/g, '<br />')}</p>`)
        .join('');
    }

    const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT']);
    const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'DT', 'DD']);
    const doc = new DOMParser().parseFromString(raw, 'text/html');

    const serializeNode = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) {
        const txt = String(node.nodeValue || '').replace(/\u00a0/g, ' ');
        return formatScriptHtml(txt);
      }
      if (node.nodeType !== 1) return '';
      const tag = node.tagName;
      if (DROP_TAGS.has(tag)) return '';
      if (tag === 'BR') return inline ? ' · ' : '<br />';

      let inner = '';
      for (let i = 0; i < node.childNodes.length; i++) {
        inner += serializeNode(node.childNodes[i]);
      }

      if (tag === 'A') {
        const href = String(node.getAttribute('href') || '').trim();
        if (/^https?:\/\//i.test(href)) {
          return `<a class="modal-ext-inline" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner || escapeHtml(href)}</a>`;
        }
        return inner;
      }
      if (tag === 'B' || tag === 'STRONG') {
        return inner.trim() ? `<strong>${inner}</strong>` : '';
      }
      if (tag === 'I' || tag === 'EM') {
        return inner.trim() ? `<em>${inner}</em>` : '';
      }
      if (BLOCK_TAGS.has(tag)) {
        const trimmed = inner.replace(/^(?:\s|<br\s*\/?>)+|(?:\s|<br\s*\/?>)+$/gi, '');
        if (!trimmed) return '';
        return inline ? `${trimmed} ` : `<p>${trimmed}</p>`;
      }
      return inner;
    };

    let out = '';
    for (let i = 0; i < doc.body.childNodes.length; i++) {
      out += serializeNode(doc.body.childNodes[i]);
    }
    out = out.trim();
    if (!out) return '';
    if (inline) {
      return out.replace(/(?:\s*·\s*){2,}/g, ' · ').replace(/\s{2,}/g, ' ').trim();
    }
    return out
      .replace(/(<br\s*\/?>\s*){3,}/gi, '<br /><br />')
      .replace(/<p>\s*<\/p>/gi, '');
  }

  function renderAbstractHtml(abstractText) {
    const rendered = sanitizeRichTextHtml(abstractText, { inline: false });
    if (!rendered) return '';
    return `
      <details class="modal-abstract modal-fold" open>
        <summary class="modal-abstract-label modal-fold-summary">Abstract</summary>
        <div class="modal-abstract-text">${rendered}</div>
      </details>
    `;
  }

  function renderBetaMetaCellsHtml(d, opts = {}) {
    const cells = [];
    const orgs = Array.isArray(d.organizations) ? d.organizations : [];
    const byRole = (role) => [
      ...new Set(orgs.filter((o) => o && o.role === role && o.name).map((o) => o.name.trim())),
    ];
    const printers = byRole('printer');
    const publishers = byRole('publisher');
    const holders = byRole('holder');
    const digitizers = byRole('digitizer');
    const orgSources = [...new Set([...byRole('source'), ...byRole('source_institution')])];

    if (printers.length) {
      cells.push(renderMetaCell('Printer / Press', formatScriptHtml(printers.join(' · '))));
    }
    if (publishers.length) {
      cells.push(renderMetaCell('Publisher', formatScriptHtml(publishers.join(' · '))));
    }

    const contribs = Array.isArray(d.contributors) ? d.contributors : [];
    const extraContribByRole = new Map();
    for (let i = 0; i < contribs.length; i++) {
      const c = contribs[i];
      if (!c || !c.name) continue;
      const role = String(c.role || '').toLowerCase();
      if (role === 'author') continue;
      const cleanRole = role
        ? role.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
        : '';
      const roleLabel = cleanRole
        ? cleanRole.endsWith('s')
          ? cleanRole
          : cleanRole + 's'
        : 'Contributors';
      if (!extraContribByRole.has(roleLabel)) extraContribByRole.set(roleLabel, new Set());
      extraContribByRole.get(roleLabel).add(c.name.trim());
    }
    for (const [roleLbl, namesSet] of extraContribByRole.entries()) {
      const pills = [...namesSet]
        .map(
          (nm) =>
            `<button type="button" class="meta-pill-btn" data-search-term="${escapeHtml(nm)}"><span>${formatScriptHtml(nm)}</span></button>`
        )
        .join('');
      cells.push(renderMetaCell(roleLbl, pills));
    }

    if (holders.length && !opts.hasHoldingLibrary) {
      cells.push(renderMetaCell('Holding Library', formatScriptHtml(holders.join(' · '))));
    }
    if (digitizers.length) {
      cells.push(renderMetaCell('Digitization Centre', formatScriptHtml(digitizers.join(' · '))));
    }
    if (orgSources.length && orgSources.join('·') !== holders.join('·')) {
      cells.push(renderMetaCell('Archive Source', formatScriptHtml(orgSources.join(' · '))));
    }
    if (d.dimensions_cm && typeof d.dimensions_cm === 'object') {
      const dm = d.dimensions_cm;
      const parts = [dm.width, dm.height, dm.depth].filter((v) => v !== null && v !== undefined);
      if (parts.length >= 2) {
        cells.push(renderMetaCell('Dimensions', `${escapeHtml(parts.join(' × '))} cm`));
      }
    }
    if (d.digitized) {
      cells.push(renderMetaCell('Date Digitized', escapeHtml(String(d.digitized).slice(0, 10))));
    }
    if (d.license) {
      cells.push(renderMetaCell('License', escapeHtml(d.license)));
    }

    const subjects = Array.isArray(d.subjects)
      ? [...new Set(d.subjects.map((s) => (s && s.name ? String(s.name).trim() : '')).filter(Boolean))]
      : [];
    if (subjects.length) {
      const subjHtml = subjects
        .map(
          (s) =>
            `<button type="button" class="meta-pill-btn" data-search-term="${escapeHtml(s)}"><span>${formatScriptHtml(s)}</span></button>`
        )
        .join('');
      cells.push(renderMetaCell('Subjects & Tags', subjHtml, subjects.length >= 4));
    }

    return cells.join('');
  }

  function bindModalInteractivePills(container) {
    container.querySelectorAll('[data-search-term]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const term = btn.dataset.searchTerm;
        closeModal(false, { skipUrlUpdate: true });
        elQueryInput.value = term;
        runRealtimeParse(term, { historyMode: 'push' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    container.querySelectorAll('[data-filter-collection]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.filterCollection;
        if (!cid) return;
        closeModal(false, { skipUrlUpdate: true });
        elQueryInput.value = '';
        state.query = '';
        elBtnClear.classList.remove('is-visible');
        state.filter = normalizeFilterState(P.emptyFilter());
        state.filter.collections = [cid];
        state.chartAnchoredFacets.add('collection');
        state.pinnedFacets[0] = 'collection';
        executeFilter(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    container.querySelectorAll('[data-filter-script]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scKey = btn.dataset.filterScript;
        if (!scKey) return;
        closeModal(false, { skipUrlUpdate: true });
        elQueryInput.value = '';
        state.query = '';
        elBtnClear.classList.remove('is-visible');
        state.filter = normalizeFilterState(P.emptyFilter());
        state.filter.scripts = [scKey];
        state.filter.script = scKey;
        state.chartAnchoredFacets.add('script');
        state.pinnedFacets[0] = 'script';
        executeFilter(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    container.querySelectorAll('[data-filter-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qKey = btn.dataset.filterQuality;
        if (!qKey) return;
        closeModal(false, { skipUrlUpdate: true });
        elQueryInput.value = '';
        state.query = '';
        elBtnClear.classList.remove('is-visible');
        state.filter = normalizeFilterState(P.emptyFilter());
        state.filter.quality = [qKey];
        state.chartAnchoredFacets.add('quality');
        state.pinnedFacets[0] = 'quality';
        executeFilter(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    container.querySelectorAll('[data-jump-item]').forEach((btn) => {
      btn.addEventListener('click', () => openItemModal(btn.dataset.jumpItem));
    });
  }

  function findModalNavIndex(itemId) {
    const list = state.modalNavList;
    const direct = list.indexOf(String(itemId));
    if (direct >= 0) return direct;
    const it = getItemById(itemId);
    if (it && Array.isArray(it.editionCopies)) {
      for (let i = 0; i < it.editionCopies.length; i++) {
        const hit = list.indexOf(String(it.editionCopies[i].id));
        if (hit >= 0) return hit;
      }
    }
    return -1;
  }

  function updateModalNavControls(itemId) {
    if (!elModalNav || !elModalPrev || !elModalNext || !elModalPos) return;
    const list = state.modalNavList;
    const idx = findModalNavIndex(itemId);
    if (idx < 0 || list.length <= 1) {
      elModalNav.classList.add('is-hidden');
      return;
    }
    elModalNav.classList.remove('is-hidden');
    elModalPos.textContent = `${idx + 1} / ${list.length}`;
    elModalPrev.disabled = idx === 0;
    elModalNext.disabled = idx === list.length - 1;
  }

  function stepModalItem(delta) {
    if (state.modalItemId === null) return;
    const list = state.modalNavList;
    const idx = findModalNavIndex(state.modalItemId);
    if (idx < 0) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < list.length) {
      openItemModal(list[nextIdx]);
    }
  }

  function openExternalTarget(parsed, deepLink, opts) {
    if (!parsed) return;
    if (!parsed.ok && parsed.unsupported === 'google_books') {
      if (openUrlDialogCtrl) openUrlDialogCtrl.open(parsed.originalUrl, true);
      return;
    }
    const effectiveDeepLink =
      parsed.page > 0 && !(deepLink && deepLink.page)
        ? Object.assign({}, deepLink || {}, { page: parsed.page })
        : deepLink;
    if (parsed.source === 'gpura') {
      if (parsed.sourceId && getItemById(String(parsed.sourceId))) {
        openItemModal(String(parsed.sourceId), effectiveDeepLink, opts);
        return;
      }
      if (parsed.slug) {
        const bySlug = getGpuraItemBySlug(parsed.slug);
        if (bySlug) {
          openItemModal(bySlug.id, effectiveDeepLink, opts);
          return;
        }
        const seq = ++pendingDeepLinkSeq;
        pendingGpuraDeepLink = {
          deepLink: Object.assign({ slug: parsed.slug }, effectiveDeepLink || {}),
          opts: opts || {},
          deltaChecked: true,
          seq,
        };
        showToast('Loading record from gpura.org…');
        fetchAndRegisterGpuraSlug(parsed.slug).then((res) => {
          if (!pendingGpuraDeepLink || pendingGpuraDeepLink.seq !== seq) return;
          if (res && res.item) {
            openItemModal(res.item.id, effectiveDeepLink, opts);
            return;
          }
          clearPendingGpuraDeepLink();
          showToast(
            res && res.notFound
              ? 'Record not found on gpura.org.'
              : 'Could not load record from gpura.org right now.'
          );
        });
        return;
      }
      showToast('Record not found in the local catalog.');
      return;
    }
    const item = createOrGetEphemeralItem(parsed);
    if (item) openItemModal(item.id, effectiveDeepLink, opts);
  }

  function openItemModal(itemId, deepLink, opts = {}) {
    const it = getItemById(itemId);
    if (!it) return;
    clearPendingGpuraDeepLink();
    hideCoverPeek();
    state.modalItemId = it.id;
    state.itemRetrievalErrors.delete(it.id);
    modalErrExpandedIds.delete(it.id);
    const isGpura = it.source === 'gpura';
    const archiveLink = Sources.getArchiveLink(it);
    const sourceAction = Sources.getSourceAction(it);
    // Ask early which books have OCR text, so the viewer knows by the time it mounts
    if (isGpura && it.slug) loadOcrCorpusIndex().catch(() => {});

    const typeLabel = P.MEDIA_TYPE_LABELS[it.type] || it.type;
    if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
    if (elModalBarTitle) {
      elModalBarTitle.innerHTML = formatScriptHtml(it.displayTitle);
      elModalBarTitle.title = it.displayTitle;
    }
    updateModalNavControls(it.id);

    const coverHtml = it.thumbLarge
      ? `<a class="modal-cover-link" href="${escapeHtml(it.thumbLarge)}" target="_blank" rel="noopener noreferrer" title="Open full-size cover image">
           <img class="modal-cover" src="${escapeHtml(it.thumbLarge)}" alt="${escapeHtml(it.title)}" />
         </a>`
      : `<div class="modal-cover-fallback">${formatScriptHtml(it.displayTitle)}</div>`;

    const yearDisplay =
      it.year !== null
        ? it.yearEnd && it.yearEnd !== it.year
          ? `${it.year} to ${it.yearEnd} CE`
          : `${it.year} CE${it.yearInferred ? ' (inferred from title)' : ''}`
        : 'Undated';

    const yearCompact =
      it.year !== null
        ? it.yearEnd && it.yearEnd !== it.year
          ? `${it.year} to ${it.yearEnd}`
          : String(it.year)
        : 'Undated';

    const langFactsHtml = it.langs
      .map(
        (lc, idx) =>
          `<span class="modal-hero-dot" aria-hidden="true">·</span><span class="modal-meta-fact">${escapeHtml(P.LANGUAGE_LABELS[lc] || lc)}${
            idx === 0 && it.langInferred ? ' (detected)' : ''
          }</span>`
      )
      .join('');

    const pagesFactHtml =
      it.pageCount !== null
        ? `<span class="modal-hero-dot" aria-hidden="true">·</span><span class="modal-meta-fact modal-meta-pages">${it.pageCount.toLocaleString()} pp</span>`
        : '';

    const altTitleSubtitle =
      it.altTitle &&
      P.normalizeSearchText(it.altTitle) !== P.normalizeSearchText(it.displayTitle)
        ? `<div class="modal-alt-title">${formatScriptHtml(it.altTitle)}</div>`
        : '';

    const colPillsHtml = it.colIds
      .filter((cid) => !UMBRELLA_COLLECTION_IDS.has(cid))
      .map((cid) => {
        const cm = getCollectionMeta(cid);
        const lbl = getCollectionLabel(cid);
        const titleAttr = cm && cm.title && cm.title !== lbl ? `${lbl} (${cm.title})` : lbl;
        return `<button type="button" class="meta-pill-btn meta-pill-col" data-filter-collection="${escapeHtml(cid)}" title="Filter archive to ${escapeHtml(titleAttr)}"><span>${formatScriptHtml(lbl)}</span></button>`;
      })
      .join('');

    const authorsHtml = it.authors.length
      ? it.authors
          .map(
            (a) =>
              `<button type="button" class="meta-pill-btn" data-search-term="${escapeHtml(a)}" title="Search all works by ${escapeHtml(a)}"><span>${formatScriptHtml(a)}</span></button>`
          )
          .join('')
      : '<span class="cell-empty">Not listed</span>';

    const heroAuthorsHtml = it.authors.length
      ? `<span class="modal-hero-authors">${it.authors
          .slice(0, 2)
          .map(
            (a) =>
              `<button type="button" class="meta-pill-btn" data-search-term="${escapeHtml(a)}" title="Search all works by ${escapeHtml(a)}"><span>${formatScriptHtml(a)}</span></button>`
          )
          .join('')}${it.authors.length > 2 ? `<span class="cell-empty">+${it.authors.length - 2}</span>` : ''}</span>`
      : '';

    const siblings = SERIES_MAP_ALL.get(it.seriesInfo.key) || [];
    const isSiblingCurrent = (sib) =>
      sib.id === it.id ||
      (Array.isArray(sib.editionCopies) && sib.editionCopies.some((c) => c.id === it.id));
    const seriesSection =
      siblings.length > 1
        ? `
          <div class="modal-section">
            <h3 class="modal-section-title">Series · ${formatScriptHtml(it.seriesInfo.displayTitle)} (${siblings.length} records)</h3>
            <div class="sibling-list">
              ${siblings
                .slice(0, 60)
                .map((sib) => {
                  const lbl = `${sib.year ?? '—'} · ${
                    sib.seriesInfo.issueLabel && sib.seriesInfo.issueLabel !== it.seriesInfo.displayTitle
                      ? P.stripLeadingYearPrefix(sib.seriesInfo.issueLabel, sib.year)
                      : sib.displayTitle
                  }`;
                  return `<button type="button" class="sibling-btn${isSiblingCurrent(sib) ? ' is-current' : ''}" data-jump-item="${escapeHtml(sib.id)}">${formatScriptHtml(lbl)}</button>`;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    const editionCopies = Array.isArray(it.editionCopies) && it.editionCopies.length > 1 ? it.editionCopies : null;
    const copySwitcherHtml = editionCopies
      ? (() => {
          const srcCounts = new Map();
          const qualSet = new Set();
          const ocrTierSet = new Set();
          let minPages = Infinity;
          let maxPages = 0;
          let pageKnownCount = 0;
          const getCopyOcrTier = (cp) => {
            const sc = cp.source || 'gpura';
            if (
              sc === 'ws' ||
              (sc === 'gpura' && Boolean(cp.ocr || (cp.slug && ocrIndexReady && lookupOcrCorpusItem(cp.slug))))
            ) {
              return 'curated';
            }
            if (P.hasUsableOcr && P.hasUsableOcr(cp)) return 'auto';
            return '';
          };
          for (let ci = 0; ci < editionCopies.length; ci++) {
            const cp = editionCopies[ci];
            const sc = cp.source || 'gpura';
            srcCounts.set(sc, (srcCounts.get(sc) || 0) + 1);
            const qk = P.getItemScanQuality ? P.getItemScanQuality(cp) : '';
            if (qk) qualSet.add(qk);
            ocrTierSet.add(getCopyOcrTier(cp));
            if (cp.pageCount > 0) {
              pageKnownCount++;
              if (cp.pageCount < minPages) minPages = cp.pageCount;
              if (cp.pageCount > maxPages) maxPages = cp.pageCount;
            }
          }
          const showQTag = qualSet.size > 1;
          const showOcrTag = ocrTierSet.size > 1;
          const showPpTag =
            pageKnownCount >= 2 &&
            minPages > 0 &&
            (maxPages - minPages > 2 || (maxPages - minPages) / maxPages > 0.05);
          const seenSrcQ = new Map();
          return `<div class="modal-copy-switcher" role="group" aria-label="Switch archive copy">
          <span class="modal-copy-label">Copy</span>
          ${editionCopies
            .map((copy) => {
              const isCur = copy.id === it.id;
              const sc = copy.source || 'gpura';
              const lbl = getSourceFacetLabel(sc);
              const qk = P.getItemScanQuality ? P.getItemScanQuality(copy) : '';
              const qShort = (P.SCAN_QUALITY_SHORT && P.SCAN_QUALITY_SHORT[qk]) || '';
              const qFull = (P.SCAN_QUALITY_LABELS && P.SCAN_QUALITY_LABELS[qk]) || '';
              const dupSrc = (srcCounts.get(sc) || 0) > 1;
              const sqKey = `${sc}|${qk}`;
              const sqIdx = (seenSrcQ.get(sqKey) || 0) + 1;
              seenSrcQ.set(sqKey, sqIdx);
              const extraNum = dupSrc && sqIdx > 1 ? ` #${sqIdx}` : '';
              const qTag =
                (showQTag || dupSrc) && qShort
                  ? `<span class="modal-copy-q-tag${qk === 'bw' || qk === 'low' ? ' is-bw' : ''}">${escapeHtml(qShort)}</span>`
                  : '';
              const ocrTier = getCopyOcrTier(copy);
              const ocrTag = showOcrTag
                ? ocrTier === 'curated'
                  ? '<span class="modal-copy-ocr-tag">OCR</span>'
                  : ocrTier === 'auto'
                    ? '<span class="modal-copy-ocr-tag is-auto">auto-OCR</span>'
                    : ''
                : '';
              const ppTag =
                showPpTag && copy.pageCount > 0
                  ? `<span class="modal-copy-pp-tag">${escapeHtml(copy.pageCount.toLocaleString())} pp</span>`
                  : '';
              const ppHint = copy.pageCount ? ` (${copy.pageCount.toLocaleString()} pp)` : '';
              const qHint = qFull ? ` · ${qFull}` : '';
              const engNames =
                copy.ocr && Array.isArray(copy.ocr.e) && P.OCR_ENGINE_LABELS
                  ? copy.ocr.e.map((ek) => P.OCR_ENGINE_LABELS[ek] || ek).filter(Boolean)
                  : [];
              const engSuffix = engNames.length ? ` (${engNames.join(', ')})` : '';
              const ocrHint =
                ocrTier === 'curated'
                  ? sc === 'ws'
                    ? ' · proofread OCR'
                    : ` · curated OCR${engSuffix}`
                  : ocrTier === 'auto'
                    ? ` · auto-OCR${engSuffix}`
                    : copy.ocr && P.isOcrSuppressedForItem && P.isOcrSuppressedForItem(copy)
                      ? ' · auto-OCR hidden'
                      : ' · no OCR';
              return `<button type="button" class="modal-copy-btn${isCur ? ' is-active' : ''}" aria-pressed="${isCur ? 'true' : 'false'}" data-switch-copy-id="${escapeHtml(copy.id)}" title="View copy on ${escapeHtml(lbl)}${escapeHtml(qHint)}${escapeHtml(ppHint)}${escapeHtml(ocrHint)}">${escapeHtml(lbl)}${escapeHtml(extraNum)}${qTag}${ocrTag}${ppTag}</button>`;
            })
            .join('')}
        </div>`;
        })()
      : '';

    if (activeViewerControls) {
      activeViewerControls.cleanup();
      activeViewerControls = null;
    }

    const createSiblingOcrProvider = (target) => {
      if (
        !target ||
        target.type === 'manuscript' ||
        !(target.pageCount > 0) ||
        (P.hasUsableOcr && P.hasUsableOcr(target)) ||
        (target.source === 'gpura' && target.slug && ocrIndexReady && lookupOcrCorpusItem(target.slug)) ||
        !Array.isArray(target.editionCopies) ||
        target.editionCopies.length < 2
      ) {
        return null;
      }
      const eligibleSibs = target.editionCopies.filter(
        (cp) =>
          cp &&
          cp.id !== target.id &&
          !(P.isDegradedSource && P.isDegradedSource(cp.source)) &&
          P.hasUsableOcr &&
          P.hasUsableOcr(cp) &&
          cp.pageCount === target.pageCount
      );
      const activeOcrSrc = (state.filter && state.filter.ocrSources) || [];
      const exclOcrSrc = (state.filter && state.filter.excludeOcrSources) || [];
      const sib =
        ((activeOcrSrc.length || exclOcrSrc.length) && P.matchesOcrSourceFilter
          ? eligibleSibs.find((cp) => P.matchesOcrSourceFilter(cp, activeOcrSrc, exclOcrSrc))
          : null) || eligibleSibs[0];
      if (!sib) return null;
      const sibSrc = sib.source || 'gpura';
      const trustTier = sibSrc === 'ws' ? 'proofread' : sibSrc === 'gpura' ? 'curated' : 'auto';
      const tierLabel = sibSrc === 'ws' ? 'proofread OCR' : sibSrc === 'gpura' ? 'curated OCR' : 'auto-OCR';
      const sibEngs =
        sib.ocr && Array.isArray(sib.ocr.e) && P.OCR_ENGINE_LABELS
          ? sib.ocr.e.map((ek) => P.OCR_ENGINE_LABELS[ek] || ek).filter(Boolean)
          : [];
      const sibEngTag = sibEngs.length ? ` · ${sibEngs.join(', ')}` : '';
      const sourceLabel = `${tierLabel}${sibEngTag} (from ${getSourceFacetLabel(sibSrc)} copy)`;
      let innerPromise = null;
      let fullTextPromise = null;
      const ensureInner = () => {
        if (innerPromise) return innerPromise;
        innerPromise = (async () => {
          if (sibSrc === 'gpura') {
            if (!ocrIndexReady) await loadOcrCorpusIndex();
            const corpusId = sib.slug ? lookupOcrCorpusItem(sib.slug) : '';
            if (!corpusId) throw new Error('Sibling Gpura Corpus OCR unavailable');
            return {
              loadBook: () => loadOcrBook(corpusId),
              loadPage: (_canvas, pageId) => loadOcrPage(corpusId, pageId),
              loadFullText: (book) => loadOcrBookFullText(corpusId, book),
            };
          }
          const ext = await DocProviders.resolveExternalDocument(sib);
          const inner = ext && ext.ocrMeta ? OcrProviders.createExternalOcrProvider(ext.ocrMeta) : null;
          if (!inner) throw new Error('Sibling OCR unavailable');
          return inner;
        })();
        innerPromise.catch(() => {
          innerPromise = null;
        });
        return innerPromise;
      };
      return {
        id: `sib:${sib.id}`,
        sourceLabel,
        trustTier,
        defaultExpanded: false,
        async canSearchExactSeq() {
          const inner = await ensureInner();
          return inner.supportsExactSeq !== false && typeof inner.searchBook !== 'function';
        },
        async loadBook() {
          const inner = await ensureInner();
          const book = await inner.loadBook();
          return book ? { ...book, sourceLabel, trustTier } : book;
        },
        async loadPage(canvas, pageId) {
          const inner = await ensureInner();
          return inner.loadPage(canvas, pageId);
        },
        async loadFullText(book) {
          if (!fullTextPromise) {
            fullTextPromise = ensureInner().then((inner) => inner.loadFullText(book));
            fullTextPromise.catch(() => {
              fullTextPromise = null;
            });
          }
          return fullTextPromise;
        },
        async searchBook(rawQuery) {
          const inner = await ensureInner();
          if (typeof inner.searchBook === 'function') return inner.searchBook(rawQuery);
          const book = await inner.loadBook();
          if (!fullTextPromise) {
            fullTextPromise = Promise.resolve(inner.loadFullText(book));
            fullTextPromise.catch(() => {
              fullTextPromise = null;
            });
          }
          const fullPages = await fullTextPromise;
          return P.searchOcrBookPages(fullPages, rawQuery);
        },
      };
    };
    const savedView = deepLink ? null : loadBookViewState(it.id);
    if (!opts || !opts.fromPopstate) {
      const initPage =
        (deepLink && deepLink.page) ||
        (savedView && savedView.page) ||
        (deepLink && Array.isArray(deepLink.annotations) && deepLink.annotations.length > 0
          ? deepLink.annotations[0].page
          : 1);
      const initZoom = (deepLink && deepLink.zoom) || (savedView && savedView.zoom) || 100;
      const initMode =
        (deepLink && deepLink.viewMode) || (savedView && savedView.mode) || 'iiif';
      const initRotation = ScanGeo.normalizeRotation(
        (deepLink && deepLink.rotation) ||
          (savedView && savedView.rot && savedView.rot[String(initPage)]) ||
          0
      );
      const initDocQs = buildDocumentPermalinkQs({
        itemId: it.id,
        mode: initMode === 'pdf' ? 'pdf' : 'iiif',
        page: initPage,
        zoomPct: initZoom,
        viewport: (deepLink && deepLink.viewport) || (savedView && savedView.viewport) || null,
        fullscreen: Boolean(deepLink && deepLink.fullscreen),
        rotation: initRotation,
        annotations: deepLink && Array.isArray(deepLink.annotations) ? deepLink.annotations : [],
        ocrLineIdx:
          deepLink && Number.isInteger(deepLink.ocrLineIdx) ? deepLink.ocrLineIdx : -1,
        ocrSel: deepLink && deepLink.ocrSel ? deepLink.ocrSel : null,
      });
      commitBrowserUrl(initDocQs, { push: true, kind: 'doc' });
    } else {
      if (isGpura && STATIC_GPURA_IDS.has(String(it.id))) {
        const curQs = readCurrentUrlQs();
        const cleanedQs = stripSlugParamFromQs(curQs);
        if (cleanedQs && cleanedQs !== curQs) {
          commitBrowserUrl(cleanedQs, { push: false, kind: 'doc', force: true });
        }
      }
      syncBackButtons();
    }
    const openModalCard = elModalBackdrop ? elModalBackdrop.querySelector('.item-modal') : null;
    if (openModalCard) {
      const hasOcrDeepLink = Boolean(
        deepLink &&
          ((Array.isArray(deepLink.annotations) &&
            deepLink.annotations.some((a) => a && (a.target === 'ocr' || a.target2 === 'ocr'))) ||
            (Number.isInteger(deepLink.ocrLineIdx) && deepLink.ocrLineIdx >= 0) ||
            Boolean(deepLink.ocrSel) ||
            Boolean(deepLink.ocrHighlight))
      );
      const willExpandForOcr =
        hasOcrDeepLink ||
        (isGpura &&
          Boolean(it.slug) &&
          ocrIndexReady &&
          Boolean(lookupOcrCorpusItem(it.slug)) &&
          (savedView && typeof savedView.ocrOpen === 'boolean'
            ? savedView.ocrOpen
            : safeReadStorage(STORAGE_KEY_OCR_PANE) !== '0'));
      openModalCard.classList.toggle('is-expanded', Boolean(willExpandForOcr));
    }

    const mirrorBtns = [];
    const seenMirrorKeys = new Set([it.id]);
    if (editionCopies) {
      // Hero copy switcher already exposes linked edition copies; record their IDs so
      // raw `it.mirrors` below only lists additional unlinked mirrors.
      editionCopies.forEach((copy) => seenMirrorKeys.add(copy.id));
    }
    if (Array.isArray(it.mirrors) && it.mirrors.length > 0) {
      it.mirrors.forEach((m) => {
        const mKey = Sources.makeItemKey(m.source, m.sourceId);
        if (seenMirrorKeys.has(mKey)) return;
        seenMirrorKeys.add(mKey);
        const mLink = Sources.getArchiveLink({ source: m.source, sourceId: m.sourceId, itemUrl: m.url || '' });
        mirrorBtns.push(
          `<button type="button" class="meta-pill-btn" data-open-mirror-key="${escapeHtml(mKey)}" title="Switch viewer to copy on ${escapeHtml(mLink.name)}"><span>${escapeHtml(m.label || mLink.label)}</span></button>`
        );
      });
    }
    const mirrorsHtml = mirrorBtns.join('');

    const histScriptPillsHtml = getItemHistoricalScripts(it)
      .map((scKey) => {
        const lbl = SCRIPT_LABELS[scKey] || scKey;
        return `<button type="button" class="meta-pill-btn" data-filter-script="${escapeHtml(scKey)}" title="Filter archive to ${escapeHtml(lbl)} script"><span>${escapeHtml(lbl)}</span></button>`;
      })
      .join('');

    const itemScanQ = P.getItemScanQuality ? P.getItemScanQuality(it) : '';
    const itemScanQLabel = (P.SCAN_QUALITY_LABELS && P.SCAN_QUALITY_LABELS[itemScanQ]) || '';
    const hasBetterLinkedCopy = Boolean(
      editionCopies && editionCopies.some((c) => c.id !== it.id && P.getScanQualityRank(c) < P.getScanQualityRank(it))
    );
    const iaAltSearchUrl =
      (itemScanQ === 'bw' || itemScanQ === 'low') && !hasBetterLinkedCopy
        ? `https://archive.org/search?query=${encodeURIComponent(`title:("${it.seriesInfo.displayTitle || it.displayTitle}") AND mediatype:texts`)}`
        : '';
    const scanQualityCellHtml = itemScanQLabel
      ? `<button type="button" class="meta-pill-btn" data-filter-quality="${escapeHtml(itemScanQ)}" title="Filter archive to ${escapeHtml(itemScanQLabel)} scans"><span>${escapeHtml(itemScanQLabel)}</span></button>${
          iaAltSearchUrl
            ? `<a class="modal-ext-inline meta-q-alt-link" href="${escapeHtml(iaAltSearchUrl)}" target="_blank" rel="noopener noreferrer" title="Check Internet Archive for alternate scans of this title">Check IA for alternate scans ↗</a>`
            : ''
        }`
      : '';

    const holdingCellHtml = renderHoldingLibraryCellHtml(it);
    const extActionCellHtml =
      sourceAction.kind === 'external' && sourceAction.url
        ? renderMetaCell(
            'Contribute',
            `<a class="modal-ext-inline" href="${escapeHtml(sourceAction.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(sourceAction.title || '')}">${escapeHtml(sourceAction.label)} ↗</a>`
          )
        : '';
    // Ordered cleanly: bibliographic, provenance & IDs, digital copy, then muted catalog date.
    // Facts already printed verbatim in the hero strip (year unless inferred, archive link,
    // up to 2 authors, and linked editionCopies) are omitted to avoid repeating the hero.
    const localMetaCells = [
      siblings.length > 1
        ? renderMetaCell('Series', formatScriptHtml(it.seriesInfo.displayTitle))
        : '',
      it.authors.length > 2 ? renderMetaCell('All Authors', authorsHtml) : '',
      it.year !== null && it.yearInferred
        ? renderMetaCell('Publication Year', escapeHtml(yearDisplay))
        : '',
      histScriptPillsHtml ? renderMetaCell('Scripts', histScriptPillsHtml) : '',
      colPillsHtml ? renderMetaCell('Collections', colPillsHtml) : '',
      holdingCellHtml ? renderMetaCell('Holding Library', holdingCellHtml) : '',
      scanQualityCellHtml ? renderMetaCell('Scan Quality', scanQualityCellHtml) : '',
      mirrorsHtml ? renderMetaCell('Alternate Copies', mirrorsHtml) : '',
      extActionCellHtml,
      it.added ? renderMetaCell('Cataloged', escapeHtml(it.added), false, 'is-muted') : '',
    ]
      .filter(Boolean)
      .join('');

    const tocEntries = TOC_BY_ID.get(it.id) || [];
    const matchedTocLeaves = new Set(
      (state.tocHitsByItem.get(it.id) || []).map((e) => e.leaf)
    );
    const ICO_MODAL_CONTENTS =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4h1.4M6 4h7.5M2.5 8h1.4M6 8h7.5M2.5 12h1.4M6 12h5.5"/></svg>';
    const ICO_MODAL_DETAILS =
      '<svg class="doc-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M8 7.4v3.4M8 5.2h.01"/></svg>';
    const ICO_MODAL_CITE = '<span class="modal-cite-glyph" aria-hidden="true">§</span>';
    const contentsBtnHtml =
      tocEntries.length > 0
        ? `<button type="button" class="btn-secondary modal-details-toggle" id="btn-modal-contents" aria-expanded="false" aria-controls="modal-contents-panel" title="Contents: jump to chapters and sections (${tocEntries.length})" aria-label="Contents">
              ${ICO_MODAL_CONTENTS}<span class="btn-label" id="modal-contents-toggle-label">Contents (${tocEntries.length})</span><span class="btn-caret" id="modal-contents-toggle-caret" aria-hidden="true">▾</span>
            </button>`
        : '';
    const renderContentsItemsHtml = (list) => {
      if (!list.length) {
        return '<div class="inside-hit-snippet" style="padding:4px 2px">No matching sections.</div>';
      }
      return list
        .map((sec) => {
          const pgLbl = sec.printedPage ? `p. ${sec.printedPage}` : `leaf ${sec.leaf}`;
          const altLbl = ContentSearch && ContentSearch.formatTocAltPages ? ContentSearch.formatTocAltPages(sec) : '';
          const altHtml = altLbl ? `<span class="modal-contents-alt">(${escapeHtml(altLbl)})</span>` : '';
          const tipLbl = altLbl ? `${pgLbl}, ${altLbl}` : pgLbl;
          const isMatch = matchedTocLeaves.has(sec.leaf);
          return `<button type="button" class="modal-contents-item${isMatch ? ' is-match' : ''}" data-contents-leaf="${sec.leaf}" title="Jump to scan page ${sec.leaf} (${escapeHtml(tipLbl)})"><span class="modal-contents-page">${escapeHtml(pgLbl)}</span><span class="modal-contents-label">${formatScriptHtml(sec.title)}${altHtml}</span></button>`;
        })
        .join('');
    };
    const contentsPanelHtml =
      tocEntries.length > 0
        ? `<div class="modal-contents-panel is-hidden" id="modal-contents-panel">
            <div class="modal-contents-head">
              <span class="modal-contents-title">Table of Contents (${tocEntries.length} ${tocEntries.length === 1 ? 'section' : 'sections'})</span>
              <input type="search" id="modal-contents-filter" class="modal-contents-filter" placeholder="Filter sections…" autocomplete="off" spellcheck="false" aria-label="Filter table of contents" />
            </div>
            <div class="modal-contents-list" id="modal-contents-list">${renderContentsItemsHtml(tocEntries)}</div>
          </div>`
        : '';

    const expectViewer = Boolean(!isGpura || it.pageCount > 0 || it.slug);

    elModalContent.innerHTML = `
      <div class="modal-hero-strip">
        <div class="modal-hero-identity">
          ${expectViewer ? '' : `<div class="modal-cover-wrap">${coverHtml}</div>`}
          <div class="modal-header-main">
            <h2 class="modal-title" id="modal-heading">${formatScriptHtml(it.displayTitle)}</h2>
            ${altTitleSubtitle}
            <div class="modal-hero-meta">
              <span class="modal-meta-facts">
                <span class="modal-hero-year">${escapeHtml(yearCompact)}</span>
                <span class="modal-hero-dot" aria-hidden="true">·</span>
                <span class="modal-meta-fact">${escapeHtml(typeLabel)}</span>
                ${langFactsHtml}
                ${pagesFactHtml}
                ${siblings.length > 1 ? `<span class="modal-hero-dot" aria-hidden="true">·</span><span class="modal-meta-series">${siblings.length} in series</span>` : ''}
              </span>
              ${heroAuthorsHtml}
            </div>
            ${copySwitcherHtml}
          </div>
        </div>
        <div class="modal-hero-side">
          <div class="modal-hero-links modal-actions" id="modal-actions">
            <span id="modal-pdf-slot"></span>
            <a class="modal-ext-link" href="${escapeHtml(archiveLink.url)}" target="_blank" rel="noopener noreferrer" aria-label="Open original on ${escapeHtml(archiveLink.label)}" title="Open original on ${escapeHtml(archiveLink.label)}">
              <span class="modal-ext-link-text">${escapeHtml(archiveLink.label)}</span><span class="modal-ext-arrow" aria-hidden="true">↗</span>
            </a>
          </div>
          <div class="modal-hero-buttons">
            ${contentsBtnHtml}
            <button type="button" class="btn-secondary modal-details-toggle" id="btn-modal-details" aria-expanded="false" aria-controls="modal-details-panel" title="Details: record metadata and OCR info" aria-label="Details">
              <span class="modal-details-dot is-hidden" id="modal-details-dot" aria-hidden="true"></span>${ICO_MODAL_DETAILS}<span class="btn-label" id="modal-details-toggle-label">Details</span><span class="btn-caret" id="modal-details-toggle-caret" aria-hidden="true">▾</span>
            </button>
            <button type="button" class="btn-secondary modal-cite-btn" id="btn-copy-cite" title="Copy citation" aria-label="Copy citation">
              ${ICO_MODAL_CITE}<span class="btn-label">Cite</span>
            </button>
          </div>
        </div>
      </div>

      <div id="modal-error-slot"></div>

      <div class="modal-details-panel is-hidden" id="modal-details-panel">
        <div class="modal-meta-grid" id="modal-meta-grid">
          ${localMetaCells}
        </div>
        <div id="modal-meta-loading" class="modal-loading-note">Loading archive metadata…</div>
        <div class="modal-notes-band" id="modal-notes-band">
          <div id="modal-abstract-slot"></div>
          <div id="modal-blog-slot"></div>
        </div>
        <div id="modal-ext-links-slot"></div>
      </div>
      ${contentsPanelHtml}

      <div id="modal-viewer-slot">${
        expectViewer
          ? '<div class="modal-viewer-skeleton"><span class="doc-spinner" aria-hidden="true"></span><span>Loading document viewer…</span></div>'
          : ''
      }</div>
      ${seriesSection}
    `;

    elModalBackdrop.classList.remove('is-hidden');
    const modalScrollEl = elModalBackdrop.querySelector('.modal-scroll');
    const modalBarEl = elModalBackdrop.querySelector('.modal-bar');
    if (modalScrollEl) modalScrollEl.scrollTop = 0;
    if (modalBarEl) modalBarEl.classList.remove('is-scrolled');
    document.body.style.overflow = 'hidden';
    bindModalInteractivePills(elModalContent);
    elModalContent.querySelectorAll('[data-open-mirror-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parsed = Sources.parseExternalUrl(btn.dataset.openMirrorKey || '');
        if (parsed) openExternalTarget(parsed);
      });
    });
    elModalContent.querySelectorAll('[data-switch-copy-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.switchCopyId;
        if (!targetId || targetId === state.modalItemId) return;
        const curView =
          activeViewerControls && activeViewerControls.getViewState
            ? activeViewerControls.getViewState()
            : null;
        openItemModal(
          targetId,
          curView
            ? {
                page: curView.page,
                zoom: curView.zoom,
                fullscreen: curView.fullscreen,
                viewMode: 'iiif',
                silent: true,
              }
            : undefined
        );
      });
    });
    pushFocusScope('item-modal', openModalCard || elModalBackdrop, elModalBack);

    const detailsToggleBtn = document.getElementById('btn-modal-details');
    const detailsToggleDot = document.getElementById('modal-details-dot');
    const detailsToggleCaret = document.getElementById('modal-details-toggle-caret');
    const detailsPanelEl = document.getElementById('modal-details-panel');
    let detailsHasExtraNotes = false;
    let closeContentsPanel = null;
    const setDetailsPanelOpen = (open) => {
      if (!detailsPanelEl || !detailsToggleBtn) return;
      if (open && closeContentsPanel) closeContentsPanel();
      detailsPanelEl.classList.toggle('is-hidden', !open);
      if (!open && activeViewerControls && activeViewerControls.setOcrSourceHighlight) {
        activeViewerControls.setOcrSourceHighlight('');
      }
      detailsToggleBtn.classList.toggle('is-open', open);
      detailsToggleBtn.setAttribute('aria-expanded', String(open));
      if (detailsToggleDot) {
        detailsToggleDot.classList.toggle('is-hidden', open || !detailsHasExtraNotes);
      }
      if (detailsToggleCaret) {
        detailsToggleCaret.textContent = open ? '▴' : '▾';
      }
    };
    if (detailsToggleBtn) {
      detailsToggleBtn.addEventListener('click', () => {
        const isOpen = detailsPanelEl && !detailsPanelEl.classList.contains('is-hidden');
        setDetailsPanelOpen(!isOpen);
      });
    }
    if (!expectViewer) {
      setDetailsPanelOpen(true);
    }

    let pendingContentsJumpLeaf = null;
    const effectiveDeepLink = () =>
      pendingContentsJumpLeaf
        ? { ...(deepLink || {}), page: pendingContentsJumpLeaf, viewMode: 'iiif', silent: true }
        : deepLink;

    const bindModalContentsDrawer = (entries) => {
      const contentsToggleBtn = document.getElementById('btn-modal-contents');
      const contentsToggleLbl = document.getElementById('modal-contents-toggle-label');
      const contentsToggleCaret = document.getElementById('modal-contents-toggle-caret');
      const contentsPanelEl = document.getElementById('modal-contents-panel');
      const contentsFilterEl = document.getElementById('modal-contents-filter');
      const contentsListEl = document.getElementById('modal-contents-list');
      if (!contentsToggleBtn || !contentsPanelEl || !contentsListEl) return;
      const setContentsPanelOpen = (open) => {
        if (open) setDetailsPanelOpen(false);
        contentsPanelEl.classList.toggle('is-hidden', !open);
        contentsToggleBtn.classList.toggle('is-open', open);
        contentsToggleBtn.setAttribute('aria-expanded', String(open));
        if (contentsToggleLbl) contentsToggleLbl.textContent = `Contents (${entries.length})`;
        if (contentsToggleCaret) contentsToggleCaret.textContent = open ? '▴' : '▾';
        if (open && contentsFilterEl) {
          contentsFilterEl.focus({ preventScroll: true });
        }
      };
      closeContentsPanel = () => {
        if (!contentsPanelEl.classList.contains('is-hidden')) {
          contentsPanelEl.classList.add('is-hidden');
          contentsToggleBtn.classList.remove('is-open');
          contentsToggleBtn.setAttribute('aria-expanded', 'false');
          if (contentsToggleLbl) contentsToggleLbl.textContent = `Contents (${entries.length})`;
          if (contentsToggleCaret) contentsToggleCaret.textContent = '▾';
        }
      };
      contentsToggleBtn.addEventListener('click', () => {
        const isOpen = !contentsPanelEl.classList.contains('is-hidden');
        setContentsPanelOpen(!isOpen);
      });
      if (contentsFilterEl) {
        contentsFilterEl.addEventListener('input', () => {
          const raw = contentsFilterEl.value.trim();
          if (!raw) {
            contentsListEl.innerHTML = renderContentsItemsHtml(entries);
            return;
          }
          const terms = raw.split(/\s+/).filter(Boolean);
          const effective = terms.filter((t, i) => {
            const nt = t.replace(/\.+$/, '').toLowerCase();
            return !(
              (nt === 'p' || nt === 'pp') &&
              i + 1 < terms.length &&
              ContentSearch &&
              ContentSearch.parsePageQueryToken(terms[i + 1])
            );
          });
          const activeTerms = effective.length ? effective : terms;
          const filtered = entries.filter((sec) =>
            activeTerms.every((t) =>
              ContentSearch
                ? ContentSearch.tocEntryMatchesKeyword(sec, t, P.normalizeSearchText(t), P, { allowPageRange: true })
                : (sec.normText || P.normalizeSearchText(sec.title)).includes(P.normalizeSearchText(t))
            )
          );
          contentsListEl.innerHTML = renderContentsItemsHtml(filtered);
        });
      }
      contentsListEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-contents-leaf]');
        if (!btn) return;
        const leaf = parseInt(btn.dataset.contentsLeaf, 10);
        if (!Number.isFinite(leaf) || leaf < 1) return;
        if (activeViewerControls && activeViewerControls.jumpToPage) {
          activeViewerControls.jumpToPage(leaf);
          setContentsPanelOpen(false);
        } else {
          pendingContentsJumpLeaf = leaf;
          showToast(`Jumping to scan page ${leaf} once viewer loads…`);
        }
      });
    };
    if (tocEntries.length > 0) {
      bindModalContentsDrawer(tocEntries);
    }

    const citeBtn = document.getElementById('btn-copy-cite');
    if (citeBtn) {
      citeBtn.addEventListener('click', async () => {
        const page =
          activeViewerControls && activeViewerControls.getCurrentPage
            ? activeViewerControls.getCurrentPage()
            : 0;
        const cite = Sources.formatCitation(it, { page });
        await copyTextToClipboard(cite);
        showToast(page > 0 ? `Citation (p. ${page}) copied to clipboard` : 'Citation copied to clipboard');
      });
    }

    const coverImg = elModalContent.querySelector('.modal-cover');
    if (coverImg && it.thumbLarge) {
      coverImg.addEventListener('error', () => {
        if (state.modalItemId !== it.id) return;
        const wrap = elModalContent.querySelector('.modal-cover-wrap');
        if (wrap) {
          wrap.innerHTML = `<div class="modal-cover-fallback">${formatScriptHtml(it.displayTitle)}</div>`;
        }
        recordRetrievalError({
          itemId: it.id,
          source: 'Cover Image',
          url: it.thumbLarge,
          message: 'Failed to load cover image',
        });
        probeUrlErrorDetail(it.thumbLarge).then((detail) => {
          if (state.modalItemId !== it.id) return;
          recordRetrievalError({
            itemId: it.id,
            source: 'Cover Image',
            url: it.thumbLarge,
            message: detail,
          });
        });
      });
    }

    updateSuggestButtonsErrorBadge(it.id);
    syncSiteFontTriggers();

    const handleNoViewerAvailable = (viewerSlot) => {
      if (viewerSlot) viewerSlot.innerHTML = '';
      setDetailsPanelOpen(true);
    };

    // Non-Granthappura archives (IA, Wikisource, BL EAP, Wellcome, BSB, Tübingen, generic IIIF, PDF)
    if (!isGpura) {
      DocProviders.resolveExternalDocument(it).then(
        (ext) => {
          if (state.modalItemId !== it.id) return;
          const metaGrid = document.getElementById('modal-meta-grid');
          const loadingEl = document.getElementById('modal-meta-loading');
          const abstractSlot = document.getElementById('modal-abstract-slot');
          const extLinksSlot = document.getElementById('modal-ext-links-slot');
          const viewerSlot = document.getElementById('modal-viewer-slot');
          if (loadingEl) loadingEl.remove();

          if (!ext) {
            handleNoViewerAvailable(viewerSlot);
            return;
          }

          // Upgrade ephemeral / sparse metadata transparently once upstream returns
          if (ext.title && (it.ephemeral || it.displayTitle === it.sourceId)) {
            it.title = ext.title;
            it.displayTitle = P.stripLeadingYearPrefix(ext.title, ext.year || it.year);
            const h2 = document.getElementById('modal-heading');
            if (h2) h2.innerHTML = formatScriptHtml(it.displayTitle);
            if (elModalBarTitle) {
              elModalBarTitle.innerHTML = formatScriptHtml(it.displayTitle);
              elModalBarTitle.title = it.displayTitle;
            }
          }
          if (ext.year && !it.year) {
            it.year = ext.year;
            const yrEl = elModalContent.querySelector('.modal-hero-year');
            if (yrEl) yrEl.textContent = String(ext.year);
          }
          if (ext.authors && ext.authors.length && !it.authors.length) {
            it.authors = ext.authors;
          }
          if (ext.thumbnail && !it.thumbLarge) {
            it.thumbLarge = ext.thumbnail;
            it.thumbMedium = ext.thumbnail;
            const wrap = elModalContent.querySelector('.modal-cover-wrap');
            if (wrap) {
              wrap.innerHTML = `<a class="modal-cover-link" href="${escapeHtml(ext.thumbnail)}" target="_blank" rel="noopener noreferrer" title="Open full-size cover image"><img class="modal-cover" src="${escapeHtml(ext.thumbnail)}" alt="${escapeHtml(it.displayTitle)}" /></a>`;
            }
          }

          if (Array.isArray(ext.errors)) {
            ext.errors.forEach((e) =>
              recordRetrievalError({ itemId: it.id, source: e.source, url: e.url, message: e.message })
            );
          }

          if (metaGrid && Array.isArray(ext.metaCells) && ext.metaCells.length) {
            const extraHtml = ext.metaCells
              .map((c) => renderMetaCell(c.label, sanitizeRichTextHtml(c.value, { inline: true })))
              .join('');
            metaGrid.insertAdjacentHTML('beforeend', extraHtml);
          }

          if (abstractSlot && ext.abstract) {
            const absHtml = renderAbstractHtml(ext.abstract);
            abstractSlot.innerHTML = absHtml;
            if (absHtml) {
              detailsHasExtraNotes = true;
              if (detailsPanelEl && detailsPanelEl.classList.contains('is-hidden')) {
                setDetailsPanelOpen(false);
              }
            }
          }

          const pdfSlot = document.getElementById('modal-pdf-slot');
          if (pdfSlot && ext.pdfFile && ext.pdfFile.url) {
            const sizeStr = formatBytes(ext.pdfFile.size);
            pdfSlot.innerHTML = `<a class="modal-ext-link modal-pdf-link" href="${escapeHtml(ext.pdfFile.url)}" target="_blank" rel="noopener noreferrer" title="Download PDF${sizeStr ? ` (${escapeHtml(sizeStr)})` : ''}"><span class="modal-ext-link-text">PDF${sizeStr ? ` (${escapeHtml(sizeStr)})` : ''}</span><span class="modal-ext-arrow" aria-hidden="true">↓</span></a>`;
          }

          if (extLinksSlot && Array.isArray(ext.externalLinks) && ext.externalLinks.length) {
            extLinksSlot.innerHTML = `
              <details class="modal-ext-refs modal-fold" open>
                <summary class="modal-ext-refs-label modal-fold-summary">Related volumes &amp; links</summary>
                <div class="modal-ext-refs-list">
                  ${ext.externalLinks
                    .map((lnk) =>
                      lnk.openInApp
                        ? `<button type="button" class="meta-pill-btn" data-open-inapp-url="${escapeHtml(lnk.uri)}"><span>${escapeHtml(lnk.label)}</span></button>`
                        : `<a class="meta-pill-btn" href="${escapeHtml(lnk.uri)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(lnk.label)} ↗</span></a>`
                    )
                    .join('')}
                </div>
              </details>
            `;
            extLinksSlot.querySelectorAll('[data-open-inapp-url]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const parsed = Sources.parseExternalUrl(btn.dataset.openInappUrl || '');
                if (parsed) openExternalTarget(parsed);
              });
            });
          }

          // Dynamically mount a Contents drawer for any IIIF book that publishes `structures` ranges
          if (!tocEntries.length && Array.isArray(ext.toc) && ext.toc.length >= 2 && ContentSearch) {
            const hydratedMap = ContentSearch.hydrateTocIndex(
              { books: { [it.id]: ext.toc.map((e) => ({ t: e.title, l: e.leaf, p: e.printedPage || '' })) } },
              P
            );
            const dynEntries = hydratedMap.get(it.id) || [];
            if (dynEntries.length >= 2) {
              TOC_BY_ID.set(it.id, dynEntries);
              const heroBtns = elModalContent.querySelector('.modal-hero-buttons');
              if (heroBtns && !document.getElementById('btn-modal-contents')) {
                heroBtns.insertAdjacentHTML(
                  'afterbegin',
                  `<button type="button" class="btn-secondary modal-details-toggle" id="btn-modal-contents" aria-expanded="false" aria-controls="modal-contents-panel" title="Contents: jump to chapters and sections (${dynEntries.length})" aria-label="Contents">${ICO_MODAL_CONTENTS}<span class="btn-label" id="modal-contents-toggle-label">Contents (${dynEntries.length})</span><span class="btn-caret" id="modal-contents-toggle-caret" aria-hidden="true">▾</span></button>`
                );
              }
              if (detailsPanelEl && !document.getElementById('modal-contents-panel')) {
                detailsPanelEl.insertAdjacentHTML(
                  'afterend',
                  `<div class="modal-contents-panel is-hidden" id="modal-contents-panel">
                    <div class="modal-contents-head">
                      <span class="modal-contents-title">Table of Contents (${dynEntries.length} sections)</span>
                      <input type="search" id="modal-contents-filter" class="modal-contents-filter" placeholder="Filter sections…" autocomplete="off" spellcheck="false" aria-label="Filter table of contents" />
                    </div>
                    <div class="modal-contents-list" id="modal-contents-list">${renderContentsItemsHtml(dynEntries)}</div>
                  </div>`
                );
              }
              bindModalContentsDrawer(dynEntries);
            }
          }

          const hasRenderablePdf = Boolean(ext.pdfFile && ext.pdfFile.url && !ext.pdfFile.corsBlocked);
          if (!ext.pages.length && !hasRenderablePdf) {
            handleNoViewerAvailable(viewerSlot);
            return;
          }

          const suppressAutoOcr = Boolean(P.isOcrSuppressedForItem && P.isOcrSuppressedForItem(it));
          const ocrMetaWithEngines =
            ext.ocrMeta && it.ocr && Array.isArray(it.ocr.e) && it.ocr.e.length
              ? { ...ext.ocrMeta, ocrEngines: it.ocr.e }
              : ext.ocrMeta;
          const nativeOcrProvider = ocrMetaWithEngines
            ? OcrProviders.createExternalOcrProvider(ocrMetaWithEngines)
            : null;
          const ocrProvider = nativeOcrProvider || createSiblingOcrProvider(it);
          renderDocumentViewer(viewerSlot, {
            itemId: it.id,
            itemSource: it.source,
            pageBases: ext.pages,
            iiifManifest: ext.iiifManifest || '',
            pdfFile: hasRenderablePdf ? ext.pdfFile : null,
            itemTitle: it.displayTitle,
            itemSlug: '',
            ocrProvider,
            suppressAutoOcr,
            sourceAction,
            deepLink: effectiveDeepLink(),
            savedView,
            fromPopstate: Boolean(opts && opts.fromPopstate),
          });
        },
        (err) => {
          if (state.modalItemId !== it.id) return;
          const loadingEl = document.getElementById('modal-meta-loading');
          const viewerSlot = document.getElementById('modal-viewer-slot');
          if (loadingEl) loadingEl.remove();
          recordRetrievalError({
            itemId: it.id,
            source: archiveLink.name || 'Archive API',
            url: (err && err.url) || it.manifestUrl || archiveLink.url,
            message: (err && err.message) || 'Failed to load archive document',
          });
          handleNoViewerAvailable(viewerSlot);
        }
      );
      return;
    }

    // Granthappura (gpura.org) async rich metadata + direct PDF + Curator's Writeup + viewer
    Promise.all([fetchExtendedItemDetail(it), fetchLegacyReferences(it)]).then(
      ([wrapped, legacyRefs]) => {
        if (state.modalItemId !== it.id) return;
        const metaGrid = document.getElementById('modal-meta-grid');
        const loadingEl = document.getElementById('modal-meta-loading');
        const abstractSlot = document.getElementById('modal-abstract-slot');
        const blogSlot = document.getElementById('modal-blog-slot');
        const viewerSlot = document.getElementById('modal-viewer-slot');
        const extLinksSlot = document.getElementById('modal-ext-links-slot');
        if (loadingEl) loadingEl.remove();
        if (!metaGrid) return;

        if (!wrapped || !wrapped.data) {
          renderModalRetrievalErrors(it.id);
          renderBlogWriteupSection(blogSlot, extLinksSlot, legacyRefs, it.slug, it.id);
          // Even when Record API is blocked/unreachable, mount Pages + OCR viewer
          // directly from the local catalog slug and page count when available.
          if (viewerSlot && it.slug && it.pageCount > 0) {
            resolveIiifPageBases({ manifest: '' }, it.pageCount, it.slug, it.id).then((bases) => {
              if (state.modalItemId !== it.id) return;
              if (!bases.length) {
                handleNoViewerAvailable(viewerSlot);
                return;
              }
              renderDocumentViewer(viewerSlot, {
                itemId: it.id,
                itemSource: 'gpura',
                pageBases: bases,
                iiifManifest: '',
                pdfFile: null,
                itemTitle: it.displayTitle,
                itemSlug: it.slug,
                ocrProvider: createSiblingOcrProvider(it),
                deepLink,
                savedView,
                fromPopstate: Boolean(opts && opts.fromPopstate),
              });
              updateSuggestButtonsErrorBadge(it.id);
            });
          } else {
            handleNoViewerAvailable(viewerSlot);
          }
          return;
        }

        if (wrapped._source === 'beta') {
          const d = wrapped.data;
          const extraCells = renderBetaMetaCellsHtml(d, { hasHoldingLibrary: Boolean(holdingCellHtml) });
          if (extraCells) {
            metaGrid.insertAdjacentHTML('beforeend', extraCells);
            bindModalInteractivePills(metaGrid);
          }

          if (abstractSlot) {
            const absHtml = renderAbstractHtml(d.abstract);
            abstractSlot.innerHTML = absHtml;
            if (absHtml) {
              detailsHasExtraNotes = true;
              if (detailsPanelEl && detailsPanelEl.classList.contains('is-hidden')) {
                setDetailsPanelOpen(false);
              }
            }
          }

          const pdfSlot = document.getElementById('modal-pdf-slot');
          const pdfFile = Array.isArray(d.files)
            ? d.files.find((f) => f && f.url && String(f.format || '').toLowerCase() === 'pdf') ||
              d.files.find((f) => f && f.url)
            : null;
          if (pdfSlot && pdfFile) {
            const sizeStr = formatBytes(pdfFile.size);
            const fmt = String(pdfFile.format || 'PDF').toUpperCase();
            const pdfHref = normalizeGpuraOrigin(pdfFile.url);
            pdfSlot.innerHTML = `<a class="modal-ext-link modal-pdf-link" href="${escapeHtml(pdfHref)}" target="_blank" rel="noopener noreferrer" title="Download ${escapeHtml(fmt)}${sizeStr ? ` (${escapeHtml(sizeStr)})` : ''}"><span class="modal-ext-link-text">${escapeHtml(fmt)}${sizeStr ? ` (${escapeHtml(sizeStr)})` : ''}</span><span class="modal-ext-arrow" aria-hidden="true">↓</span></a>`;
          }

          // Combine external sources from gpura.org + legacy dcterms:isReferencedBy blog links
          const betaSources = Array.isArray(d.sources)
            ? d.sources
                .filter((s) => s && s.url)
                .map((s) => ({ uri: s.url, label: s.label || s.url }))
            : [];
          renderBlogWriteupSection(blogSlot, extLinksSlot, [...legacyRefs, ...betaSources], it.slug, it.id);

          // Mount full-width Zoomable & Annotatable Document Viewer (IIIF + PDF.js + Fullscreen + Permalink)
          const firstIiif = Array.isArray(d.iiif) && d.iiif.length > 0 ? d.iiif[0] : null;
          if (firstIiif) {
            resolveIiifPageBases(firstIiif, d.page_count || it.pageCount, it.slug, it.id).then((bases) => {
              if (state.modalItemId !== it.id) return;
              if (!bases.length && !pdfFile) {
                handleNoViewerAvailable(viewerSlot);
                return;
              }
              renderDocumentViewer(viewerSlot, {
                itemId: it.id,
                itemSource: 'gpura',
                pageBases: bases,
                iiifManifest: firstIiif.manifest || '',
                pdfFile,
                itemTitle: it.displayTitle,
                itemSlug: it.slug,
                ocrProvider: createSiblingOcrProvider(it),
                deepLink: effectiveDeepLink(),
                savedView,
                fromPopstate: Boolean(opts && opts.fromPopstate),
              });
              updateSuggestButtonsErrorBadge(it.id);
            });
          } else if (pdfFile) {
            renderDocumentViewer(viewerSlot, {
              itemId: it.id,
              itemSource: 'gpura',
              pageBases: [],
              iiifManifest: '',
              pdfFile,
              itemTitle: it.displayTitle,
              itemSlug: it.slug,
              deepLink,
              savedView,
              fromPopstate: Boolean(opts && opts.fromPopstate),
            });
            updateSuggestButtonsErrorBadge(it.id);
          } else {
            handleNoViewerAvailable(viewerSlot);
          }
          return;
        }

        const meta = extractRichMetadata(wrapped.data);
        const spaceCells = [];
        if (meta.producers.length) {
          spaceCells.push(renderMetaCell('Press / Publisher', formatScriptHtml(meta.producers.join(' · '))));
        }
        if (meta.sourceLib.length) {
          spaceCells.push(renderMetaCell('Source Library', formatScriptHtml(meta.sourceLib.join(' · '))));
        }
        if (meta.digitCenter.length) {
          spaceCells.push(renderMetaCell('Digitization Centre', formatScriptHtml(meta.digitCenter.join(' · '))));
        }
        if (meta.digitizedOn.length) {
          spaceCells.push(renderMetaCell('Date Digitized', escapeHtml(meta.digitizedOn.join(', '))));
        }
        if (meta.rights.length) {
          spaceCells.push(renderMetaCell('Rights', escapeHtml(meta.rights.join(' · '))));
        }
        if (meta.subjects.length) {
          spaceCells.push(
            renderMetaCell(
              'Subjects & Tags',
              meta.subjects
                .map(
                  (s) =>
                    `<button type="button" class="meta-pill-btn" data-search-term="${escapeHtml(s)}"><span>${formatScriptHtml(s)}</span></button>`
                )
                .join(''),
              meta.subjects.length >= 4
            )
          );
        }
        if (spaceCells.length) {
          metaGrid.insertAdjacentHTML('beforeend', spaceCells.join(''));
          bindModalInteractivePills(metaGrid);
        }
        if (abstractSlot && meta.description.length) {
          abstractSlot.innerHTML = renderAbstractHtml(meta.description.join('\n'));
          detailsHasExtraNotes = true;
        }
        renderBlogWriteupSection(blogSlot, extLinksSlot, [...legacyRefs, ...meta.refs], it.slug, it.id);
        handleNoViewerAvailable(viewerSlot);
      }
    );
  }

  // -------------------------------------------------------------------------
  // Suggest a Correction Dialog (Hands Off Cleanly to gpura.org)
  // -------------------------------------------------------------------------

  let activeCorrectionOverlay = null;

  function closeSuggestCorrectionDialog(restoreFocus = true) {
    if (!activeCorrectionOverlay) return false;
    activeCorrectionOverlay.remove();
    activeCorrectionOverlay = null;
    popFocusScope('suggest', restoreFocus);
    return true;
  }

  function openSuggestCorrectionDialog(item, ctx = {}) {
    if (!item) return;
    closeSuggestCorrectionDialog(false);

    const targetUrl = item.itemUrl || `https://gpura.org/item/${item.id}`;
    const directSuggestUrl = `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}suggest=1`;
    const apiBase = normalizeGpuraOrigin(CATALOG.betaApiBase || API_BASE_DEFAULT);
    const recordApiUrl = item.slug ? `${apiBase}/items/${encodeURIComponent(item.slug)}/` : targetUrl;
    const pgNum = ctx.fromViewer && ctx.page ? Number(ctx.page) : 0;
    const retrievalErrors = getSuggestionRetrievalErrors(item.id);
    const hasErrors = retrievalErrors.length > 0;

    const errorDraftSummary = hasErrors
      ? retrievalErrors.length === 1
        ? `Retrieval error (${retrievalErrors[0].source}): ${retrievalErrors[0].message}`
        : `Retrieval errors encountered:\n${retrievalErrors
            .map((e) => `• ${e.source}: ${e.message}`)
            .join('\n')}`
      : '';
    const initialDraft = hasErrors
      ? pgNum > 0 && !errorDraftSummary.includes(`Page ${pgNum}`)
        ? `Page ${pgNum}: ${errorDraftSummary}`
        : errorDraftSummary
      : pgNum > 0
        ? `Page ${pgNum}: `
        : '';

    // Build precise API, asset, and retrieval error reference lines
    const apiContextLines = [`Record API: ${recordApiUrl}`];
    if (pgNum > 0) {
      if (ctx.mode === 'pdf' && ctx.pdfUrl) {
        apiContextLines.push(`Page ${pgNum} PDF: ${ctx.pdfUrl}`);
      } else if (ctx.iiifImageUrl) {
        apiContextLines.push(`Page ${pgNum} IIIF: ${ctx.iiifImageUrl}`);
        if (ctx.iiifManifest) apiContextLines.push(`IIIF Manifest: ${ctx.iiifManifest}`);
      }
    }
    for (let i = 0; i < retrievalErrors.length; i++) {
      apiContextLines.push(`Error ${formatRetrievalErrorLine(retrievalErrors[i])}`);
    }
    const apiFooterText = apiContextLines.join('\n');

    const chips = [
      ...(hasErrors
        ? [
            {
              label: 'Retrieval error',
              prefix: errorDraftSummary,
            },
          ]
        : []),
      {
        label: 'Title / spelling',
        prefix: `title (currently "${item.title}"): `,
      },
      {
        label: 'Publication year',
        prefix: `year (currently ${item.year !== null ? item.year : 'null'}): `,
      },
      {
        label: 'Author',
        prefix: `authors (currently ${item.authors.length ? '"' + item.authors.join(', ') + '"' : 'empty'}): `,
      },
      {
        label: 'Language',
        prefix: `languages (currently ${item.langs.join(', ')}): `,
      },
      {
        label: pgNum > 0 ? `Scan (p. ${pgNum})` : 'Scan / page issue',
        prefix: pgNum > 0 ? `Page ${pgNum} scan issue: ` : 'Page scan issue: ',
      },
    ];

    const errorCalloutHtml = hasErrors
      ? `
        <div class="correction-error-callout" role="status">
          <div class="correction-error-callout-title">
            <span>⚠ Captured retrieval ${retrievalErrors.length === 1 ? 'error' : `errors (${retrievalErrors.length})`} (included automatically)</span>
          </div>
          <ul class="correction-error-callout-list">
            ${retrievalErrors
              .map((e) => `<li>${escapeHtml(formatRetrievalErrorLine(e))}</li>`)
              .join('')}
          </ul>
        </div>
      `
      : '';

    const overlay = document.createElement('div');
    overlay.className = 'correction-backdrop';
    overlay.id = 'correction-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'correction-dialog-title');
    overlay.innerHTML = `
      <div class="correction-card">
        <div class="correction-head">
          <div>
            <h3 class="correction-title" id="correction-dialog-title">Suggest a correction</h3>
            <p class="correction-item-name">${formatScriptHtml(item.displayTitle)}${item.year ? ` (${escapeHtml(String(item.year))})` : ''}</p>
          </div>
          <button type="button" class="modal-close correction-close-btn" id="correction-close" aria-label="Close">×</button>
        </div>
        <p class="correction-note">
          Describe what should be fixed. We’ll copy your note (with exact gpura.org API references${hasErrors ? ' and the captured retrieval error' : ''}) and open this record on gpura.org so you can paste it into their <strong>Suggest correction</strong> box and complete Cloudflare verification.
        </p>
        ${errorCalloutHtml}
        <div class="correction-chips" role="group" aria-label="Quick issue templates">
          ${chips
            .map(
              (c) =>
                `<button type="button" class="correction-chip" data-prefix="${escapeHtml(c.prefix)}">${escapeHtml(c.label)}</button>`
            )
            .join('')}
        </div>
        <label class="correction-field-label" for="correction-textarea">
          <span>Correction</span>
          <span class="correction-char-count" id="correction-char-count">0 / 5000</span>
        </label>
        <textarea
          id="correction-textarea"
          class="correction-textarea"
          rows="5"
          maxlength="5000"
          placeholder="Spotted a mistake in this record? Describe what should be fixed…"
        >${escapeHtml(initialDraft)}</textarea>
        <label class="correction-api-toggle">
          <input type="checkbox" id="correction-include-api" checked />
          <span>${hasErrors ? 'Attach exact API URL, page reference &amp; retrieval error' : 'Attach exact API URL &amp; page reference'}</span>
        </label>
        <details class="correction-api-details"${hasErrors ? ' open' : ''}>
          <summary>Preview attached API &amp; page references</summary>
          <pre class="correction-api-preview" id="correction-api-preview">${escapeHtml(apiFooterText)}</pre>
        </details>
        <div class="correction-foot">
          <a class="correction-direct-link" href="${escapeHtml(directSuggestUrl)}" target="_blank" rel="noopener noreferrer">
            Open gpura.org directly ↗
          </a>
          <div class="correction-foot-btns">
            <button type="button" class="btn-secondary" id="correction-cancel">Cancel</button>
            <button type="button" class="btn-secondary" id="correction-copy-only" ${initialDraft.trim() ? '' : 'disabled'}>
              Copy
            </button>
            <button type="button" class="btn-primary-link correction-submit-btn" id="correction-submit" ${initialDraft.trim() ? '' : 'disabled'}>
              Copy note &amp; open gpura.org ↗
            </button>
          </div>
        </div>
      </div>
    `;

    const mountRoot = document.fullscreenElement || document.body;
    mountRoot.appendChild(overlay);
    activeCorrectionOverlay = overlay;

    const textarea = overlay.querySelector('#correction-textarea');
    const includeApiChk = overlay.querySelector('#correction-include-api');
    const apiPreview = overlay.querySelector('#correction-api-preview');
    const charCount = overlay.querySelector('#correction-char-count');
    const copyOnlyBtn = overlay.querySelector('#correction-copy-only');
    const submitBtn = overlay.querySelector('#correction-submit');
    const closeBtn = overlay.querySelector('#correction-close');
    const cancelBtn = overlay.querySelector('#correction-cancel');
    const directLink = overlay.querySelector('.correction-direct-link');

    const buildFinalNote = () => {
      const userBody = textarea.value.trim();
      if (!userBody) return '';
      if (!includeApiChk.checked) return userBody.slice(0, 5000);
      const sep = '\n\n';
      const maxUser = Math.max(0, 5000 - sep.length - apiFooterText.length);
      return `${userBody.slice(0, maxUser)}${sep}${apiFooterText}`;
    };

    const syncTextareaState = () => {
      const fullLen = buildFinalNote().length;
      const isEmpty = !textarea.value.trim();
      charCount.textContent = `${fullLen} / 5000`;
      submitBtn.disabled = isEmpty;
      if (copyOnlyBtn) copyOnlyBtn.disabled = isEmpty;
      apiPreview.classList.toggle('is-muted', !includeApiChk.checked);
    };
    syncTextareaState();

    if (copyOnlyBtn) {
      copyOnlyBtn.addEventListener('click', async () => {
        const text = buildFinalNote();
        if (!text) return;
        await copyTextToClipboard(text);
        showToast(hasErrors ? 'Note & retrieval error copied to clipboard' : 'Correction note copied to clipboard');
      });
    }

    const submitAndOpen = () => {
      const text = buildFinalNote();
      if (!text) return;
      // Copy synchronously-initiated inside the click gesture, and open the tab
      // synchronously with ?suggest=1&body=... so popup blockers never suppress gpura.org
      // and deep-link prefill works automatically once gpura.org enables it.
      copyTextToClipboard(text).catch(() => {});
      let openHref = directSuggestUrl;
      try {
        const u = new URL(targetUrl);
        u.searchParams.set('suggest', '1');
        u.searchParams.set('body', text.length <= 1500 ? text : text.slice(0, 1500));
        openHref = u.toString();
      } catch (_) {}
      window.open(openHref, '_blank', 'noopener,noreferrer');
      closeSuggestCorrectionDialog();
      showToast('Correction copied: click "Suggest correction" on gpura.org and paste');
    };

    textarea.addEventListener('input', syncTextareaState);
    includeApiChk.addEventListener('change', syncTextareaState);
    textarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && textarea.value.trim()) {
        e.preventDefault();
        submitAndOpen();
      }
    });

    overlay.querySelectorAll('.correction-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const prefix = chip.dataset.prefix || '';
        const cur = textarea.value;
        if (!cur.trim()) {
          textarea.value = prefix;
        } else if (!cur.includes(prefix.trim())) {
          textarea.value = `${cur.replace(/\s+$/, '')}\n${prefix}`;
        }
        syncTextareaState();
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      });
    });

    closeBtn.addEventListener('click', closeSuggestCorrectionDialog);
    cancelBtn.addEventListener('click', closeSuggestCorrectionDialog);
    directLink.addEventListener('click', () => {
      showToast('Opened gpura.org: click "Suggest correction" on the item page');
      closeSuggestCorrectionDialog();
    });
    submitBtn.addEventListener('click', submitAndOpen);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeSuggestCorrectionDialog();
    });

    pushFocusScope('suggest', overlay.querySelector('.correction-card') || overlay, () => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      return textarea;
    });
  }

  // -------------------------------------------------------------------------
  // Interactive Visual User Guide Modal
  // -------------------------------------------------------------------------

  const elGuideBackdrop = document.getElementById('guide-modal-backdrop');
  const elGuideShell = document.getElementById('guide-shell');
  const elGuideClose = document.getElementById('guide-close');
  let guideRendered = false;

  function isGuideOpen() {
    return Boolean(elGuideBackdrop && !elGuideBackdrop.classList.contains('is-hidden'));
  }

  function closeUserGuide(restoreFocus = true) {
    if (!isGuideOpen()) return false;
    elGuideBackdrop.classList.add('is-hidden');
    if (state.modalItemId === null) {
      document.body.style.overflow = '';
    }
    popFocusScope('guide', restoreFocus);
    return true;
  }

  function buildUserGuideHtml() {
    const queryPill = (q, label) =>
      `<button type="button" class="guide-try-pill" data-guide-query="${escapeHtml(q)}" title="Try this query live"><span>${formatScriptHtml(label || q)}</span> <span class="guide-pill-go" aria-hidden="true">↗</span></button>`;

    const tabs = [
      { id: 'search', num: '01', label: 'Search & Charts' },
      { id: 'reader', num: '02', label: 'Reader & Annotations' },
      { id: 'shortcuts', num: '03', label: 'Shortcuts' },
    ];

    return `
      <div class="guide-tabs" role="tablist" aria-label="Guide sections">
        ${tabs
          .map(
            (t, i) =>
              `<button type="button" class="guide-tab-btn${i === 0 ? ' is-active' : ''}" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}" tabindex="${i === 0 ? '0' : '-1'}" aria-controls="guide-panel-${t.id}" data-guide-tab="${t.id}"><span class="guide-tab-num">${t.num}</span><span>${t.label}</span></button>`
          )
          .join('')}
      </div>
      <div class="guide-body" id="guide-body">
        <!-- Tab 1: Search & Charts -->
        <div class="guide-tab-panel" id="guide-panel-search" role="tabpanel" data-guide-panel="search">
          <header class="guide-hero">
            <p class="guide-hero-kicker">Interactive Reference · ${ITEMS.length.toLocaleString()} Archive Records</p>
            <h2 class="guide-hero-title">Archive Annotator</h2>
            <p class="guide-hero-lead">
              Search Kerala’s multi-archive catalog and indexed tables of contents in plain English, Malayalam, or phonetic Manglish (with optional Mozhi 2 typing), search full OCR text inside multi-volume series, inspect high-resolution scans side by side with OCR text, and share annotated page links. Click any example below to run it live.
            </p>
          </header>

          <section class="guide-section" id="guide-search">
            <div class="guide-sec-head">
              <span class="guide-sec-num">01</span>
              <div>
                <h3 class="guide-sec-title">Natural-Language, Cross-Script &amp; Mozhi 2 Search</h3>
                <p class="guide-sec-sub">Dates, spans, page bounds, languages, collections, and authors parse into removable filter chips on every keystroke. Toggle <strong>മൊഴി</strong> inside the search box (or inside OCR search and text annotations) to type Malayalam phonetically (e.g. <span class="guide-mono">malayaaLam → മലയാളം</span>, prefix <span class="guide-mono">\\word</span> for English). Use <strong>U+</strong> (or type <span class="guide-mono">:</span> for named sequences and <span class="guide-mono">seq:</span> for Unicode short names such as <span class="guide-mono">seq:KA VIRAMA KA</span>) to search exact code points.</p>
              </div>
            </div>

            <figure class="guide-diagram-card">
              <svg class="guide-svg" viewBox="0 0 640 132" role="img" aria-label="Diagram showing a plain-English query parsed into structured chips and phonetic cross-script matches">
                <rect x="8" y="10" width="252" height="40" rx="6" class="gsvg-surface" stroke="var(--teal)" stroke-width="1.4"/>
                <text x="22" y="34" class="gsvg-mono" font-size="11.5">books by pathmanabha before 1930</text>
                <path d="M266 30 H298" stroke="var(--saff)" stroke-width="1.8" stroke-linecap="round"/>
                <polygon points="304,30 296,25 296,35" fill="var(--saff)"/>
                <rect x="310" y="14" width="66" height="32" rx="3" class="gsvg-pill-teal"/>
                <text x="343" y="34" text-anchor="middle" class="gsvg-pill-txt">Books</text>
                <rect x="384" y="14" width="140" height="32" rx="3" class="gsvg-pill-teal"/>
                <text x="454" y="34" text-anchor="middle" class="gsvg-pill-txt">Author: pathmanabha</text>
                <rect x="532" y="14" width="100" height="32" rx="3" class="gsvg-pill-saff"/>
                <text x="582" y="34" text-anchor="middle" class="gsvg-pill-txt">Year ≤ 1929</text>

                <rect x="8" y="68" width="624" height="54" rx="7" class="gsvg-tint"/>
                <text x="22" y="88" class="gsvg-kicker" font-size="10.5">Cross-script phonetic bridge</text>
                <rect x="22" y="95" width="94" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="69" y="109" text-anchor="middle" class="gsvg-mono" font-size="10.2">pathmanabha</text>
                <rect x="122" y="95" width="90" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="167" y="109" text-anchor="middle" class="gsvg-mono" font-size="10.2">padmanabha</text>
                <rect x="218" y="95" width="76" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="256" y="109" text-anchor="middle" class="gsvg-body" font-size="10.8">പത്മനാഭ</text>
                <path d="M302 105 H348" stroke="var(--teal)" stroke-width="1.6" stroke-dasharray="3 3"/>
                <polygon points="354,105 346,100 346,110" fill="var(--teal)"/>
                <rect x="360" y="92" width="260" height="25" rx="5" class="gsvg-surface" stroke="var(--saff)" stroke-width="1.3"/>
                <text x="490" y="108" text-anchor="middle" class="gsvg-body" font-size="10.8" font-weight="600">പത്മനാഭമേനോൻ · Padmanabha Menon</text>
              </svg>
            </figure>

            <div class="guide-grid-2">
              <div class="guide-card">
                <h4 class="guide-card-title">Years, Decades &amp; Relative Spans</h4>
                <p class="guide-card-desc">Filter by exact years, centuries, decades, ranges, or durations starting from a year.</p>
                <div class="guide-pill-list">
                  ${queryPill('books from 1896 onwards for 10 years oldest first')}
                  ${queryPill('1890s Malayalam periodicals കാലക്രമത്തിൽ')}
                </div>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Page Counts &amp; Length Superlatives</h4>
                <p class="guide-card-desc">Combine page bounds with superlatives like <strong>longest</strong>, <strong>shortest</strong>, <strong>oldest</strong>, or <strong>first N</strong>.</p>
                <div class="guide-pill-list">
                  ${queryPill('books over 300 pages before 1900 oldest first')}
                  ${queryPill('longest 10 Malayalam books before 1920')}
                </div>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Curated Collections &amp; Official Shelves</h4>
                <p class="guide-card-desc">Query gpura.org’s curated collections and official <strong>Rare</strong> and <strong>Featured</strong> shelves directly.</p>
                <div class="guide-pill-list">
                  ${queryPill('rare documents oldest first')}
                  ${queryPill('featured documents')}
                  ${queryPill('textbooks before 1950 oldest first')}
                  ${queryPill('film songbooks from 1950 to 1970 oldest first')}
                </div>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Phonetic, Bilingual &amp; Exclusions</h4>
                <p class="guide-card-desc">Match Manglish spellings to Malayalam titles, find multilingual works, or exclude languages.</p>
                <div class="guide-pill-list">
                  ${queryPill('books about angaganitham oldest first', 'books about angaganitham → അങ്കഗണിതം')}
                  ${queryPill('bilingual books before 1900 oldest first')}
                  ${queryPill('non-Malayalam books before 1900 oldest first')}
                </div>
              </div>
            </div>
          </section>

          <section class="guide-section" id="guide-charts">
            <div class="guide-sec-head">
              <span class="guide-sec-num">02</span>
              <div>
                <h3 class="guide-sec-title">Interactive Charts &amp; 3-State Filtering</h3>
                <p class="guide-sec-sub">Click <strong>Filters &amp; charts</strong> to open the interactive timeline and facet cards. Every chart bar, tile, and donut slice filters the archive with saffron hover brushing onto the Publication Timeline.</p>
              </div>
            </div>

            <div class="guide-tristate-row">
              <div class="guide-tristate-step is-inc">
                <span class="guide-tristate-badge">1st click</span>
                <strong>Include</strong>
                <span>Keep matching records (teal highlight)</span>
              </div>
              <span class="guide-tristate-arrow" aria-hidden="true">→</span>
              <div class="guide-tristate-step is-exc">
                <span class="guide-tristate-badge">2nd click</span>
                <strong>Exclude</strong>
                <span>Hide matching records (crimson strikethrough)</span>
              </div>
              <span class="guide-tristate-arrow" aria-hidden="true">→</span>
              <div class="guide-tristate-step is-clr">
                <span class="guide-tristate-badge">3rd click</span>
                <strong>Reset</strong>
                <span>Return item to neutral</span>
              </div>
            </div>

            <figure class="guide-diagram-card">
              <svg class="guide-svg" viewBox="0 0 640 138" role="img" aria-label="Schematic of the Publication Timeline drag zoom, Media Types mosaic, and Languages donut chart">
                <rect x="8" y="8" width="286" height="122" rx="7" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="20" y="26" class="gsvg-kicker" font-size="10.5">Publication Timeline · drag to zoom</text>
                <rect x="108" y="34" width="92" height="62" rx="3" fill="var(--saff)" fill-opacity="0.16" stroke="var(--saff)" stroke-dasharray="3 2"/>
                <g fill="var(--teal)">
                  <rect x="26" y="84" width="10" height="12" rx="1" opacity="0.35"/>
                  <rect x="42" y="78" width="10" height="18" rx="1" opacity="0.35"/>
                  <rect x="58" y="72" width="10" height="24" rx="1" opacity="0.35"/>
                  <rect x="74" y="68" width="10" height="28" rx="1" opacity="0.35"/>
                  <rect x="90" y="64" width="10" height="32" rx="1" opacity="0.35"/>
                  <rect x="114" y="54" width="10" height="42" rx="1"/>
                  <rect x="130" y="44" width="10" height="52" rx="1"/>
                  <rect x="146" y="40" width="10" height="56" rx="1"/>
                  <rect x="162" y="48" width="10" height="48" rx="1"/>
                  <rect x="178" y="52" width="10" height="44" rx="1"/>
                  <rect x="206" y="62" width="10" height="34" rx="1" opacity="0.35"/>
                  <rect x="222" y="66" width="10" height="30" rx="1" opacity="0.35"/>
                  <rect x="238" y="74" width="10" height="22" rx="1" opacity="0.35"/>
                  <rect x="254" y="80" width="10" height="16" rx="1" opacity="0.35"/>
                </g>
                <line x1="20" y1="98" x2="282" y2="98" stroke="var(--line-strong)"/>
                <polygon points="48,103 52,107 48,111 44,107" fill="var(--saff)"/>
                <polygon points="118,103 122,107 118,111 114,107" fill="var(--saff)"/>
                <polygon points="166,103 170,107 166,111 162,107" fill="var(--saff)"/>
                <polygon points="228,103 232,107 228,111 224,107" fill="var(--saff)"/>
                <text x="20" y="122" class="gsvg-muted" font-size="9.5">5 clickable print milestones (1772 · 1821 · 1847 · 1889 · 1956)</text>

                <rect x="306" y="8" width="158" height="122" rx="7" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="318" y="26" class="gsvg-kicker" font-size="10.5">Media Types ▾</text>
                <rect x="318" y="36" width="84" height="14" rx="3" fill="var(--teal)"/>
                <rect x="404" y="36" width="32" height="14" rx="3" fill="var(--saff)"/>
                <rect x="438" y="36" width="14" height="14" rx="3" fill="var(--indigo)"/>
                <rect x="318" y="60" width="64" height="24" rx="4" class="gsvg-tint" stroke="var(--teal)"/>
                <text x="326" y="76" class="gsvg-body" font-size="10">Books</text>
                <rect x="388" y="60" width="64" height="24" rx="4" class="gsvg-tint" stroke="var(--line-strong)"/>
                <text x="394" y="76" class="gsvg-body" font-size="10">Periodicals</text>
                <rect x="318" y="92" width="64" height="24" rx="4" class="gsvg-tint" stroke="var(--line-strong)"/>
                <text x="324" y="108" class="gsvg-body" font-size="10">Manuscripts</text>
                <rect x="388" y="92" width="64" height="24" rx="4" class="gsvg-tint" stroke="var(--line-strong)"/>
                <text x="394" y="108" class="gsvg-body" font-size="10">More…</text>

                <rect x="476" y="8" width="156" height="122" rx="7" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="488" y="26" class="gsvg-kicker" font-size="10.5">Languages ▾</text>
                <circle cx="524" cy="78" r="28" fill="none" stroke="var(--teal)" stroke-width="11" stroke-dasharray="122 54"/>
                <circle cx="524" cy="78" r="28" fill="none" stroke="var(--saff)" stroke-width="11" stroke-dasharray="36 140" stroke-dashoffset="-122"/>
                <circle cx="524" cy="78" r="28" fill="none" stroke="var(--indigo)" stroke-width="11" stroke-dasharray="18 158" stroke-dashoffset="-158"/>
                <text x="524" y="81" text-anchor="middle" class="gsvg-mono" font-size="10">76%</text>
                <circle cx="570" cy="60" r="3.5" fill="var(--teal)"/><text x="579" y="63" class="gsvg-body" font-size="10">Malayalam</text>
                <circle cx="570" cy="78" r="3.5" fill="var(--saff)"/><text x="579" y="81" class="gsvg-body" font-size="10">English</text>
                <circle cx="570" cy="96" r="3.5" fill="var(--indigo)"/><text x="579" y="99" class="gsvg-body" font-size="10">Sanskrit</text>
              </svg>
            </figure>

            <p class="guide-lens-row">
              <strong>Switchable lenses:</strong>
              <span class="guide-tag">Media Types</span>
              <span class="guide-tag">Languages</span>
              <span class="guide-tag">Sources</span>
              <span class="guide-tag">OCR</span>
              <span class="guide-tag">OCR Source</span>
              <span class="guide-tag">Scan Quality</span>
              <span class="guide-tag">Collections</span>
              <span class="guide-tag">Pages</span>
              <span class="guide-tag">Scripts</span>
            </p>
          </section>

          <section class="guide-section" id="guide-results">
            <div class="guide-sec-head">
              <span class="guide-sec-num">03</span>
              <div>
                <h3 class="guide-sec-title">Series Coalescing, Run Strips &amp; Views</h3>
                <p class="guide-sec-sub">Multi-issue periodicals and multi-volume sets fold into one expandable row so single books never get buried under 70 periodical issues.</p>
              </div>
            </div>

            <div class="guide-mock-series">
              <div class="guide-mock-series-head">
                <span><strong>▾ മലങ്കര ഇടവക പത്രിക</strong> · 78 issues (1892 to 1924)</span>
                <span class="guide-mock-badge">Archive Coverage Strip</span>
              </div>
              <div class="guide-mock-strip" aria-hidden="true">
                <span class="gms-hit">1892</span><span class="gms-hit">93</span><span class="gms-hit">94</span><span class="gms-gap">95</span><span class="gms-hit">96</span><span class="gms-hit">97</span><span class="gms-hit">98</span><span class="gms-hit">99</span><span class="gms-hit">1900</span><span class="gms-hit">01</span><span class="gms-gap">02</span><span class="gms-hit">03</span>
              </div>
              <p class="guide-mock-cap">Click any digitized year cell inside an expanded series to filter down to that year’s issues; dotted cells reveal digitization gaps at a glance.</p>
            </div>

            <div class="guide-grid-2">
              <div class="guide-card">
                <h4 class="guide-card-title">Title-Page Peek &amp; 1-Click Authors</h4>
                <p class="guide-card-desc">Hover over any title text on desktop for a cover preview. Click any author name in a row or record details panel to filter all works by that author.</p>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">List, Covers &amp; Show All</h4>
                <p class="guide-card-desc">Sort by Year, Pages, or Added date in either <strong>List</strong> or <strong>Covers</strong> view, or click <strong>Show all</strong> to stream every row for browser Find (<kbd>Ctrl/⌘+F</kbd>).</p>
              </div>
            </div>
          </section>
        </div>

        <!-- Tab 2: Reader & Annotations -->
        <div class="guide-tab-panel is-hidden" id="guide-panel-reader" role="tabpanel" data-guide-panel="reader">
          <section class="guide-section" id="guide-viewer">
            <div class="guide-sec-head">
              <span class="guide-sec-num">04</span>
              <div>
                <h3 class="guide-sec-title">Document Viewer, Side-by-Side OCR &amp; Annotations</h3>
                <p class="guide-sec-sub">Read scans or PDFs right above the fold inside the item modal or in Fullscreen, search OCR text across the whole book, draw cross-pane curved marks, and share ultra-short permalinks.</p>
              </div>
            </div>

            <figure class="guide-diagram-card">
              <svg class="guide-svg" viewBox="0 0 640 176" role="img" aria-label="Schematic of the unified viewer bar, side-by-side scan and OCR split, curved cross-pane arrow, and U+ Chars card">
                <!-- Merged primary bar -->
                <rect x="8" y="6" width="624" height="28" rx="5" class="gsvg-tint" stroke="var(--line-strong)"/>
                <text x="20" y="24" class="gsvg-mono" font-size="10">‹ 32 / 162 ›</text>
                <text x="108" y="24" class="gsvg-mono" font-size="10">− 100% + Fit</text>
                <rect x="278" y="10" width="56" height="20" rx="4" fill="var(--teal)"/>
                <text x="306" y="24" text-anchor="middle" fill="var(--on-accent)" font-family="var(--font-body)" font-size="9.5">OCR text</text>
                <rect x="339" y="10" width="44" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="361" y="24" text-anchor="middle" class="gsvg-body" font-size="9.5">Find</text>
                <rect x="388" y="10" width="66" height="20" rx="4" class="gsvg-surface" stroke="var(--saff)"/>
                <text x="421" y="24" text-anchor="middle" class="gsvg-body" font-size="9.5">✎ Annotate</text>
                <rect x="460" y="10" width="68" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="494" y="24" text-anchor="middle" class="gsvg-body" font-size="9.5">⛶ Fullscreen</text>
                <rect x="534" y="10" width="26" height="20" rx="4" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="547" y="24" text-anchor="middle" class="gsvg-body" font-size="10">⋯</text>

                <!-- Side-by-side Scan | OCR split -->
                <rect x="8" y="40" width="308" height="128" rx="5" class="gsvg-surface" stroke="var(--line-strong)"/>
                <rect x="18" y="49" width="288" height="110" rx="3" fill="var(--saff)" fill-opacity="0.08" stroke="var(--line)"/>
                <text x="30" y="64" class="gsvg-kicker" font-size="9">High-res scan (50% to 2000%)</text>
                <text x="30" y="92" class="gsvg-body" font-size="13.5" opacity="0.86">ന്യൂട്ടൻ തൻെറ കോളേജ്</text>
                <rect x="26" y="75" width="158" height="24" rx="3" fill="rgba(217,119,6,0.12)" stroke="#d97706" stroke-width="1.8"/>

                <line x1="322" y1="44" x2="322" y2="164" stroke="var(--line-strong)" stroke-width="2" stroke-dasharray="4 3"/>

                <rect x="328" y="40" width="304" height="128" rx="5" class="gsvg-surface" stroke="var(--line-strong)"/>
                <text x="340" y="58" class="gsvg-kicker" font-size="9">Synchronized OCR text + Unicode inspector</text>
                <text x="340" y="92" class="gsvg-body" font-size="13.5">ന്യൂട്ടൻ തന്റെ കോളേജ്</text>

                <!-- Cross-pane curved arrow with mid diamond -->
                <path d="M130 75 Q 260 36 392 78" fill="none" stroke="#d63333" stroke-width="2.2"/>
                <polygon points="397,80 387,73 386,83" fill="#d63333"/>
                <polygon points="260,51 265,56 260,61 255,56" fill="#d97706" stroke="#fff" stroke-width="1"/>

                <!-- Pinned U+ Chars card -->
                <rect x="342" y="106" width="248" height="52" rx="5" class="gsvg-surface" stroke="var(--teal)" stroke-width="1.3"/>
                <text x="352" y="121" class="gsvg-body" font-size="10.5" font-weight="700">ൻെറ · 3 chars</text>
                <text x="352" y="136" class="gsvg-mono" font-size="9.5">ൻ U+0D7B CHILLU N · ◌െ U+0D46 SIGN E</text>
                <text x="352" y="150" class="gsvg-mono" font-size="9.5">റ U+0D31 RRA (drag or Pin to keep)</text>
              </svg>
            </figure>

            <div class="guide-grid-2">
              <div class="guide-card">
                <h4 class="guide-card-title">Deep Zoom, Adjust &amp; Clean Reading View</h4>
                <p class="guide-card-desc">Record metadata and abstracts tuck cleanly behind <strong>Details</strong> so pages appear immediately. Zoom from <strong>50% to 2000%</strong> via <kbd>+</kbd>/<kbd>−</kbd>, <kbd>Ctrl/⌘+Scroll</kbd>, or double-click (<span class="guide-mono">100% → 250% → 600% → 100%</span>). Use <strong>Adjust</strong> for non-generative tone and sharpening sliders (5 core sliders plus 4 fine tone sliders). Rotate pages, toggle page thumbnails, or switch between Pages and PDF directly from the viewer toolbar.</p>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Contextual Annotate Drawer &amp; Curves</h4>
                <p class="guide-card-desc">Click <strong>✎ Annotate</strong> (opens straight into <strong>Box</strong>, or press <kbd>B</kbd>/<kbd>L</kbd>/<kbd>T</kbd>) for <strong>Box</strong>, <strong>Line</strong>, and <strong>Text</strong> annotations spanning scan, divider, and OCR text. Select any line to toggle arrowheads on either end, drag its endpoint dots to reposition, or drag the amber diamond (<span class="guide-mono">◆</span>) in 2D to curve (double-click to straighten). Inside any text box, toggle <strong>U+ Chars</strong> for a vertically resizable Unicode breakdown card and <strong>മൊഴി</strong> for Malayalam typing.</p>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Side-by-Side OCR, Fonts &amp; Whole-Book Find</h4>
                <p class="guide-card-desc">When OCR text is available (Granthappura, Wikisource, Internet Archive, and BSB), <strong>OCR text</strong> opens beside the scan with synchronized scrolling, a resizable split, inline <strong>− / +</strong> text sizing (70% to 200%), <strong>Copy OCR</strong>, and <strong>Script</strong> transliteration (Malayalam and ISO 15919). Pick Indic or Latin fonts (including Sulekha) site-wide from the <strong>Font</strong> button in the header or viewer bar. Click <strong>Find</strong> to search across the entire book with <strong>U+</strong> or <strong>മൊഴി</strong>; matching pages automatically open in the thumbnail strip.</p>
              </div>
              <div class="guide-card">
                <h4 class="guide-card-title">Live Address Bar URLs &amp; Back History</h4>
                <p class="guide-card-desc">Every search, filter, page turn, zoom, OCR selection, and annotation updates the browser URL live (<span class="guide-mono">?~…</span>) so you can copy and share it directly from the address bar. Use <strong>Back to listing</strong> to return to results, or browser Back/Forward to step through previous views.</p>
              </div>
            </div>

            <div class="guide-demo-bar">
              <span>Want to try the viewer &amp; annotations right now?</span>
              <div class="guide-demo-actions">
                <button type="button" class="btn-primary-link guide-demo-btn" id="guide-open-sample">Open annotated sample page →</button>
                <button type="button" class="btn-secondary" data-guide-query="rare documents oldest first">Explore Rare documents</button>
              </div>
            </div>
          </section>
        </div>

        <!-- Tab 3: Shortcuts -->
        <div class="guide-tab-panel is-hidden" id="guide-panel-shortcuts" role="tabpanel" data-guide-panel="shortcuts">
          <section class="guide-section" id="guide-shortcuts">
            <div class="guide-sec-head">
              <span class="guide-sec-num">05</span>
              <div>
                <h3 class="guide-sec-title">Keyboard Shortcuts &amp; External URLs</h3>
                <p class="guide-sec-sub">Navigate records, pages, rotation, and annotations directly from the keyboard, or paste any supported archive or IIIF link.</p>
              </div>
            </div>

            <div class="guide-kbd-grid">
              <div class="guide-kbd-item"><kbd>/</kbd><span>Focus main search box</span></div>
              <div class="guide-kbd-item"><kbd>?</kbd><span>Open or close this user guide</span></div>
              <div class="guide-kbd-item"><kbd>B</kbd> <kbd>L</kbd> <kbd>T</kbd> <kbd>C</kbd><span>Toggle Box, Line, Text, or U+ Chars mode</span></div>
              <div class="guide-kbd-item"><kbd>←</kbd> <kbd>→</kbd><span>Turn book pages (<kbd>Shift+←</kbd>/<kbd>→</kbd> for prev/next record)</span></div>
              <div class="guide-kbd-item"><kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd><span>Zoom in, zoom out, or toggle horizontal/vertical Fit</span></div>
              <div class="guide-kbd-item"><kbd>R</kbd> <kbd>Shift+R</kbd><span>Rotate current page 90° clockwise or counter-clockwise</span></div>
              <div class="guide-kbd-item"><kbd>Ctrl/⌘</kbd>+<kbd>Scroll</kbd><span>Pointer-anchored smooth zoom</span></div>
              <div class="guide-kbd-item"><kbd>Ctrl/⌘</kbd>+<kbd>Z</kbd><span>Undo annotation</span></div>
              <div class="guide-kbd-item"><kbd>Ctrl/⌘</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd><span>Redo annotation (or <kbd>Ctrl</kbd>+<kbd>Y</kbd>)</span></div>
              <div class="guide-kbd-item"><kbd>Delete</kbd><span>Remove selected annotation</span></div>
              <div class="guide-kbd-item"><kbd>Esc</kbd><span>Unwind menu → font or adjust → editor → char popup → OCR search → tool → selection → annotate bar → fullscreen → modal</span></div>
            </div>

            <div class="guide-offline-note">
              <div>
                <strong>Open &amp; annotate any archive URL:</strong> Paste an Internet Archive, Wikisource, British Library EAP, Wellcome Collection, Bavarian State Library (BSB), Tübingen OpenDigi, IIIF manifest, or CORS PDF link into the search bar or <strong>Open URL</strong> dialog to annotate and share compact <code>?~...</code> permalinks.
              </div>
              <div class="guide-offline-actions">
                <button type="button" class="btn-primary-link guide-download-btn" id="guide-open-url-btn">
                  <span class="btn-label">Open archive URL</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function openUserGuide() {
    if (!elGuideBackdrop || !elGuideShell) return;
    hideCoverPeek();
    if (!guideRendered) {
      elGuideShell.innerHTML = buildUserGuideHtml();
      guideRendered = true;

      const bodyEl = elGuideShell.querySelector('#guide-body');
      const tabBtns = [...elGuideShell.querySelectorAll('.guide-tab-btn')];
      const panels = [...elGuideShell.querySelectorAll('.guide-tab-panel')];

      const activateGuideTab = (tabId) => {
        tabBtns.forEach((b) => {
          const active = b.dataset.guideTab === tabId;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
          b.setAttribute('tabindex', active ? '0' : '-1');
        });
        panels.forEach((p) => {
          p.classList.toggle('is-hidden', p.dataset.guidePanel !== tabId);
        });
        if (bodyEl) bodyEl.scrollTop = 0;
      };

      tabBtns.forEach((btn, idx) => {
        btn.addEventListener('click', () => {
          activateGuideTab(btn.dataset.guideTab || 'search');
        });
        btn.addEventListener('keydown', (e) => {
          let nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabBtns.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = tabBtns.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            e.stopPropagation();
            const nextBtn = tabBtns[nextIdx];
            activateGuideTab(nextBtn.dataset.guideTab || 'search');
            nextBtn.focus();
          }
        });
      });

      const guideOpenUrlBtn = elGuideShell.querySelector('#guide-open-url-btn');
      if (guideOpenUrlBtn) {
        guideOpenUrlBtn.addEventListener('click', () => {
          closeUserGuide(false);
          if (openUrlDialogCtrl) openUrlDialogCtrl.open();
        });
      }

      elGuideShell.addEventListener('click', (e) => {
        const qBtn = e.target.closest('[data-guide-query]');
        if (qBtn) {
          const q = qBtn.dataset.guideQuery || '';
          closeUserGuide(false);
          closeModal(false, { skipUrlUpdate: true });
          elQueryInput.value = q;
          runRealtimeParse(q, { historyMode: 'push' });
          elQueryInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          elQueryInput.focus();
          return;
        }
        const sampleBtn = e.target.closest('#guide-open-sample');
        if (sampleBtn) {
          closeUserGuide(false);
          const sampleId = ITEMS_BY_ID.has('833') ? '833' : ITEMS[0] ? ITEMS[0].id : null;
          if (sampleId !== null) {
            openItemModal(sampleId, {
              itemId: sampleId,
              viewMode: 'iiif',
              page: 3,
              zoom: 220,
              viewport: { vx: 495, vy: 360 },
              fullscreen: false,
              annotations: [
                { page: 3, type: 'b', x1: 210, y1: 245, x2: 785, y2: 335, color: 'r' },
                { page: 3, type: 'u', x1: 215, y1: 420, x2: 640, y2: 420, color: 't' },
                { page: 3, type: 't', x1: 225, y1: 218, color: 'k', text: 'Try dragging or zooming (50% to 2000%)!' },
              ],
            });
          }
        }
      });
    }

    elGuideBackdrop.classList.remove('is-hidden');
    const bodyEl = elGuideShell.querySelector('#guide-body');
    if (bodyEl) bodyEl.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    pushFocusScope(
      'guide',
      elGuideBackdrop.querySelector('.guide-modal') || elGuideBackdrop,
      () => elGuideShell.querySelector('.guide-tab-btn.is-active') || elGuideClose
    );
  }

  function highlightReturnedListingRow(itemId, { restoreFocus = true } = {}) {
    const clearPrev = (root) => {
      if (!root) return;
      root.querySelectorAll('.is-returned-row, .is-returned-card').forEach((node) => {
        node.classList.remove('is-returned-row', 'is-returned-card', 'is-returned-flash');
        node.removeAttribute('aria-current');
      });
    };
    clearPrev(elTbody);
    clearPrev(elGridWrap);

    const idSet = getEditionIdSet(itemId);
    if (!idSet.size) return false;

    const displayList = getDisplayList();
    let matchIdx = -1;
    let matchGroup = null;
    for (let i = 0; i < displayList.length; i++) {
      const entry = displayList[i];
      if (state.grouped) {
        if (entry && Array.isArray(entry.items) && entry.items.some((x) => idSet.has(String(x.id)))) {
          matchIdx = i;
          matchGroup = entry;
          break;
        }
      } else if (entry && idSet.has(String(entry.id))) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx < 0) return false;

    if (matchIdx >= state.renderedCount) {
      appendNextBatch(matchIdx - state.renderedCount + 1);
    }

    const findDomMatch = () => {
      if (state.view === 'table') {
        if (!elTbody) return null;
        const rows = elTbody.querySelectorAll('tr[data-item-id]');
        for (let i = 0; i < rows.length; i++) {
          if (idSet.has(String(rows[i].dataset.itemId || ''))) return rows[i];
        }
        if (matchGroup && matchGroup.items.length > 1) {
          const seriesRows = elTbody.querySelectorAll('tr.series-row[data-series-key]');
          for (let i = 0; i < seriesRows.length; i++) {
            if (seriesRows[i].dataset.seriesKey === matchGroup.key) return seriesRows[i];
          }
        }
        return null;
      }
      if (!elGridWrap) return null;
      const cards = elGridWrap.querySelectorAll('.book-card[data-item-id]');
      const groupIds =
        matchGroup && matchGroup.items.length > 1
          ? new Set(matchGroup.items.map((x) => String(x.id)))
          : null;
      for (let i = 0; i < cards.length; i++) {
        const cid = String(cards[i].dataset.itemId || '');
        if (idSet.has(cid) || (groupIds && groupIds.has(cid))) return cards[i];
      }
      return null;
    };

    // If a series is already expanded in table view but the returned child sits
    // past the preview cap or outside an active year pill, reveal it so the exact child highlights.
    if (
      state.view === 'table' &&
      state.grouped &&
      matchGroup &&
      matchGroup.items.length > 1 &&
      state.expandedSeries.has(matchGroup.key)
    ) {
      let hasChildRow = false;
      if (elTbody) {
        const rows = elTbody.querySelectorAll('tr[data-item-id]');
        for (let i = 0; i < rows.length; i++) {
          if (idSet.has(String(rows[i].dataset.itemId || ''))) {
            hasChildRow = true;
            break;
          }
        }
      }
      if (!hasChildRow) {
        state.expandedSeriesFull.add(matchGroup.key);
        const activeYr = state.seriesYearFilter.get(matchGroup.key);
        if (activeYr !== undefined && activeYr !== null) {
          const matchItem = matchGroup.items.find((x) => idSet.has(String(x.id)));
          if (matchItem && matchItem.year !== activeYr) {
            state.seriesYearFilter.delete(matchGroup.key);
          }
        }
        renderResults();
      }
    }

    const targetEl = findDomMatch();
    if (!targetEl) return false;

    const cls = state.view === 'table' ? 'is-returned-row' : 'is-returned-card';
    targetEl.classList.add(cls);
    targetEl.setAttribute('aria-current', 'true');
    targetEl.classList.remove('is-returned-flash');
    void targetEl.offsetWidth;
    targetEl.classList.add('is-returned-flash');
    setTimeout(() => targetEl.classList.remove('is-returned-flash'), 1200);

    try {
      targetEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (_) {
      targetEl.scrollIntoView();
    }

    popFocusScope('item-modal', false);
    if (restoreFocus) {
      const focusTarget = targetEl.classList.contains('series-row')
        ? targetEl.querySelector('.series-toggle-btn') || targetEl
        : targetEl;
      try {
        focusTarget.focus({ preventScroll: true });
      } catch (_) {}
    }
    return true;
  }

  function closeModal(restoreFocus = true, opts = {}) {
    if (!opts.keepPendingDeepLink) {
      clearPendingGpuraDeepLink();
    }
    closeSuggestCorrectionDialog(false);
    if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) siteFontPickerCtrl.close(false);
    if (activeViewerControls) {
      activeViewerControls.cleanup();
      activeViewerControls = null;
    }
    const closedItemId = state.modalItemId;
    const keepReturnedHighlight =
      Boolean(closedItemId) && (!opts.skipUrlUpdate || Boolean(opts.fromPopstate));
    state.lastReturnedItemId = keepReturnedHighlight ? String(closedItemId) : null;
    state.modalItemId = null;
    syncSiteFontTriggers();
    const modalCard = elModalBackdrop ? elModalBackdrop.querySelector('.item-modal') : null;
    if (modalCard) modalCard.classList.remove('is-expanded');
    elModalBackdrop.classList.add('is-hidden');
    document.body.style.overflow = '';
    if (!opts.skipUrlUpdate && !opts.fromPopstate) {
      commitBrowserUrl(lastCatalogQs || buildStateParams().toString(), {
        push: true,
        kind: 'catalog',
      });
    } else {
      syncBackButtons();
    }
    const handledFocus = keepReturnedHighlight
      ? highlightReturnedListingRow(closedItemId, { restoreFocus })
      : false;
    if (!handledFocus) {
      popFocusScope('item-modal', restoreFocus);
    }
  }

  // -------------------------------------------------------------------------
  // Floating Title-Page Hover Peek (Desktop Pointer Only, Zero Layout Shift)
  // -------------------------------------------------------------------------

  let coverPeekTimer = null;
  let coverPeekItemId = null;

  function hideCoverPeek() {
    clearTimeout(coverPeekTimer);
    coverPeekTimer = null;
    coverPeekItemId = null;
    if (elCoverPeek) {
      elCoverPeek.classList.remove('is-shown');
    }
  }

  function showCoverPeekForElement(anchorEl, itemId) {
    if (!elCoverPeek || state.modalItemId !== null) return;
    const it = getItemById(itemId);
    if (!it || !it.thumbMedium) {
      hideCoverPeek();
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const peekW = 150;
    const peekH = 226;
    const margin = 12;

    let left = rect.right + 14;
    const tr = anchorEl.closest('tr');
    const authorTd = tr ? tr.querySelector('.col-author:not(.is-empty)') : null;
    if (authorTd) {
      const aRect = authorTd.getBoundingClientRect();
      if (left < aRect.right && left + peekW > aRect.left) {
        if (aRect.right + 12 + peekW + margin <= window.innerWidth) {
          left = aRect.right + 12;
        } else if (rect.left - peekW - 14 >= margin) {
          left = rect.left - peekW - 14;
        }
      }
    }
    if (left + peekW + margin > window.innerWidth) {
      left = Math.max(margin, rect.left - peekW - 14);
    }
    let top = rect.top - 24;
    if (top + peekH + margin > window.innerHeight) {
      top = Math.max(margin, window.innerHeight - peekH - margin);
    }
    if (top < margin) top = margin;

    const reveal = () => {
      if (coverPeekItemId !== it.id || state.modalItemId !== null) return;
      elCoverPeek.style.left = `${Math.round(left)}px`;
      elCoverPeek.style.top = `${Math.round(top)}px`;
      elCoverPeek.classList.add('is-shown');
    };

    if (coverPeekItemId === it.id && elCoverPeek.querySelector('img')?.complete) {
      reveal();
      return;
    }

    coverPeekItemId = it.id;
    const cap = [
      it.year !== null ? String(it.year) : 'Undated',
      P.MEDIA_TYPE_LABELS[it.type] || it.type,
    ].join(' · ');

    // Preload title-page scan cleanly so the peek card never flashes an empty box
    // while loading or when opened offline without network access.
    const probe = new Image();
    probe.decoding = 'async';
    probe.onload = () => {
      if (coverPeekItemId !== it.id || state.modalItemId !== null) return;
      elCoverPeek.innerHTML = `
        <div class="cover-peek-img-box">
          <img class="cover-peek-img" src="${escapeHtml(it.thumbMedium)}" alt="" />
        </div>
        <div class="cover-peek-cap">${escapeHtml(cap)}</div>
      `;
      reveal();
    };
    probe.onerror = () => {
      if (coverPeekItemId === it.id) hideCoverPeek();
    };
    probe.src = it.thumbMedium;
  }

  function bindCoverPeek() {
    if (!elCoverPeek) return;

    let activeAnchor = null;

    elTbody.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const titleEl = e.target.closest('[data-peek-id]');
      if (!titleEl || titleEl === activeAnchor) return;
      activeAnchor = titleEl;
      clearTimeout(coverPeekTimer);
      const id = titleEl.dataset.peekId;
      coverPeekTimer = setTimeout(() => {
        if (activeAnchor === titleEl) {
          showCoverPeekForElement(titleEl, id);
        }
      }, 280);
    });

    elTbody.addEventListener('pointerout', (e) => {
      if (!activeAnchor) return;
      const next = e.relatedTarget ? e.relatedTarget.closest('[data-peek-id]') : null;
      if (next !== activeAnchor) {
        activeAnchor = null;
        hideCoverPeek();
      }
    });

    window.addEventListener('scroll', hideCoverPeek, { passive: true });
  }

  // -------------------------------------------------------------------------
  // Open Any External Archive URL (Inline Paste Detection + Modal Controller)
  // -------------------------------------------------------------------------

  let openUrlDialogCtrl = null;
  let pendingPastedUrl = null;

  function syncUrlPasteBar(rawQuery) {
    const bar = document.getElementById('url-paste-bar');
    if (!bar) return;
    const parsed = Sources ? Sources.parseExternalUrl(rawQuery) : null;
    pendingPastedUrl = parsed;
    if (!parsed) {
      bar.innerHTML = '';
      bar.classList.add('is-hidden');
      return;
    }
    if (elExamplesRow) elExamplesRow.classList.add('is-hidden');
    if (elParsedBar) elParsedBar.classList.add('is-hidden');
    bar.classList.remove('is-hidden');
    if (!parsed.ok && parsed.unsupported === 'google_books') {
      bar.innerHTML = `
        <span class="url-paste-note">Google Books blocks direct scan overlays</span>
        <button type="button" class="btn-secondary btn-compact url-paste-action" id="btn-url-paste-go">Find public-domain mirror on Archive.org ↗</button>
      `;
    } else {
      const pageHint = parsed.page > 0 ? ` · p. ${parsed.page}` : '';
      bar.innerHTML = `
        <span class="url-paste-note">Archive link detected (${escapeHtml(parsed.label || parsed.source)}${pageHint})</span>
        <button type="button" class="btn-secondary btn-compact url-paste-action" id="btn-url-paste-go">Open &amp; annotate ↗</button>
      `;
    }
    const goBtn = bar.querySelector('#btn-url-paste-go');
    if (goBtn) {
      goBtn.addEventListener('click', () => openExternalTarget(parsed));
    }
  }

  async function loadExternalCatalogShard(prefetchedPromise) {
    try {
      const data = prefetchedPromise
        ? await prefetchedPromise
        : await fetch('data/external_catalog.json', { cache: 'no-cache' }).then((r) =>
            r.ok ? r.json() : null
          );
      const rows = Array.isArray(data && data.items) ? data.items : [];
      if (P.registerCatalogShortIds) {
        if (rows.length) P.registerCatalogShortIds(rows);
        if (data && data.retiredCids && typeof data.retiredCids === 'object') {
          P.registerCatalogShortIds(data.retiredCids);
        }
      }
      const ocrUpdated = data && data.gpuraOcr ? applyGpuraOcrSummary(data.gpuraOcr) : false;
      applySourceNotices(data && data.sourceNotices);
      const holdingUpdated = data && data.gpuraLinks ? applyGpuraHoldingLinks(data.gpuraLinks) : false;
      if (!rows.length && !ocrUpdated && !holdingUpdated) return false;
      if (rows.length) appendExternalRows(rows);
      else if (holdingUpdated) rebuildSeriesAndCopyLinks();
      updateHeaderStatus('');
      executeFilter(false, { preserveLimit: true });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadTocIndexShard(prefetchedPromise) {
    if (!ContentSearch) return false;
    try {
      const data = prefetchedPromise
        ? await prefetchedPromise
        : await fetch('data/toc_index.json', { cache: 'no-cache' }).then((r) =>
            r.ok ? r.json() : null
          );
      if (!data || typeof data !== 'object') return false;
      TOC_BY_ID = ContentSearch.hydrateTocIndex(data, P);
      if (TOC_BY_ID.size > 0 && state.filter.keywords.length > 0) {
        executeFilter(false, { preserveLimit: true });
      }
      return TOC_BY_ID.size > 0;
    } catch (_) {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // Optional Same-Origin Live Proxy Detection
  // -------------------------------------------------------------------------

  async function detectCapabilities() {
    const isLocalDev =
      /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ||
      /\.googlers\.com$/.test(location.hostname);
    if (location.protocol.startsWith('http') && isLocalDev) {
      try {
        const r = await fetch('/api/health', { method: 'GET' });
        if (r.ok) {
          const data = await r.json();
          if (data && data.liveProxy) state.hasLiveProxy = true;
          if (data && data.pdfProxy) state.hasPdfProxy = true;
        }
      } catch (_) {}
    }
  }

  // -------------------------------------------------------------------------
  // Event Wiring (Including Timeline Brush Zoom & Touch Interactions)
  // -------------------------------------------------------------------------

  function activeTimelineCfg() {
    return (
      state.timelineView || {
        min: TIMELINE_MIN,
        max: TIMELINE_MAX,
        step: TIMELINE_STEP,
        bins: TIMELINE_BINS,
        zoomed: false,
      }
    );
  }

  function svgXToBin(clientX) {
    const cfg = activeTimelineCfg();
    const rect = elTimelineSvg.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.floor(frac * cfg.bins);
  }

  function bindTimelineInteractions() {
    elBtnTimelineReset.addEventListener('click', () => {
      state.filter.yearMin = null;
      state.filter.yearMax = null;
      state.filter.yearSpanAltMax = null;
      state.timelineZoom = null;
      executeFilter(true);
    });

    if (elTimelineMilestones) {
      elTimelineMilestones.addEventListener('pointerover', (e) => {
        const ms = e.target.closest('.tl-milestone');
        if (!ms) return;
        const guide = document.getElementById('timeline-milestone-guide');
        if (guide && ms.dataset.milestoneX) {
          guide.setAttribute('x1', ms.dataset.milestoneX);
          guide.setAttribute('x2', ms.dataset.milestoneX);
          guide.setAttribute('visibility', 'visible');
        }
        elTimelineReadout.classList.add('is-brushing');
        elTimelineReadout.textContent = ms.dataset.milestoneLabel || '';
      });
      elTimelineMilestones.addEventListener('pointerout', (e) => {
        const ms = e.target.closest('.tl-milestone');
        if (!ms) return;
        const guide = document.getElementById('timeline-milestone-guide');
        if (guide) guide.setAttribute('visibility', 'hidden');
        if (!timelineBrush) {
          elTimelineReadout.classList.remove('is-brushing');
          elTimelineReadout.textContent = formatTimelineReadout();
        }
      });
      elTimelineMilestones.addEventListener('click', (e) => {
        const ms = e.target.closest('.tl-milestone');
        if (!ms || !ms.dataset.milestoneYear) return;
        const yr = parseInt(ms.dataset.milestoneYear, 10);
        if (!isNaN(yr)) {
          state.filter.yearMin = yr - 4;
          state.filter.yearMax = yr + 5;
          state.filter.yearSpanAltMax = null;
          state.timelineZoom = null;
          executeFilter(true);
        }
      });
    }

    elTimelineSvg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const startBin = svgXToBin(e.clientX);
      timelineBrush = { startBin, curBin: startBin, startX: e.clientX, moved: false };
      elTimelineSvg.setPointerCapture(e.pointerId);
    });

    if (typeof ResizeObserver !== 'undefined' && elTimelineSvg) {
      let tlResizeRaf = 0;
      const tlRo = new ResizeObserver(() => {
        if (tlResizeRaf) return;
        tlResizeRaf = requestAnimationFrame(() => {
          tlResizeRaf = 0;
          const w = Math.round(elTimelineSvg.clientWidth);
          const h = Math.round(elTimelineSvg.clientHeight);
          const meta = state.timelineRenderMeta;
          if (w >= 120 && h >= 48 && (!meta || Math.abs(meta.svgW - w) > 1 || Math.abs(meta.svgH - h) > 1)) {
            renderTimelineChart();
          }
        });
      });
      tlRo.observe(elTimelineSvg);
    }

    elTimelineSvg.addEventListener('pointermove', (e) => {
      const cfg = activeTimelineCfg();
      const bin = svgXToBin(e.clientX);
      const binStart = cfg.min + bin * cfg.step;
      const binEnd = binStart + cfg.step - 1;
      const meta = state.timelineRenderMeta;

      if (timelineBrush) {
        if (Math.abs(e.clientX - timelineBrush.startX) > 6) {
          timelineBrush.moved = true;
        }
        timelineBrush.curBin = bin;
        const b0 = Math.min(timelineBrush.startBin, bin);
        const b1 = Math.max(timelineBrush.startBin, bin);
        const slotW = (meta && meta.slotW) || TIMELINE_DEFAULT_W / cfg.bins;
        const brushEl = document.getElementById('timeline-brush-rect');
        if (brushEl && timelineBrush.moved) {
          brushEl.setAttribute('x', (b0 * slotW).toFixed(1));
          brushEl.setAttribute('width', ((b1 - b0 + 1) * slotW).toFixed(1));
          brushEl.setAttribute('visibility', 'visible');
        }
        const y0 = cfg.min + b0 * cfg.step;
        const y1 = cfg.min + (b1 + 1) * cfg.step - 1;
        elTimelineReadout.classList.remove('is-brushing');
        elTimelineReadout.textContent =
          y0 === y1 ? `Select ${y0}` : `Select ${y0} to ${y1}`;
        return;
      }

      const ms = e.target.closest ? e.target.closest('.tl-milestone') : null;
      if (ms && ms.dataset.milestoneLabel) {
        elTimelineReadout.classList.add('is-brushing');
        elTimelineReadout.textContent = ms.dataset.milestoneLabel;
        return;
      }

      if (meta && meta.allCounts && meta.matchCounts && bin >= 0 && bin < meta.allCounts.length) {
        const m = meta.matchCounts[bin] || 0;
        const a = meta.allCounts[bin] || 0;
        const lbl = binStart === binEnd ? String(binStart) : `${binStart} to ${binEnd}`;
        elTimelineReadout.classList.remove('is-brushing');
        elTimelineReadout.textContent = `${lbl} · ${m} shown / ${a} in scope`;
      }
    });

    const finishBrush = () => {
      if (!timelineBrush) return;
      const cfg = activeTimelineCfg();
      const b0 = Math.min(timelineBrush.startBin, timelineBrush.curBin);
      const b1 = Math.max(timelineBrush.startBin, timelineBrush.curBin);
      const y0 = cfg.min + b0 * cfg.step;
      const y1 = cfg.min + (b1 + 1) * cfg.step - 1;
      timelineBrush = null;

      state.filter.yearMin = y0;
      state.filter.yearMax = y1;
      state.filter.yearSpanAltMax = null;
      executeFilter(true);
    };

    elTimelineSvg.addEventListener('pointerup', finishBrush);
    elTimelineSvg.addEventListener('pointercancel', () => {
      timelineBrush = null;
      const brushEl = document.getElementById('timeline-brush-rect');
      if (brushEl) brushEl.setAttribute('visibility', 'hidden');
    });
    elTimelineSvg.addEventListener('pointerleave', () => {
      if (!timelineBrush) {
        elTimelineReadout.classList.remove('is-brushing');
        elTimelineReadout.textContent = formatTimelineReadout();
      }
    });
  }

  function bindEvents() {
    // Instant realtime parse on every keystroke — plus resilient sync for
    // Malayalam IMEs, browser transliteration extensions (e.g. Google Input
    // Tools, Keyman, PramukhIME) that mutate input.value without firing
    // `input`, paste/drop replacements, Enter, blur, and bfcache restore.
    let querySyncPoll = null;
    let searchSeqAc = null;
    const syncQueryFromInput = (force) => {
      const val = elQueryInput.value;
      if (!force && searchSeqAc && searchSeqAc.isDraftActive()) {
        elBtnClear.classList.toggle('is-visible', Boolean(val.trim()));
        return;
      }
      if (!force && val === state.query) return;
      runRealtimeParse(val);
    };
    const scheduleQuerySync = () => {
      syncQueryFromInput(false);
      requestAnimationFrame(() => syncQueryFromInput(false));
      setTimeout(() => syncQueryFromInput(false), 50);
    };
    const startQuerySyncPoll = () => {
      if (querySyncPoll === null && !document.hidden) {
        querySyncPoll = setInterval(() => syncQueryFromInput(false), 250);
      }
    };
    const stopQuerySyncPoll = () => {
      if (querySyncPoll !== null) {
        clearInterval(querySyncPoll);
        querySyncPoll = null;
      }
    };

    const defaultSearchPlaceholder = elQueryInput.placeholder;
    const syncSearchPlaceholder = (mozhiOn) => {
      if (isMobileViewport()) {
        elQueryInput.placeholder = mozhiOn
          ? 'Mozhi 2 on (malayaaLam → മലയാളം)…'
          : 'Search or paste archive URL…';
      } else {
        elQueryInput.placeholder = mozhiOn
          ? 'Mozhi 2 Malayalam typing ON (e.g. malayaaLam → മലയാളം, \\word for English)…'
          : defaultSearchPlaceholder;
      }
    };
    const searchMozhi = bindMozhiToggle({
      input: elQueryInput,
      btn: elBtnSearchMozhi,
      storageKey: STORAGE_KEY_MOZHI_SEARCH,
      eagerIfEnabled: false,
      onToggle: (on) => {
        syncSearchPlaceholder(on);
      },
      onError: (err) => {
        showToast((err && err.message) || 'Could not load Mozhi 2 typing');
      },
    });
    resetSearchMozhi = () => searchMozhi.reset();
    if (SeqAutocomplete) {
      searchSeqAc = SeqAutocomplete.createSeqAutocomplete({
        input: elQueryInput,
        button: elBtnSearchSeq,
        mountEl: document.body,
        P,
        isMainBar: true,
        getAnchorEl: () => elQueryInput.closest('.search-input-row') || elQueryInput,
        mozhiCtrl: searchMozhi,
        onDraftUpdate: (val) => {
          elBtnClear.classList.toggle('is-visible', Boolean(String(val || '').trim()));
        },
        onCommit: (val) => {
          runRealtimeParse(val, { historyMode: 'push' });
        },
        onDismiss: (val) => {
          elBtnClear.classList.toggle('is-visible', Boolean(String(val || '').trim()));
          syncQueryFromInput(false);
        },
      });
    }

    elQueryInput.addEventListener('input', () => syncQueryFromInput(false));
    elQueryInput.addEventListener('compositionend', scheduleQuerySync);
    elQueryInput.addEventListener('change', () => syncQueryFromInput(false));
    elQueryInput.addEventListener('search', () => syncQueryFromInput(false));
    elQueryInput.addEventListener('paste', () => {
      setTimeout(() => syncQueryFromInput(false), 0);
      setTimeout(() => syncQueryFromInput(false), 60);
    });
    elQueryInput.addEventListener('drop', () => {
      setTimeout(() => syncQueryFromInput(false), 0);
      setTimeout(() => syncQueryFromInput(false), 60);
    });
    elQueryInput.addEventListener('keyup', () => syncQueryFromInput(false));
    elQueryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        if (pendingPastedUrl) {
          e.preventDefault();
          openExternalTarget(pendingPastedUrl);
          return;
        }
        syncQueryFromInput(true);
        setTimeout(() => syncQueryFromInput(false), 40);
      }
    });
    syncSearchPlaceholder(searchMozhi.isEnabled());
    elQueryInput.addEventListener('focus', () => {
      if (searchMozhi.isEnabled()) searchMozhi.ensureLoaded();
      syncQueryFromInput(false);
    });
    elQueryInput.addEventListener('blur', scheduleQuerySync);
    window.addEventListener('pageshow', () => {
      syncQueryFromInput(false);
      startQuerySyncPoll();
    });
    window.addEventListener('load', () => syncQueryFromInput(false));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopQuerySyncPoll();
      } else {
        syncQueryFromInput(false);
        startQuerySyncPoll();
      }
    });
    startQuerySyncPoll();

    elBtnClear.addEventListener('click', () => {
      if (searchSeqAc) searchSeqAc.close(false, { silentDismiss: true });
      searchMozhi.reset();
      elQueryInput.value = '';
      runRealtimeParse('', { historyMode: 'push' });
      elQueryInput.focus();
    });

    if (elExamplesRow) {
      elExamplesRow.addEventListener('click', (e) => {
        const btn = e.target.closest('.example-pill');
        if (!btn) return;
        if (searchSeqAc) searchSeqAc.close(false, { silentDismiss: true });
        const q = btn.dataset.query || '';
        elQueryInput.value = q;
        runRealtimeParse(q, { historyMode: 'push' });
      });
    }

    elSelSort.addEventListener('change', () => {
      const [col, ord] = elSelSort.value.split(':');
      state.filter.sortBy = col;
      state.filter.sortOrder = ord;
      executeFilter(true);
    });

    // Viewport-scoped charts collapse/expand toggle
    elBtnToggleCharts.addEventListener('click', () => {
      const next = !state.chartsOpen;
      state.chartsOpen = next;
      if (isMobileViewport()) {
        state.chartsOpenMobile = next;
      } else {
        state.chartsOpenDesktop = next;
      }
      syncManualControls();
      renderInsightsAndCharts();
      saveSessionState();
    });

    // Mobile single-card chart tab switcher (click + WAI-ARIA arrow keys)
    if (elChartsMobileTabs) {
      const activateMobChartTab = (idx) => {
        state.mobileChartTab = idx;
        elChartsGrid.setAttribute('data-mobile-tab', String(idx));
        elChartsMobileTabs.querySelectorAll('[data-mobile-chart-tab]').forEach((btn) => {
          const active = parseInt(btn.dataset.mobileChartTab, 10) === idx;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', String(active));
        });
      };
      elChartsMobileTabs.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-mobile-chart-tab]');
        if (!tab) return;
        const idx = parseInt(tab.dataset.mobileChartTab, 10);
        if (!isNaN(idx)) activateMobChartTab(idx);
      });
      elChartsMobileTabs.addEventListener('keydown', (e) => {
        const visibleTabs = [...elChartsMobileTabs.querySelectorAll('[data-mobile-chart-tab]:not(.is-hidden)')];
        const cur = visibleTabs.indexOf(e.target.closest('[data-mobile-chart-tab]'));
        if (cur < 0 || visibleTabs.length < 2) return;
        let next = -1;
        if (e.key === 'ArrowRight') next = (cur + 1) % visibleTabs.length;
        else if (e.key === 'ArrowLeft') next = (cur - 1 + visibleTabs.length) % visibleTabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = visibleTabs.length - 1;
        if (next >= 0) {
          e.preventDefault();
          const btn = visibleTabs[next];
          const idx = parseInt(btn.dataset.mobileChartTab, 10);
          if (!isNaN(idx)) activateMobChartTab(idx);
          btn.focus();
        }
      });
    }

    let lastMobileViewport = isMobileViewport();
    window.addEventListener(
      'resize',
      () => {
        const nowMobile = isMobileViewport();
        if (nowMobile !== lastMobileViewport) {
          lastMobileViewport = nowMobile;
          const nextOpen = nowMobile ? state.chartsOpenMobile : state.chartsOpenDesktop;
          if (state.chartsOpen !== nextOpen) {
            state.chartsOpen = nextOpen;
            syncManualControls();
            if (state.chartsOpen) renderInsightsAndCharts();
          }
          syncSearchPlaceholder(searchMozhi.isEnabled());
        }
      },
      { passive: true }
    );

    bindTimelineInteractions();
    bindCoverPeek();
    bindInfiniteScroll();

    // Quiet chart lens switchers (lets user switch either card between Donut, Mosaic, Authors, Series, Scripts, Decades)
    elFacetSlots.forEach((slot, idx) => {
      slot.lens.addEventListener('change', () => {
        const chosen = slot.lens.value;
        const otherIdx = idx === 0 ? 1 : 0;
        if (state.pinnedFacets[otherIdx] === chosen) {
          state.pinnedFacets[otherIdx] = state.pinnedFacets[idx];
        } else if (
          !state.pinnedFacets[otherIdx] &&
          state.lastRenderedFacets[otherIdx] &&
          state.lastRenderedFacets[otherIdx] !== chosen
        ) {
          state.pinnedFacets[otherIdx] = state.lastRenderedFacets[otherIdx];
        }
        state.pinnedFacets[idx] = chosen;
        renderInsightsAndCharts();
      });
    });

    // Table header sort (click + keyboard Enter/Space, delegated for dynamic columns)
    const triggerHeaderSort = (th, restoreFocus = false) => {
      if (!th) return;
      const colKey = th.dataset.sort;
      const colMeta = state.activeColumns.find((c) => c.key === colKey);
      if (state.filter.sortBy === colKey) {
        state.filter.sortOrder = state.filter.sortOrder === 'asc' ? 'desc' : 'asc';
      } else {
        state.filter.sortBy = colKey;
        state.filter.sortOrder = (colMeta && colMeta.defaultOrder) || 'asc';
      }
      executeFilter(true);
      if (restoreFocus && elThead) {
        const nextTh = elThead.querySelector(`th.sortable[data-sort="${colKey}"]`);
        if (nextTh) nextTh.focus({ preventScroll: true });
      }
    };
    elThead.addEventListener('click', (e) => {
      triggerHeaderSort(e.target.closest('th.sortable'), false);
    });
    elThead.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const th = e.target.closest('th.sortable');
      if (!th) return;
      e.preventDefault();
      triggerHeaderSort(th, true);
    });

    // Series grouping toggle (recomputes dynamic columns e.g. Items column)
    elBtnGroupToggle.addEventListener('click', () => {
      state.grouped = !state.grouped;
      state.visibleLimit = PAGE_SIZE;
      applySortAndColumns();
      syncManualControls();
      renderResults();
      saveSessionState();
      updateUrlState();
    });

    // Untyped toggle
    elBtnUntyped.addEventListener('click', () => {
      state.filter.includeUntyped = !state.filter.includeUntyped;
      executeFilter(true);
    });

    // View switcher (sort dropdown stays visible in both Table and Covers views)
    elViewTable.addEventListener('click', () => {
      state.view = 'table';
      elViewTable.classList.add('is-active');
      elViewGrid.classList.remove('is-active');
      renderResults();
      saveSessionState();
      updateUrlState();
    });
    elViewGrid.addEventListener('click', () => {
      state.view = 'grid';
      elViewGrid.classList.add('is-active');
      elViewTable.classList.remove('is-active');
      renderResults();
      saveSessionState();
      updateUrlState();
    });

    elBtnLoadMore.addEventListener('click', () => {
      appendNextBatch(PAGE_SIZE);
    });
    if (elBtnShowAllTop) {
      elBtnShowAllTop.addEventListener('click', showAllResults);
    }

    // Helper to pick the most specific search term to highlight in the viewer's OCR pane
    const pickOcrHighlightTerm = (itemId, explicitQuery) => {
      const direct = String(explicitQuery || '').trim();
      if (direct) return direct;
      const kws = Array.isArray(state.filter.keywords)
        ? state.filter.keywords.filter((k) => k && k.length >= 2)
        : [];
      if (!kws.length) return '';
      const it = ITEMS_BY_ID.get(String(itemId));
      const seriesNorm = P.normalizeSearchText(
        (it && it.seriesInfo && it.seriesInfo.displayTitle) || ''
      );
      const nonSeries = kws.filter((k) => !seriesNorm || !seriesNorm.includes(P.normalizeSearchText(k)));
      const candidates = nonSeries.length ? nonSeries : kws;
      if (candidates.length === 1) return candidates[0];
      // Rank candidates by rarity across this book's TOC so the specific topic/place wins
      const tocList = TOC_BY_ID.get(String(itemId)) || [];
      if (tocList.length && ContentSearch) {
        let bestKw = candidates[0];
        let bestDf = Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const kw = candidates[i];
          const nKw = P.normalizeSearchText(kw);
          let df = 0;
          for (let e = 0; e < tocList.length; e++) {
            if (ContentSearch.tocEntryMatchesKeyword(tocList[e], kw, nKw, P)) df++;
          }
          if (df > 0 && df < bestDf) {
            bestDf = df;
            bestKw = kw;
          }
        }
        return bestKw;
      }
      return candidates[0];
    };

    // Helper to jump from any TOC or live full-text hit straight to the scan leaf
    // and highlight the matching word(s) inside the side-by-side OCR text pane.
    const openTocOrInsideHit = (itemId, leafRaw, explicitQuery) => {
      const leaf = Math.max(1, parseInt(leafRaw, 10) || 1);
      const ocrHighlight = pickOcrHighlightTerm(itemId, explicitQuery);
      const dl = { page: leaf, viewMode: 'iiif', silent: true, ocrHighlight };
      if (ITEMS_BY_ID.has(String(itemId))) {
        openItemModal(String(itemId), dl);
        return;
      }
      if (Sources) {
        const parsed = Sources.parseExternalUrl(String(itemId || ''));
        if (parsed) openExternalTarget(parsed, dl);
      }
    };

    // One-click fallback in empty state: live search across all proofread ml.wikisource.org pages
    const runEmptyWikisourceSearch = async (btn) => {
      if (!ContentSearch || !btn) return;
      const wrap = btn.closest('.empty-ws-search-wrap');
      const statusEl = wrap ? wrap.querySelector('#empty-ws-status') : null;
      const resultsEl = wrap ? wrap.querySelector('#empty-ws-results') : null;
      const rawQ = state.query.trim();
      const q =
        state.normalSeqSearches && state.normalSeqSearches.length > 0 && P.parseSeqExpression
          ? rawQ.replace(/(?:^|(?<=\s))(seq:[\s\S]*)$/i, (span) => {
              const parsed = P.parseSeqExpression(span.trim());
              return parsed && parsed.ok ? parsed.text : span;
            })
          : rawQ;
      if (!q || !resultsEl) return;
      btn.disabled = true;
      if (statusEl) statusEl.textContent = `Searching Malayalam Wikisource pages for “${q}”…`;
      resultsEl.innerHTML = '';
      resultsEl.classList.remove('is-hidden');
      try {
        const hits = await ContentSearch.searchMlWikisourcePages(q, { limit: 40 });
        if (!hits.length) {
          if (statusEl) statusEl.textContent = `0 proofread Wikisource page hits for “${q}”.`;
          resultsEl.classList.add('is-hidden');
          btn.disabled = false;
          return;
        }
        const byBook = new Map();
        for (let i = 0; i < hits.length; i++) {
          const h = hits[i];
          if (!byBook.has(h.itemId)) byBook.set(h.itemId, []);
          byBook.get(h.itemId).push(h);
        }
        const cardsHtml = [...byBook.entries()]
          .map(([bookId, list]) => {
            const catItem = ITEMS_BY_ID.get(bookId);
            const title = catItem
              ? catItem.displayTitle
              : list[0].fileName.replace(/\.(?:pdf|djvu)$/i, '').replace(/_/g, ' ');
            const yrStr = catItem && catItem.year ? `${catItem.year} · ` : '';
            const btnsHtml = list
              .slice(0, 5)
              .map(
                (h) => `
                  <button type="button" class="inside-hit-btn" data-open-toc-item="${escapeHtml(bookId)}" data-open-toc-leaf="${h.leaf}" data-open-toc-query="${escapeHtml(q)}" title="Open directly to page ${h.leaf}">
                    <span class="inside-hit-page">p. ${h.leaf}</span>
                    <span class="inside-hit-snippet">${h.snippetHtml || 'Open matching page'}</span>
                  </button>
                `
              )
              .join('');
            return `
              <div class="inside-book-card">
                <div class="inside-book-head">
                  <span class="inside-book-title">${escapeHtml(yrStr)}${formatScriptHtml(title)}</span>
                  <span class="inside-book-meta">${list.length} ${list.length === 1 ? 'page' : 'pages'} · Wikisource</span>
                </div>
                <div class="inside-hit-list">${btnsHtml}</div>
              </div>
            `;
          })
          .join('');
        resultsEl.innerHTML = cardsHtml;
        if (statusEl) {
          statusEl.textContent = `Found ${hits.length} page ${hits.length === 1 ? 'hit' : 'hits'} across ${byBook.size} Wikisource ${byBook.size === 1 ? 'volume' : 'volumes'}`;
        }
      } catch (_) {
        if (statusEl) statusEl.textContent = 'Could not reach ml.wikisource.org right now.';
      } finally {
        btn.disabled = false;
      }
    };

    // Mobile compact "More" popover for Group series and narrowed Search inside
    if (elBtnResultsMore && elResultsSecondaryWrap) {
      const closeResultsMore = () => {
        elResultsSecondaryWrap.classList.remove('is-mob-open');
        elBtnResultsMore.setAttribute('aria-expanded', 'false');
      };
      elBtnResultsMore.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = !elResultsSecondaryWrap.classList.contains('is-mob-open');
        elResultsSecondaryWrap.classList.toggle('is-mob-open', next);
        elBtnResultsMore.setAttribute('aria-expanded', String(next));
      });
      document.addEventListener('click', (e) => {
        if (
          elResultsSecondaryWrap.classList.contains('is-mob-open') &&
          !elResultsSecondaryWrap.contains(e.target) &&
          e.target !== elBtnResultsMore
        ) {
          closeResultsMore();
        }
      });
      elBtnGroupToggle.addEventListener('click', closeResultsMore);
      if (elBtnSearchInside) elBtnSearchInside.addEventListener('click', closeResultsMore);
    }

    // Toolbar "Search inside N volumes" toggle + panel form
    if (elBtnSearchInside && elResultsInsidePanel) {
      elBtnSearchInside.addEventListener('click', () => {
        state.insideSearchPanelOpen = !state.insideSearchPanelOpen;
        elBtnSearchInside.classList.toggle('is-active', state.insideSearchPanelOpen);
        elBtnSearchInside.setAttribute('aria-expanded', String(state.insideSearchPanelOpen));
        elResultsInsidePanel.classList.toggle('is-hidden', !state.insideSearchPanelOpen);
        if (state.insideSearchPanelOpen && elResultsInsideInput) {
          const kwPrefill = Array.isArray(state.filter.keywords)
            ? state.filter.keywords.join(' ').trim()
            : '';
          if (!elResultsInsideInput.value.trim() && kwPrefill) {
            elResultsInsideInput.value = kwPrefill;
          }
          elResultsInsideInput.focus({ preventScroll: true });
        } else {
          abortInsideSearch('results');
        }
      });
    }
    if (elResultsInsideForm && elResultsInsideInput) {
      elResultsInsideForm.addEventListener('submit', (e) => {
        e.preventDefault();
        runLiveInsideSearch({
          items: state.matchedItems,
          query: elResultsInsideInput.value,
          resultsEl: elResultsInsideResults,
          statusEl: elResultsInsideStatus,
          stopBtn: elResultsInsideStop,
          slotKey: 'results',
          useGlobalIndex: state.matchedItems.length > 80,
        });
      });
    }
    if (elResultsInsideStop) {
      elResultsInsideStop.addEventListener('click', () => abortInsideSearch('results'));
    }
    if (elResultsInsideResults) {
      elResultsInsideResults.addEventListener('click', (e) => {
        const hitBtn = e.target.closest('[data-open-toc-item]');
        if (!hitBtn) return;
        e.stopPropagation();
        openTocOrInsideHit(
          hitBtn.dataset.openTocItem,
          hitBtn.dataset.openTocLeaf,
          hitBtn.dataset.openTocQuery
        );
      });
    }

    // Row, TOC pill, inline author, run-strip & accordion click delegation
    elTbody.addEventListener('click', (e) => {
      const tocHitBtn = e.target.closest('[data-open-toc-item]');
      if (tocHitBtn) {
        e.stopPropagation();
        hideCoverPeek();
        openTocOrInsideHit(
          tocHitBtn.dataset.openTocItem,
          tocHitBtn.dataset.openTocLeaf,
          tocHitBtn.dataset.openTocQuery
        );
        return;
      }
      const emptyWsBtn = e.target.closest('#btn-empty-ws-search');
      if (emptyWsBtn) {
        e.stopPropagation();
        runEmptyWikisourceSearch(emptyWsBtn);
        return;
      }
      const stopBtn = e.target.closest('[data-inside-stop]');
      if (stopBtn) {
        e.stopPropagation();
        abortInsideSearch(stopBtn.dataset.insideStop);
        return;
      }
      if (e.target.closest('tr.series-content-search-row')) {
        return;
      }
      const authorBtn = e.target.closest('[data-filter-author]');
      if (authorBtn) {
        e.stopPropagation();
        hideCoverPeek();
        const name = authorBtn.dataset.filterAuthor;
        if (name) {
          state.filter.authorQuery = name;
          state.filter.excludeAuthors = state.filter.excludeAuthors.filter(
            (x) => (P.phoneticKey(x) || x.toLowerCase()) !== (P.phoneticKey(name) || name.toLowerCase())
          );
          executeFilter(true);
        }
        return;
      }
      const runCell = e.target.closest('[data-series-year-key]');
      if (runCell) {
        e.stopPropagation();
        const sk = runCell.dataset.seriesYearKey;
        const yrRaw = runCell.dataset.seriesYear;
        let focusOpts = { type: 'run-clear' };
        if (yrRaw === 'all') {
          state.seriesYearFilter.delete(sk);
        } else {
          const yr = parseInt(yrRaw, 10);
          if (state.seriesYearFilter.get(sk) === yr) {
            state.seriesYearFilter.delete(sk);
          } else {
            state.seriesYearFilter.set(sk, yr);
          }
          focusOpts = { type: 'run-year', year: yr };
        }
        patchSeriesGroupInPlace(sk, focusOpts);
        return;
      }
      const moreBtn = e.target.closest('[data-series-more]');
      if (moreBtn) {
        const sk = moreBtn.dataset.seriesMore;
        state.expandedSeriesFull.add(sk);
        patchSeriesGroupInPlace(sk, { type: 'toggle' });
        return;
      }
      const seriesTr = e.target.closest('tr[data-series-key]');
      if (seriesTr) {
        hideCoverPeek();
        const sk = seriesTr.dataset.seriesKey;
        if (state.expandedSeries.has(sk)) {
          abortInsideSearch(`series:${sk}`);
          state.expandedSeries.delete(sk);
        } else {
          state.expandedSeries.add(sk);
        }
        patchSeriesGroupInPlace(sk, { type: 'toggle' });
        return;
      }
      const itemTr = e.target.closest('tr[data-item-id]');
      if (itemTr) {
        openItemModal(itemTr.dataset.itemId);
      }
    });

    elTbody.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const itemTr = e.target.closest('tr[data-item-id]');
      // Only activate when focus is on the row itself, never intercepting inner author buttons or ↗ links
      if (!itemTr || e.target !== itemTr) return;
      e.preventDefault();
      openItemModal(itemTr.dataset.itemId);
    });

    elGridWrap.addEventListener('click', (e) => {
      const tocHitBtn = e.target.closest('[data-open-toc-item]');
      if (tocHitBtn) {
        e.stopPropagation();
        openTocOrInsideHit(
          tocHitBtn.dataset.openTocItem,
          tocHitBtn.dataset.openTocLeaf,
          tocHitBtn.dataset.openTocQuery
        );
        return;
      }
      const emptyWsBtn = e.target.closest('#btn-empty-ws-search');
      if (emptyWsBtn) {
        e.stopPropagation();
        runEmptyWikisourceSearch(emptyWsBtn);
        return;
      }
      const card = e.target.closest('[data-item-id]');
      if (card) openItemModal(card.dataset.itemId);
    });

    elGridWrap.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('article.book-card[data-item-id]');
      if (!card || e.target !== card) return;
      e.preventDefault();
      openItemModal(card.dataset.itemId);
    });

    // Modal navigation, back to listing & global keyboard shortcuts
    if (elModalBack) {
      elModalBack.addEventListener('click', () => closeModal(true));
    }
    if (elModalPrev) elModalPrev.addEventListener('click', () => stepModalItem(-1));
    if (elModalNext) elModalNext.addEventListener('click', () => stepModalItem(1));
    elModalBackdrop.addEventListener('click', (e) => {
      if (e.target === elModalBackdrop) closeModal(true);
    });
    const elModalScrollPane = elModalBackdrop.querySelector('.modal-scroll');
    const elModalBarHeader = elModalBackdrop.querySelector('.modal-bar');
    if (elModalScrollPane && elModalBarHeader) {
      elModalScrollPane.addEventListener(
        'scroll',
        () => {
          elModalBarHeader.classList.toggle('is-scrolled', elModalScrollPane.scrollTop > 56);
        },
        { passive: true }
      );
    }
    if (elGuideClose) elGuideClose.addEventListener('click', closeUserGuide);
    if (elGuideBackdrop) {
      elGuideBackdrop.addEventListener('click', (e) => {
        if (e.target === elGuideBackdrop) closeUserGuide();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        handleFocusTrapKeydown(e);
        return;
      }
      if (e.key === 'Escape' && activeCorrectionOverlay) {
        e.preventDefault();
        closeSuggestCorrectionDialog();
        return;
      }
      if (e.key === 'Escape' && isGuideOpen()) {
        e.preventDefault();
        closeUserGuide();
        return;
      }
      if (
        e.key === '?' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')
      ) {
        e.preventDefault();
        if (isGuideOpen()) closeUserGuide();
        else openUserGuide();
        return;
      }
      if (openUrlDialogCtrl && openUrlDialogCtrl.isOpen()) {
        if (e.key === 'Escape') {
          e.preventDefault();
          openUrlDialogCtrl.close(true);
        }
        return;
      }
      if (state.modalItemId !== null) {
        if (e.key === 'Escape' && modalErrExpandedIds.has(state.modalItemId)) {
          e.preventDefault();
          modalErrExpandedIds.delete(state.modalItemId);
          renderModalRetrievalErrors(state.modalItemId);
          return;
        }
        if (e.key === 'Escape' && siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) {
          e.preventDefault();
          siteFontPickerCtrl.close(true);
          return;
        }
        if (
          e.key === 'Escape' &&
          activeViewerControls &&
          activeViewerControls.closeTextEditorIfOpen &&
          activeViewerControls.closeTextEditorIfOpen()
        ) {
          e.preventDefault();
          return;
        }
        const inInput =
          /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') ||
          Boolean(document.activeElement && document.activeElement.isContentEditable);
        const noMod = !e.ctrlKey && !e.metaKey && !e.altKey;
        if (!inInput && activeViewerControls) {
          if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const modKey = e.key.toLowerCase();
            if (modKey === 'z' && !e.shiftKey) {
              if (activeViewerControls.undoAnnotation && activeViewerControls.undoAnnotation()) {
                e.preventDefault();
                return;
              }
            } else if ((modKey === 'z' && e.shiftKey) || (modKey === 'y' && !e.shiftKey)) {
              if (activeViewerControls.redoAnnotation && activeViewerControls.redoAnnotation()) {
                e.preventDefault();
                return;
              }
            }
          }
          if (e.key === 'Delete' || e.key === 'Backspace') {
            if (
              activeViewerControls.deleteSelectedAnnotation &&
              activeViewerControls.deleteSelectedAnnotation()
            ) {
              e.preventDefault();
              return;
            }
          }
          if (noMod) {
            const k = e.key.toLowerCase();
            if (
              (k === 'b' || k === 'l' || k === 't' || k === 'c') &&
              activeViewerControls.toggleAnnotTool &&
              activeViewerControls.toggleAnnotTool(k)
            ) {
              e.preventDefault();
              return;
            }
            if (k === 'r' && activeViewerControls.rotateBy && activeViewerControls.rotateBy(e.shiftKey ? -90 : 90)) {
              e.preventDefault();
              return;
            }
          }
        }
        const canStepBookPage = Boolean(
          activeViewerControls &&
            activeViewerControls.stepPage &&
            (!activeViewerControls.canStepPage || activeViewerControls.canStepPage())
        );
        const activeEl = document.activeElement;
        const inInteractiveControl = Boolean(
          activeEl && /^(BUTTON|A|SELECT|SUMMARY)$/.test(activeEl.tagName)
        );
        if (activeViewerControls && activeViewerControls.isFullscreen()) {
          if (e.key === 'Escape') {
            e.preventDefault();
            activeViewerControls.exitFullscreen();
          } else if (!inInput && noMod && (e.key === 'ArrowLeft' || e.key === 'PageUp') && canStepBookPage) {
            e.preventDefault();
            activeViewerControls.stepPage(-1);
          } else if (!inInput && noMod && (e.key === 'ArrowRight' || e.key === 'PageDown') && canStepBookPage) {
            e.preventDefault();
            activeViewerControls.stepPage(1);
          } else if (
            !inInput &&
            noMod &&
            !e.shiftKey &&
            (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
            activeViewerControls.scrollScanByKey
          ) {
            e.preventDefault();
            activeViewerControls.scrollScanByKey(e.key === 'ArrowDown' ? 1 : -1, 'line');
          } else if (
            !inInput &&
            noMod &&
            !inInteractiveControl &&
            e.key === ' ' &&
            activeViewerControls.scrollScanByKey
          ) {
            e.preventDefault();
            activeViewerControls.scrollScanByKey(e.shiftKey ? -1 : 1, 'page');
          } else if (!inInput && noMod && (e.key === '+' || e.key === '=') && activeViewerControls.zoomBy) {
            e.preventDefault();
            activeViewerControls.zoomBy(35);
          } else if (!inInput && noMod && e.key === '-' && activeViewerControls.zoomBy) {
            e.preventDefault();
            activeViewerControls.zoomBy(-35);
          } else if (!inInput && noMod && e.key === '0' && activeViewerControls.resetZoom) {
            e.preventDefault();
            activeViewerControls.resetZoom();
          }
          return;
        }
        if (e.key === 'Escape') {
          closeModal();
        } else if (!inInput && noMod && e.shiftKey && e.key === 'ArrowLeft') {
          e.preventDefault();
          stepModalItem(-1);
        } else if (!inInput && noMod && e.shiftKey && e.key === 'ArrowRight') {
          e.preventDefault();
          stepModalItem(1);
        } else if (!inInput && noMod && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
          if (canStepBookPage) {
            e.preventDefault();
            activeViewerControls.stepPage(-1);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            stepModalItem(-1);
          }
        } else if (!inInput && noMod && !e.shiftKey && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
          if (canStepBookPage) {
            e.preventDefault();
            activeViewerControls.stepPage(1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            stepModalItem(1);
          }
        } else if (
          !inInput &&
          noMod &&
          !e.shiftKey &&
          (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
          activeViewerControls &&
          activeViewerControls.isStageFocused &&
          activeViewerControls.isStageFocused() &&
          activeViewerControls.scrollScanByKey
        ) {
          if (activeViewerControls.scrollScanByKey(e.key === 'ArrowDown' ? 1 : -1, 'line')) {
            e.preventDefault();
          }
        } else if (
          !inInput &&
          noMod &&
          !inInteractiveControl &&
          e.key === ' ' &&
          activeViewerControls &&
          activeViewerControls.isStageFocused &&
          activeViewerControls.isStageFocused() &&
          activeViewerControls.scrollScanByKey
        ) {
          if (activeViewerControls.scrollScanByKey(e.shiftKey ? -1 : 1, 'page')) {
            e.preventDefault();
          }
        } else if (!inInput && noMod && (e.key === '+' || e.key === '=') && activeViewerControls && activeViewerControls.zoomBy) {
          e.preventDefault();
          activeViewerControls.zoomBy(35);
        } else if (!inInput && noMod && e.key === '-' && activeViewerControls && activeViewerControls.zoomBy) {
          e.preventDefault();
          activeViewerControls.zoomBy(-35);
        } else if (!inInput && noMod && e.key === '0' && activeViewerControls && activeViewerControls.resetZoom) {
          e.preventDefault();
          activeViewerControls.resetZoom();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (globalErrExpanded) {
          e.preventDefault();
          globalErrExpanded = false;
          renderGlobalRetrievalErrors();
          return;
        }
        if (siteFontPickerCtrl && siteFontPickerCtrl.isOpen()) {
          e.preventDefault();
          siteFontPickerCtrl.close(true);
          return;
        }
        if (elResultsSecondaryWrap && elResultsSecondaryWrap.classList.contains('is-mob-open')) {
          e.preventDefault();
          elResultsSecondaryWrap.classList.remove('is-mob-open');
          if (elBtnResultsMore) elBtnResultsMore.setAttribute('aria-expanded', 'false');
          return;
        }
        hideCoverPeek();
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')
      ) {
        e.preventDefault();
        elQueryInput.focus();
        elQueryInput.select();
      }
    });

    // Browser Back/Forward
    window.addEventListener('popstate', handlePopState);

    // Lazy Open URL modal (used for Google Books mirror lookup and Guide sample links)
    const elOpenUrlBackdrop = document.getElementById('open-url-backdrop');
    if (UrlDialog && elOpenUrlBackdrop) {
      openUrlDialogCtrl = UrlDialog.createOpenUrlDialog({
        backdropEl: elOpenUrlBackdrop,
        onOpenTarget: (parsed) => openExternalTarget(parsed),
        pushFocusScope,
        popFocusScope,
      });
    }

    if (FontPicker && fontManager && elSiteFontPop && elBtnSiteFont) {
      siteFontPickerCtrl = FontPicker.createFontPickerPopover({
        manager: fontManager,
        popEl: elSiteFontPop,
        triggerBtn: elBtnSiteFont,
        extraTriggers: elBtnModalFont ? [elBtnModalFont] : [],
        getContext: getSiteFontContext,
        getAnchorRects: (anchorBtn) => {
          const activeBtn = anchorBtn || (state.modalItemId !== null ? elBtnModalFont : elBtnSiteFont);
          const viewerAnchors =
            activeViewerControls && activeViewerControls.getFontAnchorRects
              ? activeViewerControls.getFontAnchorRects()
              : { resizerRect: null, sideBySide: false };
          return {
            trigRect: activeBtn ? activeBtn.getBoundingClientRect() : null,
            resizerRect: viewerAnchors.resizerRect,
            sideBySide: viewerAnchors.sideBySide,
          };
        },
        onToast: (msg) => {
          if (activeViewerControls && activeViewerControls.showToast) activeViewerControls.showToast(msg);
          else showToast(msg);
        },
        onBeforeOpen: () => {
          if (activeViewerControls && activeViewerControls.closePopovers) {
            activeViewerControls.closePopovers();
          }
          if (elResultsSecondaryWrap && elResultsSecondaryWrap.classList.contains('is-mob-open')) {
            elResultsSecondaryWrap.classList.remove('is-mob-open');
            if (elBtnResultsMore) elBtnResultsMore.setAttribute('aria-expanded', 'false');
          }
        },
        onStateChange: () => {
          syncSiteFontTriggers();
        },
      });
    }

    const elBtnGuide = document.getElementById('btn-guide');
    if (elBtnGuide) elBtnGuide.addEventListener('click', openUserGuide);

    // Light / Dark Theme toggle (syncs icon, label, aria-pressed, and mobile theme-color)
    const elBtnTheme = document.getElementById('btn-theme');
    const elThemeIcon = document.getElementById('theme-icon');
    const elThemeLabel = document.getElementById('theme-label');
    const applyTheme = (mode, instant) => {
      const isDark = mode === 'dark';
      if (instant) {
        document.documentElement.classList.add('is-theme-switching');
      }
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      if (elBtnTheme) {
        elBtnTheme.setAttribute('aria-pressed', String(isDark));
        elBtnTheme.title = isDark ? 'Light theme' : 'Dark theme';
      }
      if (elThemeIcon) elThemeIcon.textContent = isDark ? '☀' : '☾';
      if (elThemeLabel) elThemeLabel.textContent = isDark ? 'Light' : 'Dark';
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0e1522' : '#faf7f2');
      if (instant) {
        // Force synchronous style flush before restoring hover transitions
        void document.documentElement.offsetHeight;
        document.documentElement.classList.remove('is-theme-switching');
      }
    };
    const savedTheme = safeReadStorage(STORAGE_KEY_THEME);
    applyTheme(savedTheme === 'dark' ? 'dark' : 'light', false);
    elBtnTheme.addEventListener('click', () => {
      const next =
        document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next, true);
      safeWriteStorage(STORAGE_KEY_THEME, next);
    });
  }

  // -------------------------------------------------------------------------
  // Initialization (Instant Cold Start -> Restore Last Search -> Async Refresh)
  // -------------------------------------------------------------------------

  async function init() {
    // Start fetching external archive and TOC shards immediately in parallel with
    // synchronous Granthappura hydration so the merged 10,000+ catalog lands fast.
    const extShardPromise = fetch('data/external_catalog.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const tocShardPromise = fetch('data/toc_index.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (fontManager) fontManager.init();
    applyOcrFontScale(readStoredOcrFontScale(), { persist: false });
    if (Array.isArray(CATALOG && CATALOG.rows)) {
      for (let i = 0; i < CATALOG.rows.length; i++) {
        STATIC_GPURA_IDS.add(String(CATALOG.rows[i][0]));
      }
    }
    loadCatalogPayload(CATALOG);
    updateHeaderStatus('');
    initTryExamples();
    bindEvents();
    syncSiteFontTriggers();

    // Restore state: URL params (query or any filter/sort field) take priority over localStorage.
    const searchParams = new URLSearchParams(location.search);
    const hashParams = new URLSearchParams(
      location.hash && location.hash.startsWith('#') ? location.hash.slice(1) : ''
    );
    const hasSearchState = URL_STATE_KEYS.some((k) => searchParams.has(k));
    const hasHashState = URL_STATE_KEYS.some((k) => hashParams.has(k));
    const hasUrlState = hasSearchState || hasHashState;
    const pendingDeepLink =
      parseDocDeepLink(searchParams, location.search) || parseDocDeepLink(hashParams, location.hash);

    let restored = false;
    if (hasUrlState) {
      applyUrlParamsToState(hasSearchState ? searchParams : hashParams);
      restored = true;
    } else if (!pendingDeepLink) {
      try {
        const savedRaw = safeReadStorage(STORAGE_KEY_STATE);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw);
          if (saved && typeof saved === 'object') {
            state.query = typeof saved.query === 'string' ? saved.query : '';
            state.view = saved.view === 'grid' ? 'grid' : 'table';
            state.grouped = saved.grouped !== false;
            if (typeof saved.chartsOpenDesktopV2 === 'boolean') {
              state.chartsOpenDesktop = saved.chartsOpenDesktopV2;
            }
            if (typeof saved.chartsOpenMobile === 'boolean') {
              state.chartsOpenMobile = saved.chartsOpenMobile;
            } else {
              state.chartsOpenMobile = false;
            }
            state.chartsOpen = isMobileViewport()
              ? state.chartsOpenMobile
              : state.chartsOpenDesktop;
            if (saved.filter && typeof saved.filter === 'object') {
              state.filter = normalizeFilterState(Object.assign(P.emptyFilter(), saved.filter));
            } else {
              state.filter = normalizeFilterState(P.parseWithGrammar(state.query));
            }
            restored = true;
          }
        }
      } catch (_) {}
    }

    if (!restored) {
      state.query = DEFAULT_QUERY;
      state.filter = DEFAULT_QUERY
        ? normalizeFilterState(P.parseWithGrammar(DEFAULT_QUERY))
        : normalizeFilterState(P.emptyFilter());
      state.chartsOpen = isMobileViewport()
        ? state.chartsOpenMobile
        : state.chartsOpenDesktop;
    }

    if (state.view === 'grid') {
      elViewGrid.classList.add('is-active');
      elViewTable.classList.remove('is-active');
    }
    elQueryInput.value = state.query;
    elBtnClear.classList.toggle('is-visible', Boolean(state.query.trim()));
    executeFilter(false);

    // Tag initial history entry (idx = 0) and keep address bar synced from first paint
    lastCatalogQs = buildStateParams().toString();
    if (pendingDeepLink) {
      commitBrowserUrl(readCurrentUrlQs(), { push: false, kind: 'doc', force: true });
    } else {
      commitBrowserUrl(lastCatalogQs, { push: false, kind: 'catalog', force: true });
    }

    // Kick off capability check and async external catalog + TOC load BEFORE opening
    // any deep-linked viewer so both gpura and external/ad-hoc v5 links open cleanly.
    await Promise.all([
      detectCapabilities(),
      loadExternalCatalogShard(extShardPromise),
      loadTocIndexShard(tocShardPromise),
    ]);
    let syncImmediate = false;
    if (pendingDeepLink) {
      const res = tryOpenResolvedDeepLink(pendingDeepLink, { fromPopstate: true });
      syncImmediate = res.needsSync;
    }
    if (syncImmediate) {
      refreshCatalogInBackground(false);
    } else {
      setTimeout(() => {
        refreshCatalogInBackground(false);
      }, 350);
    }
  }

  init();
})();
