/**
 * Unit tests for Archive Annotator's modular multi-archive foundation:
 *   - src/sources/registry.js (URL canonicalization, keys, links, Google Books helper)
 *   - src/sources/iiif_parser.js (IIIF v2 & v3 parsing, Image v2/v3 maxToken, mobile cap, Commons buckets)
 *   - src/sources/ocr_providers.js (IA UTF-8 byte-offset slicing, hOCR bbox parsing, Wikisource HTML extraction)
 *   - src/permalink_v5.js (v5 ?p=~... round-trips, zero collision with v1-v4 gpura links, Unicode/cross-pane annotations)
 *   - query_parser.js (TAS multi-archive series coalescing)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../query_parser.js');
const Sources = require('../src/sources/registry.js');
const Iiif = require('../src/sources/iiif_parser.js');
const Ocr = require('../src/sources/ocr_providers.js');
const PermV5 = require('../src/permalink_v5.js');
const ContentSearch = require('../src/sources/content_search.js');
const PagefindSearch = require('../src/sources/pagefind_search.js');

let passed = 0;
function check(label, fn) {
  fn();
  passed++;
}

// 1. Canonical item keys
check('makeItemKey and parseItemKey preserve gpura numeric and external string keys', () => {
  assert.equal(Sources.makeItemKey('gpura', 15039), '15039');
  assert.equal(Sources.makeItemKey('ia', 'in.ernet.dli.2015.367520'), 'ia:in.ernet.dli.2015.367520');
  assert.deepEqual(Sources.parseItemKey('15039'), { source: 'gpura', sourceId: '15039', numericId: 15039 });
  assert.deepEqual(Sources.parseItemKey('ia:in.ernet.dli.2015.367520'), {
    source: 'ia',
    sourceId: 'in.ernet.dli.2015.367520',
    numericId: 0,
  });
  assert.deepEqual(Sources.parseItemKey('bsb:bsb10218757'), {
    source: 'bsb',
    sourceId: 'bsb10218757',
    numericId: 0,
  });
});

// 2. URL canonicalization across archives
check('parseExternalUrl canonicalizes IA TAS URL with query params', () => {
  const r = Sources.parseExternalUrl('https://archive.org/details/in.ernet.dli.2015.367520?googsrc=ai-uk');
  assert.equal(r.ok, true);
  assert.equal(r.source, 'ia');
  assert.equal(r.sourceId, 'in.ernet.dli.2015.367520');
  assert.equal(r.key, 'ia:in.ernet.dli.2015.367520');
  assert.equal(r.manifestUrl, 'https://iiif.archive.org/iiif/3/in.ernet.dli.2015.367520/manifest.json');
});

check('parseExternalUrl canonicalizes Malayalam Wikisource & Commons', () => {
  const ws = Sources.parseExternalUrl('https://ml.wikisource.org/wiki/%E0%B4%B8%E0%B5%82%E0%B4%9A%E0%B4%BF%E0%B4%95:11E607.pdf');
  assert.equal(ws.ok, true);
  assert.equal(ws.source, 'ws');
  assert.equal(ws.sourceId, '11E607.pdf');

  const cm = Sources.parseExternalUrl('https://commons.wikimedia.org/wiki/File:1854_Jnanakeerthangal.pdf');
  assert.equal(cm.ok, true);
  assert.equal(cm.source, 'ws');
  assert.equal(cm.sourceId, 'commons:1854_Jnanakeerthangal.pdf');
});

check('parseExternalUrl canonicalizes BL EAP, Wellcome, BSB, Tuebingen, Gallica, Bodleian, Cambridge', () => {
  const eap = Sources.parseExternalUrl('https://eap.bl.uk/archive-file/EAP1320-3-3');
  assert.equal(eap.key, 'eap:EAP1320-3-3');

  const wcWork = Sources.parseExternalUrl('https://wellcomecollection.org/works/nd55mycn');
  assert.equal(wcWork.key, 'wc:nd55mycn');

  const wcIiif = Sources.parseExternalUrl('https://iiif.wellcomecollection.org/presentation/v2/b29352708');
  assert.equal(wcIiif.key, 'wc:b29352708');

  const bsb = Sources.parseExternalUrl('https://www.digitale-sammlungen.de/en/view/bsb10218757');
  assert.equal(bsb.key, 'bsb:bsb10218757');

  const tueb = Sources.parseExternalUrl('https://opendigi.ub.uni-tuebingen.de/opendigi/MaI788');
  assert.equal(tueb.key, 'tueb:MaI788');
  assert.equal(tueb.manifestUrl, 'https://idb.ub.uni-tuebingen.de/opendigi/MaI788/manifest');

  const gal = Sources.parseExternalUrl('https://gallica.bnf.fr/ark:/12148/bpt6k5824628d');
  assert.equal(gal.source, 'iiif');
  assert.equal(gal.manifestUrl, 'https://gallica.bnf.fr/iiif/ark:/12148/bpt6k5824628d/manifest.json');

  const bod = Sources.parseExternalUrl('https://digital.bodleian.ox.ac.uk/objects/12345678-1234-1234-1234-123456789abc');
  assert.equal(bod.manifestUrl, 'https://iiif.bodleian.ox.ac.uk/iiif/manifest/12345678-1234-1234-1234-123456789abc.json');

  const cudl = Sources.parseExternalUrl('https://cudl.lib.cam.ac.uk/view/MS-OR-01234');
  assert.equal(cudl.manifestUrl, 'https://cudl.lib.cam.ac.uk/iiif/MS-OR-01234');
});

check('parseExternalUrl detects Google Books URLs with query hint', () => {
  const gb = Sources.parseExternalUrl('https://books.google.co.uk/books?id=abc123&dq=Travancore+Archaeological+Series');
  assert.equal(gb.ok, false);
  assert.equal(gb.unsupported, 'google_books');
  assert.equal(gb.volumeId, 'abc123');
  assert.equal(gb.queryHint, 'Travancore Archaeological Series');
});

// 3. Universal IIIF v2 & v3 parsing + Image URL building + Commons buckets
check('parseIiifManifest handles IA IIIF v3, BL EAP IIIF v3, BSB IIIF v2 + seeAlso hOCR, and Wellcome Collection', () => {
  const iaManifest = {
    type: 'Manifest',
    label: { en: ['Travancore Archaeological Series Vol-1'] },
    items: [
      {
        width: 4295,
        height: 6062,
        items: [
          {
            items: [
              {
                body: {
                  id: 'https://iiif.archive.org/image/iiif/3/in.ernet.dli.2015.367520%2F0000.jp2/full/max/0/default.jpg',
                  width: 4295,
                  height: 6062,
                  service: [
                    {
                      id: 'https://iiif.archive.org/image/iiif/3/in.ernet.dli.2015.367520%2F0000.jp2',
                      type: 'ImageService3',
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  };
  const parsedIa = Iiif.parseIiifManifest(iaManifest);
  assert.equal(parsedIa.pages.length, 1);
  assert.equal(parsedIa.pages[0].maxToken, 'max');
  assert.equal(
    Iiif.buildPageImageUrl(parsedIa.pages[0], 'max', { isMobile: false }),
    'https://iiif.archive.org/image/iiif/3/in.ernet.dli.2015.367520%2F0000.jp2/full/max/0/default.jpg'
  );
  // Mobile cap prevents 4295px OOM
  assert.equal(
    Iiif.buildPageImageUrl(parsedIa.pages[0], 'max', { isMobile: true }),
    'https://iiif.archive.org/image/iiif/3/in.ernet.dli.2015.367520%2F0000.jp2/full/2400,/0/default.jpg'
  );

  const bsbManifest = {
    '@type': 'sc:Manifest',
    label: 'Tohfut-ul-mujahideen',
    sequences: [
      {
        canvases: [
          {
            width: 1800,
            height: 2600,
            seeAlso: { '@id': 'https://api.digitale-sammlungen.de/ocr/bsb10218757/1', format: 'text/vnd.hocr+html' },
            images: [
              {
                resource: {
                  '@id': 'https://api.digitale-sammlungen.de/iiif/image/v2/bsb10218757_00001/full/full/0/default.jpg',
                  service: { '@id': 'https://api.digitale-sammlungen.de/iiif/image/v2/bsb10218757_00001' },
                },
              },
            ],
          },
        ],
      },
    ],
  };
  const parsedBsb = Iiif.parseIiifManifest(bsbManifest);
  assert.equal(parsedBsb.pages.length, 1);
  assert.equal(parsedBsb.pages[0].maxToken, 'full');
  assert.equal(parsedBsb.pages[0].ocrUrl, 'https://api.digitale-sammlungen.de/ocr/bsb10218757/1');
  assert.equal(
    Iiif.buildPageImageUrl(parsedBsb.pages[0], 'max', { isMobile: false }),
    'https://api.digitale-sammlungen.de/iiif/image/v2/bsb10218757_00001/full/full/0/default.jpg'
  );

  const colManifest = {
    '@type': 'sc:Collection',
    label: 'The Travancore State Manual',
    manifests: [
      { '@id': 'https://iiif.wellcomecollection.org/presentation/v2/b29352708_0001', label: 'Vol. 1' },
      { '@id': 'https://iiif.wellcomecollection.org/presentation/v2/b29352708_0002', label: 'Vol. 2' },
    ],
  };
  const parsedCol = Iiif.parseIiifManifest(colManifest);
  assert.equal(parsedCol.isCollection, true);
  assert.equal(parsedCol.manifests.length, 2);
});

check('Wikimedia Commons page URLs snap to standard width buckets', () => {
  const sample =
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page1-500px-11E607.pdf.jpg?utm_source=commons';
  assert.equal(
    Iiif.buildCommonsPageUrl(sample, 10, 1100, false),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page10-1280px-11E607.pdf.jpg'
  );
  assert.equal(
    Iiif.buildCommonsPageUrl(sample, 10, 'max', true),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page10-1280px-11E607.pdf.jpg'
  );
  assert.equal(
    Iiif.buildCommonsPageUrl(sample, 10, 2400, false),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page10-1920px-11E607.pdf.jpg'
  );
  assert.equal(
    Iiif.buildCommonsPageUrl(sample, 10, 'max', false),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/11E607.pdf/page10-3840px-11E607.pdf.jpg'
  );
});

check('computeIiifTilePlan activates native 1:1 tiles when IIIF /full/ is server-capped (e.g. BL EAP 4272px capped at 1200px)', () => {
  const eapBase = 'https://images.eap.bl.uk/EAP208/EAP208_1_22/6.jp2';
  // Zoomed 340% on a 4272x2848 scan where /full/ only returned 1200x800
  const plan = Iiif.computeIiifTilePlan({
    base: eapBase,
    nativeW: 4272,
    nativeH: 2848,
    baseImgW: 1200,
    surfaceW: 4600,
    surfaceH: 3067,
    dpr: 1,
    tileSize: 1024,
    viewLeft: 1000,
    viewTop: 900,
    viewRight: 2400,
    viewBottom: 1550,
  });
  assert.equal(plan.active, true);
  assert.equal(plan.scale, 1);
  assert.equal(plan.effectiveWidth, 4272);
  assert.ok(plan.tiles.length >= 2 && plan.tiles.length <= 12, `Expected 2..12 visible tiles, got ${plan.tiles.length}`);
  assert.ok(plan.tiles.every((t) => t.url.startsWith(eapBase + '/') && t.url.endsWith('/0/default.jpg')));

  // Edge tile clamps cleanly to exact native bounds (4272, 2848)
  const edgePlan = Iiif.computeIiifTilePlan({
    base: eapBase,
    nativeW: 4272,
    nativeH: 2848,
    baseImgW: 1200,
    surfaceW: 4600,
    surfaceH: 3067,
    dpr: 1,
    tileSize: 1024,
    viewLeft: 4200,
    viewTop: 2600,
    viewRight: 4600,
    viewBottom: 3067,
  });
  const corner = edgePlan.tiles.find((t) => t.rx === 4096 && t.ry === 2048);
  assert.ok(corner, 'Expected bottom-right clamped edge tile at rx=4096, ry=2048');
  assert.equal(corner.rw, 176);
  assert.equal(corner.rh, 800);
  assert.equal(corner.outW, 176);

  // Uncapped archive where baseImgW already equals nativeW should NOT tile
  const uncapped = Iiif.computeIiifTilePlan({
    base: 'https://api.digitale-sammlungen.de/iiif/image/v2/bsb11197081_00011',
    nativeW: 2639,
    nativeH: 4030,
    baseImgW: 2639,
    surfaceW: 4000,
    surfaceH: 6108,
    dpr: 1,
    tileSize: 1024,
    viewLeft: 0,
    viewTop: 0,
    viewRight: 1400,
    viewBottom: 800,
  });
  assert.equal(uncapped.active, false);
  assert.equal(uncapped.tiles.length, 0);
});

// 4. Multi-source OCR helpers (UTF-8 byte slicing & hOCR bbox parsing)
check('sliceIaPageTexts slices multi-byte Malayalam UTF-8 bytes without splitting codepoints', () => {
  const p1 = 'മലയാളം ഒന്നാം പേജ്';
  const p2 = 'Travancore രേഖ';
  const enc = new TextEncoder();
  const b1 = enc.encode(p1);
  const b2 = enc.encode(p2);
  const combined = new Uint8Array(b1.length + b2.length);
  combined.set(b1, 0);
  combined.set(b2, b1.length);
  const idx = [
    [0, b1.length, 0, 100],
    [b1.length, b1.length + b2.length, 100, 200],
  ];
  const map = Ocr.sliceIaPageTexts(idx, combined);
  assert.equal(map.get(1), p1);
  assert.equal(map.get(2), p2);
});

check('parseHocrHtml extracts scan dimensions and [x,y,w,h] line boxes', () => {
  const hocr = `<div class="ocr_page" title="bbox 0 0 1600 2400"><p class="ocr_par"><span class="ocr_line" title="bbox 100 200 900 260">Tohfut-ul-mujahideen</span></p></div>`;
  const pg = Ocr.parseHocrHtml(hocr, 'bsb_p1');
  assert.equal(pg.width, 1600);
  assert.equal(pg.height, 2400);
  assert.equal(pg.lines.length, 1);
  assert.deepEqual(pg.lines[0].bbox, [100, 200, 800, 60]);
  assert.equal(pg.lines[0].text, 'Tohfut-ul-mujahideen');
});

// 5. Permalink v5 codec & 100% backward compatibility with v1-v4 gpura links
check('v5 permalink round-trips IA, Wikisource, EAP, BSB, Tuebingen, generic IIIF with annotations', () => {
  const opts = {
    itemId: 'ia:in.ernet.dli.2015.367520',
    page: 42,
    viewMode: 'iiif',
    zoom: 165,
    fullscreen: true,
    viewport: { vx: 512, vy: 340 },
    ocrLineIdx: 3,
    ocrSel: { lineIdx: 3, start: 2, end: 9 },
    annotations: [
      { page: 42, type: 'b', x1: 120, y1: 200, x2: 450, y2: 320, color: 'r' },
      { page: 42, type: 'a', x1: 450, y1: 260, x2: 80, y2: 140, color: 't', target: 'scan', target2: 'ocr', c: 45, ct: -20 },
      { page: 42, type: 't', x1: 300, y1: 500, color: 'k', text: 'എൻ്റെ', chars: true },
    ],
  };
  const tok = PermV5.encodeDocPermalinkAny(opts, { sources: Sources, parser: P });
  assert.ok(tok.startsWith('~'), 'v5 token must start with ~');
  assert.ok(tok.length < 180, `expected compact v5 token, got ${tok.length}`);
  const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
  assert.equal(dec.itemId, 'ia:in.ernet.dli.2015.367520');
  assert.equal(dec.source, 'ia');
  assert.equal(dec.sourceId, 'in.ernet.dli.2015.367520');
  assert.equal(dec.page, 42);
  assert.equal(dec.zoom, 165);
  assert.equal(dec.fullscreen, true);
  assert.deepEqual(dec.viewport, { vx: 512, vy: 340 });
  assert.equal(dec.ocrLineIdx, 3);
  assert.deepEqual(dec.ocrSel, { lineIdx: 3, start: 2, end: 9 });
  assert.equal(dec.annotations.length, 3);
  assert.equal(dec.annotations[1].target2, 'ocr');
  assert.equal(dec.annotations[1].c, 45);
  assert.equal(dec.annotations[1].ct, -20);
  assert.equal(dec.annotations[2].text, 'എൻ്റെ');
  assert.equal(dec.annotations[2].chars, true);
});

check('legacy gpura numeric permalinks stay on v1/v3/v4 and decode cleanly through unified codec', () => {
  const gpTok = PermV5.encodeDocPermalinkAny(
    { itemId: '15039', page: 12, zoom: 125, annotations: [{ page: 12, type: 'b', x1: 10, y1: 20, x2: 200, y2: 150, color: 's' }] },
    { sources: Sources, parser: P }
  );
  assert.ok(!gpTok.startsWith('~'), 'gpura must keep legacy v1-v4 encoding');
  const dec = PermV5.decodeDocPermalinkAny(gpTok, { sources: Sources, parser: P });
  assert.equal(dec.itemId, '15039');
  assert.equal(dec.source, 'gpura');
  assert.equal(dec.page, 12);
  assert.equal(dec.zoom, 125);
  assert.equal(dec.annotations.length, 1);
});

// 6. TAS cross-archive series coalescing
check('extractSeriesInfo coalesces TAS volumes across Granthappura and DLI spelling variants', () => {
  const a = P.extractSeriesInfo('Travancore Archeological Series Vol. III-Part. I- K.V. Subrahmanya Aiyar', '15039');
  const b = P.extractSeriesInfo('Trvancore Archeological Series Vol-1', 'ia:in.ernet.dli.2015.367520');
  const c = P.extractSeriesInfo('Travancore Archaeological Series Vol Iv', 'ia:in.ernet.dli.2015.367518');
  const d = P.extractSeriesInfo('Travancore Archaeological Series Vol. 5, Part 1 By A. S. Ramanatha Ayyar', 'ia:aBEn_tas5');
  const e = P.extractSeriesInfo('Travancore Archaeological Series, Vol. II, Parts I & II', 'ia:tmuw_tas2');
  const f = P.extractSeriesInfo('Travancore Archaeological Series, Vol. II, Part III: Huzur Plates of Tiruvalla', 'ia:in.gov.ignca.23290');
  const g = P.extractSeriesInfo('Travancore Archaeological Series, Vol. III, Part I (DLI Copy 2)', 'ia:in.ernet.dli.2015.325385');
  assert.equal(a.key, b.key);
  assert.equal(b.key, c.key);
  assert.equal(c.key, d.key);
  assert.equal(d.key, e.key);
  assert.equal(e.key, f.key);
  assert.equal(f.key, g.key);
  assert.equal(c.displayTitle, 'Travancore Archaeological Series');
  assert.equal(d.displayTitle, 'Travancore Archaeological Series');
  assert.equal(f.issueLabel, 'Vol. II, Part III: Huzur Plates of Tiruvalla');
});

// 7. Content search, TOC hydration, IDF specificity ranking, and snippet escaping
check('expandQueryVariants produces historical Kerala spelling variants (Thiruvalla -> Tiruvalla)', () => {
  const vars = ContentSearch.expandQueryVariants('Thiruvalla');
  assert.ok(vars.includes('Thiruvalla'));
  assert.ok(vars.some((v) => v.toLowerCase() === 'tiruvalla'), `expected tiruvalla variant, got ${vars}`);
});

check('hydrateTocIndex loads real data/toc_index.json and matches Thiruvalla inscriptions across TAS volumes', () => {
  const tocRaw = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'data', 'toc_index.json'), 'utf8')
  );
  const tocMap = ContentSearch.hydrateTocIndex(tocRaw, P);
  assert.ok(tocMap.size >= 25, `expected >= 25 indexed books, got ${tocMap.size}`);

  // Vol. II Part III (Huzur Plates of Tiruvalla)
  const vol2p3 = tocMap.get('ia:in.gov.ignca.23290');
  assert.ok(vol2p3 && vol2p3.length >= 1, 'Vol II Pt 3 Huzur Plates of Tiruvalla must be indexed');

  // Vol. III Part I & II (Copper-Plate Inscription of Tiruvalla on p. 31 -> calibrated leaf 44)
  const vol3 = tocMap.get('ia:in.ernet.dli.2015.495313');
  assert.ok(vol3 && vol3.length >= 20, `expected >= 20 sections in TAS Vol III, got ${vol3 && vol3.length}`);
  const parsed = P.parseWithGrammar('travancore archaeological series thiruvalla inscriptions');
  const rawKw = parsed.keywords;
  const normKw = rawKw.map((k) => P.normalizeSearchText(k));
  // Simulate metadata matching "travancore", "archaeological", "series" while "thiruvalla" & "inscriptions" stay unmatched
  const metaMatched = rawKw.map((k) =>
    ['travancore', 'archaeological', 'series'].includes(k.toLowerCase())
  );
  const res = ContentSearch.evaluateTocForKeywords(vol3, rawKw, normKw, metaMatched, P);
  assert.equal(res.matched, true, 'Vol III must match Thiruvalla inscriptions via TOC');
  assert.ok(res.hits.length >= 1 && res.hits.length <= 3, `IDF specificity should focus hits, got ${res.hits.length}`);
  assert.ok(/tiruvalla/i.test(res.hits[0].title), `top hit should mention Tiruvalla, got ${res.hits[0].title}`);
  assert.equal(res.hits[0].leaf, 44, 'Vol III p. 31 must calibrate to scan leaf 44');

  // Phonetic Malayalam query തിരുവല്ല must also match English Tiruvalla TOC entries
  const mlRes = ContentSearch.evaluateTocForKeywords(
    vol3,
    ['തിരുവല്ല'],
    [P.normalizeSearchText('തിരുവല്ല')],
    [false],
    P
  );
  assert.equal(mlRes.matched, true, 'Malayalam തിരുവല്ല must match English Tiruvalla TOC entry');
  assert.equal(mlRes.hits[0].leaf, 44);
});

check('formatIaInsideSnippet and formatWikiSearchSnippet escape HTML safely while preserving <mark>', () => {
  const iaHtml = ContentSearch.formatIaInsideSnippet(
    'Plates of <script>x</script> {{{Tiruvalla}}} & <IA_FTS_MATCH>Huzur</IA_FTS_MATCH>'
  );
  assert.ok(!iaHtml.includes('<script>'));
  assert.ok(iaHtml.includes('&lt;script&gt;'));
  assert.ok(iaHtml.includes('<mark>Tiruvalla</mark>'));
  assert.ok(iaHtml.includes('<mark>Huzur</mark>'));

  const wsHtml = ContentSearch.formatWikiSearchSnippet(
    '<b><span class="searchmatch">തിരുവല്ല</span></b> &amp; <i>test</i>'
  );
  assert.ok(!wsHtml.includes('<b>'));
  assert.ok(wsHtml.includes('<mark>തിരുവല്ല</mark>'));
});

// 8. IA codepoint-aligned hOCR slicing, DjVuXML bounding boxes, IIIF structures TOC,
//    and diacritic-insensitive / cross-script OCR highlighting
check('sliceIaPageTexts slices Unicode codepoint offsets accurately across multi-byte diacritics and Indic text', () => {
  const p1 = 'Mūviḍattu-mēl-chēri தமிழ்க் கல்வெட்டு മലയാളം\n';
  const p2 = 'INSCRIPTIONS OF STHĀṆU RAVI. 85 Tiruvallā';
  const full = p1 + p2;
  const bytes = new TextEncoder().encode(full);
  assert.ok(bytes.length > full.length, 'Test string must have multi-byte UTF-8 expansion');
  // IA emits Unicode codepoint offsets (not byte offsets!)
  const idx = [
    [0, p1.length, 0, 100],
    [p1.length, full.length, 100, 200],
  ];
  const map = Ocr.sliceIaPageTexts(idx, bytes);
  assert.equal(map.get(1), p1.trim());
  assert.equal(map.get(2), p2.trim());
});

check('parseDjvuXml parses page dimensions, lines, and [x, y, w, h] scan bounding boxes', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<OBJECT width="2117" height="2678">
  <HIDDENTEXT><PAGECOLUMN><REGION><PARAGRAPH>
    <LINE>
      <WORD coords="739,283,995,250">INSCRIPTIONS</WORD>
      <WORD coords="1010,285,1120,252">OF</WORD>
      <WORD coords="1135,284,1350,248">Tiruvallā</WORD>
    </LINE>
  </PARAGRAPH></REGION></PAGECOLUMN></HIDDENTEXT>
</OBJECT>`;
  const pg = Ocr.parseDjvuXml(xml, 'ia_p140');
  assert.equal(pg.width, 2117);
  assert.equal(pg.height, 2678);
  assert.equal(pg.lines.length, 1);
  assert.equal(pg.lines[0].text, 'INSCRIPTIONS OF Tiruvallā');
  assert.deepEqual(pg.lines[0].bbox, [739, 248, 1350 - 739, 285 - 248]);
});

check('parseIiifManifest extracts generic TOC ranges from IIIF structures', () => {
  const man = {
    '@type': 'sc:Manifest',
    label: 'The Travancore State Manual, Vol. I',
    sequences: [
      {
        canvases: [
          { '@id': 'https://example.org/c/1', label: 'Cover', images: [{ resource: { '@id': 'https://example.org/i/1/full/full/0/default.jpg' } }] },
          { '@id': 'https://example.org/c/12', label: '1', images: [{ resource: { '@id': 'https://example.org/i/12/full/full/0/default.jpg' } }] },
          { '@id': 'https://example.org/c/45', label: '34', images: [{ resource: { '@id': 'https://example.org/i/45/full/full/0/default.jpg' } }] },
        ],
      },
    ],
    structures: [
      { '@type': 'sc:Range', label: 'Chapter I. Physical Features', canvases: ['https://example.org/c/12'] },
      { '@type': 'sc:Range', label: 'Chapter II. Ancient History', canvases: ['https://example.org/c/45'] },
    ],
  };
  const parsed = Iiif.parseIiifManifest(man);
  assert.equal(parsed.toc.length, 2);
  assert.equal(parsed.toc[0].title, 'Chapter I. Physical Features');
  assert.equal(parsed.toc[0].leaf, 2);
  assert.equal(parsed.toc[0].printedPage, '1');
  assert.equal(parsed.toc[1].leaf, 3);
  assert.equal(parsed.toc[1].printedPage, '34');
});

check('findOcrLineMatchRanges highlights diacritics, de-aspirated transliterations, and cross-script matches generically', () => {
  const lines = [
    { id: 'l1', text: 'Belonging to the Mūviḍattu-mēl-chēri Illam at Tiruvallā in Travancore.' },
    { id: 'l2', text: 'Recorded in the seventeenth year of Sthāṇu Ravi.' },
    { id: 'l3', text: 'പഴയ കേരളോല്പത്തി ഗ്രന്ഥം പതിനെട്ടാം നൂറ്റാണ്ടിൽ.' },
  ];
  // Diacritic folding: Tiruvalla -> Tiruvallā
  const r1 = P.findOcrLineMatchRanges(lines, 'Tiruvalla');
  assert.equal(r1.hitCount, 1);
  assert.equal(r1.firstLineId, 'l1');
  const [s1, e1] = r1.byLineId.get('l1')[0];
  assert.equal(lines[0].text.slice(s1, e1), 'Tiruvallā');

  // Generic de-aspiration: Thiruvalla -> Tiruvallā (and Sthanu -> Sthāṇu)
  const r2 = P.findOcrLineMatchRanges(lines, 'Thiruvalla');
  assert.equal(r2.hitCount, 1);
  const [s2, e2] = r2.byLineId.get('l1')[0];
  assert.equal(lines[0].text.slice(s2, e2), 'Tiruvallā');

  const r3 = P.findOcrLineMatchRanges(lines, 'Sthanu');
  assert.equal(r3.hitCount, 1);
  assert.equal(r3.firstLineId, 'l2');

  // Cross-script phonetic highlight: Malayalam തിരുവല്ല -> English Tiruvallā
  const r4 = P.findOcrLineMatchRanges(lines, 'തിരുവല്ല');
  assert.equal(r4.hitCount, 1);
  const [s4, e4] = r4.byLineId.get('l1')[0];
  assert.equal(lines[0].text.slice(s4, e4), 'Tiruvallā');

  // Cross-script phonetic highlight: English Keralolpathi -> Malayalam കേരളോല്പത്തി
  const r5 = P.findOcrLineMatchRanges(lines, 'Keralolpathi');
  assert.equal(r5.hitCount, 1);
  assert.equal(r5.firstLineId, 'l3');
});

// 8. Static Pagefind shard client helpers & manifest integrity
check('PagefindSearch normalizes Malayalam chillu, /nta/, dot-reph, and joiners identically to Python builder', () => {
  assert.equal(PagefindSearch.hasIndicScript('അക്ഷരകാണ്ഡം'), true);
  assert.equal(PagefindSearch.hasIndicScript('Royal Asiatic Society'), false);
  // Legacy ZWJ chillu (ന + ് + ZWJ -> ൻ), ൻ്റെ / ൻെറ -> ന്റെ, dot-reph ◌ൎ -> ർ, strip ZWNJ
  assert.equal(PagefindSearch.normalizeQueryForIndex('പുത്രന്\u200d'), 'പുത്രൻ');
  assert.equal(PagefindSearch.normalizeQueryForIndex('നിൻ്റെ നിൻെറ മാൎജെരി റൈസ്\u200c'), 'നിന്റെ നിന്റെ മാർജെരി റൈസ്');
});

check('PagefindSearch parses #p-N anchors, sanitizes snippet HTML, and rejects reverse-prefix noise', () => {
  assert.equal(PagefindSearch.parseAnchorPage('p-95', '81-100'), 95);
  assert.equal(PagefindSearch.parseAnchorPage('', '81-100'), 81);
  assert.equal(
    PagefindSearch.sanitizeSnippetHtml('hello <mark>Royal</mark> <script>alert(1)</script> Society'),
    'hello <mark>Royal</mark> alert(1) Society'
  );
  // Must decode Pagefind's pre-escaped entities without double-escaping while staying XSS-safe
  assert.equal(
    PagefindSearch.sanitizeSnippetHtml('n &gt;t bom &amp; &lt;img src=x&gt; <mark>Royal</mark>'),
    'n &gt;t bom &amp; &lt;img src=x&gt; <mark>Royal</mark>'
  );
  // Must block noisy partial-prefix fallback (Thiruvalla matching OCR garbage "th«ir")
  assert.equal(PagefindSearch.snippetMatchesQuery('are <mark>th«ir</mark> Slaves', 'Thiruvalla', false), false);
  // Must allow diacritic-folded exact/prefix matches and Malayalam agglutinative suffixes
  assert.equal(PagefindSearch.snippetMatchesQuery('Illam at <mark>Tiruvallā</mark> temple', 'Tiruvalla', false), true);
  assert.equal(PagefindSearch.snippetMatchesQuery('സ്കാൾക്കാസ <mark>വ്യവഹാരങ്ങളും</mark>', 'വ്യവഹാര', true), true);
  assert.equal(PagefindSearch.snippetMatchesQuery('fragment <mark>അ</mark> noise', 'അക്ഷരകാണ്ഡം', true), false);
});

check('PagefindSearch builds quoted-first Latin passes with colonial variants and Indic exact passes', () => {
  const phrasePasses = PagefindSearch.buildSearchPasses('Royal Asiatic Society', false);
  assert.equal(phrasePasses[0].term, '"Royal Asiatic Society"');
  assert.equal(phrasePasses[0].exactPhrase, true);

  const colonialPasses = PagefindSearch.buildSearchPasses('Thiruvalla', false);
  assert.equal(colonialPasses[0].term, '"Thiruvalla"');
  assert.ok(colonialPasses.some((p) => p.term.toLowerCase() === '"tiruvalla"'), 'must quote colonial variant');

  const mlPasses = PagefindSearch.buildSearchPasses('നിൻ്റെ', true);
  assert.equal(mlPasses.length, 1);
  assert.equal(mlPasses[0].term, 'നിന്റെ');
});

check('Built data/pagefind/manifest.json is valid and covers Pilot 1 indic + latin shards', () => {
  const manPath = path.join(__dirname, '..', 'data', 'pagefind', 'manifest.json');
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  assert.ok(man.totalBooks >= 200, `expected >= 200 indexed books, got ${man.totalBooks}`);
  assert.ok(man.totalPages >= 20000, `expected >= 20000 indexed pages, got ${man.totalPages}`);
  const indic = man.shards.find((s) => s.id === 'indic');
  const latin = man.shards.find((s) => s.id === 'latin');
  assert.ok(indic && indic.books >= 100 && indic.defaultExactDiacritics === true);
  assert.ok(latin && latin.books >= 100 && latin.defaultExactDiacritics === false);
  assert.ok(
    latin.bookIds.includes('ia:tmuw_travancore-archaeological-series-volume-ii-by-t-a-gopinatha-rao-archaeology'),
    'TAS Vol II must be indexed in latin shard'
  );
  // Verify unused Pagefind UI assets were stripped
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'data', 'pagefind', 'indic', 'pagefind-ui.js')), false);
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'data', 'pagefind', 'latin', 'pagefind.js')), true);
});

check('New first-class archives (commons, onb, hei, erara) canonicalize URLs, resolve manifests, and round-trip v5 permalinks', () => {
  const onb = Sources.parseExternalUrl('https://data.onb.ac.at/ABO/%2BZ229430308');
  assert.equal(onb.ok, true);
  assert.equal(onb.source, 'onb');
  assert.equal(onb.sourceId, '+Z229430308');
  assert.equal(onb.manifestUrl, 'https://iiif.onb.ac.at/presentation/ABO/+Z229430308/manifest');

  const hei = Sources.parseExternalUrl('https://digi.ub.uni-heidelberg.de/diglit/baldaeus1672');
  assert.equal(hei.ok, true);
  assert.equal(hei.source, 'hei');
  assert.equal(hei.sourceId, 'baldaeus1672');
  assert.equal(hei.manifestUrl, 'https://digi.ub.uni-heidelberg.de/diglit/iiif/baldaeus1672/manifest.json');

  const erara = Sources.parseExternalUrl('https://www.e-rara.ch/i3f/v20/29776922/manifest');
  assert.equal(erara.ok, true);
  assert.equal(erara.source, 'erara');
  assert.equal(erara.sourceId, '29776922');
  assert.equal(erara.manifestUrl, 'https://www.e-rara.ch/i3f/v20/29776922/manifest');

  const em = Sources.parseExternalUrl('https://www.e-manuscripta.ch/i3f/v20/1439418/manifest');
  assert.equal(em.ok, true);
  assert.equal(em.source, 'erara');
  assert.equal(em.sourceId, 'em:1439418');
  assert.equal(em.manifestUrl, 'https://www.e-manuscripta.ch/i3f/v20/1439418/manifest');
  assert.equal(Sources.getArchiveLink({ source: 'erara', sourceId: 'em:1439418' }).label, 'e-manuscripta.ch');

  // Standalone Wikimedia Commons source does not falsely advertise "Edit on Wikisource"
  assert.equal(Sources.getSourceAction({ source: 'commons', sourceId: 'Test.pdf' }).kind, 'none');
  assert.equal(Sources.getSourceAction({ source: 'ws', sourceId: 'commons:Test.pdf' }).kind, 'none');
  assert.equal(Sources.getSourceAction({ source: 'ws', sourceId: 'en:Malabar.djvu' }).kind, 'external');

  // Compact v5 permalink round-trip across all 4 new v5Kind slots (8..11)
  for (const key of ['commons:Gundert_1867.pdf', 'onb:+Z229430308', 'hei:baldaeus1672', 'erara:29776922', 'erara:em:1439418']) {
    const tok = PermV5.encodeDocPermalinkAny({ itemId: key, page: 7, zoom: 120 }, { sources: Sources, parser: P });
    assert.ok(tok.startsWith('~'), `expected v5 token for ${key}`);
    const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
    assert.equal(dec.itemId, key);
    assert.equal(dec.page, 7);
    assert.equal(dec.zoom, 120);
  }
});

check('External catalog renders romanized Indic titles in native script while preserving romanization in altTitle', () => {
  const extPath = path.join(__dirname, '..', 'data', 'external_catalog.json');
  const ext = JSON.parse(fs.readFileSync(extPath, 'utf8'));
  const byKey = new Map(ext.items.map((it) => [`${it.source}:${it.sourceId}`, it]));

  const chak = byKey.get('commons:Chakravaka_Sandesam.djvu');
  assert.ok(chak && chak.title === 'ചക്രവാകസന്ദേശം', `expected native Malayalam title, got ${chak && chak.title}`);
  assert.ok(/Chakravaka Sandesam/i.test(chak.altTitle || ''), 'must preserve romanized title in altTitle');

  const eap = byKey.get('eap:EAP208-1-23');
  assert.ok(eap && /^നാമലിംഗാനുശാസനം/.test(eap.title), `expected native EAP title, got ${eap && eap.title}`);
  assert.ok(/Namalinganushasana/i.test(eap.altTitle || ''), 'must preserve romanized EAP title in altTitle');

  const ia = byKey.get('ia:Anangarangam');
  assert.ok(ia && ia.title === 'അനംഗരംഗം', `expected native IA title, got ${ia && ia.title}`);

  // Genuine English titles must remain untouched
  const dict = byKey.get('ia:malayalamenglish01gund');
  assert.ok(dict && dict.title === 'A Malayalam and English Dictionary');
});

// Regression guard: deep-zoom tiles once covered every annotation mark and OCR highlight because the
// tile layer (and the z-indexed tiles inside it) painted above the z-index: auto overlays.
check('Viewer layering keeps deep-zoom tiles below OCR boxes and annotation marks', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const rule = css.match(/(?:^|\n)\.doc-iiif-tile-layer\s*\{([^}]*)\}/);
  assert.ok(rule, 'expected a .doc-iiif-tile-layer rule in style.css');
  assert.ok(/isolation:\s*isolate/.test(rule[1]), 'tile layer must isolate the per-tile z-indexes');
  assert.ok(!/z-index\s*:/.test(rule[1]), 'tile layer must not set z-index (it would cover annotations)');

  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const iImg = app.indexOf('id="iiif-zoom-img"');
  const iTiles = app.indexOf('id="doc-iiif-tile-layer"');
  const iOcr = app.indexOf('class="doc-ocr-layer"');
  const iAnnot = app.indexOf('id="doc-annot-svg"');
  assert.ok(iImg > 0 && iTiles > iImg, 'tile layer must follow the base scan image in the DOM');
  assert.ok(iOcr > iTiles && iAnnot > iOcr, 'OCR boxes and annotation SVG must follow the tile layer in the DOM');
});

check('Scan clarity filter is always applied and its SVG definition exists', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(/<filter id="doc-enhance-filter"/.test(html), 'index.html must define #doc-enhance-filter');
  // The SVG default edgeMode ("duplicate") stalls zooming for minutes on machines without a GPU.
  assert.ok(/<feConvolveMatrix[^>]*edgeMode="none"/.test(html), 'clarity filter convolution must use edgeMode="none"');
  assert.ok(css.includes('filter: url(#doc-enhance-filter)'), 'style.css must apply the clarity filter');
  assert.ok(!css.includes('.is-enhanced'), 'clarity filter must not be gated behind a toggle class');
  assert.ok(!app.includes('doc-enhance-btn'), 'the Enhance toggle button must be gone');
});

console.log(`PASS: ${passed}/${passed} multi-archive module assertions passed.`);
