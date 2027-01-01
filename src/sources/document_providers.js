/**
 * Strategy-pattern DocumentProvider registry for Archive Annotator.
 *
 * Resolves metadata, IIIF/Commons page lists, and downloadable PDFs across all
 * supported open archives (`ia`, `ws`, `eap`, `wc`, `bsb`, `tueb`, `iiif`, `pdf`)
 * with polite 429 exponential backoff and clean CORS diagnostics.
 * (`gpura` retains its battle-tested handler inside app.js and delegates IIIF
 * manifest parsing to ArchiveIiif.)
 */
(function (root, factory) {
  const api = factory(root.ArchiveSources, root.ArchiveIiif);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveDocuments = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Sources, Iiif) {
  'use strict';

  const manifestCache = new Map();

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  /**
   * Fetches JSON with 429/5xx exponential backoff and timeout protection.
   */
  async function fetchJsonPolite(url, { timeoutMs = 15000, retries = 2 } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(600 * Math.pow(2, attempt - 1));
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
        if (resp.ok) {
          return await resp.json();
        }
        const err = new Error(`HTTP ${resp.status} ${resp.statusText || ''}`.trim());
        err.status = resp.status;
        err.url = url;
        lastErr = err;
        if (resp.status !== 429 && resp.status < 500) break;
      } catch (err) {
        const wrapped =
          err && err.name === 'AbortError'
            ? new Error(`Request timed out (${Math.round(timeoutMs / 1000)}s)`)
            : new Error(
                `Network or CORS blocked while fetching ${url}. Try opening the original archive link directly.`
              );
        wrapped.url = url;
        wrapped.cause = err;
        lastErr = wrapped;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastErr || new Error(`Failed to fetch ${url}`);
  }

  function joinMetaVal(v) {
    if (!v) return '';
    return Array.isArray(v) ? v.filter(Boolean).join('; ') : String(v).trim();
  }

  function extractYearNum(raw) {
    const m = String(raw || '').match(/(1[5-9]\d{2}|20[0-2]\d)/);
    return m ? Number(m[1]) : null;
  }

  /**
   * Resolves an Internet Archive item (`ia:<identifier>`):
   *   - Metadata + file inventory from `archive.org/metadata/<id>` (ACAO: *)
   *   - IIIF Presentation v3 canvases from `iiif.archive.org/iiif/3/<id>/manifest.json`
   *   - Discovers CORS-enabled OCR derivatives (`_hocr_pageindex.json.gz`,
   *     `_hocr_searchtext.txt.gz`, `_djvu.txt`) and PDF download URL (external only,
   *     since IA PDFs return ACAO: None).
   */
  async function resolveInternetArchive(item) {
    const id = item.sourceId;
    const metaUrl = `https://archive.org/metadata/${encodeURIComponent(id)}`;
    const manifestUrl = Sources.getDefaultManifestUrl('ia', id);

    const [metaRes, manifestRes] = await Promise.allSettled([
      fetchJsonPolite(metaUrl, { timeoutMs: 15000 }),
      fetchJsonPolite(manifestUrl, { timeoutMs: 18000 }),
    ]);

    const rawMeta = metaRes.status === 'fulfilled' ? metaRes.value : null;
    const rawManifest = manifestRes.status === 'fulfilled' ? manifestRes.value : null;
    if (!rawMeta && !rawManifest) {
      throw manifestRes.reason || metaRes.reason || new Error('Failed to load Internet Archive item');
    }

    const md = (rawMeta && rawMeta.metadata) || {};
    const files = Array.isArray(rawMeta && rawMeta.files) ? rawMeta.files : [];
    const parsedManifest = rawManifest ? Iiif.parseIiifManifest(rawManifest) : { pages: [], title: '' };

    // Pick best downloadable PDF (prefer _text.pdf or primary .pdf)
    const pdfCandidates = files.filter((f) => f && /\.pdf$/i.test(String(f.name || '')));
    const bestPdf =
      pdfCandidates.find((f) => !/_text\.pdf$/i.test(f.name)) || pdfCandidates[0] || null;
    const pdfFile = bestPdf
      ? {
          url: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(bestPdf.name)}`,
          size: Number(bestPdf.size) || 0,
          format: 'PDF',
          corsBlocked: true, // IA PDFs return ACAO: None; offer as download link, not PDF.js tab
        }
      : null;

    // Discover CORS-accessible OCR derivative files & BookReader DjVuXML metadata
    const findFileEntry = (re) => files.find((x) => x && re.test(String(x.name || ''))) || null;
    const findFile = (re) => {
      const f = findFileEntry(re);
      return f ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(f.name)}` : '';
    };
    const djvuXmlEntry = findFileEntry(/_djvu\.xml$/i);
    const hocrTxtEntry = findFileEntry(/_hocr_searchtext\.txt\.gz$/i);
    const djvuTxtEntry = findFileEntry(/_djvu\.txt$/i);
    const abbyyEntry = findFileEntry(/_abbyy\.gz$/i);
    const stemSource = hocrTxtEntry || djvuXmlEntry || djvuTxtEntry || abbyyEntry;
    const insideDocStem = stemSource
      ? String(stemSource.name)
          .replace(/_hocr_searchtext\.txt\.gz$/i, '')
          .replace(/_djvu\.xml$/i, '')
          .replace(/_djvu\.txt$/i, '')
          .replace(/_abbyy\.gz$/i, '')
      : '';
    const ocrFiles = {
      pageIndexUrl: findFile(/_hocr_pageindex\.json\.gz$/i),
      searchTextUrl: findFile(/_hocr_searchtext\.txt\.gz$/i),
      djvuTxtUrl: findFile(/_djvu\.txt$/i),
      djvuXmlName: djvuXmlEntry ? String(djvuXmlEntry.name) : '',
      server: String((rawMeta && (rawMeta.d1 || rawMeta.server)) || ''),
      dir: String((rawMeta && rawMeta.dir) || ''),
      insideDocStem,
      totalPages: parsedManifest.pages.length || 0,
    };

    const metaCells = [];
    if (md.publisher) metaCells.push({ label: 'Publisher', value: joinMetaVal(md.publisher) });
    if (md.contributor) metaCells.push({ label: 'Contributing Library', value: joinMetaVal(md.contributor) });
    if (md.scanner) metaCells.push({ label: 'Digitized By', value: joinMetaVal(md.scanner) });
    if (md.subject) metaCells.push({ label: 'Subjects', value: joinMetaVal(md.subject) });
    if (md.identifier) metaCells.push({ label: 'Archive Identifier', value: String(md.identifier) });

    const authors = md.creator
      ? (Array.isArray(md.creator) ? md.creator : [md.creator]).map((x) => String(x).trim()).filter(Boolean)
      : [];

    return {
      source: 'ia',
      title: (!item.ephemeral && item.displayTitle) || joinMetaVal(md.title) || parsedManifest.title || item.displayTitle || id,
      year: extractYearNum(md.date || md.year) || item.year || null,
      authors: authors.length ? authors : item.authors || [],
      abstract: Array.isArray(md.description)
        ? md.description.filter(Boolean).join('\n\n')
        : String(md.description || '').trim(),
      metaCells,
      pages: parsedManifest.pages || [],
      toc: parsedManifest.toc || [],
      iiifManifest: manifestUrl,
      pdfFile,
      ocrMeta:
        ocrFiles.pageIndexUrl || ocrFiles.djvuXmlName || ocrFiles.djvuTxtUrl
          ? { kind: 'ia', id, ocrEngine: joinMetaVal(md.ocr), ...ocrFiles }
          : null,
      thumbnail: `https://archive.org/services/img/${encodeURIComponent(id)}`,
      itemUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      externalLinks: [],
      errors: [
        ...(metaRes.status === 'rejected'
          ? [{ source: 'Internet Archive Metadata', url: metaUrl, message: metaRes.reason.message }]
          : []),
        ...(manifestRes.status === 'rejected'
          ? [{ source: 'Internet Archive IIIF', url: manifestUrl, message: manifestRes.reason.message }]
          : []),
      ],
    };
  }

  function cleanWikiValue(raw) {
    return String(raw || '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/'''?/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^:+/, '')
      .trim();
  }

  function parseWikisourceIndexWikitext(wikitext) {
    const out = {};
    const lines = String(wikitext || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*\|\s*([A-Za-z_]+)\s*=\s*(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = cleanWikiValue(m[2]);
      if (val) out[key] = val;
    }
    return out;
  }

  /**
   * Strips the `File:` prefix and image extension so multi-folio Wikimedia
   * Commons categories sort `... 1601.jpg` before `... 1601 02.jpg`, `03.jpg`,
   * rather than sorting `.` (0x2E) after space (0x20).
   */
  function stripCommonsImageExt(title) {
    return String(title || '')
      .replace(/^File:/i, '')
      .replace(/\.(?:jpe?g|png|tiff?|webp|gif)$/i, '')
      .trim();
  }

  function sortCommonsCategoryFiles(entries) {
    return (Array.isArray(entries) ? entries.slice() : []).sort((a, b) => {
      const aStem = stripCommonsImageExt(a && a.title);
      const bStem = stripCommonsImageExt(b && b.title);
      return aStem.localeCompare(bStem, undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  /**
   * Resolves a multi-image Wikimedia Commons category (`commons:cat:<Category>`)
   * such as `Category:Karshoni_manuscripts` (7 folios of BnF MS Syriaque 186)
   * into an ordered page list using a single CORS-enabled MediaWiki API call.
   */
  async function resolveCommonsCategory(item, rawCatName) {
    const catName = String(rawCatName || '')
      .replace(/^Category:/i, '')
      .trim()
      .replace(/ /g, '_');
    if (!catName) {
      throw new Error('Missing Wikimedia Commons category name.');
    }
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?' +
      new URLSearchParams({
        action: 'query',
        generator: 'categorymembers',
        gcmtitle: `Category:${catName}`,
        gcmnamespace: '6',
        gcmlimit: '50',
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiurlwidth: '500',
        format: 'json',
        origin: '*',
      }).toString();

    const data = await fetchJsonPolite(apiUrl, { timeoutMs: 15000 });
    const rawPages = Object.values((data && data.query && data.query.pages) || {});
    const imageEntries = sortCommonsCategoryFiles(
      rawPages.filter((p) => {
        const ii = p && Array.isArray(p.imageinfo) ? p.imageinfo[0] : null;
        return ii && ii.url && String(ii.mime || '').toLowerCase().startsWith('image/');
      })
    );
    if (!imageEntries.length) {
      throw new Error(`No image files found in Wikimedia Commons Category:${catName}`);
    }

    const stripQuery = (u) => String(u || '').replace(/\?.*$/, '');
    const pages = imageEntries.map((entry, idx) => {
      const ii = entry.imageinfo[0];
      const fullUrl = stripQuery(ii.url);
      const thumbUrl = stripQuery(ii.thumburl) || fullUrl;
      const stem = stripCommonsImageExt(entry.title).replace(/_/g, ' ');
      return {
        base: '',
        staticUrl: fullUrl,
        thumbUrl,
        width: Number(ii.width) || 0,
        height: Number(ii.height) || 0,
        label: stem || `Folio ${idx + 1}`,
        ocrUrl: '',
        ocrFormat: '',
      };
    });

    const firstInfo = imageEntries[0].imageinfo[0] || {};
    const ext = firstInfo.extmetadata || {};
    const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const desc = stripTags(ext.ImageDescription && ext.ImageDescription.value);
    const artist = stripTags(ext.Artist && ext.Artist.value).replace(/\s*\[[^\]]+\]/g, '').trim();
    const license = stripTags(ext.LicenseShortName && ext.LicenseShortName.value);

    const metaCells = [];
    if (license) metaCells.push({ label: 'License', value: license });
    metaCells.push({
      label: 'Source Format',
      value: `${firstInfo.mime || 'image/jpeg'} (${pages.length} ${pages.length === 1 ? 'folio' : 'folios'})`,
    });
    metaCells.push({ label: 'Commons Category', value: `Category:${catName.replace(/_/g, ' ')}` });

    const link = Sources.getArchiveLink(item);
    return {
      source: 'commons',
      title:
        (item.displayTitle && item.displayTitle !== item.sourceId ? item.displayTitle : '') ||
        catName.replace(/_/g, ' '),
      year: item.year || null,
      authors: item.authors && item.authors.length ? item.authors : artist ? [artist] : [],
      abstract: item.altTitle || desc,
      metaCells,
      pages,
      toc: [],
      iiifManifest: '',
      pdfFile: null,
      ocrMeta: null,
      thumbnail: pages[0].thumbUrl || pages[0].staticUrl,
      itemUrl: link.url,
      externalLinks: [
        {
          uri: `https://commons.wikimedia.org/wiki/Category:${encodeURIComponent(catName)}`,
          label: 'Wikimedia Commons category page',
        },
      ],
      errors: [],
    };
  }

  /**
   * Resolves a Malayalam (or multilingual) Wikisource Index / Wikimedia Commons
   * multi-page PDF, DjVu, or image category (`ws:<file>`, `commons:<file>`,
   * or `commons:cat:<Category>`).
   */
  async function resolveWikisource(item) {
    if (item.source === 'commons' && /^cat:/i.test(String(item.sourceId || ''))) {
      return resolveCommonsCategory(item, String(item.sourceId).slice(4));
    }
    const rawSid =
      item.source === 'commons' && !/^commons:/i.test(String(item.sourceId || ''))
        ? `commons:${item.sourceId}`
        : item.sourceId;
    const ws = Sources.parseWikisourceId(rawSid);
    const fileTitle = `File:${ws.file}`;
    const commonsUrl =
      'https://commons.wikimedia.org/w/api.php?' +
      new URLSearchParams({
        action: 'query',
        titles: fileTitle,
        prop: 'imageinfo',
        iiprop: 'url|size|mime|pagecount|extmetadata',
        iiurlwidth: '500',
        iiurlparam: 'page1-500px',
        format: 'json',
        origin: '*',
      }).toString();

    const indexUrl = ws.wikiHost
      ? `https://${ws.wikiHost}/w/api.php?` +
        new URLSearchParams({
          action: 'query',
          titles: `${ws.indexNs}:${ws.file}`,
          prop: 'revisions',
          rvprop: 'content',
          rvslots: 'main',
          format: 'json',
          origin: '*',
        }).toString()
      : '';

    const [commonsData, indexData] = await Promise.all([
      fetchJsonPolite(commonsUrl, { timeoutMs: 15000 }),
      indexUrl ? fetchJsonPolite(indexUrl, { timeoutMs: 12000, retries: 1 }).catch(() => null) : Promise.resolve(null),
    ]);

    const pagesObj = (commonsData && commonsData.query && commonsData.query.pages) || {};
    const firstPage = Object.values(pagesObj)[0] || {};
    const info = Array.isArray(firstPage.imageinfo) ? firstPage.imageinfo[0] : null;
    if (!info) {
      throw new Error(`File "${ws.file}" not found on Wikimedia Commons`);
    }

    // Parse authoritative title/author/year from the Wikisource Index page template
    let idxFields = {};
    if (indexData && indexData.query && indexData.query.pages) {
      const idxPage = Object.values(indexData.query.pages)[0];
      const rev = idxPage && Array.isArray(idxPage.revisions) ? idxPage.revisions[0] : null;
      const wt = (rev && rev.slots && rev.slots.main && rev.slots.main['*']) || '';
      if (wt) idxFields = parseWikisourceIndexWikitext(wt);
    }

    let wdTitle = '';
    if (!idxFields.title && idxFields.wikidata_item && /^Q\d+$/.test(idxFields.wikidata_item)) {
      try {
        const wdUrl =
          'https://www.wikidata.org/w/api.php?' +
          new URLSearchParams({
            action: 'wbgetentities',
            ids: idxFields.wikidata_item,
            props: 'labels|claims',
            languages: 'ml|en',
            format: 'json',
            origin: '*',
          }).toString();
        const wd = await fetchJsonPolite(wdUrl, { timeoutMs: 10000, retries: 0 });
        const ent = wd && wd.entities && wd.entities[idxFields.wikidata_item];
        const p1476 = ent && ent.claims && ent.claims.P1476 && ent.claims.P1476[0];
        const pTitle = p1476 && p1476.mainsnak && p1476.mainsnak.datavalue && p1476.mainsnak.datavalue.value && p1476.mainsnak.datavalue.value.text;
        wdTitle =
          pTitle ||
          (ent && ent.labels && ((ent.labels.ml && ent.labels.ml.value) || (ent.labels.en && ent.labels.en.value))) ||
          '';
      } catch (_) {}
    }

    const totalPages = Math.max(1, Number(info.pagecount) || 1);
    const sampleThumb = String(info.thumburl || '');
    const aspectW = Number(info.width) || 1200;
    const aspectH = Number(info.height) || 1800;

    const pages = [];
    for (let p = 1; p <= totalPages; p++) {
      const pageNum = p;
      pages.push({
        base: '',
        staticUrl: Iiif.buildCommonsPageUrl(sampleThumb, pageNum, 960, false),
        width: aspectW,
        height: aspectH,
        urlForWidth: (targetW, opts) =>
          Iiif.buildCommonsPageUrl(sampleThumb, pageNum, targetW, Boolean(opts && opts.isMobile)),
      });
    }

    const ext = info.extmetadata || {};
    const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const desc = String((ext.ImageDescription && ext.ImageDescription.value) || '').trim();
    const artist = stripTags(ext.Artist && ext.Artist.value).replace(/\s*\[[^\]]+\]/g, '').trim();
    const license = stripTags(ext.LicenseShortName && ext.LicenseShortName.value);

    const metaCells = [];
    if (idxFields.publisher) metaCells.push({ label: 'Publisher', value: idxFields.publisher });
    if (idxFields.printer) metaCells.push({ label: 'Printer', value: idxFields.printer });
    if (license) metaCells.push({ label: 'License', value: license });
    if (info.mime) metaCells.push({ label: 'Source Format', value: `${info.mime} (${totalPages} pp)` });
    metaCells.push({ label: 'Commons File', value: ws.file });

    const pdfFile =
      info.url && /\.pdf$/i.test(info.url)
        ? { url: info.url, size: Number(info.size) || 0, format: 'PDF', corsBlocked: false }
        : null;

    const idxAuthors = [idxFields.author, idxFields.editor, idxFields.translator].filter(Boolean);
    const resolvedTitle =
      idxFields.title ||
      wdTitle ||
      (item.displayTitle && item.displayTitle !== item.sourceId ? item.displayTitle : '') ||
      ws.file.replace(/\.(pdf|djvu)$/i, '').replace(/[_-]+/g, ' ');

    const link = Sources.getArchiveLink(item);
    return {
      source: item.source || 'ws',
      title: resolvedTitle,
      year: extractYearNum(idxFields.year) || item.year || extractYearNum(ws.file) || null,
      authors: item.authors && item.authors.length ? item.authors : idxAuthors.length ? idxAuthors : artist ? [artist] : [],
      abstract: desc,
      metaCells,
      pages,
      iiifManifest: '',
      pdfFile,
      ocrMeta: ws.wikiHost
        ? { kind: 'ws', wikiHost: ws.wikiHost, pageNs: ws.pageNs, file: ws.file, totalPages }
        : null,
      thumbnail: Iiif.buildCommonsPageUrl(sampleThumb, 1, 500, false),
      itemUrl: link.url,
      externalLinks: [
        {
          uri: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(ws.file)}`,
          label: 'Wikimedia Commons file page',
        },
      ],
      errors: [],
    };
  }

  /**
   * Resolves any IIIF manifest-backed archive (`eap`, `wc`, `bsb`, `tueb`, `iiif`).
   * Automatically resolves Wellcome work IDs via Catalogue v2 API and unwraps
   * multi-volume IIIF Collections (exposing sibling volumes in Details).
   */
  async function resolveIiifBackedArchive(item) {
    const source = item.source;
    const sid = item.sourceId;
    let manifestUrl = item.manifestUrl || Sources.getDefaultManifestUrl(source, sid);
    let extraMetaCells = [];
    let resolvedTitle = item.displayTitle || '';
    let resolvedAbstract = '';
    let resolvedAuthors = Array.isArray(item.authors) ? item.authors.slice() : [];
    let resolvedYear = item.year || null;

    // Wellcome work IDs (e.g. "nd55mycn") resolve to IIIF manifests via Catalogue v2 API
    if (source === 'wc' && !manifestUrl) {
      const workUrl = `https://api.wellcomecollection.org/catalogue/v2/works/${encodeURIComponent(sid)}?include=items,contributors,subjects`;
      const work = await fetchJsonPolite(workUrl, { timeoutMs: 15000 });
      if (work) {
        if (!resolvedTitle && work.title) resolvedTitle = String(work.title).trim();
        if (work.description) resolvedAbstract = String(work.description).trim();
        if (!resolvedAuthors.length && Array.isArray(work.contributors)) {
          resolvedAuthors = work.contributors
            .map((c) => c && c.agent && c.agent.label)
            .filter(Boolean);
        }
        if (!resolvedYear && Array.isArray(work.production) && work.production[0]) {
          resolvedYear = extractYearNum(
            work.production[0].dates && work.production[0].dates[0] && work.production[0].dates[0].label
          );
        }
        const items = Array.isArray(work.items) ? work.items : [];
        for (let i = 0; i < items.length && !manifestUrl; i++) {
          const locs = Array.isArray(items[i].locations) ? items[i].locations : [];
          const hit = locs.find(
            (l) => l && l.locationType && l.locationType.id === 'iiif-presentation' && l.url
          );
          if (hit) manifestUrl = hit.url;
        }
        // Fallback for Wellcome single-plate IIIF Image API records (e.g., Hortus Malabaricus engravings)
        for (let i = 0; i < items.length && !manifestUrl; i++) {
          const locs = Array.isArray(items[i].locations) ? items[i].locations : [];
          const hit = locs.find(
            (l) => l && l.locationType && l.locationType.id === 'iiif-image' && l.url
          );
          if (hit) manifestUrl = hit.url;
        }
      }
      if (!manifestUrl) {
        throw new Error('This Wellcome Collection record has no online IIIF manifest.');
      }
    }

    let rawManifest = manifestCache.get(manifestUrl);
    if (!rawManifest) {
      rawManifest = await fetchJsonPolite(manifestUrl, { timeoutMs: 18000 });
      manifestCache.set(manifestUrl, rawManifest);
    }

    let parsed;
    if (
      /\/info\.json(?:$|\?)/i.test(manifestUrl) ||
      (rawManifest &&
        Number(rawManifest.width) > 0 &&
        Number(rawManifest.height) > 0 &&
        !rawManifest.sequences &&
        !rawManifest.items)
    ) {
      const imgBase = String((rawManifest && (rawManifest.id || rawManifest['@id'])) || manifestUrl)
        .replace(/\/info\.json(?:$|\?.*)/i, '')
        .replace(/\/+$/, '');
      const ctxStr = String((rawManifest && rawManifest['@context']) || '');
      const maxToken = /iiif\.io\/api\/image\/3/i.test(ctxStr) ? 'max' : 'full';
      const w = Number(rawManifest.width) || 1200;
      const h = Number(rawManifest.height) || 1600;
      parsed = {
        isCollection: false,
        manifests: [],
        pages: [
          {
            base: imgBase,
            staticUrl: `${imgBase}/full/${maxToken}/0/default.jpg`,
            maxToken,
            width: w,
            height: h,
            label: resolvedTitle || 'Plate 1',
            ocrUrl: '',
            ocrFormat: '',
          },
        ],
        toc: [],
        title: resolvedTitle || sid,
        summary: resolvedAbstract || '',
        attribution: '',
        metadata: [],
        renderings: [],
        thumbnail: `${imgBase}/full/320,/0/default.jpg`,
      };
    } else {
      parsed = Iiif.parseIiifManifest(rawManifest);
    }
    const externalLinks = [];

    // If the URL points to a multi-volume IIIF Collection (e.g. Wellcome Travancore State Manual),
    // automatically load the first volume and surface all volume manifests in Details.
    if (parsed.isCollection && parsed.manifests.length > 0) {
      const colTitle = parsed.title;
      parsed.manifests.forEach((m, idx) => {
        externalLinks.push({
          uri: m.url,
          label: m.label || `Volume ${idx + 1} IIIF Manifest`,
          openInApp: true,
        });
      });
      manifestUrl = parsed.manifests[0].url;
      let volManifest = manifestCache.get(manifestUrl);
      if (!volManifest) {
        volManifest = await fetchJsonPolite(manifestUrl, { timeoutMs: 18000 });
        manifestCache.set(manifestUrl, volManifest);
      }
      parsed = Iiif.parseIiifManifest(volManifest);
      if (!resolvedTitle && colTitle) resolvedTitle = colTitle;
    }

    const metaCells = [...extraMetaCells, ...(parsed.metadata || []).slice(0, 10)];
    if (parsed.attribution) metaCells.push({ label: 'Attribution', value: parsed.attribution });

    const pdfRendering = (parsed.renderings || []).find((r) => r.format.includes('pdf') || /\.pdf$/i.test(r.url));
    const pdfFile = pdfRendering
      ? { url: pdfRendering.url, size: 0, format: 'PDF', corsBlocked: true }
      : null;

    // Detect per-canvas hOCR support (e.g. BSB MDZ exposes `seeAlso` hOCR per page!)
    const hasCanvasHocr = parsed.pages.some((p) => p && p.ocrUrl && p.ocrFormat === 'hocr');
    const ocrMeta = hasCanvasHocr
      ? {
          kind: 'hocr',
          sourceLabel: source === 'bsb' ? 'Bavarian State Library OCR' : 'IIIF hOCR',
          pages: parsed.pages,
        }
      : null;

    const link = Sources.getArchiveLink(item);
    return {
      source,
      title: resolvedTitle || parsed.title || sid,
      year: resolvedYear,
      authors: resolvedAuthors,
      abstract: resolvedAbstract || parsed.summary || '',
      metaCells,
      pages: parsed.pages || [],
      toc: parsed.toc || [],
      iiifManifest: manifestUrl,
      pdfFile,
      ocrMeta,
      thumbnail: parsed.thumbnail || item.thumbLarge || '',
      itemUrl: link.url,
      externalLinks,
      errors: [],
    };
  }

  /**
   * Resolves a direct CORS PDF URL (`pdf:<url>`).
   */
  async function resolveDirectPdf(item) {
    const pdfUrl = item.pdfUrl || item.sourceId;
    const link = Sources.getArchiveLink(item);
    const fname = decodeURIComponent(String(pdfUrl).split('/').pop().split('?')[0] || 'PDF Document');
    return {
      source: 'pdf',
      title: item.displayTitle || fname.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
      year: item.year || extractYearNum(fname),
      authors: item.authors || [],
      abstract: '',
      metaCells: [{ label: 'PDF URL', value: pdfUrl }],
      pages: [],
      iiifManifest: '',
      pdfFile: { url: pdfUrl, size: 0, format: 'PDF', corsBlocked: false },
      ocrMeta: null,
      thumbnail: '',
      itemUrl: link.url,
      externalLinks: [],
      errors: [],
    };
  }

  /**
   * Resolves a SRITE Kerala Epigraphy & Syriac Archive item (`srite:syriac:<id>`
   * or `srite:hebrew:<id>`) via its CORS-enabled Tainacan WordPress REST API.
   * Returns high-resolution photographs plus built-in scholarly transcriptions
   * and English/Malayalam translations in the side-by-side OCR pane.
   */
  async function resolveSrite(item) {
    const sid = String(item.sourceId || '').trim();
    const m = sid.match(/^(syriac|hebrew):(\d+)$/i);
    if (!m) {
      throw new Error(`Unsupported SRITE identifier: ${sid}`);
    }
    const sub = m[1].toLowerCase();
    const numId = m[2];
    const baseApi = `https://${sub}.srite.at/wp-json/tainacan/v2/items/${encodeURIComponent(numId)}`;
    const [detail, rawAtts] = await Promise.all([
      fetchJsonPolite(baseApi, { timeoutMs: 15000 }),
      fetchJsonPolite(`${baseApi}/attachments?perpage=50`, { timeoutMs: 15000 }),
    ]);

    const meta = (detail && detail.metadata && typeof detail.metadata === 'object') ? detail.metadata : {};
    const getMeta = (...keys) => {
      for (let i = 0; i < keys.length; i++) {
        const entry = meta[keys[i]];
        const val = entry && typeof entry.value_as_string === 'string' ? entry.value_as_string.trim() : '';
        if (val) return val;
      }
      return '';
    };

    const atts = Array.isArray(rawAtts) ? rawAtts : [];
    const pages = [];
    for (let i = 0; i < atts.length; i++) {
      const a = atts[i];
      if (!a || typeof a !== 'object') continue;
      const mime = String(a.mime_type || '').toLowerCase();
      const url = String(a.url || '').trim();
      if (!url || (mime && !mime.startsWith('image/'))) continue;
      const thumbUrl =
        (a.media_details && a.media_details.sizes && a.media_details.sizes.medium && a.media_details.sizes.medium.source_url) ||
        url;
      const w = Number(a.media_details && a.media_details.width) || 0;
      const h = Number(a.media_details && a.media_details.height) || 0;
      pages.push({
        base: '',
        staticUrl: url,
        thumbUrl,
        width: w,
        height: h,
        label: String(a.title || `Photo ${pages.length + 1}`).trim(),
        ocrUrl: '',
        ocrFormat: '',
      });
    }

    const metaCells = [];
    const pushMeta = (label, val) => {
      if (val) metaCells.push({ label, value: val });
    };
    pushMeta('Place', getMeta('place'));
    pushMeta('Provenance', getMeta('provenance', 'archive'));
    pushMeta('Date', getMeta('date', 'date-2'));
    pushMeta('Hebrew Date', getMeta('hebrew-date'));
    pushMeta('Language', getMeta('language'));
    pushMeta('Script', getMeta('script'));
    pushMeta('Literature', getMeta('literature', 'literature-2'));
    pushMeta('Credits', getMeta('credits'));
    pushMeta('Project', 'SRITE Project (Central European University / FWF, Open Access)');

    const textSections = [];
    const origText = getMeta('original-text', 'text-with-translation');
    const mlTrans = getMeta('malayalam-translation');
    const enTrans = getMeta('translation', 'translation-2');
    const colophon = getMeta('colophon');
    if (origText) textSections.push(origText);
    if (mlTrans) textSections.push(`Malayalam translation:\n${mlTrans}`);
    if (enTrans) textSections.push(`English translation:\n${enTrans}`);
    if (colophon) textSections.push(`Colophon:\n${colophon}`);
    const combinedText = textSections.join('\n\n').trim();

    const title = String((detail && detail.title) || item.displayTitle || sid).trim();
    const authorRaw = getMeta('author');
    const authors =
      authorRaw && !/^unknown$/i.test(authorRaw)
        ? [authorRaw]
        : Array.isArray(item.authors) && item.authors.length
          ? item.authors
          : ['SRITE Project (István Perczel & team)'];
    const year = item.year || extractYearNum(getMeta('date', 'date-2')) || null;
    const itemUrl = (detail && detail.url) || Sources.getArchiveLink(item).url;

    return {
      source: 'srite',
      title,
      year,
      authors,
      abstract: getMeta('description-2', 'description'),
      metaCells,
      pages,
      toc: [],
      iiifManifest: '',
      pdfFile: null,
      ocrMeta: combinedText
        ? {
            kind: 'inline',
            id: `srite:${sid}`,
            sourceLabel: 'SRITE Edition & Translation',
            srcTag: 'srite-text',
            sharedText: combinedText,
            totalPages: Math.max(1, pages.length),
            defaultExpanded: true,
          }
        : null,
      thumbnail: (pages[0] && (pages[0].thumbUrl || pages[0].staticUrl)) || item.thumbLarge || '',
      itemUrl,
      externalLinks: [],
      errors: [],
    };
  }

  /**
   * Resolves a Rijksmuseum Amsterdam open CC0 historical engraving or view
   * (`rijks:<handleId>`) backed by its CORS-enabled high-resolution image asset.
   */
  async function resolveRijksmuseum(item) {
    const rawUrl = String(item.manifestUrl || item.thumbLarge || '').trim();
    if (!rawUrl) {
      throw new Error('This Rijksmuseum record has no open high-resolution image URL.');
    }
    const isGoogleLh = /^https?:\/\/lh\d+\.(?:googleusercontent\.com|ggpht\.com)\//i.test(rawUrl);
    const googleImgBase = isGoogleLh ? rawUrl.replace(/=[^=/]+$/, '') : '';
    const fullUrl = googleImgBase ? `${googleImgBase}=s0` : rawUrl;
    const thumbUrl = googleImgBase ? `${googleImgBase}=w320` : rawUrl;
    const link = Sources.getArchiveLink(item);
    return {
      source: 'rijks',
      title: item.displayTitle || item.title || item.sourceId,
      year: item.year || null,
      authors: Array.isArray(item.authors) ? item.authors : [],
      abstract: item.altTitle || '',
      metaCells: [
        { label: 'Collection', value: 'Rijksmuseum Amsterdam (CC0 Public Domain)' },
        { label: 'Identifier', value: item.sourceId },
      ],
      pages: [
        {
          base: '',
          staticUrl: fullUrl,
          thumbUrl,
          googleImgBase,
          width: 0,
          height: 0,
          label: item.displayTitle || 'Plate 1',
          ocrUrl: '',
          ocrFormat: '',
        },
      ],
      toc: [],
      iiifManifest: '',
      pdfFile: null,
      ocrMeta: null,
      thumbnail: thumbUrl,
      itemUrl: link.url,
      externalLinks: [],
      errors: [],
    };
  }

  /**
   * Primary dispatcher for all non-Granthappura sources.
   */
  async function resolveExternalDocument(item) {
    if (!item || !item.source || item.source === 'gpura') return null;
    if (item.source === 'ia') return resolveInternetArchive(item);
    if (item.source === 'ws' || item.source === 'commons') return resolveWikisource(item);
    if (item.source === 'srite') return resolveSrite(item);
    if (item.source === 'rijks') return resolveRijksmuseum(item);
    if (item.source === 'pdf') return resolveDirectPdf(item);
    return resolveIiifBackedArchive(item);
  }

  /**
   * Searches Internet Archive for public-domain mirrors of a Google Books title
   * (used by the Google Books URL paste helper).
   */
  async function searchInternetArchiveMirrors(queryText, limit = 8) {
    const clean = String(queryText || '').trim();
    if (!clean) return [];
    const safeQ = clean.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim();
    const solr = `(${safeQ}) AND mediatype:texts AND NOT collection:inlibrary AND NOT collection:printdisabled`;
    const url =
      'https://archive.org/advancedsearch.php?' +
      new URLSearchParams({
        q: solr,
        'fl[]': 'identifier',
        rows: String(limit),
        output: 'json',
      }).toString() +
      '&fl[]=title&fl[]=date&fl[]=creator&fl[]=scanner';
    const data = await fetchJsonPolite(url, { timeoutMs: 12000, retries: 1 });
    const docs = (data && data.response && data.response.docs) || [];
    return docs.map((d) => ({
      source: 'ia',
      sourceId: String(d.identifier),
      key: `ia:${d.identifier}`,
      title: joinMetaVal(d.title) || String(d.identifier),
      year: extractYearNum(d.date),
      authors: d.creator ? [joinMetaVal(d.creator)] : [],
      scanner: joinMetaVal(d.scanner),
      itemUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
    }));
  }

  return {
    fetchJsonPolite,
    sortCommonsCategoryFiles,
    resolveExternalDocument,
    searchInternetArchiveMirrors,
  };
});
