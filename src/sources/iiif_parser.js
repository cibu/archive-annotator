/**
 * Universal IIIF Presentation API (v2 & v3) manifest parser, Image API (v2 & v3)
 * URL builder, and Wikimedia Commons width-bucket page URL generator.
 *
 * Designed to avoid brittle host/path regexes by reading `service.id` /
 * `service['@id']` directly from manifest canvases and choosing `/full/max/`
 * (Image API v3) vs `/full/full/` (Image API v2) per canvas.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveIiif = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const MOBILE_MAX_FETCH_WIDTH = 2400;
  // Standard MediaWiki thumbnail buckets cached on Wikimedia's edge CDN.
  // Wikimedia Commons officially supported thumbnail steps (https://w.wiki/GHai).
  // Non-standard widths such as 2560px return HTTP 400 from thumb.wikimedia.org.
  const COMMONS_WIDTH_BUCKETS = [250, 330, 500, 960, 1280, 1920, 3840];

  /**
   * Flattens IIIF v2/v3 localized string values (`"Title"`, `["Title"]`,
   * `{ en: ["Title"] }`, `{ "@value": "Title" }`) into a single readable string.
   */
  function extractLocalizedText(val) {
    if (!val) return '';
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      const parts = val.map(extractLocalizedText).filter(Boolean);
      return parts[0] || '';
    }
    if (typeof val === 'object') {
      if (typeof val['@value'] === 'string') return val['@value'].trim();
      const preferred = ['ml', 'en', 'none', 'de', 'fr', 'la'];
      for (let i = 0; i < preferred.length; i++) {
        if (val[preferred[i]]) {
          const hit = extractLocalizedText(val[preferred[i]]);
          if (hit) return hit;
        }
      }
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i++) {
        const hit = extractLocalizedText(val[keys[i]]);
        if (hit) return hit;
      }
    }
    return '';
  }

  /**
   * Determines whether an IIIF Image service speaks v3 (`/full/max/`) or v2
   * (`/full/full/`).
   */
  function detectImageMaxToken(serviceObj, baseUrl) {
    const sType = String((serviceObj && (serviceObj.type || serviceObj['@type'])) || '');
    const profile = String((serviceObj && serviceObj.profile) || '');
    const base = String(baseUrl || '');
    if (/ImageService3/i.test(sType)) return 'max';
    if (/^level[012]$/i.test(profile) || /iiif\.io\/api\/image\/3/i.test(profile)) return 'max';
    if (/\/iiif\/3\//i.test(base)) return 'max';
    return 'full';
  }

  /**
   * Extracts an IIIF Image API service base URL from a canvas body/resource.
   * Prefers explicit `service.id` / `service['@id']`, falling back to stripping
   * the standard `/region/size/rotation/quality.format` suffix from a full URL.
   *
   * Examples:
   *   { service: [{ id: 'https://iiif.archive.org/image/iiif/3/foo%2F0000.jp2', type: 'ImageService3' }] }
   *     -> { base: 'https://iiif.archive.org/image/iiif/3/foo%2F0000.jp2', maxToken: 'max' }
   *   { '@id': 'https://images.eap.bl.uk/EAP1320/1.jp2/full/full/0/default.jpg',
   *     service: { '@id': 'https://images.eap.bl.uk/EAP1320/1.jp2' } }
   *     -> { base: 'https://images.eap.bl.uk/EAP1320/1.jp2', maxToken: 'full' }
   */
  function extractImageService(body) {
    if (!body || typeof body !== 'object') return { base: '', maxToken: 'max', staticUrl: '' };
    const rawSvc = Array.isArray(body.service) ? body.service[0] : body.service;
    const svcId = rawSvc && typeof rawSvc === 'object' ? String(rawSvc.id || rawSvc['@id'] || '').trim() : '';
    if (svcId) {
      const cleanBase = svcId.replace(/\/+$/, '');
      return {
        base: cleanBase,
        maxToken: detectImageMaxToken(rawSvc, cleanBase),
        staticUrl: String(body.id || body['@id'] || '').trim(),
      };
    }

    const bodyId = String(body.id || body['@id'] || '').trim();
    if (!bodyId) return { base: '', maxToken: 'max', staticUrl: '' };
    const stripped = bodyId.replace(/\/full\/[^/]+\/[^/]+\/[^/]+\.[a-z]+$/i, '');
    if (stripped !== bodyId) {
      return {
        base: stripped.replace(/\/+$/, ''),
        maxToken: /\/full\/max\//i.test(bodyId) || /\/iiif\/3\//i.test(stripped) ? 'max' : 'full',
        staticUrl: bodyId,
      };
    }
    return { base: '', maxToken: 'max', staticUrl: bodyId };
  }

  /**
   * Extracts an optional hOCR or ALTO `seeAlso` URL attached to a canvas
   * (e.g., BSB MDZ `https://api.digitale-sammlungen.de/ocr/bsb10218757/1`).
   */
  function extractCanvasOcrUrl(canvas) {
    if (!canvas || !canvas.seeAlso) return null;
    const list = Array.isArray(canvas.seeAlso) ? canvas.seeAlso : [canvas.seeAlso];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry || typeof entry !== 'object') continue;
      const url = String(entry.id || entry['@id'] || '').trim();
      const fmt = String(entry.format || '').toLowerCase();
      const profile = String(entry.profile || '').toLowerCase();
      if (!url) continue;
      if (fmt.includes('hocr') || profile.includes('hocr') || /\/ocr\//i.test(url)) {
        return { url, format: 'hocr' };
      }
      if (fmt.includes('alto') || profile.includes('alto')) {
        return { url, format: 'alto' };
      }
    }
    return null;
  }

  /**
   * Parses an IIIF Presentation v2 or v3 manifest (or Collection) into a
   * normalized descriptor consumed by DocumentProvider and Viewer.
   */
  function parseIiifManifest(manifest) {
    if (!manifest || typeof manifest !== 'object') {
      return { isCollection: false, manifests: [], pages: [], metadata: {}, renderings: [], title: '', thumbnail: '' };
    }

    const title = extractLocalizedText(manifest.label);
    const summary = extractLocalizedText(manifest.summary || manifest.description);
    const attribution = extractLocalizedText(manifest.requiredStatement && manifest.requiredStatement.value) || extractLocalizedText(manifest.attribution);

    // Handle IIIF v2/v3 Collections (e.g., multi-volume Wellcome State Manuals)
    const rawType = String(manifest.type || manifest['@type'] || '');
    if (/Collection$/i.test(rawType)) {
      const childList = Array.isArray(manifest.manifests)
        ? manifest.manifests
        : Array.isArray(manifest.items)
          ? manifest.items.filter((x) => x && /Manifest$/i.test(String(x.type || x['@type'] || '')))
          : [];
      const manifests = childList
        .map((m) => ({
          url: String((m && (m.id || m['@id'])) || '').trim(),
          label: extractLocalizedText(m && m.label),
        }))
        .filter((m) => m.url);
      return {
        isCollection: true,
        manifests,
        pages: [],
        title,
        summary,
        attribution,
        metadata: extractManifestMetadata(manifest),
        renderings: [],
        thumbnail: extractThumbnailUrl(manifest),
      };
    }

    const pages = [];
    const canvasIdToLeaf = new Map();
    // Presentation API v3: `manifest.items`
    if (Array.isArray(manifest.items) && manifest.items.length > 0) {
      for (let i = 0; i < manifest.items.length; i++) {
        const c = manifest.items[i];
        const pageItems = c && c.items;
        const annos = pageItems && pageItems[0] && pageItems[0].items;
        const body = annos && annos[0] && annos[0].body;
        const svc = extractImageService(body);
        if (!svc.base && !svc.staticUrl) continue;
        const width = Number((body && body.width) || (c && c.width)) || 0;
        const height = Number((body && body.height) || (c && c.height)) || 0;
        const ocrRef = extractCanvasOcrUrl(c);
        const leaf = pages.length + 1;
        const cid = String((c && (c.id || c['@id'])) || '').split('#')[0];
        if (cid) canvasIdToLeaf.set(cid, leaf);
        pages.push({
          base: svc.base,
          staticUrl: svc.staticUrl,
          maxToken: svc.maxToken,
          width,
          height,
          label: extractLocalizedText(c && c.label),
          ocrUrl: ocrRef ? ocrRef.url : '',
          ocrFormat: ocrRef ? ocrRef.format : '',
        });
      }
    } else if (Array.isArray(manifest.sequences) && manifest.sequences[0]) {
      // Presentation API v2: `manifest.sequences[0].canvases`
      const canvases = Array.isArray(manifest.sequences[0].canvases)
        ? manifest.sequences[0].canvases
        : [];
      for (let i = 0; i < canvases.length; i++) {
        const c = canvases[i];
        const img = Array.isArray(c && c.images) ? c.images[0] : null;
        const res = img && img.resource;
        const svc = extractImageService(res);
        if (!svc.base && !svc.staticUrl) continue;
        const width = Number((res && res.width) || (c && c.width)) || 0;
        const height = Number((res && res.height) || (c && c.height)) || 0;
        const ocrRef = extractCanvasOcrUrl(c);
        const leaf = pages.length + 1;
        const cid = String((c && (c.id || c['@id'])) || '').split('#')[0];
        if (cid) canvasIdToLeaf.set(cid, leaf);
        pages.push({
          base: svc.base,
          staticUrl: svc.staticUrl,
          maxToken: svc.maxToken,
          width,
          height,
          label: extractLocalizedText(c && c.label),
          ocrUrl: ocrRef ? ocrRef.url : '',
          ocrFormat: ocrRef ? ocrRef.format : '',
        });
      }
    }

    const renderings = extractRenderings(manifest);
    const toc = extractManifestToc(manifest, canvasIdToLeaf, pages);
    return {
      isCollection: false,
      manifests: [],
      pages,
      toc,
      title,
      summary,
      attribution,
      metadata: extractManifestMetadata(manifest),
      renderings,
      thumbnail: extractThumbnailUrl(manifest) || (pages[0] ? buildPageImageUrl(pages[0], 320) : ''),
    };
  }

  /**
   * Extracts generic Table of Contents entries from IIIF Presentation v2/v3
   * `manifest.structures` Range trees (Wellcome, BSB, Tuebingen, Gallica,
   * Bodleian, Cambridge, BL EAP, and any standard IIIF manifest).
   */
  function extractManifestToc(manifest, canvasIdToLeaf, pages) {
    const structures = Array.isArray(manifest && manifest.structures) ? manifest.structures : [];
    if (!structures.length || !canvasIdToLeaf || !canvasIdToLeaf.size) return [];

    const out = [];
    const seen = new Set();
    const resolveCanvasLeaf = (ref) => {
      if (!ref) return 0;
      const rawId =
        typeof ref === 'string'
          ? ref
          : String(ref.id || ref['@id'] || (ref.source && (ref.source.id || ref.source['@id'])) || '');
      if (!rawId) return 0;
      const cleanId = rawId.split('#')[0];
      return canvasIdToLeaf.get(cleanId) || 0;
    };

    const findFirstLeaf = (node, depth = 0) => {
      if (!node || depth > 8) return 0;
      if (typeof node === 'string') return resolveCanvasLeaf(node);
      if (String(node.type || node['@type'] || '').toLowerCase() === 'canvas') {
        return resolveCanvasLeaf(node);
      }
      if (Array.isArray(node.canvases)) {
        for (let i = 0; i < node.canvases.length; i++) {
          const lf = resolveCanvasLeaf(node.canvases[i]);
          if (lf > 0) return lf;
        }
      }
      if (Array.isArray(node.items)) {
        for (let i = 0; i < node.items.length; i++) {
          const lf = findFirstLeaf(node.items[i], depth + 1);
          if (lf > 0) return lf;
        }
      }
      return 0;
    };

    const walk = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 6) return;
      const nType = String(node.type || node['@type'] || '').toLowerCase();
      if (nType && !nType.includes('range')) return;
      const label = extractLocalizedText(node.label);
      const leaf = findFirstLeaf(node, 0);
      if (label && leaf > 0 && !/^(?:top|table of contents|contents|root)$/i.test(label.trim())) {
        const key = `${leaf}|${label.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          const pgLabel = (pages && pages[leaf - 1] && pages[leaf - 1].label) || '';
          const printedPage = /^\d{1,4}$/.test(pgLabel.trim()) ? pgLabel.trim() : '';
          out.push({ title: label.trim(), leaf, printedPage });
        }
      }
      if (Array.isArray(node.items)) {
        for (let i = 0; i < node.items.length; i++) {
          walk(node.items[i], depth + 1);
        }
      }
    };

    for (let i = 0; i < structures.length; i++) {
      walk(structures[i], 0);
    }
    return out.length >= 2 ? out : [];
  }

  function extractManifestMetadata(manifest) {
    const out = [];
    const pairs = Array.isArray(manifest && manifest.metadata) ? manifest.metadata : [];
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      if (!pair || typeof pair !== 'object') continue;
      const label = extractLocalizedText(pair.label);
      const value = extractLocalizedText(pair.value);
      if (label && value) out.push({ label, value });
    }
    return out;
  }

  function extractThumbnailUrl(manifest) {
    const t = manifest && manifest.thumbnail;
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (Array.isArray(t) && t[0]) return String(t[0].id || t[0]['@id'] || '');
    if (typeof t === 'object') return String(t.id || t['@id'] || '');
    return '';
  }

  function extractRenderings(manifest) {
    const raw = manifest && manifest.rendering;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list
      .map((r) => ({
        url: String((r && (r.id || r['@id'])) || '').trim(),
        label: extractLocalizedText(r && r.label) || 'Download',
        format: String((r && r.format) || '').toLowerCase(),
      }))
      .filter((r) => r.url);
  }

  /**
   * Snaps any requested width to Wikimedia Commons' officially supported
   * thumbnail steps (`250, 330, 500, 960, 1280, 1920, 3840` — see https://w.wiki/GHai)
   * to avoid HTTP 400 rejections and 429 thumbnail throttles.
   */
  function snapCommonsWidth(targetW, isMobile) {
    if (targetW === 'max' || targetW === Infinity) {
      return isMobile ? 1280 : 3840;
    }
    const desired = Math.max(200, Number(targetW) || 960);
    if (isMobile) {
      const clamped = Math.min(desired, 1280);
      for (let i = 0; i < COMMONS_WIDTH_BUCKETS.length; i++) {
        if (COMMONS_WIDTH_BUCKETS[i] >= clamped) return COMMONS_WIDTH_BUCKETS[i];
      }
      return 1280;
    }
    // Medium desktop zoom (e.g. 2400px tier at 140%..299%) uses 1920px for fast,
    // crisp loading; deep zoom ('max' / >=300%) upgrades to 3840px.
    if (desired <= 2400 && desired > 1280) {
      return 1920;
    }
    const clamped = Math.min(desired, 3840);
    for (let i = 0; i < COMMONS_WIDTH_BUCKETS.length; i++) {
      if (COMMONS_WIDTH_BUCKETS[i] >= clamped) return COMMONS_WIDTH_BUCKETS[i];
    }
    return 3840;
  }

  /**
   * Builds a Wikimedia Commons multi-page PDF/DjVu JPEG thumbnail URL from a
   * sample `thumburl` returned by `action=query&prop=imageinfo`.
   *
   * Example:
   *   sampleThumb = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page1-500px-11E607.pdf.jpg'
   *   buildCommonsPageUrl(sampleThumb, 10, 1280)
   *     -> 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page10-1280px-11E607.pdf.jpg'
   */
  function buildCommonsPageUrl(sampleThumbUrl, pageNum, targetW, isMobile) {
    if (!sampleThumbUrl) return '';
    const clean = String(sampleThumbUrl).split('?')[0];
    const bucket = snapCommonsWidth(targetW, isMobile);
    const pg = Math.max(1, Math.round(Number(pageNum) || 1));
    if (/\/page\d+-\d+px-/i.test(clean)) {
      return clean.replace(/\/page\d+-\d+px-/i, `/page${pg}-${bucket}px-`);
    }
    if (/\/\d+px-/i.test(clean)) {
      return clean.replace(/\/\d+px-/i, `/page${pg}-${bucket}px-`);
    }
    return clean;
  }

  /**
   * Resolves the image URL for a normalized page object at `targetW` (`number`
   * or `'max'`). Enforces the mobile 2400px ceiling so 4000px+ IA/EAP canvases
   * cannot OOM phones, and respects IIIF Image v2 (`full`) vs v3 (`max`).
   *
   * `opts.realWidth` is the width of the scan's real pixel grid when the master
   * is a blown-up copy (see `estimatePixelReplication`). Any request at or above
   * it is served at exactly that width, so the server folds each repeated pixel
   * block back into one pixel instead of sending the blocks.
   * Example: a 4576px master that repeats every pixel 6x has `realWidth` 763;
   * `targetW` 1100, 2400 and `'max'` all resolve to `/full/763,/0/default.jpg`.
   */
  function buildPageImageUrl(pageObj, targetW, opts) {
    if (!pageObj) return '';
    const isMobile = Boolean(opts && opts.isMobile);
    if (typeof pageObj === 'object' && typeof pageObj.urlForWidth === 'function') {
      return pageObj.urlForWidth(targetW, { isMobile });
    }
    const base = typeof pageObj === 'string' ? pageObj : pageObj.base || '';
    const staticUrl = typeof pageObj === 'object' ? pageObj.staticUrl || '' : '';
    if (!base) {
      if (typeof pageObj === 'object' && pageObj.googleImgBase) {
        if (targetW === 'max') return `${pageObj.googleImgBase}=s0`;
        const w = Math.max(160, Math.min(isMobile ? MOBILE_MAX_FETCH_WIDTH : 4000, Number(targetW) || 1100));
        return `${pageObj.googleImgBase}=w${w}`;
      }
      if (typeof pageObj === 'object' && pageObj.thumbUrl && targetW !== 'max' && Number(targetW) > 0 && Number(targetW) <= 420) {
        return pageObj.thumbUrl;
      }
      return staticUrl;
    }

    const nativeW = typeof pageObj === 'object' ? Number(pageObj.width || 0) : 0;
    const maxToken = (typeof pageObj === 'object' && pageObj.maxToken) || 'max';

    const realW = Math.round(Number(opts && opts.realWidth) || 0);
    if (realW > 0 && nativeW > 0 && realW < nativeW) {
      const cap = isMobile ? Math.min(realW, MOBILE_MAX_FETCH_WIDTH) : realW;
      if (targetW === 'max' || (Number(targetW) || 1100) >= cap) {
        return `${base}/full/${cap},/0/default.jpg`;
      }
    }

    if (targetW === 'max') {
      if (isMobile && (!nativeW || nativeW > MOBILE_MAX_FETCH_WIDTH)) {
        return `${base}/full/${MOBILE_MAX_FETCH_WIDTH},/0/default.jpg`;
      }
      return `${base}/full/${maxToken}/0/default.jpg`;
    }

    const reqW = isMobile ? Math.min(Number(targetW) || 1100, MOBILE_MAX_FETCH_WIDTH) : Number(targetW) || 1100;
    if (nativeW > 0 && nativeW <= reqW) {
      return `${base}/full/${maxToken}/0/default.jpg`;
    }
    return `${base}/full/${reqW},/0/default.jpg`;
  }

  // Block sizes checked by estimatePixelReplication, largest first.
  const REPLICATION_FACTORS = [8, 6, 5, 4, 3, 2];

  /**
   * Phase statistics of a 1D "how much do neighbouring pixels differ" profile for
   * block size `k`. In a k-times blown-up image the differences sit on the block
   * borders only, so one phase out of k is high and the rest are near zero.
   * Returns `ratio` (quiet phases / loudest phase, near 0 for a blown-up image
   * and near 1 for a real scan) and `line` (strength of the exact period-k
   * rhythm, which is 0 for multiples of the true block size).
   */
  function replicationAxisStats(profile, k) {
    const n = Math.floor(profile.length / k) * k;
    if (n < k * 4) return { ratio: 1, line: 0 };
    const phases = new Array(k).fill(0);
    for (let i = 0; i < n; i++) phases[i % k] += profile[i];
    const per = n / k;
    let sum = 0;
    let re = 0;
    let im = 0;
    for (let j = 0; j < k; j++) {
      phases[j] /= per;
      sum += phases[j];
      const ang = (-2 * Math.PI * j) / k;
      re += phases[j] * Math.cos(ang);
      im += phases[j] * Math.sin(ang);
    }
    if (sum <= 0) return { ratio: 1, line: 0 };
    const sorted = phases.slice().sort((a, b) => a - b);
    const quietCount = Math.max(1, Math.floor(k / 2));
    let quiet = 0;
    for (let j = 0; j < quietCount; j++) quiet += sorted[j];
    quiet /= quietCount;
    const loud = sorted[k - 1];
    return { ratio: loud > 0 ? quiet / loud : 1, line: Math.hypot(re, im) / sum };
  }

  /**
   * Detects scan masters that are blown-up copies of a smaller image, where every
   * real pixel was repeated as a k x k block before upload. Zooming into such a
   * master shows hard squares ("pixelation") and no extra detail.
   * Example: Internet Archive item `in.gov.ignca.23290` stores a 763px wide scan
   * as a 4576 x 6353 "600 ppi" master, so this returns `factor: 6` for a strip of
   * it, while real scans (Granthappura, British Library EAP) return `factor: 1`.
   *
   * `gray` holds `width * height` luminance values (0 to 255) of a strip cut from
   * the master at 1:1. Both directions must show the same block size.
   * Returns `{ factor, energy, confident }`: `energy` is the mean difference
   * between neighbouring pixels, and `confident` is false when the strip is too
   * blank to judge (the caller should then try another strip).
   */
  function estimatePixelReplication(gray, width, height, opts) {
    const w = Math.round(Number(width) || 0);
    const h = Math.round(Number(height) || 0);
    const unknown = { factor: 1, energy: 0, confident: false };
    if (!gray || w < 96 || h < 48 || gray.length < w * h) return unknown;
    const minEnergy = (opts && opts.minEnergy) || 1.6;
    const maxRatio = (opts && opts.maxRatio) || 0.45;
    const minLine = (opts && opts.minLine) || 0.15;

    const profX = new Float64Array(w - 1);
    const profY = new Float64Array(h - 1);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w - 1; x++) {
        profX[x] += Math.abs(gray[row + x + 1] - gray[row + x]);
      }
      if (y < h - 1) {
        let acc = 0;
        for (let x = 0; x < w; x++) acc += Math.abs(gray[row + w + x] - gray[row + x]);
        profY[y] = acc / w;
      }
    }
    let sumX = 0;
    for (let x = 0; x < w - 1; x++) {
      profX[x] /= h;
      sumX += profX[x];
    }
    let sumY = 0;
    for (let y = 0; y < h - 1; y++) sumY += profY[y];
    const energy = (sumX / (w - 1) + sumY / (h - 1)) / 2;
    if (energy < minEnergy) return { factor: 1, energy, confident: false };

    const candidates = REPLICATION_FACTORS.map((k) => {
      const sx = replicationAxisStats(profX, k);
      const sy = replicationAxisStats(profY, k);
      return { k, score: Math.max(sx.ratio, sy.ratio), line: Math.min(sx.line, sy.line) };
    }).sort((a, b) => a.score - b.score);
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.score < maxRatio && c.line >= minLine) return { factor: c.k, energy, confident: true };
    }
    return { factor: 1, energy, confident: true };
  }

  /**
   * Up to three wide, thin 1:1 strips across a page (middle first) used to probe a
   * master with `estimatePixelReplication`. Offsets are multiples of 24 so every
   * candidate block grid lines up with the strip. Returns `[]` for masters too
   * small to be worth probing.
   * Example: a 4576 x 6353 page yields a 1536 x 192 strip at x=1512, y=3072.
   */
  function replicationProbeRegions(nativeW, nativeH) {
    const w = Math.round(Number(nativeW) || 0);
    const h = Math.round(Number(nativeH) || 0);
    if (Math.max(w, h) < 1800 || w < 480 || h < 240) return [];
    const stripW = Math.min(1536, Math.floor((w * 0.7) / 24) * 24);
    const stripH = Math.min(192, Math.floor((h * 0.5) / 24) * 24);
    if (stripW < 240 || stripH < 96) return [];
    const x = Math.floor((w - stripW) / 2 / 24) * 24;
    return [0.5, 0.3, 0.7].map((frac) => ({
      x,
      y: Math.max(0, Math.floor((h * frac - stripH / 2) / 24) * 24),
      w: stripW,
      h: stripH,
    }));
  }

  /**
   * Computes a viewport-clipped IIIF Image API region tile plan when the
   * displayed base image (`baseImgW`) is significantly lower resolution than
   * both the native master scan (`nativeW`) and the rendered CSS/HiDPI width
   * (`surfaceW * dpr`) — e.g. British Library EAP's 4272px+ palm-leaf masters
   * whose `/full/` endpoint is server-capped at 1200px wide.
   *
   * `opts.minScale` is the pixel replication factor of a blown-up master (see
   * `estimatePixelReplication`): tiles are never requested finer than that, and
   * no tiles are planned once the base image already holds every real pixel.
   *
   * Returns `{ active, scale, effectiveWidth, tiles }` where each tile has
   * exact IIIF region URL and percentage coordinates (`leftPct`, `topPct`,
   * `widthPct`, `heightPct`) for zero-CORS DOM overlay positioning.
   */
  function computeIiifTilePlan(opts) {
    const empty = { active: false, scale: 1, effectiveWidth: 0, tiles: [] };
    if (!opts || !opts.base) return empty;
    const cleanBase = String(opts.base).replace(/\/+$/, '');
    const nativeW = Math.round(Number(opts.nativeW) || 0);
    const nativeH = Math.round(Number(opts.nativeH) || 0);
    const baseImgW = Math.round(Number(opts.baseImgW) || 0);
    const surfaceW = Number(opts.surfaceW) || 0;
    const surfaceH = Number(opts.surfaceH) || 0;
    if (nativeW < 600 || nativeH < 300 || baseImgW <= 0 || surfaceW <= 0 || surfaceH <= 0) {
      return empty;
    }

    const minScale = Math.max(1, Math.round(Number(opts.minScale) || 1));
    const realW = nativeW / minScale;
    const dpr = Math.max(1, Math.min(2, Number(opts.dpr) || 1));
    const desiredPxW = Math.min(realW, Math.round(surfaceW * dpr));
    // Only activate tiling when the master offers meaningful extra real detail
    // over the already-loaded base image AND the user's current zoom needs it.
    if (realW <= baseImgW * 1.15 || desiredPxW <= baseImgW * 1.15) {
      return empty;
    }

    const rawScale = nativeW / Math.max(1, desiredPxW);
    const scale = Math.max(minScale, rawScale >= 2 ? Math.pow(2, Math.floor(Math.log2(rawScale))) : 1);
    const effectiveWidth = Math.round(nativeW / scale);
    if (effectiveWidth <= baseImgW * 1.12) {
      return empty;
    }

    const tileSize = Math.max(256, Math.min(1024, Math.round(Number(opts.tileSize) || 1024)));
    const srcTile = tileSize * scale;

    const vL = Math.max(0, Number(opts.viewLeft) || 0);
    const vT = Math.max(0, Number(opts.viewTop) || 0);
    const vR = Math.min(surfaceW, Number(opts.viewRight) || surfaceW);
    const vB = Math.min(surfaceH, Number(opts.viewBottom) || surfaceH);
    if (vR <= vL || vB <= vT) return empty;

    const marginSrc = Math.round(srcTile * 0.25);
    const natL = Math.max(0, Math.floor((vL / surfaceW) * nativeW) - marginSrc);
    const natR = Math.min(nativeW, Math.ceil((vR / surfaceW) * nativeW) + marginSrc);
    const natT = Math.max(0, Math.floor((vT / surfaceH) * nativeH) - marginSrc);
    const natB = Math.min(nativeH, Math.ceil((vB / surfaceH) * nativeH) + marginSrc);

    const colStart = Math.floor(natL / srcTile);
    const colEnd = Math.floor(Math.max(natL, natR - 1) / srcTile);
    const rowStart = Math.floor(natT / srcTile);
    const rowEnd = Math.floor(Math.max(natT, natB - 1) / srcTile);

    const maxTiles = Math.max(4, Number(opts.maxTiles) || 24);
    const tiles = [];
    for (let r = rowStart; r <= rowEnd; r++) {
      const ry = r * srcTile;
      if (ry >= nativeH) break;
      const rh = Math.min(srcTile, nativeH - ry);
      for (let c = colStart; c <= colEnd; c++) {
        const rx = c * srcTile;
        if (rx >= nativeW) break;
        const rw = Math.min(srcTile, nativeW - rx);
        const outW = Math.max(1, Math.round(rw / scale));
        tiles.push({
          key: `${scale}:${rx},${ry},${rw},${rh}`,
          scale,
          rx,
          ry,
          rw,
          rh,
          outW,
          url: `${cleanBase}/${rx},${ry},${rw},${rh}/${outW},/0/default.jpg`,
          leftPct: (rx / nativeW) * 100,
          topPct: (ry / nativeH) * 100,
          widthPct: (rw / nativeW) * 100,
          heightPct: (rh / nativeH) * 100,
        });
        if (tiles.length >= maxTiles) break;
      }
      if (tiles.length >= maxTiles) break;
    }

    return { active: tiles.length > 0, scale, effectiveWidth, tiles };
  }

  return {
    MOBILE_MAX_FETCH_WIDTH,
    COMMONS_WIDTH_BUCKETS,
    extractLocalizedText,
    detectImageMaxToken,
    extractImageService,
    parseIiifManifest,
    snapCommonsWidth,
    buildCommonsPageUrl,
    buildPageImageUrl,
    estimatePixelReplication,
    replicationProbeRegions,
    computeIiifTilePlan,
  };
});
