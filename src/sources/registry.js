/**
 * Canonical source registry, item-key codec, URL canonicalizer, citation
 * formatter, and source-aware link/action helpers for Archive Annotator.
 *
 * Keeps archive provenance out of the primary browsing chrome while giving
 * the viewer, permalink codec, and Details modal a single authoritative map
 * of every supported repository.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveSources = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /**
   * Canonical archive definitions. `v5Kind` values are frozen forever once
   * published because they are bit-packed into `?p=~...` v5 permalinks.
   * (`gpura` stays on the legacy numeric v1–v4 permalink codec.)
   */
  const SOURCE_REGISTRY = {
    gpura: {
      code: 'gpura',
      v5Kind: null,
      name: 'Granthappura Digital Archive',
      shortHost: 'gpura.org',
      homeUrl: 'https://gpura.org',
      prefetchConcurrency: 2,
      supportsSuggest: true,
    },
    ia: {
      code: 'ia',
      v5Kind: 0,
      name: 'Internet Archive',
      shortHost: 'archive.org',
      homeUrl: 'https://archive.org',
      prefetchConcurrency: 2,
      supportsSuggest: false,
    },
    ws: {
      code: 'ws',
      v5Kind: 1,
      name: 'Wikisource',
      shortHost: 'wikisource.org',
      homeUrl: 'https://wikisource.org',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    eap: {
      code: 'eap',
      v5Kind: 2,
      name: 'British Library Endangered Archives Programme',
      shortHost: 'eap.bl.uk',
      homeUrl: 'https://eap.bl.uk',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    wc: {
      code: 'wc',
      v5Kind: 3,
      name: 'Wellcome Collection',
      shortHost: 'wellcomecollection.org',
      homeUrl: 'https://wellcomecollection.org',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    bsb: {
      code: 'bsb',
      v5Kind: 4,
      name: 'Bavarian State Library (MDZ)',
      shortHost: 'digitale-sammlungen.de',
      homeUrl: 'https://www.digitale-sammlungen.de',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    tueb: {
      code: 'tueb',
      v5Kind: 5,
      name: 'University of Tübingen OpenDigi',
      shortHost: 'opendigi.ub.uni-tuebingen.de',
      homeUrl: 'https://opendigi.ub.uni-tuebingen.de',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    iiif: {
      code: 'iiif',
      v5Kind: 6,
      name: 'IIIF Digital Archive',
      shortHost: 'IIIF',
      homeUrl: '',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    pdf: {
      code: 'pdf',
      v5Kind: 7,
      name: 'Direct PDF Document',
      shortHost: 'PDF',
      homeUrl: '',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    commons: {
      code: 'commons',
      v5Kind: 8,
      name: 'Wikimedia Commons',
      shortHost: 'commons.wikimedia.org',
      homeUrl: 'https://commons.wikimedia.org',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    onb: {
      code: 'onb',
      v5Kind: 9,
      name: 'Austrian National Library (ÖNB)',
      shortHost: 'onb.ac.at',
      homeUrl: 'https://digital.onb.ac.at',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    hei: {
      code: 'hei',
      v5Kind: 10,
      name: 'Heidelberg University Library',
      shortHost: 'ub.uni-heidelberg.de',
      homeUrl: 'https://digi.ub.uni-heidelberg.de',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    erara: {
      code: 'erara',
      v5Kind: 11,
      name: 'Swiss Rare Books (e-rara)',
      shortHost: 'e-rara.ch',
      homeUrl: 'https://www.e-rara.ch',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    vatlib: {
      code: 'vatlib',
      v5Kind: null,
      name: 'Vatican Apostolic Library (DigiVatLib)',
      shortHost: 'digi.vatlib.it',
      homeUrl: 'https://digi.vatlib.it',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    cudl: {
      code: 'cudl',
      v5Kind: null,
      name: 'Cambridge University Digital Library',
      shortHost: 'cudl.lib.cam.ac.uk',
      homeUrl: 'https://cudl.lib.cam.ac.uk',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    srite: {
      code: 'srite',
      v5Kind: null,
      name: 'SRITE Kerala Epigraphy & Syriac Archive',
      shortHost: 'srite.at',
      homeUrl: 'https://srite.at',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
    rijks: {
      code: 'rijks',
      v5Kind: null,
      name: 'Rijksmuseum Amsterdam',
      shortHost: 'rijksmuseum.nl',
      homeUrl: 'https://www.rijksmuseum.nl',
      prefetchConcurrency: 1,
      supportsSuggest: false,
    },
  };

  const V5_KIND_TO_SOURCE = {};
  Object.keys(SOURCE_REGISTRY).forEach((code) => {
    const k = SOURCE_REGISTRY[code].v5Kind;
    if (typeof k === 'number') V5_KIND_TO_SOURCE[k] = code;
  });

  // Page namespace labels used across Indic & Latin Wikisource editions.
  const WIKISOURCE_PAGE_NS = {
    ml: { index: 'സൂചിക', page: 'താൾ', name: 'Malayalam Wikisource' },
    en: { index: 'Index', page: 'Page', name: 'English Wikisource' },
    ta: { index: 'அட்டவணை', page: 'பக்கம்', name: 'Tamil Wikisource' },
    sa: { index: 'अनुक्रमणिका', page: 'पृष्ठम्', name: 'Sanskrit Wikisource' },
    kn: { index: 'ಪರಿವಿಡಿ', page: 'ಪುಟ', name: 'Kannada Wikisource' },
    hi: { index: 'अनुक्रमणिका', page: 'पृष्ठ', name: 'Hindi Wikisource' },
    de: { index: 'Index', page: 'Seite', name: 'German Wikisource' },
    fr: { index: 'Livre', page: 'Page', name: 'French Wikisource' },
    commons: { index: '', page: '', name: 'Wikimedia Commons' },
  };

  /**
   * Builds the canonical string key used across ITEMS_BY_ID, DOM attributes,
   * and reading-position storage.
   *
   * Examples:
   *   makeItemKey('gpura', 15039) -> '15039'
   *   makeItemKey('ia', 'in.ernet.dli.2015.367520') -> 'ia:in.ernet.dli.2015.367520'
   */
  function makeItemKey(source, sourceId) {
    const src = String(source || 'gpura').toLowerCase();
    const sid = String(sourceId === null || sourceId === undefined ? '' : sourceId).trim();
    if (!sid) return '';
    if (src === 'gpura') return sid;
    return `${src}:${sid}`;
  }

  /**
   * Parses a canonical string key back into `{ source, sourceId, numericId }`.
   *
   * Examples:
   *   parseItemKey('15039') -> { source: 'gpura', sourceId: '15039', numericId: 15039 }
   *   parseItemKey('ia:in.ernet.dli.2015.367520') -> { source: 'ia', sourceId: 'in.ernet.dli.2015.367520', numericId: 0 }
   */
  function parseItemKey(rawKey) {
    const key = String(rawKey === null || rawKey === undefined ? '' : rawKey).trim();
    if (!key) return null;
    if (/^\d+$/.test(key)) {
      const n = Number(key);
      return { source: 'gpura', sourceId: key, numericId: Number.isFinite(n) ? n : 0 };
    }
    const colon = key.indexOf(':');
    if (colon > 0) {
      const prefix = key.slice(0, colon).toLowerCase();
      const rest = key.slice(colon + 1).trim();
      if (SOURCE_REGISTRY[prefix] && rest) {
        const numericId = prefix === 'gpura' && /^\d+$/.test(rest) ? Number(rest) : 0;
        return { source: prefix, sourceId: rest, numericId };
      }
    }
    return null;
  }

  /**
   * Parses a Wikisource canonical `sourceId`. Default language is `ml` when no
   * `<lang>:` prefix is present (keeping Malayalam Wikisource permalinks short).
   *
   * Examples:
   *   parseWikisourceId('11E607.pdf') -> { lang: 'ml', file: '11E607.pdf', wikiHost: 'ml.wikisource.org' }
   *   parseWikisourceId('en:Malabar_Manual.djvu') -> { lang: 'en', file: 'Malabar_Manual.djvu', wikiHost: 'en.wikisource.org' }
   *   parseWikisourceId('commons:Sample.pdf') -> { lang: 'commons', file: 'Sample.pdf', wikiHost: '' }
   */
  function parseWikisourceId(sourceId) {
    const raw = String(sourceId || '').trim();
    const m = raw.match(/^(ml|en|ta|sa|kn|hi|de|fr|commons):(.+)$/i);
    const lang = m ? m[1].toLowerCase() : 'ml';
    const file = (m ? m[2] : raw).replace(/^File:/i, '').replace(/ /g, '_');
    const ns = WIKISOURCE_PAGE_NS[lang] || WIKISOURCE_PAGE_NS.ml;
    const wikiHost = lang === 'commons' ? '' : `${lang}.wikisource.org`;
    return { lang, file, wikiHost, indexNs: ns.index, pageNs: ns.page, label: ns.name };
  }

  function safeHostname(urlStr) {
    try {
      return new URL(urlStr).hostname.replace(/^www\./i, '');
    } catch (_) {
      return '';
    }
  }

  /**
   * Builds canonical original-archive URL & short host label for any item.
   */
  function getArchiveLink(item) {
    if (!item) return { url: '', label: '', name: '' };
    const source = item.source || 'gpura';
    const sid = String(item.sourceId || item.id || '');
    const meta = SOURCE_REGISTRY[source] || SOURCE_REGISTRY.iiif;

    if (source === 'gpura') {
      const url = item.itemUrl || `https://gpura.org/item/${sid}`;
      return { url, label: 'gpura.org', name: meta.name };
    }
    if (source === 'ia') {
      const url = item.itemUrl || `https://archive.org/details/${encodeURIComponent(sid)}`;
      return { url, label: 'archive.org', name: meta.name };
    }
    if (source === 'ws') {
      const ws = parseWikisourceId(sid);
      const url =
        item.itemUrl ||
        (ws.wikiHost
          ? `https://${ws.wikiHost}/wiki/${encodeURIComponent(ws.indexNs + ':' + ws.file)}`
          : `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(ws.file)}`);
      return {
        url,
        label: ws.wikiHost || 'commons.wikimedia.org',
        name: ws.label,
      };
    }
    if (source === 'eap') {
      const url = item.itemUrl || `https://eap.bl.uk/archive-file/${encodeURIComponent(sid)}`;
      return { url, label: 'eap.bl.uk', name: meta.name };
    }
    if (source === 'wc') {
      const isBib = /^b\d+/i.test(sid);
      const url =
        item.itemUrl ||
        (isBib
          ? `https://wellcomecollection.org/search/works?query=${encodeURIComponent(sid)}`
          : `https://wellcomecollection.org/works/${encodeURIComponent(sid)}`);
      return { url, label: 'wellcomecollection.org', name: meta.name };
    }
    if (source === 'bsb') {
      const url = item.itemUrl || `https://www.digitale-sammlungen.de/en/view/${encodeURIComponent(sid)}`;
      return { url, label: 'digitale-sammlungen.de', name: meta.name };
    }
    if (source === 'tueb') {
      const url = item.itemUrl || `https://opendigi.ub.uni-tuebingen.de/opendigi/${encodeURIComponent(sid)}`;
      return { url, label: 'opendigi.ub.uni-tuebingen.de', name: meta.name };
    }
    if (source === 'commons') {
      if (/^cat:/i.test(sid)) {
        const cat = sid.slice(4).replace(/^Category:/i, '').replace(/ /g, '_');
        const url = item.itemUrl || `https://commons.wikimedia.org/wiki/Category:${encodeURIComponent(cat)}`;
        return { url, label: 'commons.wikimedia.org', name: meta.name };
      }
      const file = sid.replace(/^commons:/i, '').replace(/^File:/i, '').replace(/ /g, '_');
      const url = item.itemUrl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`;
      return { url, label: 'commons.wikimedia.org', name: meta.name };
    }
    if (source === 'onb') {
      const url = item.itemUrl || `https://data.onb.ac.at/ABO/${encodeURIComponent(sid)}`;
      return { url, label: 'onb.ac.at', name: meta.name };
    }
    if (source === 'hei') {
      const url = item.itemUrl || `https://digi.ub.uni-heidelberg.de/diglit/${encodeURIComponent(sid)}`;
      return { url, label: 'ub.uni-heidelberg.de', name: meta.name };
    }
    if (source === 'erara') {
      const isManu = /^em:/i.test(sid);
      const rawId = isManu ? sid.slice(3) : sid;
      const host = isManu ? 'e-manuscripta.ch' : 'e-rara.ch';
      const url = item.itemUrl || `https://www.${host}/id/${encodeURIComponent(rawId)}`;
      return { url, label: host, name: isManu ? 'Swiss Manuscripts (e-manuscripta)' : meta.name };
    }
    if (source === 'vatlib') {
      const cleanSid = sid.replace(/^MSS_/i, '');
      const url = item.itemUrl || `https://digi.vatlib.it/view/MSS_${encodeURIComponent(cleanSid)}`;
      return { url, label: 'digi.vatlib.it', name: meta.name };
    }
    if (source === 'cudl') {
      const url = item.itemUrl || `https://cudl.lib.cam.ac.uk/view/${encodeURIComponent(sid)}`;
      return { url, label: 'cudl.lib.cam.ac.uk', name: meta.name };
    }
    if (source === 'srite') {
      const m = sid.match(/^(syriac|hebrew):(\d+)$/i);
      const sub = m ? m[1].toLowerCase() : 'syriac';
      const numId = m ? m[2] : sid;
      const url = item.itemUrl || `https://${sub}.srite.at/?p=${encodeURIComponent(numId)}`;
      return {
        url,
        label: `${sub}.srite.at`,
        name: sub === 'hebrew' ? 'SRITE Kerala Hebrew Epigraphy' : 'SRITE Kerala Syriac Archive',
      };
    }
    if (source === 'rijks') {
      const url = item.itemUrl || `https://hdl.handle.net/10934/${encodeURIComponent(sid)}`;
      return { url, label: 'rijksmuseum.nl', name: meta.name };
    }
    const url = item.itemUrl || sid;
    const host = safeHostname(url) || meta.shortHost;
    return { url, label: host, name: host || meta.name };
  }

  /**
   * Builds the canonical IIIF manifest URL for manifest-backed sources.
   */
  function getDefaultManifestUrl(source, sourceId) {
    const sid = String(sourceId || '').trim();
    if (!sid) return '';
    if (source === 'ia') return `https://iiif.archive.org/iiif/3/${encodeURIComponent(sid)}/manifest.json`;
    if (source === 'eap') return `https://eap.bl.uk/archive-file/${encodeURIComponent(sid)}/manifest`;
    if (source === 'wc' && /^b\d+/i.test(sid)) {
      return `https://iiif.wellcomecollection.org/presentation/v2/${encodeURIComponent(sid)}`;
    }
    if (source === 'bsb') {
      return `https://api.digitale-sammlungen.de/iiif/presentation/v2/${encodeURIComponent(sid)}/manifest`;
    }
    if (source === 'tueb') {
      // Canonical OpenDigi host. A Wayback capture from 2025-10-16 shows this
      // IIIF Presentation 2 manifest served with `Access-Control-Allow-Origin: *`
      // (the older `idb.` host is what 2019-era manifests self-identified as).
      return `https://opendigi.ub.uni-tuebingen.de/opendigi/${encodeURIComponent(sid)}/manifest`;
    }
    if (source === 'onb') {
      const enc = encodeURIComponent(sid).replace(/^%2B/i, '+');
      return `https://iiif.onb.ac.at/presentation/ABO/${enc}/manifest`;
    }
    if (source === 'hei') {
      return `https://digi.ub.uni-heidelberg.de/diglit/iiif/${encodeURIComponent(sid)}/manifest.json`;
    }
    if (source === 'erara') {
      const isManu = /^em:/i.test(sid);
      const rawId = isManu ? sid.slice(3) : sid;
      const host = isManu ? 'www.e-manuscripta.ch' : 'www.e-rara.ch';
      return `https://${host}/i3f/v20/${encodeURIComponent(rawId)}/manifest`;
    }
    if (source === 'vatlib') {
      const cleanSid = sid.replace(/^MSS_/i, '');
      return `https://digi.vatlib.it/iiif/MSS_${encodeURIComponent(cleanSid)}/manifest.json`;
    }
    if (source === 'cudl') {
      return `https://cudl.lib.cam.ac.uk/iiif/${encodeURIComponent(sid)}`;
    }
    if (source === 'iiif') return sid;
    return '';
  }

  /**
   * Formats a clean bibliographic citation tailored to the item's source archive.
   * When `opts.page` is a positive integer, includes `, p. N`. Includes up to
   * three authors (or `et al.` beyond three) plus optional UB Tübingen
   * shelfmark, DOI, and URN when present.
   */
  function formatCitation(item, opts) {
    if (!item) return '';
    const link = getArchiveLink(item);
    const authors = Array.isArray(item.authors)
      ? item.authors.map((a) => String(a || '').trim()).filter(Boolean)
      : [];
    let author = '';
    if (authors.length === 1) {
      author = `${authors[0]}. `;
    } else if (authors.length === 2) {
      author = `${authors[0]} & ${authors[1]}. `;
    } else if (authors.length === 3) {
      author = `${authors[0]}, ${authors[1]} & ${authors[2]}. `;
    } else if (authors.length > 3) {
      author = `${authors[0]}, ${authors[1]}, ${authors[2]} et al. `;
    }
    const yearPart = item.year ? ` (${item.year})` : '';
    const title = item.displayTitle || item.title || item.sourceId || '';
    const rawPage = opts && opts.page !== undefined ? Number(opts.page) : 0;
    const pageNum = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 0;
    const pagePart = pageNum > 0 ? `, p. ${pageNum}` : '';
    const ids = [];
    if (item.tueId) ids.push(`UB Tübingen ${item.tueId}`);
    if (item.doi) ids.push(`DOI: ${item.doi}`);
    if (item.urn) ids.push(`URN: ${item.urn}`);
    const idPart = ids.length ? ` (${ids.join('; ')})` : '';
    return `${author}${title}${yearPart}${pagePart}. ${link.name}${idPart}, ${link.url}`;
  }

  /**
   * Returns source-appropriate secondary action metadata for the modal header
   * and viewer toolbar (preserving `Suggest` strictly for gpura.org, offering
   * `Edit on Wikisource` for Wikisource, and omitting irrelevant gpura forms
   * elsewhere).
   */
  function getSourceAction(item) {
    const source = (item && item.source) || 'gpura';
    if (source === 'gpura') {
      return {
        kind: 'suggest',
        label: 'Suggest',
        title: 'Report a metadata or scan issue via gpura.org',
      };
    }
    if (source === 'ws') {
      const ws = parseWikisourceId(item.sourceId);
      if (!ws.wikiHost) return { kind: 'none', label: '', url: '', title: '' };
      const link = getArchiveLink(item);
      return {
        kind: 'external',
        label: 'Edit on Wikisource',
        url: link.url,
        title: 'Proofread or edit this transcription on Wikisource',
      };
    }
    return { kind: 'none', label: '', url: '', title: '' };
  }

  /**
   * Detects and canonicalizes a pasted archive URL, bare IIIF manifest URL,
   * direct PDF URL, or canonical key (`ia:...`, `eap:...`, `bsb:...`, etc.).
   *
   * Examples:
   *   parseExternalUrl('https://archive.org/details/in.ernet.dli.2015.367520?googsrc=ai-uk')
   *     -> { ok: true, source: 'ia', sourceId: 'in.ernet.dli.2015.367520', key: 'ia:in.ernet.dli.2015.367520', ... }
   *   parseExternalUrl('https://books.google.com/books?id=xyz&q=Travancore+Archaeological+Series')
   *     -> { ok: false, unsupported: 'google_books', ... }
   */
  function parseExternalUrl(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return null;

    // 1. Canonical shorthand keys (e.g., ia:in.ernet.dli.2015.367520, bsb:bsb10218757)
    const directKey = parseItemKey(trimmed);
    if (directKey && directKey.source !== 'gpura') {
      const link = getArchiveLink({ source: directKey.source, sourceId: directKey.sourceId });
      return {
        ok: true,
        source: directKey.source,
        sourceId: directKey.sourceId,
        key: makeItemKey(directKey.source, directKey.sourceId),
        itemUrl: link.url,
        manifestUrl: getDefaultManifestUrl(directKey.source, directKey.sourceId),
        label: link.label,
      };
    }

    if (!/^https?:\/\//i.test(trimmed)) return null;
    let u;
    try {
      u = new URL(trimmed);
    } catch (_) {
      return null;
    }
    const host = u.hostname.toLowerCase();
    const path = u.pathname;

    // 2. Granthappura item URLs (open existing local record directly, preserving explicit page!)
    if (host === 'gpura.org' || host === 'www.gpura.org' || host === 'beta.gpura.org') {
      const hashPageMatch = (u.hash || '').match(/^#(?:.*&)?(?:page|pg)=(\d+)(?:&|$)/i);
      const rawPage = (
        u.searchParams.get('page') ||
        u.searchParams.get('pg') ||
        (hashPageMatch ? hashPageMatch[1] : '')
      ).trim();
      const parsedPage = /^\d+$/.test(rawPage) ? parseInt(rawPage, 10) : 0;
      const pageOpt = parsedPage >= 1 && parsedPage <= 100000 ? { page: parsedPage } : {};
      const mId = path.match(/^\/item\/(\d+)\/?$/);
      if (mId) {
        return {
          ok: true,
          source: 'gpura',
          sourceId: mId[1],
          key: mId[1],
          itemUrl: trimmed,
          label: 'gpura.org',
          ...pageOpt,
        };
      }
      const mSlug = path.match(/^\/items\/([^/]+)\/?$/);
      if (mSlug) {
        return {
          ok: true,
          source: 'gpura',
          slug: decodeURIComponent(mSlug[1]),
          sourceId: '',
          key: '',
          itemUrl: trimmed,
          label: 'gpura.org',
          ...pageOpt,
        };
      }
    }

    // 3. Google Books URLs -> clear explanation + 1-click Internet Archive mirror search
    if (
      /(^|\.)books\.google\.[a-z.]+$/.test(host) ||
      (host === 'play.google.com' && path.startsWith('/books'))
    ) {
      const volId = u.searchParams.get('id') || (path.match(/\/(?:ebooks|books\/edition\/[^/]+)\/([A-Za-z0-9_-]+)/) || [])[1] || '';
      const slugTitle = (path.match(/\/books\/edition\/([^/]+)\//) || [])[1] || '';
      const queryHint = (
        u.searchParams.get('dq') ||
        u.searchParams.get('q') ||
        slugTitle.replace(/_/g, ' ') ||
        ''
      ).trim();
      return {
        ok: false,
        unsupported: 'google_books',
        volumeId: volId,
        queryHint,
        originalUrl: trimmed,
        explanation:
          'Google Books renders pages inside a restricted viewer without an open IIIF image API, so direct scan annotations are not possible. Many public-domain Google-digitized scans are available via Internet Archive.',
      };
    }

    // 4. Internet Archive (details, stream, download, metadata, iiif.archive.org)
    if (host === 'archive.org' || host === 'www.archive.org') {
      const m = path.match(/^\/(?:details|stream|download|metadata|embed)\/([^/?#]+)/i);
      if (m && m[1]) {
        const id = decodeURIComponent(m[1]);
        return {
          ok: true,
          source: 'ia',
          sourceId: id,
          key: `ia:${id}`,
          itemUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('ia', id),
          label: 'archive.org',
        };
      }
    }
    if (host === 'iiif.archive.org') {
      const m = path.match(/^\/iiif\/(?:3\/|2\/)?([^/$]+)(?:\/manifest\.json)?/i);
      if (m && m[1]) {
        const id = decodeURIComponent(m[1]);
        return {
          ok: true,
          source: 'ia',
          sourceId: id,
          key: `ia:${id}`,
          itemUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('ia', id),
          label: 'archive.org',
        };
      }
    }

    // 5. Wikisource (Malayalam & other editions) and Wikimedia Commons PDF/DjVu
    const wsHostMatch = host.match(/^(ml|en|ta|sa|kn|hi|de|fr)\.wikisource\.org$/);
    if (wsHostMatch) {
      const lang = wsHostMatch[1];
      let titlePart = '';
      if (path.startsWith('/wiki/')) {
        titlePart = decodeURIComponent(path.slice(6));
      } else if (u.searchParams.get('title')) {
        titlePart = u.searchParams.get('title');
      }
      const mNs = titlePart.match(
        /^(?:സൂചിക|Index|അட்டவணை|अनुक्रमणिका|ಪರಿವಿಡಿ|Livre|താൾ|Page|பக்கம்|पृष्ठम्|पृष्ठ|ಪುಟ|Seite):([^/]+)(?:\/\d+)?$/i
      );
      if (mNs && mNs[1]) {
        const file = mNs[1].replace(/ /g, '_');
        const sid = lang === 'ml' ? file : `${lang}:${file}`;
        const link = getArchiveLink({ source: 'ws', sourceId: sid });
        return {
          ok: true,
          source: 'ws',
          sourceId: sid,
          key: `ws:${sid}`,
          itemUrl: link.url,
          manifestUrl: '',
          label: link.label,
        };
      }
    }
    if (host === 'commons.wikimedia.org') {
      let titlePart = path.startsWith('/wiki/') ? decodeURIComponent(path.slice(6)) : u.searchParams.get('title') || '';
      const mCat = titlePart.match(/^Category:(.+)$/i);
      if (mCat && mCat[1]) {
        const cat = mCat[1].replace(/ /g, '_');
        const sid = `cat:${cat}`;
        const link = getArchiveLink({ source: 'commons', sourceId: sid });
        return {
          ok: true,
          source: 'commons',
          sourceId: sid,
          key: `commons:${sid}`,
          itemUrl: link.url,
          manifestUrl: '',
          label: 'commons.wikimedia.org',
        };
      }
      const mFile = titlePart.match(/^File:(.+\.(?:pdf|djvu))$/i);
      if (mFile && mFile[1]) {
        const file = mFile[1].replace(/ /g, '_');
        const sid = `commons:${file}`;
        const link = getArchiveLink({ source: 'ws', sourceId: sid });
        return {
          ok: true,
          source: 'ws',
          sourceId: sid,
          key: `ws:${sid}`,
          itemUrl: link.url,
          manifestUrl: '',
          label: 'commons.wikimedia.org',
        };
      }
    }

    // 6. British Library Endangered Archives Programme (eap.bl.uk)
    if (host === 'eap.bl.uk') {
      const m = path.match(/^\/archive-file\/([A-Za-z0-9_-]+)(?:\/manifest)?\/?$/i);
      if (m && m[1]) {
        const id = m[1];
        return {
          ok: true,
          source: 'eap',
          sourceId: id,
          key: `eap:${id}`,
          itemUrl: `https://eap.bl.uk/archive-file/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('eap', id),
          label: 'eap.bl.uk',
        };
      }
    }

    // 7. Wellcome Collection (works page or IIIF presentation URL)
    if (host === 'wellcomecollection.org' || host === 'www.wellcomecollection.org') {
      const m = path.match(/^\/works\/([a-z0-9]+)/i);
      if (m && m[1]) {
        const id = m[1];
        return {
          ok: true,
          source: 'wc',
          sourceId: id,
          key: `wc:${id}`,
          itemUrl: `https://wellcomecollection.org/works/${encodeURIComponent(id)}`,
          manifestUrl: '',
          label: 'wellcomecollection.org',
        };
      }
    }
    if (host === 'iiif.wellcomecollection.org') {
      const m = path.match(/^\/presentation\/v[23]\/([A-Za-z0-9_-]+)/i);
      if (m && m[1]) {
        const id = m[1];
        return {
          ok: true,
          source: 'wc',
          sourceId: id,
          key: `wc:${id}`,
          itemUrl: getArchiveLink({ source: 'wc', sourceId: id }).url,
          manifestUrl: `https://iiif.wellcomecollection.org/presentation/v2/${encodeURIComponent(id)}`,
          label: 'wellcomecollection.org',
        };
      }
    }

    // 8. Bavarian State Library / MDZ (digitale-sammlungen.de)
    if (host === 'digitale-sammlungen.de' || host === 'www.digitale-sammlungen.de') {
      const m = path.match(/^\/(?:[a-z]{2}\/)?view\/(bsb\d+)/i);
      if (m && m[1]) {
        const id = m[1].toLowerCase();
        return {
          ok: true,
          source: 'bsb',
          sourceId: id,
          key: `bsb:${id}`,
          itemUrl: `https://www.digitale-sammlungen.de/en/view/${id}`,
          manifestUrl: getDefaultManifestUrl('bsb', id),
          label: 'digitale-sammlungen.de',
        };
      }
    }
    if (host === 'api.digitale-sammlungen.de') {
      const m = path.match(/^\/iiif\/presentation\/v[23]\/(bsb\d+)\/manifest/i);
      if (m && m[1]) {
        const id = m[1].toLowerCase();
        return {
          ok: true,
          source: 'bsb',
          sourceId: id,
          key: `bsb:${id}`,
          itemUrl: `https://www.digitale-sammlungen.de/en/view/${id}`,
          manifestUrl: getDefaultManifestUrl('bsb', id),
          label: 'digitale-sammlungen.de',
        };
      }
    }

    // 9. University of Tübingen OpenDigi / Hermann Gundert Portal
    if (host === 'opendigi.ub.uni-tuebingen.de' || host === 'idb.ub.uni-tuebingen.de') {
      const m = path.match(/^\/opendigi\/(?:iiif\/)?([A-Za-z0-9._-]+)(?:\/manifest(?:\.json)?)?\/?$/i);
      if (m && m[1]) {
        const id = m[1];
        return {
          ok: true,
          source: 'tueb',
          sourceId: id,
          key: `tueb:${id}`,
          itemUrl: `https://opendigi.ub.uni-tuebingen.de/opendigi/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('tueb', id),
          label: 'opendigi.ub.uni-tuebingen.de',
        };
      }
    }

    // 9b. Austrian National Library (ÖNB ABO), Heidelberg University Library, and Swiss e-rara/e-manuscripta
    if (host === 'data.onb.ac.at' || host === 'iiif.onb.ac.at') {
      const m = path.match(/^\/(?:presentation\/)?ABO\/([^/]+)/i);
      if (m && m[1]) {
        const id = decodeURIComponent(m[1]);
        return {
          ok: true,
          source: 'onb',
          sourceId: id,
          key: `onb:${id}`,
          itemUrl: `https://data.onb.ac.at/ABO/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('onb', id),
          label: 'onb.ac.at',
        };
      }
    }
    if (host === 'digi.ub.uni-heidelberg.de') {
      const m = path.match(/^\/diglit\/(?:iiif\/)?([A-Za-z0-9._-]+)(?:\/manifest\.json)?\/?$/i);
      if (m && m[1]) {
        const id = m[1];
        return {
          ok: true,
          source: 'hei',
          sourceId: id,
          key: `hei:${id}`,
          itemUrl: `https://digi.ub.uni-heidelberg.de/diglit/${encodeURIComponent(id)}`,
          manifestUrl: getDefaultManifestUrl('hei', id),
          label: 'ub.uni-heidelberg.de',
        };
      }
    }
    if (host === 'e-rara.ch' || host === 'www.e-rara.ch' || host === 'e-manuscripta.ch' || host === 'www.e-manuscripta.ch') {
      const m = path.match(/^\/(?:i3f\/v20|id)\/(\d+)/i);
      if (m && m[1]) {
        const isManu = host.includes('e-manuscripta.ch');
        const id = isManu ? `em:${m[1]}` : m[1];
        const link = getArchiveLink({ source: 'erara', sourceId: id });
        return {
          ok: true,
          source: 'erara',
          sourceId: id,
          key: `erara:${id}`,
          itemUrl: link.url,
          manifestUrl: getDefaultManifestUrl('erara', id),
          label: link.label,
        };
      }
    }

    // 10. Well-known IIIF library landing pages auto-mapped to their IIIF manifests
    if (host === 'gallica.bnf.fr') {
      const m = path.match(/\/(ark:\/12148\/[a-z0-9]+)/i);
      if (m && m[1]) {
        const manifestUrl = `https://gallica.bnf.fr/iiif/${m[1]}/manifest.json`;
        return {
          ok: true,
          source: 'iiif',
          sourceId: manifestUrl,
          key: `iiif:${manifestUrl}`,
          itemUrl: `https://gallica.bnf.fr/${m[1]}`,
          manifestUrl,
          label: 'gallica.bnf.fr',
        };
      }
    }
    if (host === 'digital.bodleian.ox.ac.uk') {
      const m = path.match(/^\/objects\/([0-9a-f-]{36})/i);
      if (m && m[1]) {
        const manifestUrl = `https://iiif.bodleian.ox.ac.uk/iiif/manifest/${m[1]}.json`;
        return {
          ok: true,
          source: 'iiif',
          sourceId: manifestUrl,
          key: `iiif:${manifestUrl}`,
          itemUrl: trimmed,
          manifestUrl,
          label: 'digital.bodleian.ox.ac.uk',
        };
      }
    }
    if (host === 'digi.vatlib.it' || host === 'opac.vatlib.it') {
      const m = path.match(/^\/(?:view\/MSS_|iiif\/MSS_|mss\/detail\/)([A-Za-z0-9._-]+)(?:\/manifest\.json)?\/?$/i);
      if (m && m[1]) {
        const sid = m[1].replace(/^MSS_/i, '');
        return {
          ok: true,
          source: 'vatlib',
          sourceId: sid,
          key: `vatlib:${sid}`,
          itemUrl: `https://digi.vatlib.it/view/MSS_${encodeURIComponent(sid)}`,
          manifestUrl: getDefaultManifestUrl('vatlib', sid),
          label: 'digi.vatlib.it',
        };
      }
    }
    if (host === 'cudl.lib.cam.ac.uk') {
      const m = path.match(/^\/(?:view|iiif)\/([A-Za-z0-9._-]+)/i);
      if (m && m[1]) {
        const sid = m[1];
        const manifestUrl = getDefaultManifestUrl('cudl', sid);
        return {
          ok: true,
          source: 'cudl',
          sourceId: sid,
          key: `cudl:${sid}`,
          itemUrl: `https://cudl.lib.cam.ac.uk/view/${encodeURIComponent(sid)}`,
          manifestUrl,
          label: 'cudl.lib.cam.ac.uk',
        };
      }
    }
    if (host === 'syriac.srite.at' || host === 'hebrew.srite.at') {
      const sub = host.split('.')[0];
      const mApi = path.match(/^\/wp-json\/tainacan\/v2\/items\/(\d+)/i);
      const qId = u.searchParams.get('p');
      const numId = (mApi && mApi[1]) || (qId && /^\d+$/.test(qId) ? qId : '');
      if (numId) {
        const sid = `${sub}:${numId}`;
        return {
          ok: true,
          source: 'srite',
          sourceId: sid,
          key: `srite:${sid}`,
          itemUrl: trimmed,
          manifestUrl: '',
          label: host,
        };
      }
    }
    if (host === 'digital.staatsbibliothek-berlin.de') {
      const ppn = u.searchParams.get('PPN');
      if (ppn && /^PPN\d+$/i.test(ppn)) {
        const manifestUrl = `https://content.staatsbibliothek-berlin.de/dc/${ppn.toUpperCase()}/manifest`;
        return {
          ok: true,
          source: 'iiif',
          sourceId: manifestUrl,
          key: `iiif:${manifestUrl}`,
          itemUrl: trimmed,
          manifestUrl,
          label: 'digital.staatsbibliothek-berlin.de',
        };
      }
    }

    // 11. Direct PDF URLs
    if (/\.pdf(?:$|\?)/i.test(path)) {
      return {
        ok: true,
        source: 'pdf',
        sourceId: trimmed,
        key: `pdf:${trimmed}`,
        itemUrl: trimmed,
        pdfUrl: trimmed,
        manifestUrl: '',
        label: safeHostname(trimmed) || 'PDF',
      };
    }

    // 12. Generic IIIF manifest URLs (any CORS-enabled IIIF repository worldwide)
    if (/\/manifest(?:\.json)?$/i.test(path) || /\/iiif\//i.test(path)) {
      return {
        ok: true,
        source: 'iiif',
        sourceId: trimmed,
        key: `iiif:${trimmed}`,
        itemUrl: trimmed,
        manifestUrl: trimmed,
        label: safeHostname(trimmed) || 'IIIF',
      };
    }

    return null;
  }

  function getPrefetchConcurrency(source) {
    const info = SOURCE_REGISTRY[source];
    return info ? info.prefetchConcurrency : 1;
  }

  return {
    SOURCE_REGISTRY,
    V5_KIND_TO_SOURCE,
    WIKISOURCE_PAGE_NS,
    makeItemKey,
    parseItemKey,
    parseWikisourceId,
    getArchiveLink,
    getDefaultManifestUrl,
    formatCitation,
    getSourceAction,
    parseExternalUrl,
    getPrefetchConcurrency,
  };
});
